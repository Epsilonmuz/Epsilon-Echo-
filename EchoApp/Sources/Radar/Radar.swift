import SwiftUI
import CoreMotion

/// World memory of echoes around the user. The sonar gives distance along where the phone points; the
/// compass gives the direction; the pedometer moves the user. Each echo is pinned to a spot in the world,
/// so objects stay put while the user turns and walks and the radar rotates around them (heading-up).
struct WorldPoint: Identifiable {
    let id = UUID()
    var x: Double, y: Double, t: Date
    var alive: Bool
    var hits = 1
}

struct RelPoint { let point: WorldPoint; let d: Double; let rel: Double; let age: Double }

@MainActor
final class RadarModel: ObservableObject {
    @Published private(set) var points: [WorldPoint] = []
    @Published var heading = 0.0        // radians, clockwise from north
    @Published var yawRate = 0.0        // rad/s, + = turning right
    @Published var x = 0.0              // metres east of where the session started
    @Published var y = 0.0              // metres north
    @Published var steps = 0
    @Published var lastStep = Date.distantPast
    let ttl: Double = 30

    private let pedometer = CMPedometer()
    private var lastDistance = 0.0
    private var lastHeading: Double?, lastHeadingT = Date()

    var walking: Bool { Date().timeIntervalSince(lastStep) < 1.5 }
    var turning: String? { abs(yawRate) > 0.35 ? (yawRate > 0 ? "right" : "left") : nil }

    func reset() { points = []; x = 0; y = 0; steps = 0; lastDistance = 0; yawRate = 0 }

    func start() {
        reset()
        guard CMPedometer.isDistanceAvailable() || CMPedometer.isStepCountingAvailable() else { return }
        pedometer.startUpdates(from: Date()) { [weak self] data, _ in
            guard let data else { return }
            let dist = data.distance?.doubleValue ?? data.numberOfSteps.doubleValue * 0.7
            let n = data.numberOfSteps.intValue
            Task { @MainActor in
                guard let self else { return }
                let d = dist - self.lastDistance
                if d > 0.05 { self.x += d * sin(self.heading); self.y += d * cos(self.heading); self.lastStep = Date() }
                self.lastDistance = dist; self.steps = n
            }
        }
    }
    func stop() { pedometer.stopUpdates() }

    /// Feed the compass heading (radians). Turning rate is derived from heading changes.
    func setHeading(_ h: Double) {
        let now = Date()
        if let last = lastHeading {
            let d = atan2(sin(h - last), cos(h - last)), dt = max(0.01, now.timeIntervalSince(lastHeadingT))
            yawRate = 0.85 * yawRate + 0.15 * (d / dt)
        }
        lastHeading = h; lastHeadingT = now; heading = h
    }

    func add(range: Double, alive: Bool) {
        let px = x + range * sin(heading), py = y + range * cos(heading), now = Date()
        if let i = points.firstIndex(where: { hypot($0.x - px, $0.y - py) < 0.15 }) {
            points[i].x = 0.7 * points[i].x + 0.3 * px; points[i].y = 0.7 * points[i].y + 0.3 * py
            points[i].t = now; points[i].hits += 1; if alive { points[i].alive = true }
            return
        }
        points.append(WorldPoint(x: px, y: py, t: now, alive: alive))
        if points.count > 500 { points.removeFirst(points.count - 500) }
    }

    func prune() {
        let now = Date()
        points.removeAll { now.timeIntervalSince($0.t) > ttl || ($0.alive && now.timeIntervalSince($0.t) > 8) }
    }

    func relative() -> [RelPoint] {
        let now = Date()
        return points.map { p in
            let dx = p.x - x, dy = p.y - y
            return RelPoint(point: p, d: hypot(dx, dy), rel: atan2(sin(atan2(dx, dy) - heading), cos(atan2(dx, dy) - heading)),
                            age: now.timeIntervalSince(p.t))
        }
    }

