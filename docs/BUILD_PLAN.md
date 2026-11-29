# Echo — Build Plan
*A bat-style sonar aid for blind and low-vision people. It uses the iPhone's speaker and mics to sense obstacles, and it can tell when something nearby is breathing.*

Merged from six team briefs: blind specialist, LiDAR expert, echo/sonar expert, biologist, computer scientist, software engineer. Each full brief is in this folder.

---

## 1. What Echo is (and isn't)

**Echo is:**
- An awareness aid used alongside a cane or guide dog. It sends inaudible chirps (18–22 kHz) and listens for the echoes.
- **Navigation mode (always on).** It reports the distance and direction of walls, doors and obstacles out to about 3.5 m, using spatial tones and haptics, with under 100 ms of lag.
- **Alive mode (on demand).** The user holds the phone still for 10–20 s. Echo then reports "person likely", "small animal likely" or "living thing, unsure" for something 0.4–1.5 m away. It decides this from the movement of breathing.

**Echo isn't:**
- A replacement for a cane or guide dog.
- A detector for drop-offs, stairs or traffic. Without LiDAR it can't sense those.
- A medical or heart-rate device. The app never says "heartbeat" in a health sense.
- Able to sense people behind glass, doors or walls.
- Able to say "no one is there". Silence never means "all clear".

**Why it's new:** Apple Magnifier's People Detection needs a Pro iPhone with LiDAR and a camera pointed forward. Echo works on regular iPhones and in the dark. It is also the only tool that answers "is that a person or a coat?"

---

## 2. The science we're relying on

| Signal | Size | Rate | Can a phone sense it? |
|---|---|---|---|
| Breathing (chest moves) | 1–10 mm | 0.1–0.5 Hz (6–30/min) | **Yes.** UW's ApneaApp (2015) did it at 18–20 kHz out to about 1 m, even through blankets. |
| Heartbeat (skin moves) | 0.01–0.04 mm | 0.7–2 Hz | **Stretch goal only.** The 2021 UW heart study needed a smart speaker with many mics, a range of 30–60 cm and a still subject. |
| Walking | large | 1.7–2 Hz step rate | Drowns out breathing. Detect it as walking instead. |

**How Echo tells alive from not alive:**
- **Alive:** breathing whose rhythm drifts more than 5% and is uneven, with the in-breath shorter than the out-breath (roughly 1:2). Echo waits for 3–5 consistent breaths before saying "alive".
- **Machines (fans, washers):** a near-perfect rhythm with less than 1–2% variation.
- **Curtains and plants:** gusty motion with no steady rhythm.
- **Holding still:** once Echo says "alive", it stays on for about 60 s, so someone holding their breath isn't dropped.

**Species:** only a rough guess, combining echo size, height off the floor and breathing rate. Echo never gives a hard species label.

---

## 3. How it works (signal chain)

1. **Calibrate at launch.** A quick sweep measures this phone's speaker and mic above 18 kHz. On phones that roll off early, Echo uses 18–20.5 kHz instead of 18–22.
2. **Chirp.** A continuous chirp gives about 4.3 cm range resolution.
   - Navigation: 1024-sample chirps (21 ms), reaching about 3.6 m.
   - Alive mode: 512-sample chirps (10.7 ms), reaching 1.5 m or less.
3. **Dechirp and range FFT.** Each chirp becomes a distance profile.
4. **Cancel leakage.** The sound going straight from speaker to mic is 20–40 dB louder than the echoes. Echo removes it using a template measured at startup and ignores anything under 20 cm.
5. **Navigation path.** Detect obstacles in the distance profile without subtracting the background, because walls are the obstacles. Output the nearest objects.
6. **Alive path.**
   1. Subtract the static background.
   2. Track the phase at each distance from 0.4 to 1.5 m. At 20 kHz, one radian of phase is about 1.4 mm of movement.
   3. Bandpass 0.1–0.7 Hz for breathing and 0.8–2.5 Hz for heartbeat, with breathing's harmonics notched out.
   4. Combine the evidence into a score with hysteresis: rhythm strength, rate stability, and agreement between neighbouring distances.
