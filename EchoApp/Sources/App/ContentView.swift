import SwiftUI

/// Big, high-contrast, VoiceOver-first UI. Everything important is also spoken and felt, so the screen
/// is optional — it exists for low-vision users, sighted helpers, and debugging.
struct ContentView: View {
    @ObservedObject var echo = EchoController.shared
    @State private var showSettings = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    startButton
                    statusCard
                    radarCard
                    aliveCard
                    actionRow
                    if echo.cameraAssist || !echo.cameraInfo.isEmpty { cameraCard }
                    EchoProfileView(magnitudes: echo.magnitudes, rangePerBin: echo.rangePerBin,
                                    nearest: echo.nearest)
                        .frame(height: 120)
                        .accessibilityHidden(true)
                    if echo.logging && echo.running { tagRow }
                    if let w = echo.warning { warningCard(w) }
                    Text(echo.debugText).font(.caption2.monospaced()).foregroundStyle(.secondary)
                        .accessibilityHidden(true)
                }
                .padding()
            }
            .background(Color.black.ignoresSafeArea())
            .navigationTitle("Echo")
            .toolbar { Button { showSettings = true } label: { Image(systemName: "gearshape") }
                .accessibilityLabel("Settings") }
            .sheet(isPresented: $showSettings) { SettingsView() }
            .sheet(isPresented: Binding(get: { !echo.acceptedSafety }, set: { _ in })) { SafetyView() }
        }
        .preferredColorScheme(.dark)
        .tint(Color(red: 0.35, green: 0.85, blue: 1.0))
    }

    private var startButton: some View {
        Button(action: echo.toggle) {
            Text(echo.running ? "Stop Echo" : "Start Echo")
                .font(.system(size: 34, weight: .bold, design: .rounded))
                .frame(maxWidth: .infinity, minHeight: 110)
        }
        .buttonStyle(.borderedProminent)
        .tint(echo.running ? .red : Color(red: 0.2, green: 0.75, blue: 1.0))
        .accessibilityHint(echo.running ? "Stops the sonar" : "Starts sonar. Hold the phone at chest height, speaker facing forward.")
        .accessibilityAction(.magicTap) { echo.toggle() }
    }

    private var statusCard: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(echo.nearest.map { EchoFormat.distance($0) } ?? (echo.running ? "Nothing clear in range" : "—"))
                .font(.system(size: 44, weight: .heavy, design: .rounded))
                .foregroundStyle(.white)
            Text(echo.qualityText).font(.title3).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding().background(RoundedRectangle(cornerRadius: 18).fill(Color.white.opacity(0.08)))
        .accessibilityElement(children: .combine)
        .accessibilityLabel(echo.nearest.map { "Nearest obstacle \(EchoFormat.distance($0))" } ?? "No obstacle in range")
    }

    private var radarCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            RadarView(radar: echo.radar, nearest: echo.nearest, aliveBpm: nil, heartBpm: echo.heartRate, listening: echo.running)
                .frame(height: 340)
            Toggle(isOn: $echo.voiceGuide) { Label("Voice guidance", systemImage: "speaker.wave.3.fill").font(.headline) }
            if !echo.lastSpoken.isEmpty {
                Text("“\(echo.lastSpoken)”").font(.callout).foregroundStyle(.secondary).accessibilityHidden(true)
            }
        }
        .padding().background(RoundedRectangle(cornerRadius: 18).fill(Color.white.opacity(0.06)))
    }

    private var aliveCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Toggle(isOn: $echo.aliveMode) {
                Label("Alive scan", systemImage: "lungs.fill").font(.title2.bold())
            }
            .disabled(!echo.running)
            Text(echo.aliveText).font(.title3.weight(.semibold))
                .foregroundStyle(echo.aliveText.contains("likely") ? Color.green : .white)
            if !echo.aliveDetail.isEmpty { Text(echo.aliveDetail).font(.callout).foregroundStyle(.secondary) }
            if let hr = echo.heartRate {
                Label("Heartbeat-like rhythm ~\(hr)/min · research, not medical", systemImage: "heart.fill")
                    .font(.callout.weight(.semibold)).foregroundStyle(Color(red: 1, green: 0.48, blue: 0.54))
            }
            Text("Hold still, point at the spot, wait ~15 s. Works to about 1.5 m. Cannot sense through glass or doors.")
                .font(.footnote).foregroundStyle(.secondary)
        }
        .padding().background(RoundedRectangle(cornerRadius: 18).fill(Color.white.opacity(0.08)))
        .accessibilityElement(children: .contain)
    }

    private var actionRow: some View {
        HStack(spacing: 12) {
            bigButton("Speak status", "speaker.wave.2.fill", echo.speakStatus)
            bigButton("Describe around me", "dot.radiowaves.left.and.right", echo.describeSurroundings)
        }
        .disabled(!echo.running)
    }

    private var cameraCard: some View {
        VStack(alignment: .leading, spacing: 6) {
            Toggle(isOn: $echo.cameraAssist) {
                Label(VisionDepthService.hasLiDAR ? "Camera + LiDAR assist" : "Camera assist",
                      systemImage: "camera.viewfinder").font(.title3.bold())
            }
            if !echo.cameraInfo.isEmpty { Text(echo.cameraInfo).font(.callout) }
        }
        .padding().background(RoundedRectangle(cornerRadius: 18).fill(Color.white.opacity(0.08)))
    }

    private var tagRow: some View {
        VStack(alignment: .leading) {
            Text("Tag what's really there (for testing)").font(.headline)
            HStack {
                ForEach(["person", "pet", "object", "nothing"], id: \.self) { t in
                    Button(t.capitalized) { echo.tag(t) }.buttonStyle(.bordered)
                }
            }
        }
    }

    private func warningCard(_ w: String) -> some View {
        Text(w).font(.callout).padding().frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 14).fill(Color.orange.opacity(0.25)))
    }

    private func bigButton(_ title: String, _ icon: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 6) { Image(systemName: icon).font(.title); Text(title).font(.headline) }
                .frame(maxWidth: .infinity, minHeight: 80)
        }
        .buttonStyle(.bordered)
    }
}