    func openness() -> (left: Double, ahead: Double, right: Double) {
        let r = relative().filter { $0.d < 1.5 && $0.age < 15 }
        func side(_ lo: Double, _ hi: Double) -> Double { min(1, Double(r.filter { $0.rel >= lo && $0.rel < hi }.count) / 6) }
        return (side(-1.9, -0.35), side(-0.35, 0.35), side(0.35, 1.9))
    }

    var compass: (deg: Double, name: String, short: String) {
        var deg = heading * 180 / .pi; deg = deg.truncatingRemainder(dividingBy: 360); if deg < 0 { deg += 360 }
        let i = Int((deg / 45).rounded()) % 8
        return (deg, ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"][i],
                ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][i])
    }
}

func relativeWord(_ rel: Double) -> String {
    let d = rel * 180 / .pi, a = abs(d)
    if a < 12 { return "ahead" }
    if a < 40 { return d > 0 ? "slightly right" : "slightly left" }
    if a < 115 { return d > 0 ? "to your right" : "to your left" }
    return d > 0 ? "behind you, right" : "behind you, left"
}

/// Spoken turn-by-turn style guidance. Urgent warnings interrupt; routine updates never talk over speech.
@MainActor
final class VoiceGuide {
    var enabled = true
    private var last: [String: Date] = [:]
    private var lastAlive = false
    private var lastTurn: String?
    var onSay: ((String) -> Void)?

    private func say(_ text: String, key: String, gap: Double, urgent: Bool, speech: SpeechService) {
        if let t = last[key], Date().timeIntervalSince(t) < gap { return }
        last[key] = Date()
        onSay?(text)
        guard enabled else { return }
        speech.say(text, interrupt: urgent)
    }

    func update(radar: RadarModel, nearest: Double?, quality: ECQuality, aliveLikely: Bool, aliveRange: Double,
                smallBody: Bool, speech: SpeechService) {
        if let n = nearest, n < 0.6 { say("Stop. Object \(EchoFormat.spoken(n)) ahead.", key: "stop", gap: 3, urgent: true, speech: speech) }
        else if let n = nearest, n < 1.0 { say("Close, \(EchoFormat.spoken(n)) ahead.", key: "close", gap: 4, urgent: true, speech: speech) }

        if aliveLikely && !lastAlive {
            say("\(smallBody ? "Small animal or child" : "Person"), \(EchoFormat.spoken(aliveRange)) ahead.", key: "alive", gap: 6, urgent: true, speech: speech)
        }
        lastAlive = aliveLikely

        let turn = radar.turning
        if let turn, turn != lastTurn { say("Turning \(turn).", key: "turn", gap: 2.5, urgent: false, speech: speech) }
        if turn == nil, lastTurn != nil { say("Facing \(radar.compass.name).", key: "facing", gap: 3, urgent: false, speech: speech) }
        lastTurn = turn

        if quality == .weak { say("Weak echo. Check the speaker is uncovered.", key: "quality", gap: 10, urgent: false, speech: speech) }

        if turn == nil, let near = radar.relative().filter({ $0.age < 12 && $0.d < 3 }).min(by: { $0.d < $1.d }) {
            let o = radar.openness()
            var tip = ""
            if o.ahead > 0.3 { tip = o.left + 0.15 < o.right ? " More open to your left." : (o.right + 0.15 < o.left ? " More open to your right." : "") }
            say("\(near.point.alive ? "Person" : "Object") \(EchoFormat.spoken(near.d)), \(relativeWord(near.rel)).\(tip)",
                key: "periodic", gap: 5, urgent: false, speech: speech)
        }
    }
}

/// Heading-up radar: you in the middle, the way you face is up, the compass ring turns as you turn.
struct RadarView: View {
    @ObservedObject var radar: RadarModel
    let nearest: Double?
    let aliveBpm: Double?
    let heartBpm: Int?
    let listening: Bool

