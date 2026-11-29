# Echo — Software Engineering Brief
*Role: Software Engineer · 2026-11-29 · Target: Edison (solo dev, 2019 Intel MBP, free sideloading)*

## 1. Stack decision: hybrid (C++ DSP core + Swift app)

| | Swift-native | JUCE iOS (Projucer) | **Hybrid (recommended)** |
|---|---|---|---|
| Audio I/O | AVAudioEngine / RemoteIO, full AVAudioSession control | JUCE AudioDeviceManager wraps RemoteIO; less control over session modes and interruptions | Swift AVAudioEngine, with the C++ core called from the render/tap callback |
| DSP | vDSP is fast but awkward to unit-test off-device | Edison's strongest skill | **C++ core** (vDSP on Apple, pffft fallback); same code builds on the Mac |
| ARKit / LiDAR | First-class | No ARKit wrapper; the JUCE forum ARKit thread has no answers ([JUCE forum](https://forum.juce.com/t/juce-for-arkit/52223)). You would write Obj-C++ glue for every frame | Swift ARKit, feeding depth points to the core |
| PHASE / CoreHaptics / VoiceOver | Native; SwiftUI accessibility is the best on the platform | All bridged; JUCE accessibility is weaker than SwiftUI | Native Swift |
| Offline analysis on Mac | Needs a separate tool | Natural | **A Projucer desktop app ("EchoLab") links the same core** |

**Why hybrid:** about 80% of Echo is Apple-only APIs (ARKit, PHASE, CoreHaptics, CoreMotion, VoiceOver). JUCE on iOS would mean bridging all of them. The real IP is the DSP, and it should be plain C++17 with no JUCE dependency so it builds in Xcode (iOS), Projucer/JUCE (Mac lab app) and a unit-test target. Following Edison's usual workflow, **EchoLab ships as a `.jucer` he can open directly**. The iOS app is a normal Xcode project; I suggest generating it with XcodeGen so the project file stays easy to diff.

## 2. Toolchain on a 2019 Intel MacBook Pro (verified)

- macOS Tahoe 26 is the last macOS for Intel. It supports the 2019 16-inch MBP (the 64 GB RAM config implies the 16-inch), but not every 2019 model, so confirm in About This Mac. Apple promises about 3 years of security updates ([9to5Mac](https://9to5mac.com/2025/06/09/apple-will-end-support-for-intel-macs/)).
- **Xcode 27 runs only on Apple silicon.** From the release notes: "Xcode 27 will only install and run on Apple silicon Macs" ([Apple forums](https://developer.apple.com/forums/thread/829619)). Xcode 27.x needs macOS Tahoe 26.6+ ([Apple: Xcode versions](https://developer.apple.com/support/xcode)).
- **The newest Xcode for Edison is therefore Xcode 26.6** (needs Tahoe 26.2+, ships the iOS 26.5 SDK) ([Apple](https://developer.apple.com/support/xcode)).
- **App Store today:** since 2026-04-28, uploads must use Xcode 26+ with the iOS 26 SDK ([Apple upcoming requirements](https://developer.apple.com/news/upcoming-requirements/)). So **Xcode 26.6 is still App-Store-legal right now.** Reporting expects an iOS 27 SDK requirement from about April 2027; Apple has not posted it yet ([Blake Crosley](https://blakecrosley.com/blog/xcode-27-release)).
- **Implications:**
  1. An app built with the iOS 26.5 SDK runs on iOS 27 phones, so sideloaded IPAs are fine.
  2. iOS 27-only APIs are not available.
  3. Live on-device debugging from Xcode 26.6 to an iOS 27 phone may be flaky (device-support mismatch). Test this early; the fallback is IPA + SideStore + file logs (§6).
  4. The Intel Mac has a hard end date of about spring 2027 for App Store submission.
- **Workarounds:**
  - **GitHub Actions:** `runs-on: xcode-27` (macOS 27, arm64 only) ([GitHub changelog](https://github.blog/changelog/2026-10-15-xcode-27-runner-image-generally-available)). Build an unsigned `.ipa` as an artifact, then sign it with SideStore. Check minute pricing for private repos.
  - **Cloud Mac rental** for occasional Xcode 27 debugging.
  - **Long-term:** a used M1/M2 Mac mini before the April 2027 SDK cutoff.

## 3. Free provisioning / SideStore limits

- Apps expire after 7 days. SideStore refreshes them in the background ([SideStore](https://github.com/SideStore/SideStore)).
- **3 active sideloaded apps** per free account on iOS 10+, and **10 App IDs per 7 days** ([Sideloadly FAQ](https://sideloadly.io/faq)). SideStore commonly takes one slot itself (not verified here). Don't burn App IDs by changing the bundle ID; keep one fixed `com.epsilon.echo`.
- **Entitlements:** background modes (`UIBackgroundModes: audio`), microphone, camera/ARKit, CoreMotion and CoreHaptics are Info.plist or permission items, not paid-only capabilities, so they should work with free signing. Push, iCloud and similar paid capabilities are out; Echo does not need them. Verify the background-audio behaviour on device in Phase 1.
- **Beta testers** (blind users) can't use TestFlight without a paid account. Plan the $99/yr account before field testing (Phase 4).

## 4. Background / in-pocket operation

- **Technically yes, while the session runs:** an app that starts recording in the foreground can keep recording in the background, with the orange mic indicator showing. This is per Apple DTS in [this forum thread](https://developer.apple.com/forums/thread/776949). Echo also plays audio (the chirps), which is the intended use of the `audio` background mode. Apple's App Review stance on mic-in-background still needs to be confirmed before launch (same thread).
- **Required:**
  - Use `.playAndRecord` with mode `.measurement`, which turns off AGC and voice processing that would damage the echoes, plus `.defaultToSpeaker`.
  - Start from the foreground.
  - Handle `interruptionNotification` (calls, Siri), `routeChangeNotification` and media-services reset, and restart the engine on each.
  - One developer reports recording stopping about 30 s after backgrounding (same thread), so add a watchdog that re-activates the session.
- **Physics and route risks (flag to the DSP/UX roles):**
  - Fabric strongly attenuates 18–22 kHz, so "in pocket" sonar is unlikely to work. Design for chest-mount or hand-held use.
  - **Connecting AirPods moves audio output off the built-in speaker.** Chirp output and spatial-cue output then compete for the same route. This needs a Phase 1 experiment: speaker-only plus haptics, versus a wired or multi-route setup.
  - ARKit/LiDAR does not run in the background or with the screen locked. LiDAR is foreground-only.
- **Battery:** a continuous chirp/record loop with FFTs should be modest. ARKit plus LiDAR is heavy. Make LiDAR an opt-in "scan mode" and measure mAh per hour in Phase 1 and Phase 4.

## 5. Project structure

```
Echo/
  EchoCore/            C++17, no JUCE: ChirpGen, Dechirp/MatchedFilter (FFT),
                       RangeTracker (CFAR + Kalman), AliveDetector (slow-time phase,
                       0.1–0.5 Hz breath / 0.8–2 Hz heart), MotionGate, Calibration
  EchoCore/tests/      Catch2 + synthetic echo simulator (delays, noise, micro-motion)
  EchoBridge/          Obj-C++ (.mm) thin wrapper -> Swift
  EchoApp/ (Swift)     Audio/ (AVAudioEngine, session mgr)  Sensors/ (CoreMotion, ARKit)
                       Fusion/  Feedback/ (PHASE or AVAudioEnvironmentNode, CoreHaptics)
                       UI/ (SwiftUI, VoiceOver-first)  Logging/
  EchoLab/EchoLab.jucer  JUCE desktop app: load session logs, replay through EchoCore,
                       range-time / Doppler plots, parameter tweak
  .github/workflows/   core tests (macos), ipa build (xcode-27)
```

Real-time rule: the audio callback only copies buffers into a lock-free FIFO. EchoCore processing runs on a dedicated thread.

## 6. Milestones

1. **Chirp + record + range readout (3–4 wk):** FMCW 18–22 kHz, 10–20 ms chirps, 48 kHz. Speaker-to-mic direct-path calibration and latency compensation. Range readout shown as large text and spoken. Exit: within ±10 cm against a wall at 0.3–3 m; logging working; background and AirPods route tests done.
2. **Alive detector (4 wk):** phase tracking on range bins, CoreMotion gating (only valid while the phone is still), breathing detection on a seated volunteer at 0.5–1.5 m. Exit: ROC curve from logged sessions; false-alarm rate on fans and curtains.
3. **Spatial audio, haptics UX and VoiceOver (3 wk):** distance mapped to pitch/rate earcons via PHASE, CoreHaptics intensity patterns, "alive" cue, full VoiceOver labels, rotor actions. Exit: blind-tester task run-through (paid account and TestFlight around here).
4. **LiDAR fusion + field testing (4+ wk):** ARKit `sceneDepth` on Pro models, fusing LiDAR geometry with sonar for glass and soft obstacles. Exit: logged indoor and outdoor routes, battery numbers, failure catalogue.

## 7. Testing and logging

- **Per session:**
  - Raw mic stream as float32 CAF/WAV at 48 kHz.
  - Exact TX chirp reference plus parameters JSON.
  - Per-buffer host timestamps.
  - CoreMotion at 100 Hz as CSV.
  - Detector outputs.
  - Optional ARKit depth snapshots.
- **Getting files off the phone:** enable `UIFileSharingEnabled` + `LSSupportsOpeningDocumentsInPlace` so sessions appear in Files, or use the share sheet / AirDrop to the Mac.
- **On the Mac:** EchoLab replays the files bit-exactly through the same EchoCore, and Python/NumPy is there for ad-hoc work. Every field bug becomes a regression test file.
- **On-device:** a "tag" button (VoiceOver-accessible) lets a tester mark ground truth, such as "wall 1 m" or "person", during a recording.
