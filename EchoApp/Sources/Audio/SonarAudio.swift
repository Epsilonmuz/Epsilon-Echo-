import AVFoundation

/// Owns the audio session and AVAudioEngine:
///  • output: inaudible FMCW chirps from EchoCore + audible cue tones (distance pulses)
///  • input: raw built-in mic (no echo cancelling / AGC — `.measurement` mode) fed to EchoCore
final class SonarAudio {
    private let avEngine = AVAudioEngine()
    private var sourceNode: AVAudioSourceNode?
    private(set) var core: ECEchoEngine?
    let cues = CueSynth()
    var onRawInput: ((UnsafePointer<Float>, Int) -> Void)?   // session logger hook
    var onRouteProblem: ((String) -> Void)?

    private(set) var isRunning = false
    private var observers: [NSObjectProtocol] = []

    func start(lowBandTop: Bool = false) throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .measurement, options: [.defaultToSpeaker, .mixWithOthers])
        try session.setPreferredSampleRate(48_000)
        try session.setPreferredIOBufferDuration(0.005)
        try session.setActive(true)
        selectBuiltInMic(session)
        checkRoute(session)

        let sr = session.sampleRate
        let core = ECEchoEngine(sampleRate: sr, lowBandTop: lowBandTop)
        self.core = core
        cues.sampleRate = Float(sr)

        let format = AVAudioFormat(standardFormatWithSampleRate: sr, channels: 1)!
        let cues = self.cues
        let node = AVAudioSourceNode(format: format) { _, _, frameCount, ablPtr -> OSStatus in
            let abl = UnsafeMutableAudioBufferListPointer(ablPtr)
            guard let data = abl[0].mData?.assumingMemoryBound(to: Float.self) else { return noErr }
            let n = Int(frameCount)
            core.renderOutput(data, count: Int32(n))        // ultrasonic chirps
            cues.mix(into: data, count: n)                    // audible guidance tones
            for b in 1..<abl.count {                          // copy to any extra channels
                if let d = abl[b].mData?.assumingMemoryBound(to: Float.self) { d.update(from: data, count: n) }
            }
            return noErr
        }
        sourceNode = node
        avEngine.attach(node)
        avEngine.connect(node, to: avEngine.mainMixerNode, format: format)
        avEngine.mainMixerNode.outputVolume = 1.0

        let input = avEngine.inputNode
        let inFormat = input.outputFormat(forBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: inFormat) { [weak self] buffer, _ in
            guard let ch = buffer.floatChannelData?[0] else { return }
            let n = Int(buffer.frameLength)
            core.processInput(ch, count: Int32(n))
            self?.onRawInput?(ch, n)
        }

        let nc = NotificationCenter.default
        observers = [
            nc.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] n in self?.routeChanged(n) },
            nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in self?.interrupted(n) },
        ]
        avEngine.prepare()
        try avEngine.start()
        isRunning = true
    }

    func stop() {
        guard isRunning else { return }
        avEngine.inputNode.removeTap(onBus: 0)
        avEngine.stop()
        if let n = sourceNode { avEngine.detach(n) }
        sourceNode = nil
        observers.forEach { NotificationCenter.default.removeObserver($0) }
        observers = []
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        isRunning = false
    }

    /// Prefer the top/front mic so it is far from the bottom speaker (steadier echoes, less leakage).
    private func selectBuiltInMic(_ session: AVAudioSession) {
        guard let mic = session.availableInputs?.first(where: { $0.portType == .builtInMic }) else { return }
        try? session.setPreferredInput(mic)
        if let ds = mic.dataSources?.first(where: { $0.orientation == .top })
                 ?? mic.dataSources?.first(where: { $0.orientation == .front }) {
            try? mic.setPreferredDataSource(ds)
        }
    }

    private func checkRoute(_ session: AVAudioSession) {
        let outs = session.currentRoute.outputs.map(\.portType)
        if !outs.contains(.builtInSpeaker) {
            onRouteProblem?("Sonar needs the phone's own speaker. Headphones or Bluetooth audio are connected, so echoes may not work.")
        }
    }

    private func routeChanged(_ n: Notification) {
        checkRoute(AVAudioSession.sharedInstance())
        core?.recalibrate()
    }

    private func interrupted(_ n: Notification) {
        guard let raw = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        if type == .ended {
            try? AVAudioSession.sharedInstance().setActive(true)
            try? avEngine.start()
            core?.recalibrate()
        }
    }
}

/// Audible guidance: a short tone pulse whose repetition rate and pitch rise as an obstacle gets closer
/// (parking-sensor style). Silent when nothing is in range. Parameters are written from the main thread
/// and read on the render thread (single-word floats; benign races).
final class CueSynth {
    var sampleRate: Float = 48_000
    private let params = UnsafeMutablePointer<Float>.allocate(capacity: 4) // [enabled, pulseHz, pitchHz, level]
    private var phase: Float = 0, pulsePhase: Float = 0
    private var aliveChimeSamples = 0, chimePhase: Float = 0

    init() { params.initialize(repeating: 0, count: 4) }
    deinit { params.deallocate() }

    func set(enabled: Bool, pulseHz: Float, pitchHz: Float, level: Float) {
        params[1] = pulseHz; params[2] = pitchHz; params[3] = level; params[0] = enabled ? 1 : 0
    }
    func silence() { params[0] = 0 }
    /// Two rising notes: "something alive".
    func playAliveChime() { aliveChimeSamples = Int(sampleRate * 0.45) }

    func mix(into out: UnsafeMutablePointer<Float>, count: Int) {
        let twoPi: Float = 2 * .pi
        if params[0] > 0.5 {
            let pulseHz = params[1], pitch = params[2], level = params[3]
            for i in 0..<count {
                pulsePhase += pulseHz / sampleRate
                if pulsePhase >= 1 { pulsePhase -= 1 }
                let gate: Float = pulsePhase < 0.35 ? sinf(.pi * pulsePhase / 0.35) : 0   // smooth blip
                phase += twoPi * pitch / sampleRate
                if phase > twoPi { phase -= twoPi }
                out[i] += level * gate * sinf(phase)
            }
        }
        if aliveChimeSamples > 0 {
            let total = Int(sampleRate * 0.45)
            for i in 0..<count where aliveChimeSamples > 0 {
                let t = Float(total - aliveChimeSamples) / sampleRate
                let f: Float = t < 0.2 ? 660 : 990
                let env = sinf(.pi * min(1, (t.truncatingRemainder(dividingBy: 0.225)) / 0.225))
                chimePhase += twoPi * f / sampleRate
                if chimePhase > twoPi { chimePhase -= twoPi }
                out[i] += 0.12 * env * sinf(chimePhase)
                aliveChimeSamples -= 1
            }
        }
    }
}
