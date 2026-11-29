import ARKit
import Vision

/// Optional "Camera assist" layer (foreground only, uses more battery):
///  • LiDAR (Pro iPhones): metric depth ahead + a floor drop-off check (stairs/curbs — sonar's blind spot)
///  • Vision on every iPhone: finds people in the camera view (a second opinion for "person likely")
///  • Glass rule: sonar hears a surface that LiDAR sees straight through → "possible glass"
final class VisionDepthService: NSObject, ARSessionDelegate {
    struct Reading {
        var lidarAhead: Double?        // metres, centre of view
        var dropOffAhead = false       // floor disappears in the lower part of the view
        var peopleInView = 0
        var nearestPersonDistance: Double?
        var timestamp = Date()
    }

    static var hasLiDAR: Bool { ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth) }
    static var isSupported: Bool { ARWorldTrackingConfiguration.isSupported }

    var onReading: ((Reading) -> Void)?
    private let session = ARSession()
    private let visionQueue = DispatchQueue(label: "echo.vision")
    private var lastDepthCheck = Date.distantPast, lastVision = Date.distantPast
    private var visionBusy = false
    private var reading = Reading()
    private(set) var running = false

    func start() {
        guard Self.isSupported else { return }
        let cfg = ARWorldTrackingConfiguration()
        if Self.hasLiDAR { cfg.frameSemantics.insert(.sceneDepth) }   // raw depth, NOT smoothed
        session.delegate = self
        session.delegateQueue = visionQueue
        session.run(cfg, options: [.resetTracking, .removeExistingAnchors])
        running = true
    }

    func stop() { session.pause(); running = false }

    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        let now = Date()
        if let depth = frame.sceneDepth, now.timeIntervalSince(lastDepthCheck) > 0.2 {   // 5 Hz
            lastDepthCheck = now
            analyseDepth(depth.depthMap, confidence: depth.confidenceMap)
        }
        if !visionBusy && now.timeIntervalSince(lastVision) > 0.5 {                       // 2 Hz
            lastVision = now; visionBusy = true
            detectPeople(in: frame.capturedImage, depth: frame.sceneDepth?.depthMap)
        }
    }

    // MARK: LiDAR
    private func analyseDepth(_ map: CVPixelBuffer, confidence: CVPixelBuffer?) {
        CVPixelBufferLockBaseAddress(map, .readOnly); defer { CVPixelBufferUnlockBaseAddress(map, .readOnly) }
        let w = CVPixelBufferGetWidth(map), h = CVPixelBufferGetHeight(map)
        guard let base = CVPixelBufferGetBaseAddress(map) else { return }
        let rowBytes = CVPixelBufferGetBytesPerRow(map)
        func depth(_ x: Int, _ y: Int) -> Float {
            base.advanced(by: y * rowBytes).assumingMemoryBound(to: Float32.self)[x]
        }
        // Depth map is in sensor (landscape) orientation; for a portrait phone the "ahead" centre is the
        // centre of the map and "down toward the floor" is toward +x. Median of a small centre patch:
        var centre: [Float] = []
        for y in (h / 2 - 6)...(h / 2 + 6) { for x in (w / 2 - 6)...(w / 2 + 6) {
            let d = depth(x, y); if d.isFinite && d > 0.1 { centre.append(d) } } }
        centre.sort()
        reading.lidarAhead = centre.isEmpty ? nil : Double(centre[centre.count / 2])

        // Drop-off: walking down the floor band (toward the feet) depth should shrink smoothly. A sudden
        // jump to *farther* depth means the floor ends (stair down, curb, platform edge).
        var prev: Float = 0, jump = false
        for x in stride(from: w / 2, to: w - 4, by: 8) {
            var col: [Float] = []
            for y in (h / 2 - 10)...(h / 2 + 10) { let d = depth(x, y); if d.isFinite && d > 0.1 { col.append(d) } }
            guard !col.isEmpty else { continue }
            col.sort(); let d = col[col.count / 2]
            if prev > 0 && d > prev + 0.35 { jump = true }
            prev = d
        }
        reading.dropOffAhead = jump
        reading.timestamp = Date()
        onReading?(reading)
    }

    // MARK: Vision
    private func detectPeople(in pixels: CVPixelBuffer, depth: CVPixelBuffer?) {
        let req = VNDetectHumanRectanglesRequest()
        req.upperBodyOnly = false
        let handler = VNImageRequestHandler(cvPixelBuffer: pixels, orientation: .right)
        try? handler.perform([req])
        let people = (req.results ?? []).filter { $0.confidence > 0.5 }
        reading.peopleInView = people.count
        reading.nearestPersonDistance = nil
        if let depth, let first = people.first {
            CVPixelBufferLockBaseAddress(depth, .readOnly)
            if let base = CVPixelBufferGetBaseAddress(depth) {
                let w = CVPixelBufferGetWidth(depth), h = CVPixelBufferGetHeight(depth)
                // Vision box is normalized in the .right-oriented image; map its centre back to sensor coords.
                let c = CGPoint(x: first.boundingBox.midX, y: first.boundingBox.midY)
                let sx = Int((1 - c.y) * CGFloat(w - 1)), sy = Int((1 - c.x) * CGFloat(h - 1))
                let row = base.advanced(by: sy * CVPixelBufferGetBytesPerRow(depth)).assumingMemoryBound(to: Float32.self)
                let d = row[min(max(sx, 0), w - 1)]
                if d.isFinite && d > 0.1 { reading.nearestPersonDistance = Double(d) }
            }
            CVPixelBufferUnlockBaseAddress(depth, .readOnly)
        }
        reading.timestamp = Date()
        visionBusy = false
        onReading?(reading)
    }
}