7. **Cancel the user's own motion.** Echo subtracts the phase shift seen on 2–3 strong static echoes such as a wall or the floor, and uses CoreMotion at 100 Hz on top of that. It pauses the score while the phone is moving and says "hold still".
8. **Direction.** Users sweep the phone like a flashlight, and the gyro heading builds a map of distance by direction. Comparing the two mics only gives a rough ±15–30°.
9. **Machine learning, later.** A tiny Core ML model to tell human, animal, fan, curtain and empty apart. It is only trained once real labelled data exists.

**Audio setup:** `.playAndRecord` + `.measurement` + `[.defaultToSpeaker, .mixWithOthers]`. This turns off iOS's echo cancelling and auto-gain, which would otherwise erase the echoes. Output goes through the bottom speaker. Alive mode prefers the top mic.

---

## 4. What the user hears and feels

The user chooses from three layers:
1. **Ambient tone.** Left/right panning gives direction, pulse rate gives distance, and it stays silent when nothing is in range. A separate "poor echo" sound means Echo can't see well, never that the way is clear.
2. **Haptics alone.** A complete mode on its own, with a distinct two-tap pattern meaning "alive".
3. **Speech on request.** For example: "Person likely, about one meter, left, medium confidence."

**Carry and VoiceOver:**
- **Carry:** best on a chest mount or held in the hand. Fabric blocks the chirps, so a pocket doesn't work.
- **Headphones:** open-ear or bone-conduction (e.g. Shokz), never noise-cancelling. Connecting AirPods takes over the audio route, so this needs handling.
- **VoiceOver:** full support, including Magic Tap to start a scan and lowering other audio for announcements. Onboarding is audio-only.

---

## 5. LiDAR (Pro iPhones only — optional layer)

- **Hardware:** iPhone 12 Pro through 17 Pro. Depth is 256×192, best at 0.3–2 m, with roughly 15 Hz real sampling.
- **What it adds:** it finds what sonar misses — stairs, curbs, drop-offs, poles and overhangs. Use ARKit `sceneDepth` plus mesh classification.
- **Glass rule:** sonar gets an echo but LiDAR sees nothing → warn "probably glass".
- **Alive confirmation:** LiDAR can confirm the breathing rhythm in stop-and-scan mode. It can't do heartbeat. Don't use `smoothedSceneDepth`.
- **No LiDAR:** use Depth Anything V2/3 Small on the camera (Apache-2.0, Core ML, about 31–34 ms per frame), scaled to real distances using sonar's measurements.
- **Battery:** about 15–25% per hour, and the phone warms up. So LiDAR runs only on demand, while sonar is the always-on layer.

---

## 6. Software architecture

```
Echo/
  EchoCore/          C++17 DSP — chirp gen, dechirp, range FFT, leakage cancel,
                     motion compensation, alive detector (no JUCE dependency)
  EchoBridge/        Obj-C++ wrapper
  EchoApp/           Swift: AVAudioEngine, CoreMotion, CoreHaptics, PHASE spatial
                     audio, ARKit/LiDAR, SwiftUI + VoiceOver, session logger
  EchoLab/           EchoLab.jucer — desktop JUCE app on your Mac that replays
                     recorded sessions through the same EchoCore for tuning
```
- **Why this split:** JUCE can't access ARKit, so the app is native Swift. The DSP stays in C++, so you can work on it in Projucer the way you're used to.
- **Logging (every session):**
  - raw 48 kHz mic audio
  - the exact chirp sent and its settings, as JSON
  - motion data at 100 Hz, as CSV
  - detector outputs
  - a "tag" button so testers can mark what's really there

  Sessions export through AirDrop or the Files app and replay bit-exactly in EchoLab.

---

## 7. Your setup — what works and what doesn't

