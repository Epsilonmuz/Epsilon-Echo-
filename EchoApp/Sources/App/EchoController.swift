import Foundation
import SwiftUI
import UIKit

/// The brain of the app: wires sonar, motion, haptics, cue tones, speech, LiDAR/Vision and logging.
@MainActor
final class EchoController: ObservableObject {
    static let shared = EchoController()

    // Published state for the UI
    @Published var running = false
    @Published var nearest: Double?
    @Published var qualityText = "Off"
    @Published var aliveText = "Alive scan off"
    @Published var aliveDetail = ""
    @Published var magnitudes: [Float] = []
    @Published var rangePerBin = 0.043
    @Published var warning: String?
    @Published var cameraInfo = ""
    @Published var debugText = ""
    @Published var heartRate: Int?          // research: heartbeat-like rhythm, never a medical reading
    @AppStorage("units") var units = EchoUnits.imperial.rawValue   // feet & inches by default

    // Settings (persisted)
    @AppStorage("toneCues") var toneCues = true
    @AppStorage("haptics") var hapticsOn = true { didSet { haptics.enabled = hapticsOn } }
    @AppStorage("speech") var speechOn = true { didSet { speech.enabled = speechOn } }
    @AppStorage("petFriendly") var petFriendly = false { didSet { applyLevel() } }
    @AppStorage("lowBandTop") var lowBandTop = false
    @AppStorage("logging") var logging = false
    @AppStorage("acceptedSafety") var acceptedSafety = false
    @Published var aliveMode = false { didSet { audio.core?.setAliveMode(aliveMode); if aliveMode { speech.say("Alive scan. Hold the phone still, pointed at the spot, for about fifteen seconds.", interrupt: true) } } }
    @Published var cameraAssist = false { didSet { cameraAssist ? vision.start() : vision.stop() } }

    let audio = SonarAudio()
    let motion = MotionService()
    let haptics = HapticsService()
    let speech = SpeechService()
    let vision = VisionDepthService()
    let logger = SessionLogger()
    let radar = RadarModel()
    let guide = VoiceGuide()
    @AppStorage("voiceGuide") var voiceGuide = true { didSet { guide.enabled = voiceGuide } }
    @Published var lastSpoken = ""

    private var timer: Timer?
    private var heading = 0.0
    private var sweep = SweepMap()
    private var lastAliveState: ECAliveState = .off
    private var heldNear: Double?
    private var frameTick = 0
    private var heldNearT = Date.distantPast
    private var lastVision = VisionDepthService.Reading()
    private var lastGlassWarning = Date.distantPast, lastDropWarning = Date.distantPast

    private init() {
        haptics.enabled = hapticsOn
        speech.enabled = speechOn
        guide.enabled = voiceGuide
        guide.onSay = { [weak self] t in self?.lastSpoken = t }
        audio.onRouteProblem = { [weak self] msg in Task { @MainActor in self?.warning = msg; self?.speech.say(msg) } }
        let audio = self.audio, logger = self.logger           // non-isolated references for sensor threads
        motion.onSample = { [weak self] rot, acc, head, pitch in
            audio.core?.setMotionRotation(rot, userAccel: acc)  // thread-safe atomics in core
            logger.writeMotion(rot: rot, acc: acc, heading: head, pitch: pitch)
            Task { @MainActor in self?.heading = head }
        }
        vision.onReading = { [weak self] r in Task { @MainActor in self?.lastVision = r } }
        NotificationCenter.default.addObserver(forName: ProcessInfo.thermalStateDidChangeNotification, object: nil,
                                               queue: .main) { [weak self] _ in
            Task { @MainActor in self?.thermalChanged() }
        }
    }

