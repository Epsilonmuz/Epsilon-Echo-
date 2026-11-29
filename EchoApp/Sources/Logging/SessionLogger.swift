import Foundation
import UIKit

/// Records everything needed to replay a session bit-exactly on the Mac (EchoCore replay tool):
///   mic.wav (float32 mono, raw), meta.json (chirp config, device), motion.csv, events.csv (tester tags).
/// Sessions appear in the Files app under On My iPhone › Echo › Sessions.
final class SessionLogger {
    private(set) var folder: URL?
    private var mic: FileHandle?, motion: FileHandle?, events: FileHandle?
    private var samples: UInt32 = 0
    private let q = DispatchQueue(label: "echo.logger")
    private var t0 = Date()

    var isLogging: Bool { folder != nil }

    func start(sampleRate: Double, config: [String: Any]) {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let stamp = ISO8601DateFormatter().string(from: Date()).replacingOccurrences(of: ":", with: "-")
        let dir = docs.appendingPathComponent("Sessions/\(stamp)", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        folder = dir; samples = 0; t0 = Date()

        var meta = config
        meta["device"] = UIDevice.current.model
        meta["system"] = UIDevice.current.systemVersion
        meta["started"] = stamp
        if let data = try? JSONSerialization.data(withJSONObject: meta, options: [.prettyPrinted, .sortedKeys]) {
            try? data.write(to: dir.appendingPathComponent("meta.json"))
        }
        FileManager.default.createFile(atPath: dir.appendingPathComponent("mic.wav").path,
                                       contents: Self.wavHeader(sampleRate: UInt32(sampleRate), samples: 0))
        mic = try? FileHandle(forWritingTo: dir.appendingPathComponent("mic.wav")); mic?.seekToEndOfFile()
        FileManager.default.createFile(atPath: dir.appendingPathComponent("motion.csv").path,
                                       contents: "t,rotRate,userAccel,heading,pitch\n".data(using: .utf8))
        motion = try? FileHandle(forWritingTo: dir.appendingPathComponent("motion.csv")); motion?.seekToEndOfFile()
        FileManager.default.createFile(atPath: dir.appendingPathComponent("events.csv").path,
                                       contents: "t,event\n".data(using: .utf8))
        events = try? FileHandle(forWritingTo: dir.appendingPathComponent("events.csv")); events?.seekToEndOfFile()
        self.sampleRate = UInt32(sampleRate)
    }
    private var sampleRate: UInt32 = 48_000

    func writeMic(_ p: UnsafePointer<Float>, _ n: Int) {
        guard mic != nil else { return }
        let data = Data(bytes: p, count: n * MemoryLayout<Float>.size)
        q.async { self.mic?.write(data); self.samples &+= UInt32(n) }
    }

    func writeMotion(rot: Double, acc: Double, heading: Double, pitch: Double) {
        guard motion != nil else { return }
        let line = String(format: "%.3f,%.4f,%.4f,%.4f,%.4f\n", Date().timeIntervalSince(t0), rot, acc, heading, pitch)
        q.async { self.motion?.write(line.data(using: .utf8)!) }
    }

    func tag(_ event: String) {
        guard events != nil else { return }
        let line = String(format: "%.3f,%@\n", Date().timeIntervalSince(t0), event)
        q.async { self.events?.write(line.data(using: .utf8)!) }
    }

    func stop() {
        q.sync {
            if let mic {   // patch WAV sizes
                mic.seek(toFileOffset: 0)
                mic.write(Self.wavHeader(sampleRate: sampleRate, samples: samples))
                try? mic.close()
            }
            try? motion?.close(); try? events?.close()
            mic = nil; motion = nil; events = nil; folder = nil
        }
    }

    static func wavHeader(sampleRate: UInt32, samples: UInt32) -> Data {
        var d = Data()
        func u32(_ v: UInt32) { var x = v.littleEndian; d.append(Data(bytes: &x, count: 4)) }
        func u16(_ v: UInt16) { var x = v.littleEndian; d.append(Data(bytes: &x, count: 2)) }
        let dataBytes = samples * 4
        d.append("RIFF".data(using: .ascii)!); u32(36 + dataBytes); d.append("WAVE".data(using: .ascii)!)
        d.append("fmt ".data(using: .ascii)!); u32(16); u16(3) /* IEEE float */; u16(1)
        u32(sampleRate); u32(sampleRate * 4); u16(4); u16(32)
        d.append("data".data(using: .ascii)!); u32(dataBytes)
        return d
    }
}