| Item | Status |
|---|---|
| 2019 Intel MacBook Pro | Fine for now. It tops out at **Xcode 26.6** (iOS 26.5 SDK), which is still allowed for the App Store today. |
| Xcode 27 / iOS 27 SDK | Apple silicon only. Apple will likely require it around **spring 2027**. Fixes: a GitHub Actions macOS runner, a rented cloud Mac, or a used M-series Mac. |
| Free SideStore signing | OK for building it yourself. Apps re-sign every 7 days, you're limited to 3 apps, and the bundle ID must never change. Mic, background audio, ARKit and haptics should all work, but confirm on your phone in Phase 1. |
| Testers / App Store | Need the $99/yr developer account for TestFlight, by Phase 3. |
| Test phones | One regular iPhone plus one Pro (for LiDAR). The Simulator can't do sonar or LiDAR. |

---

## 8. Milestones

| Phase | Goal | Done when… |
|---|---|---|
| **1. Hello, echo** | Chirp, record, show distance | Range is within ±10 cm at 0.3–3 m on your phone. Background mic and audio confirmed under free signing. |
| **2. Is it alive?** | Breathing detector plus motion gating | You can measure "you vs. pillow vs. fan" at 1 m: how often it detects you, and how many false alarms per hour. |
| **3. Make it usable** | Spatial tones, haptics, VoiceOver, onboarding | The first 5–8 blind testers can use it seated (person vs. coat vs. pillar), then in a corridor. |
| **4. Real world** | LiDAR fusion, field logs, small ML model | Walking trials with a mobility instructor present and the cane always in use. Scored with standard usability and workload surveys (SUS and NASA-TLX). |

**First real test (Phase 2):** stand 1 m in front of the phone, then swap in a pillow, then a running fan. That one test tells us whether an iPhone's hardware is good enough before anything else gets built.

---

## 9. Testing with blind users

- **Recruit through:**
  - the NFB research program and the ACB
  - local blind associations
  - AppleVis
  - guide-dog schools
  - orientation-and-mobility (O&M) instructors
- **Pay and access:** $50–100/hr, with accessible consent forms. Include deaf-blind, low-vision and older users.
- **Echolocators:** expert echolocators who use mouth clicks (FlashSonar users) make great testers. Check that Echo's chirps don't clash with their clicks.

---

## 10. Risks & rules

- **Pets and kids:** dogs and cats hear 18–22 kHz, and so do some children. Keep the level low, fade each chirp in and out, and chirp only while scanning. Add a "pet-friendly" mode.
- **Hardware unknowns:** how much signal each iPhone model really puts out and picks up above 18 kHz, whether the two mics stay in sync, and whether iOS gives access to more than two mics at once. Phase 1 answers all three.
- **Wording:** say "motion consistent with breathing", not "heartbeat detected", so it doesn't read as a medical claim. Copy Apple's warning: "not for navigation in dangerous situations".
- **Privacy:** everything is processed on the phone. No audio is stored unless the user turns logging on, and Echo never identifies or tracks people.
- **Interference:** keys, HVAC, alarms and pest repellers can share the 18–22 kHz band.

---

## Key sources
- **ApneaApp (UW, 2015):** https://homes.cs.washington.edu/~gshyam/Papers/apneaapp.pdf
- **BreathJunior (UW, 2019):** https://homes.cs.washington.edu/~gshyam/Papers/whitenoise.pdf
- **Contactless heart rhythm via smart speaker (Communications Biology, 2021):** https://pmc.ncbi.nlm.nih.gov/articles/PMC7943557
- **Acoustic sensing survey:** https://arxiv.org/pdf/1901.03450
- **iPhone LiDAR accuracy study:** https://pmc.ncbi.nlm.nih.gov/articles/PMC10537187
- **Depth-camera breathing review:** https://pmc.ncbi.nlm.nih.gov/articles/PMC7915793/
- **Apple Core ML Depth Anything V2 Small:** https://huggingface.co/apple/coreml-depth-anything-v2-small
- **Xcode system requirements:** https://developer.apple.com/xcode/system-requirements
- **Pediatric vital signs:** https://papers.ucalgary.ca/paediatrics//assets/normal-pediatric-vital-signs.pdf
- **Dog and cat vital signs (ASPCA):** https://www.aspcapro.org/sites/default/files/NormalTPRDogsCatsPoster.pdf
- **Animal hearing ranges (LSU):** https://lsu.edu/deafness/HearingRange.html