    // MARK: Start / stop
    func start() {
        guard !running else { return }
        do {
            try audio.start(lowBandTop: lowBandTop)
        } catch {
            warning = "Could not start audio: \(error.localizedDescription)"
            return
        }
        applyLevel()
        audio.core?.setAliveMode(aliveMode)
        if logging, let core = audio.core {
            logger.start(sampleRate: core.sampleRate, config: core.configDictionary())
            audio.onRawInput = { [logger] p, n in logger.writeMic(p, n) }
        }
        motion.start()
        radar.start()
        UIApplication.shared.isIdleTimerDisabled = true
        running = true
        speech.say("Echo on.", interrupt: true)
        timer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.tick() }
        }
    }

    func stop() {
        guard running else { return }
        timer?.invalidate(); timer = nil
        audio.cues.silence()
        audio.stop(); motion.stop(); radar.stop()
        if cameraAssist { cameraAssist = false }
        if logger.isLogging { logger.stop() }
        audio.onRawInput = nil
        UIApplication.shared.isIdleTimerDisabled = false
        running = false
        nearest = nil; qualityText = "Off"; aliveText = "Alive scan off"
        speech.say("Echo off.", interrupt: true)
    }

    func toggle() { running ? stop() : start() }

    private func applyLevel() { audio.core?.setOutputLevel(petFriendly ? 0.08 : 0.25) }

    // MARK: Main loop (20 Hz)
    private func tick() {
        guard let core = audio.core else { return }
        let s = core.snapshot()
        rangePerBin = s.rangePerBin
        frameTick &+= 1
        if frameTick % 2 == 0 { magnitudes = s.magnitudes.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) } }

        switch s.quality {
        case .calibrating: qualityText = "Calibrating… keep the phone still"
        case .good:        qualityText = "Listening"
        case .weak:        qualityText = "Weak echo — check the speaker isn't covered"
        case .clipping:    qualityText = "Too loud — move the phone away from your body"
        @unknown default:  qualityText = ""
        }

        // Hold the last good distance ~0.8 s and smooth it, so one missed ping doesn't flash the screen
        // or stutter the tones/haptics.
        if s.quality == .good && s.nearestValid {
            let r = s.nearestRange
            heldNear = (heldNear.map { abs(r - $0) < 0.3 } ?? false) ? 0.7 * heldNear! + 0.3 * r : r
            heldNearT = Date()
        } else if Date().timeIntervalSince(heldNearT) > 0.8 { heldNear = nil }
        let near: Double? = heldNear
        if nearest.map({ abs($0 - (near ?? -1)) > 0.01 }) ?? (near != nil) { nearest = near }
        sweep.record(heading: heading, nearest: near)

        // Audible + haptic distance cues. Silence is never "clear": weak echo plays a low warble instead.
        if toneCues {
            if let d = near {
                let x = Float(min(1, d / core.maxRange))
                audio.cues.set(enabled: true, pulseHz: 1.5 + 10 * (1 - x), pitchHz: 450 + 750 * (1 - x), level: 0.10)
            } else if s.quality == .weak || s.quality == .clipping {
                audio.cues.set(enabled: true, pulseHz: 0.7, pitchHz: 220, level: 0.06)
            } else {
                audio.cues.silence()
            }
        } else { audio.cues.silence() }
        haptics.tick(distance: near, maxRange: core.maxRange)

        updateAlive(s)
        updateCamera(sonar: near)

        // Radar: pin this frame's echoes into the world around the user; spoken guidance
        radar.setHeading(heading)
        let aliveNow = aliveMode && s.aliveState == .likely
        if s.quality == .good {
            for r in s.echoRanges.map(\.doubleValue) { radar.add(range: r, alive: aliveNow && abs(r - s.aliveRange) < 0.2) }
            if aliveNow { radar.add(range: s.aliveRange, alive: true) }
        }
        radar.prune()
        guide.update(radar: radar, nearest: near, quality: s.quality, aliveLikely: aliveNow, aliveRange: s.aliveRange,
                     smallBody: s.smallBody, speech: speech)

        debugText = String(format: "frames %ld · offset %d · direct %.0f · still %@ · cv %.3f · conc %.2f · rms %.2f mm",
                           s.frames, s.chirpOffset, s.directPathPeak, s.deviceStill ? "yes" : "no",
                           s.periodCv, s.concentration, s.motionRmsMm)
    }

    private func updateAlive(_ s: ECSnapshot) {
        guard aliveMode else { aliveText = "Alive scan off"; aliveDetail = ""; lastAliveState = .off; return }
        switch s.aliveState {
        case .listening:   aliveText = "Listening for breathing…"
        case .holdStill:   aliveText = "Hold the phone still"
        case .noRhythm:    aliveText = "No breathing rhythm found"      // never "nobody is there"
        case .steadyMachine: aliveText = "Steady machine-like motion"
        case .likely:
            let who = s.smallBody ? "Small animal or child likely" : "Person likely"
            aliveText = s.aliveHeld ? "\(who) (recent)" : who
        default: aliveText = "Alive scan off"
        }
        aliveDetail = s.aliveState == .likely
            ? String(format: "%@ · motion consistent with breathing ~%.0f/min · confidence %.0f%%",
                     EchoFormat.distance(s.aliveRange), s.breathsPerMinute, s.aliveConfidence * 100)
            : ""
        heartRate = (s.aliveState == .likely && s.heartLike) ? Int(s.heartPerMinute.rounded()) : nil
        if s.aliveState != lastAliveState {
            if s.aliveState == .likely && !s.aliveHeld {
                audio.cues.playAliveChime(); haptics.aliveSignature()
                if !voiceGuide { speech.say("\(s.smallBody ? "Small animal or child" : "Person") likely, \(EchoFormat.spoken(s.aliveRange)) ahead.") }
            } else if s.aliveState == .holdStill && lastAliveState != .holdStill {
                speech.say("Hold still.")
            } else if s.aliveState == .steadyMachine {
                speech.say("Steady motion, probably a machine.")
            }
            lastAliveState = s.aliveState
        }
    }

    private func updateCamera(sonar: Double?) {
        guard cameraAssist else { cameraInfo = ""; return }
        let v = lastVision
        var parts: [String] = []
        if let l = v.lidarAhead { parts.append("LiDAR \(EchoFormat.distance(l))") }
        if v.peopleInView > 0 {
            parts.append(v.peopleInView == 1 ? "1 person in view" : "\(v.peopleInView) people in view")
            if let d = v.nearestPersonDistance { parts.append("at \(EchoFormat.distance(d))") }
        }
        cameraInfo = parts.joined(separator: " · ")
        // Glass: sonar hears a surface ≥0.8 m closer than LiDAR sees anything.
        if let s = sonar, let l = v.lidarAhead, l > s + 0.8, Date().timeIntervalSince(lastGlassWarning) > 8 {
            lastGlassWarning = Date(); haptics.warning(); speech.say("Possible glass, \(EchoFormat.spoken(s)).")
        }
        if v.dropOffAhead, Date().timeIntervalSince(lastDropWarning) > 6 {
            lastDropWarning = Date(); haptics.warning(); speech.say("Possible drop-off or step down ahead.", interrupt: true)
        }
    }

    // MARK: Actions
    func speakStatus() {
        var t = nearest.map { "Nearest \(EchoFormat.spoken($0))." } ?? "Nothing clear in range."
        if aliveMode { t += " \(aliveText)." }
        if aliveMode, let hr = heartRate { t += " Heartbeat-like rhythm about \(hr) per minute." }
        if !cameraInfo.isEmpty { t += " \(cameraInfo)." }
        speech.say(t, interrupt: true)
    }

    func describeSurroundings() { speech.say(sweep.describe(currentHeading: heading), interrupt: true) }

    func tag(_ what: String) { logger.tag(what); speech.say("Tagged \(what).") }

    private func thermalChanged() {
        let st = ProcessInfo.processInfo.thermalState
        if (st == .serious || st == .critical) && cameraAssist {
            cameraAssist = false
            speech.say("Phone is hot. Camera assist turned off; sonar keeps running.")
        }
    }
}
