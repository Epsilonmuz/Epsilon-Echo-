import CoreHaptics
import AVFoundation
import UIKit

/// Taptic Engine output. Distance = tap rate (closer = faster); "alive" = a distinct double knock.
final class HapticsService {
    private var engine: CHHapticEngine?
    private var lastTap = Date.distantPast
    var enabled = true

    init() {
        guard CHHapticEngine.capabilitiesForHardware().supportsHaptics else { return }
        engine = try? CHHapticEngine()
        engine?.isAutoShutdownEnabled = true
        engine?.resetHandler = { [weak self] in try? self?.engine?.start() }
        try? engine?.start()
    }

    /// Call often (e.g. 20 Hz) with the current nearest distance; emits taps at a distance-dependent rate.
    func tick(distance: Double?, maxRange: Double) {
        guard enabled, let d = distance else { return }
        let interval = 0.08 + 0.9 * min(1, max(0, d / maxRange))   // 0.08 s at contact … ~1 s at max range
        guard Date().timeIntervalSince(lastTap) >= interval else { return }
        lastTap = Date()
        let intensity = Float(1.0 - 0.7 * min(1, d / maxRange))
        play([.init(eventType: .hapticTransient, parameters: [
            .init(parameterID: .hapticIntensity, value: intensity),
            .init(parameterID: .hapticSharpness, value: 0.5)], relativeTime: 0)])
    }

    func aliveSignature() {
        guard enabled else { return }
        play([0.0, 0.16].map {
            CHHapticEvent(eventType: .hapticTransient, parameters: [
                .init(parameterID: .hapticIntensity, value: 1.0),
                .init(parameterID: .hapticSharpness, value: 0.9)], relativeTime: $0)
        })
    }

    func warning() {
        guard enabled else { return }
        play([CHHapticEvent(eventType: .hapticContinuous, parameters: [
            .init(parameterID: .hapticIntensity, value: 0.8),
            .init(parameterID: .hapticSharpness, value: 0.2)], relativeTime: 0, duration: 0.5)])
    }

    private func play(_ events: [CHHapticEvent]) {
        guard let engine, let p = try? CHHapticPattern(events: events, parameters: []),
              let player = try? engine.makePlayer(with: p) else { return }
        try? player.start(atTime: CHHapticTimeImmediate)
    }
}

/// Speech that plays nicely with VoiceOver: when VoiceOver is on we post announcements (it speaks them
/// in the user's chosen voice/rate); otherwise we use our own synthesizer.
final class SpeechService {
    private let synth = AVSpeechSynthesizer()
    var enabled = true

    func say(_ text: String, interrupt: Bool = false) {
        guard enabled else { return }
        if UIAccessibility.isVoiceOverRunning {
            UIAccessibility.post(notification: .announcement, argument: text)
            return
        }
        if interrupt { synth.stopSpeaking(at: .immediate) }
        let u = AVSpeechUtterance(string: text)
        u.rate = AVSpeechUtteranceDefaultSpeechRate * 1.1
        synth.speak(u)
    }
}

enum EchoFormat {
    static func distance(_ m: Double) -> String {
        if Locale.current.measurementSystem == .us {
            let ft = m * 3.281
            return ft < 10 ? String(format: "%.1f feet", ft) : String(format: "%.0f feet", ft)
        }
        return m < 1 ? String(format: "%.0f centimetres", m * 100) : String(format: "%.1f metres", m)
    }
}
