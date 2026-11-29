import SwiftUI
import ARKit
import AVFoundation

@main
struct EchoFieldApp: App {
    var body: some Scene { WindowGroup { ExperimentView() } }
}

@MainActor
final class Experiment: ObservableObject {
    @Published var status = "Ready for a seated experiment."
    private let session = ARSession()
    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private let format = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1)!
    private var lastFrameTime: TimeInterval = -.infinity

    init() {
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: format)
    }

    func stop() {
        player.stop()
        engine.stop()
        session.pause()
        status = "Stopped."
    }

    func startScan() {
        player.stop()
        guard ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth) else {
            status = "Live depth unavailable. Practice sounds are available."
            return
        }
        let config = ARWorldTrackingConfiguration()
        config.frameSemantics.insert(.sceneDepth)
        lastFrameTime = ProcessInfo.processInfo.systemUptime
        session.run(config)
        status = "Camera starting. Hold the phone upright, rear camera forward, then sample."
    }

    func sample() {
        player.stop()
        guard let frame = session.currentFrame,
              frame.timestamp > lastFrameTime,
              abs(ProcessInfo.processInfo.systemUptime - frame.timestamp) < 0.35,
              case .normal = frame.camera.trackingState,
              let scene = frame.sceneDepth, let confidence = scene.confidenceMap else {
            unknown()
            return
        }
        let depth = scene.depthMap
        let width = CVPixelBufferGetWidth(depth), height = CVPixelBufferGetHeight(depth)
        guard CVPixelBufferGetWidth(confidence) == width, CVPixelBufferGetHeight(confidence) == height,
              CVPixelBufferGetPixelFormatType(depth) == kCVPixelFormatType_DepthFloat32,
              CVPixelBufferGetPixelFormatType(confidence) == kCVPixelFormatType_OneComponent8,
              CVPixelBufferLockBaseAddress(depth, .readOnly) == kCVReturnSuccess else { unknown(); return }
        defer { CVPixelBufferUnlockBaseAddress(depth, .readOnly) }
        guard CVPixelBufferLockBaseAddress(confidence, .readOnly) == kCVReturnSuccess else { unknown(); return }
        defer { CVPixelBufferUnlockBaseAddress(confidence, .readOnly) }
        guard let db = CVPixelBufferGetBaseAddress(depth), let cb = CVPixelBufferGetBaseAddress(confidence) else { unknown(); return }
        var values = [Float]()
        // Central square avoids dependence on portrait/landscape orientation.
        for y in (height/2-4)...(height/2+4) {
            let d = db.advanced(by: y * CVPixelBufferGetBytesPerRow(depth)).assumingMemoryBound(to: Float32.self)
            let c = cb.advanced(by: y * CVPixelBufferGetBytesPerRow(confidence)).assumingMemoryBound(to: UInt8.self)
            for x in (width/2-4)...(width/2+4) where c[x] == 2 && d[x].isFinite && d[x] > 0 {
                values.append(d[x])
            }
        }
        guard values.count >= 60 else { unknown(); return }
        values.sort()
        let distance = values[values.count/2]
        guard (0.35...2.5).contains(distance),
              values[3*values.count/4] - values[values.count/4] < 0.2 else { unknown(); return }
        cue(meters: Double(distance), label: String(format: "Central surface estimate %.1f meters.", distance))
    }

    private func unknown() {
        status = "Distance unavailable."
        UIAccessibility.post(notification: .announcement, argument: status)
    }

    func cue(meters: Double, label: String) {
        player.stop()
        do {
            let audio = AVAudioSession.sharedInstance()
            try audio.setCategory(.ambient, mode: .default)
            try audio.setActive(true)
            if !engine.isRunning { try engine.start() }
            let sr = format.sampleRate
            let interval = 0.12 + 0.15 * meters
            let count = Int((2 * interval + 0.04) * sr)
            guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: UInt32(count)),
                  let samples = buffer.floatChannelData?[0] else { unknown(); return }
            buffer.frameLength = UInt32(count)
            for i in 0..<count {
                let t = Double(i) / sr
                let pulse = min(2, Int(t / interval))
                let phase = t - Double(pulse) * interval
                samples[i] = phase < 0.035 ? Float(0.12 * pow(sin(.pi * phase / 0.035), 2) * sin(2 * .pi * 850 * phase)) : 0
            }
            player.scheduleBuffer(buffer)
            player.play()
            status = label
        } catch {
            status = "Audio unavailable. Check the output and try again."
            UIAccessibility.post(notification: .announcement, argument: status)
        }
    }
}

struct ExperimentView: View {
    @StateObject private var experiment = Experiment()
    @Environment(\.scenePhase) private var phase
    var body: some View {
        NavigationStack {
            List {
                Text("Seated experiment. Aim the rear camera at one surface. Faster pulses mean closer. Silence gives no information about free space.")
                Section("Practice") {
                    Button("Play near surface") { experiment.cue(meters: 0.5, label: "Practice, near.") }
                    Button("Play far surface") { experiment.cue(meters: 2, label: "Practice, far.") }
                }
                Section("Measure") {
                    Button("Start depth camera") { experiment.startScan() }
                    Button("Sample center distance") { experiment.sample() }
                    Button("Stop camera and sound") { experiment.stop() }
                }
                Section("Last result") { Text(experiment.status) }
            }.navigationTitle("Echo Field")
        }.onChange(of: phase) { _, newPhase in if newPhase != .active { experiment.stop() } }
    }
}
