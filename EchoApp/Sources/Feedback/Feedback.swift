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

enum EchoUnits: String, CaseIterable, Identifiable {
    case automatic, metric, imperial
    var id: String { rawValue }
    var label: String { switch self { case .automatic: "Automatic (region)"; case .metric: "Metric"; case .imperial: "Feet & inches" } }
}

enum EchoFormat {
    static var useImperial: Bool {
        switch EchoUnits(rawValue: UserDefaults.standard.string(forKey: "units") ?? "automatic") ?? .automatic {
        case .metric: return false
        case .imperial: return true
        case .automatic: return Locale.current.measurementSystem == .us
        }
    }

    /// Short, for the screen: "1.25 m", "85 cm", "3 ft 4 in", "8 in".
    static func distance(_ m: Double) -> String {
        if useImperial {
            let totalIn = m * 39.3701
            if totalIn < 12 { return String(format: totalIn < 10 ? "%.1f in" : "%.0f in", totalIn) }
            var ft = Int(totalIn / 12), inch = Int((totalIn - Double(ft) * 12).rounded())
            if inch == 12 { ft += 1; inch = 0 }
            return inch == 0 ? "\(ft) ft" : "\(ft) ft \(inch) in"
        }
        return m < 1 ? String(format: "%.0f cm", m * 100) : String(format: "%.2f m", m)
    }

    /// Spoken: "3 feet 4 inches", "1.2 metres", "85 centimetres".
    static func spoken(_ m: Double) -> String {
        if useImperial {
            let totalIn = m * 39.3701
            if totalIn < 12 { let i = Int(totalIn.rounded()); return i == 1 ? "1 inch" : "\(i) inches" }
            var ft = Int(totalIn / 12), inch = Int((totalIn - Double(ft) * 12).rounded())
            if inch == 12 { ft += 1; inch = 0 }
            let f = ft == 1 ? "1 foot" : "\(ft) feet"
            return inch == 0 ? f : (inch == 1 ? "\(f) 1 inch" : "\(f) \(inch) inches")
        }
        return m < 1 ? String(format: "%.0f centimetres", m * 100) : String(format: "%.1f metres", m)
    }
}
