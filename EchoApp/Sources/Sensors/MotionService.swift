import CoreMotion

/// CoreMotion at 100 Hz:
///  • tells EchoCore whether the phone is still (breathing analysis needs a steady phone)
///  • gives a compass-referenced heading so a "flashlight sweep" builds a map of what is where
final class MotionService {
    private let manager = CMMotionManager()
    private let queue = OperationQueue()
    var onSample: ((_ rotationRate: Double, _ userAccelG: Double, _ headingRad: Double, _ pitchRad: Double) -> Void)?

    var isAvailable: Bool { manager.isDeviceMotionAvailable }

    func start() {
        guard manager.isDeviceMotionAvailable else { return }
        queue.maxConcurrentOperationCount = 1
        manager.deviceMotionUpdateInterval = 0.01
        let frame: CMAttitudeReferenceFrame =
            CMMotionManager.availableAttitudeReferenceFrames().contains(.xMagneticNorthZVertical)
            ? .xMagneticNorthZVertical : .xArbitraryZVertical
        manager.startDeviceMotionUpdates(using: frame, to: queue) { [weak self] m, _ in
            guard let m, let cb = self?.onSample else { return }
            let r = m.rotationRate, a = m.userAcceleration
            let rot = sqrt(r.x * r.x + r.y * r.y + r.z * r.z)
            let acc = sqrt(a.x * a.x + a.y * a.y + a.z * a.z)
            cb(rot, acc, m.heading >= 0 ? m.heading * .pi / 180 : m.attitude.yaw, m.attitude.pitch)
        }
    }

    func stop() { manager.stopDeviceMotionUpdates() }
}

/// Remembers the nearest echo seen in each direction while the user sweeps the phone.
struct SweepMap {
    static let sectors = 24                      // 15° each
    private(set) var range = [Double?](repeating: nil, count: sectors)
    private(set) var stamp = [Date](repeating: .distantPast, count: sectors)

    static func sector(for heading: Double) -> Int {
        var h = heading.truncatingRemainder(dividingBy: 2 * .pi); if h < 0 { h += 2 * .pi }
        return Int(h / (2 * .pi) * Double(sectors)) % sectors
    }

    mutating func record(heading: Double, nearest: Double?) {
        let s = Self.sector(for: heading)
        range[s] = nearest; stamp[s] = Date()
    }

    /// Spoken summary relative to where the phone points now, using only fresh (≤10 s) readings.
    func describe(currentHeading: Double) -> String {
        let now = Date(), cur = Self.sector(for: currentHeading)
        var parts: [String] = []
        let names: [(Int, String)] = [(0, "ahead"), (-2, "ahead-left"), (2, "ahead-right"),
                                      (-5, "left"), (5, "right"), (-8, "behind-left"), (8, "behind-right")]
        for (off, name) in names {
            let s = (cur + off + Self.sectors) % Self.sectors
            guard now.timeIntervalSince(stamp[s]) < 10 else { continue }
            if let r = range[s] { parts.append("\(name) \(EchoFormat.distance(r))") }
            else { parts.append("\(name) open") }
        }
        return parts.isEmpty ? "Sweep the phone slowly left and right to build a picture."
                             : parts.joined(separator: ", ") + "."
    }
}
