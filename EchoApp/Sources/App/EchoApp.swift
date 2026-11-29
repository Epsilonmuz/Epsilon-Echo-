import SwiftUI
import AppIntents

@main
struct EchoApp: App {
    var body: some Scene {
        WindowGroup { ContentView() }
    }
}

// MARK: - Siri / Shortcuts / Action button: "Start Echo", "Stop Echo", "Alive scan"

struct StartEchoIntent: AppIntent {
    static var title: LocalizedStringResource = "Start Echo"
    static var description = IntentDescription("Starts the Echo sonar.")
    static var openAppWhenRun = true
    @MainActor func perform() async throws -> some IntentResult {
        EchoController.shared.start()
        return .result()
    }
}

struct StopEchoIntent: AppIntent {
    static var title: LocalizedStringResource = "Stop Echo"
    @MainActor func perform() async throws -> some IntentResult {
        EchoController.shared.stop()
        return .result()
    }
}

struct AliveScanIntent: AppIntent {
    static var title: LocalizedStringResource = "Echo alive scan"
    static var description = IntentDescription("Starts Echo and listens for breathing in front of the phone.")
    static var openAppWhenRun = true
    @MainActor func perform() async throws -> some IntentResult {
        EchoController.shared.start()
        EchoController.shared.aliveMode = true
        return .result()
    }
}

struct EchoShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: StartEchoIntent(), phrases: ["Start \(.applicationName)"],
                    shortTitle: "Start Echo", systemImageName: "dot.radiowaves.right")
        AppShortcut(intent: AliveScanIntent(), phrases: ["\(.applicationName) alive scan", "Is someone there \(.applicationName)"],
                    shortTitle: "Alive scan", systemImageName: "lungs.fill")
        AppShortcut(intent: StopEchoIntent(), phrases: ["Stop \(.applicationName)"],
                    shortTitle: "Stop Echo", systemImageName: "stop.circle")
    }
}