/// Echo strength vs distance — a "sonar trace" for sighted helpers and debugging.
struct EchoProfileView: View {
    let magnitudes: [Float]
    let rangePerBin: Double
    let nearest: Double?

    var body: some View {
        Canvas { ctx, size in
            let maxBin = min(magnitudes.count - 1, Int(3.0 / rangePerBin))
            guard maxBin > 8 else { return }
            let peak = max(1e-9, magnitudes[6...maxBin].max() ?? 1)
            var path = Path()
            for b in 0...maxBin {
                let x = CGFloat(b) / CGFloat(maxBin) * size.width
                let v = CGFloat(min(1, sqrt(magnitudes[b] / peak)))
                let y = size.height * (1 - v)
                if b == 0 { path.move(to: CGPoint(x: x, y: y)) } else { path.addLine(to: CGPoint(x: x, y: y)) }
            }
            ctx.stroke(path, with: .color(Color(red: 0.35, green: 0.85, blue: 1.0)), lineWidth: 2)
            if let n = nearest {
                let x = CGFloat(n / (Double(maxBin) * rangePerBin)) * size.width
                ctx.fill(Path(CGRect(x: x - 1.5, y: 0, width: 3, height: size.height)), with: .color(.orange))
            }
            let ticks: [(Double, String)] = EchoFormat.useImperial
                ? [(0.9144, "3 ft"), (1.8288, "6 ft"), (2.7432, "9 ft")] : [(1, "1 m"), (2, "2 m"), (3, "3 m")]
            for (m, label) in ticks {
                let x = CGFloat(m / (Double(maxBin) * rangePerBin)) * size.width
                ctx.draw(Text(label).font(.caption2).foregroundColor(.gray), at: .init(x: x, y: size.height - 6))
            }
        }
        .background(RoundedRectangle(cornerRadius: 14).fill(Color.white.opacity(0.05)))
    }
}

struct SettingsView: View {
    @ObservedObject var echo = EchoController.shared
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section("Units") {
                    Picker("Distances", selection: $echo.units) {
                        ForEach(EchoUnits.allCases) { Text($0.label).tag($0.rawValue) }
                    }
                }
                Section("Feedback") {
                    Toggle("Voice guidance (directions, warnings, turning)", isOn: $echo.voiceGuide)
                    Toggle("Tone cues (pitch and pulse = distance)", isOn: $echo.toneCues)
                    Toggle("Haptics", isOn: $echo.hapticsOn)
                    Toggle("Speech", isOn: $echo.speechOn)
                }
                Section {
                    Toggle("Pet-friendly (quieter ultrasound)", isOn: $echo.petFriendly)
                    Toggle("Narrow band (older phones)", isOn: $echo.lowBandTop)
                } header: { Text("Sonar") } footer: {
                    Text("Dogs, cats and some children can hear 18–22 kHz. Pet-friendly mode lowers the level (shorter range). Narrow band applies on next start.")
                }
                Section {
                    Toggle(VisionDepthService.hasLiDAR ? "Camera + LiDAR assist" : "Camera assist", isOn: $echo.cameraAssist)
                        .disabled(!echo.running || !VisionDepthService.isSupported)
                } header: { Text("Camera") } footer: {
                    Text(VisionDepthService.hasLiDAR
                         ? "LiDAR adds step-down/drop-off warnings and a glass check. Uses more battery."
                         : "Finds people in camera view. This iPhone has no LiDAR, so no drop-off warnings.")
                }
                Section {
                    Toggle("Record sessions", isOn: $echo.logging)
                } header: { Text("Testing") } footer: {
                    Text("Saves raw microphone, motion and your tags to Files › On My iPhone › Echo › Sessions, for tuning on the Mac. Applies on next start.")
                }
                Section("Safety") {
                    Text("Echo is an awareness aid. Always use your cane or guide dog. Echo cannot reliably detect drop-offs, stairs, curbs, traffic, or anything behind glass. Silence never means the way is clear.")
                        .font(.callout)
                }
            }
            .navigationTitle("Settings")
            .toolbar { Button("Done") { dismiss() } }
        }
    }
}

struct SafetyView: View {
    @ObservedObject var echo = EchoController.shared
    var body: some View {
        VStack(spacing: 24) {
            Text("Before you start").font(.largeTitle.bold())
            Text("Echo uses sound you can't hear to sense what's around you, like a bat.\n\nIt is an extra aid — keep using your cane or guide dog. It cannot reliably detect stairs, curbs, drop-offs, traffic, or people behind glass. Silence does not mean the way is clear.\n\nHold the phone at chest height with the bottom speaker uncovered.")
                .font(.title3)
            Button("I understand") { echo.acceptedSafety = true }
                .font(.title2.bold()).frame(maxWidth: .infinity, minHeight: 70)
                .buttonStyle(.borderedProminent)
        }
        .padding(28)
        .interactiveDismissDisabled()
    }
}
