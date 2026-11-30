# Echo — sonar for your iPhone
*Epsilon Sounds · v0.1 prototype*

Echo turns an iPhone into a bat. The speaker sends out chirps you can't hear (18–22 kHz), the
microphones listen to the echoes, and Echo tells a blind or low-vision user, through sound, vibration
and speech:

- **What's around and how far** — walls, doors, people and furniture out to about 3 m, updated about
  23 times a second.
- **Whether it's alive** — hold still for about 15 s and Echo listens for the rhythm of **breathing**.
  It then says *"Person likely, 1 metre"* or *"Small animal or child likely"*. It doesn't confuse that
  with a pillow, a fan or a curtain.

> ⚠️ **Echo is an awareness aid, not a mobility device.** Always use a cane or guide dog. Echo can't
> reliably detect drop-offs, stairs, curbs or traffic. It can't sense anything behind glass, doors or
> walls. **Silence never means the way is clear.**

## Phone technology used

| iPhone part | What Echo does with it |
|---|---|
| **Bottom speaker** | Sends the FMCW ultrasonic chirps: 18–22 kHz, 42.7 ms long, faded in and out so they don't click. |
| **Top/front mic** (raw, `.measurement` mode) | Captures the echoes with iOS echo-cancel and auto-gain turned off. |
| **EchoCore (C++ DSP)** | Dechirps each echo into a range profile (4.3 cm per bin) and cancels speaker-to-mic leakage. Navigation finds the nearest obstacle. Alive mode measures breathing from echo phase: 1 mm of motion is about 0.7 radians. |
| **CoreMotion, 100 Hz** | Checks the phone is still enough for breathing detection, and records the compass heading for the sweep map ("Describe around me"). |
| **Taptic Engine** (CoreHaptics) | Parking-sensor taps (faster when closer), a double-knock that means "alive", and a long buzz for warnings. |
| **Audio cues** | Distance tones: pitch and pulse rate rise as an obstacle gets closer. Echo uses a low warble when it can't hear echoes well and never goes silent in that case. |
| **Speech + VoiceOver** | Spoken updates, VoiceOver announcements, and Magic Tap to start and stop. |
| **LiDAR** (Pro models) | Depth straight ahead, warnings for a step down or drop-off, and a **glass check**: sonar hears a surface that LiDAR sees straight through. |
| **Camera + Vision** (any iPhone) | Spots people in view and gives their distance when LiDAR is present. |
| **Siri / Shortcuts / Action button** | "Start Echo", "Echo alive scan", "Stop Echo". |
| **Thermal monitor** | Turns camera assist off when the phone gets hot; the sonar keeps running. |
| **Files app** | Saves recorded sessions (raw mic audio, motion and your tags) for tuning on a computer. |

## 🧪 Echo Lab (permanent test website)

**https://epsilonmuz.github.io/Epsilon-Echo-/** runs the same engine, compiled to WebAssembly:
- **Virtual room:** put a breathing person, child/dog, pillow, fan or curtain at any distance and watch
  Echo decide.
- **Test suite:** the regression checks, plus a false-alarm explorer.
- **Live sonar:** a real sonar test with your laptop's or phone's speaker and mic.
- **Replay:** drop in a `mic.wav` recorded by the app.

The site rebuilds automatically on every push.

## Install on your iPhone

**Download page (always the newest build, built and tested on GitHub's Mac servers):**
https://github.com/Epsilonmuz/Epsilon-Echo-/releases/tag/latest

**With Xcode (recommended):** download **Echo-Xcode.zip**, unzip, double-click `Echo.xcodeproj`, set
Signing & Capabilities → Team to your Apple ID, plug in your iPhone and press **Run**. Step by step:
[docs/OPEN-IN-XCODE.txt](docs/OPEN-IN-XCODE.txt). Xcode 16 or 26.x runs on an Intel Mac.

**Without Xcode:** download **Echo.ipa** and install it with [iloader](https://iloader.app) (plug in
the iPhone → Import IPA) or SideStore. An `.ipa` can't be installed by double-clicking it on a Mac.

The first time you open Echo, allow **Microphone**, **Motion** and (only if you turn on camera assist)
**Camera**.

## First test: "is it you or a pillow?"

1. Turn on **Settings → Record sessions**, then **Start Echo**. Hold the phone still at chest height
   with the bottom speaker uncovered.
2. Turn on **Alive scan**. Have someone sit about 1 m in front of the phone. Wait 20 s and tap
   **Tag → Person**.
3. Repeat with a pillow (**Tag → Object**), then a running fan, then an empty space.
4. In the Files app, share the `Sessions/<time>` folder to your Mac, then replay it:

```bash
cmake -S EchoCore -B EchoCore/build && cmake --build EchoCore/build
./EchoCore/build/echo_replay path/to/mic.wav --alive --still
```

That one test answers the biggest unknown: whether your iPhone's speaker and mic carry 18–22 kHz
cleanly enough. If echoes look weak, turn on **Settings → Narrow band** (18–20.5 kHz).

## Repository layout

```
EchoCore/            C++17 header-only sonar engine (no JUCE, no Apple deps)
  include/echo/      Config · FFT · Chirp · RangeProcessor · AliveDetector · EchoEngine
  tests/             Simulated-room tests (person, child/dog, pillow, fan, curtain, moving phone)
  tools/echo_replay  Replays recorded phone sessions through the same engine
EchoApp/Sources/     Swift iPhone app (+ Obj-C++ bridge to EchoCore)
project.yml          XcodeGen spec (CI generates Echo.xcodeproj)
docs/BUILD_PLAN.md   The full plan, merged from the six specialist briefs in docs/team/
```

## Status (v0.1)

- ✅ EchoCore passes all simulated-room tests:
  - finds a breathing person at 1 m (14/min, located at 1.03 m)
  - finds a child/dog at 0.8 m
  - rejects a pillow, a rigid fan and a swaying curtain
  - asks you to hold still when the phone moves
- ✅ Heartbeat (research): 96% of reports within ±5/min in simulation (harmonic-sum method), gated in CI
- ✅ Replay tool verified: a recorded session gives the same results offline.
- ⏳ **Not yet run on a real iPhone.** The thresholds come from physics and simulation, and real
  recordings will retune them.
- 🔜 Later:
  - motion compensation using static reflectors
  - direction from comparing the two mics
  - a Core ML model trained on tagged sessions
  - a desktop EchoLab (JUCE / Projucer) with a live echo display
  - user testing with blind testers (see `docs/team/blind_specialist.md`)

## Science

- **Breathing by phone sonar:** UW ApneaApp (Nandakumar et al., 2015).
- **Breathing in infants:** BreathJunior (2019).
- **Heart rhythm by smart speaker:** Communications Biology (2021). Echo treats heartbeat as research
  only and keeps it off by default.
- More sources are in `docs/BUILD_PLAN.md`.