    var body: some View {
        TimelineView(.animation) { tl in
            Canvas { ctx, size in draw(ctx, size, tl.date.timeIntervalSinceReferenceDate) }
        }
        .accessibilityElement()
        .accessibilityLabel(accessibilitySummary)
    }

    private var accessibilitySummary: String {
        var t = "Radar. Facing \(radar.compass.name)."
        if let turn = radar.turning { t += " Turning \(turn)." }
        if let near = radar.relative().filter({ $0.age < 12 }).min(by: { $0.d < $1.d }) {
            t += " Nearest \(near.point.alive ? "person" : "object") \(EchoFormat.spoken(near.d)), \(relativeWord(near.rel))."
        }
        return t
    }

    private func draw(_ ctx: GraphicsContext, _ size: CGSize, _ now: Double) {
        let W = Double(size.width), H = Double(size.height)
        let maxR = 3.2, cx = W / 2, cy = H * 0.56
        let R: Double = min(W / 2 - 24, H * 0.52), s: Double = R / maxR
        func pt(_ rel: Double, _ d: Double) -> CGPoint { CGPoint(x: cx + sin(rel) * d * s, y: cy - cos(rel) * d * s) }
        let accent = Color(red: 0.35, green: 0.85, blue: 1.0), amber = Color(red: 1, green: 0.71, blue: 0.28)
        let green = Color(red: 0.31, green: 0.89, blue: 0.54), heartC = Color(red: 1, green: 0.48, blue: 0.54)

        ctx.fill(Path(ellipseIn: CGRect(x: cx - R, y: cy - R, width: 2 * R, height: 2 * R)),
                 with: .radialGradient(Gradient(colors: [Color(red: 0.05, green: 0.11, blue: 0.15), Color(red: 0.03, green: 0.04, blue: 0.06)]),
                                       center: CGPoint(x: cx, y: cy), startRadius: 0, endRadius: R))
        // beam
        let half = 14.0 * .pi / 180
        var beam = Path(); beam.move(to: CGPoint(x: cx, y: cy))
        beam.addArc(center: CGPoint(x: cx, y: cy), radius: R, startAngle: .radians(-.pi / 2 - half), endAngle: .radians(-.pi / 2 + half), clockwise: false)
        beam.closeSubpath()
        ctx.fill(beam, with: .color(accent.opacity(0.16)))
        if listening {
            let ph = now.truncatingRemainder(dividingBy: 1.0)
            var ping = Path(); ping.addArc(center: CGPoint(x: cx, y: cy), radius: ph * R, startAngle: .radians(-.pi / 2 - half), endAngle: .radians(-.pi / 2 + half), clockwise: false)
            ctx.stroke(ping, with: .color(.white.opacity(0.5 * (1 - ph))), lineWidth: 2)
        }
        // rings
        let rings: [(Double, String)] = EchoFormat.useImperial ? [(0.9144, "3 ft"), (1.8288, "6 ft"), (2.7432, "9 ft")] : [(1, "1 m"), (2, "2 m"), (3, "3 m")]
        for (m, label) in rings {
            ctx.stroke(Path(ellipseIn: CGRect(x: cx - m * s, y: cy - m * s, width: 2 * m * s, height: 2 * m * s)), with: .color(Color(red: 0.12, green: 0.2, blue: 0.25)), lineWidth: 1)
            ctx.draw(Text(label).font(.caption2).foregroundColor(.gray), at: CGPoint(x: cx + 16, y: cy - m * s + 8))
        }
        // compass ring (turns opposite to your heading)
        for (i, name) in ["N", "NE", "E", "SE", "S", "SW", "W", "NW"].enumerated() {
            let a: Double = Double(i) * Double.pi / 4 - radar.heading, r: Double = R + 13
            ctx.draw(Text(name).font(i % 2 == 0 ? .caption.bold() : .caption2).foregroundColor(i == 0 ? heartC : .gray),
                     at: CGPoint(x: cx + Foundation.sin(a) * r, y: cy - Foundation.cos(a) * r))
        }
        // remembered echoes
        for rp in radar.relative() where rp.d <= maxR + 0.2 {
            let p = pt(rp.rel, rp.d), fade = max(0.15, 1 - rp.age / radar.ttl)
            if rp.point.alive {
                let bpm: Double = aliveBpm ?? 15
                let pulse: Double = 0.5 + 0.5 * Foundation.sin(now * 2 * Double.pi * bpm / 60)
                let rad: Double = 20 + 8 * pulse
                ctx.fill(Path(ellipseIn: CGRect(x: p.x - rad, y: p.y - rad, width: 2 * rad, height: 2 * rad)),
                         with: .radialGradient(Gradient(colors: [green.opacity(0.8 * fade), green.opacity(0)]), center: p, startRadius: 0, endRadius: rad))
                if let hr = heartBpm {
                    let phase: Double = (now * Double(hr) / 60).truncatingRemainder(dividingBy: 1)
                    let beat: Double = Foundation.exp(-(phase / 0.12) * (phase / 0.12))
                    ctx.draw(Text("♥").font(.system(size: 14 + 8 * beat, weight: .bold)).foregroundColor(heartC), at: p)
                } else { ctx.fill(Path(ellipseIn: CGRect(x: p.x - 5, y: p.y - 5, width: 10, height: 10)), with: .color(green)) }
            } else {
                let r = 3 + min(3, Double(rp.point.hits) / 4)
                ctx.fill(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r)), with: .color(amber.opacity(0.25 + 0.75 * fade)))
            }
        }
        // current nearest
        if let n = nearest {
            var arc = Path(); arc.addArc(center: CGPoint(x: cx, y: cy), radius: n * s, startAngle: .radians(-.pi / 2 - half), endAngle: .radians(-.pi / 2 + half), clockwise: false)
            ctx.stroke(arc, with: .color(amber), lineWidth: 3)
            ctx.draw(Text(EchoFormat.distance(n)).font(.headline).foregroundColor(amber), at: CGPoint(x: cx, y: cy - n * s - 14))
        }
        // you
        var me = Path()
        me.move(to: CGPoint(x: cx, y: cy - 13)); me.addLine(to: CGPoint(x: cx + 9, y: cy + 9))
        me.addLine(to: CGPoint(x: cx, y: cy + 4)); me.addLine(to: CGPoint(x: cx - 9, y: cy + 9)); me.closeSubpath()
        ctx.fill(me, with: .color(.white))
        if let turn = radar.turning {
            let dir = turn == "right" ? 1.0 : -1.0
            var arc = Path(); arc.addArc(center: CGPoint(x: cx, y: cy), radius: 30, startAngle: .radians(-.pi / 2), endAngle: .radians(-.pi / 2 + dir * 0.9), clockwise: dir < 0)
            ctx.stroke(arc, with: .color(accent), lineWidth: 3)
        }
        // HUD
        let c = radar.compass
        ctx.draw(Text("Facing \(c.short) \(Int(c.deg))°").font(.headline).foregroundColor(.white), at: CGPoint(x: 12, y: 14), anchor: .leading)
        ctx.draw(Text(radar.turning.map { "Turning \($0) · \(Int(abs(radar.yawRate) * 180 / .pi))°/s" } ?? "Not turning")
                    .font(.subheadline).foregroundColor(radar.turning == nil ? .gray : accent), at: CGPoint(x: 12, y: 34), anchor: .leading)
        ctx.draw(Text(radar.walking ? "Walking · \(radar.steps) steps" : "Standing · \(radar.steps) steps").font(.subheadline)
                    .foregroundColor(radar.walking ? .white : .gray), at: CGPoint(x: 12, y: 52), anchor: .leading)
    }
}
