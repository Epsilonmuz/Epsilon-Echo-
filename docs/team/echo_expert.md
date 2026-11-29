# Echo: Acoustic Sonar / Echolocation Brief
*Role: acoustic sensing expert. Audience: Edison (JUCE/DSP dev). Date: 2026-11-29.*

## 1. Prior art (verified numbers)

| System | Signal | Band | Range | Result |
|---|---|---|---|---|
| **ApneaApp** (Nandakumar, Gollakota, Watson, MobiSys 2015) [1] | FMCW, 10.7 ms chirps (~512 samples @ 48 kHz) | 18–20 kHz (2 kHz BW) | up to 1 m | Breathing-rate error <0.11 breaths/min, robust through 2–5 cm blankets; clinical AHI ICC 0.95–0.99 (37 patients). Needed a mic **not co-located** with the speaker: co-located pairs produced unstable amplitudes from speaker→mic feedback. 55 of 57 young adults heard nothing; 1 heard "TV static" at 1 m |
| **BreathJunior** (Wang, Gollakota et al., MobiCom 2019) [2][3] | White noise, turned into virtual FMCW at the receiver | 6–21 kHz used, as five 3 kHz sub-bands | 40–70 cm | MAE ~0.4 bpm at 40 cm vs ~3 bpm at 60 cm. 7-mic delay-and-sum beamforming extended range 40→70 cm. NICU ICC 0.938. Motion flagged by phase variance (AUC ~0.99) and breathing suppressed during motion |
| **Smart-speaker heart rhythm** (Wang, Sunshine, Gollakota, *Commun. Biol.* 2021) [4][5] | Inaudible continuous signal, multi-mic beamforming, self-supervised learning | inaudible band (exact band not in press text) | ~30–60 cm (1–2 ft) | Median inter-beat-interval error 28 ms (26 healthy) and 30 ms (24 cardiac patients). Heartbeat had to be **beamformed out from under** the much larger breathing motion |
| **CovertBand** (Nandakumar et al., 2017) [6] | Repeating 18–20 kHz pulses masked by music | 18–20 kHz | up to 6 m LOS, 2–3 m through walls | 8–18 cm position error for large body movements |
| **FingerIO** (2016) [7][8] | OFDM | 18–20 kHz | 0.5 m | 8 mm median 2D finger tracking |
| **LLAP** (Wang et al., MobiCom 2016) [8][9] | Multiple CW tones, phase tracking | 17–23 kHz | 0.5 m | 3.5 mm 1D / 4.6 mm 2D, <15 ms latency |
| **Strata** (2017) [8] | GSM training sequence, CIR phase | 18–22 kHz | 0.5 m | 3 mm |
| **CAT** (Mao et al. 2016) [8] | Distributed FMCW / chirp mixing | — | — | sub-cm device tracking |
| **EchoPrint** (Zhou et al., MobiCom 2018) [10] | 1 ms Hann-windowed chirp + 50 ms gap | 16–22 kHz (authors admit partly audible) | 25–50 cm | Face auth BAC 93.75%. **Earpiece speaker + top mic**. Direct path found by cross-correlation with a calibrated template and used as time zero |

**Takeaway:** breathing at ≤1 m with a phone is a solved research problem (ApneaApp). Heartbeat needed a 7-mic array, ~0.5 m range, a still subject and ML. On a handheld phone, treat heartbeat as a stretch goal and don't plan around it.

## 2. iPhone audio realities
- **Sample rate 48 kHz → Nyquist 24 kHz.** Phone transducers are tuned for the voice band. The channel response peaks around 6–7 kHz and falls off fast above that [8], so expect a 10–25 dB drop from 18 to 22 kHz. **Measure every model**: sweep 16–23.5 kHz and record the speaker→mic transfer function (the direct leakage). Pick the band per device at launch.
- **Session config:** `.playAndRecord`, mode `.measurement`, options `[.defaultToSpeaker, .mixWithOthers]`. Apple Support confirmed this routes to the **bottom speaker + bottom mic** [11]. Measurement mode is the mode that avoids the embedded voice DSP (AGC, noise suppression, echo cancellation) [11][12]. Never use `.voiceChat` or VoiceProcessingIO: its echo canceller would delete your echoes.
- **Mic selection:** `builtInMic.dataSources` exposes Bottom/Front/Back, chosen with `setPreferredDataSource` and `setPreferredInput` [12]. iOS 14+ supports **stereo** capture from built-in mics via the `.stereo` polar pattern [13]. It is processed (not raw per-capsule), so verify phase coherence per device.
- **Speaker/mic pairs:** bottom speaker + bottom mic is loudest but the mics sit close together, so leakage is high. Bottom speaker + **front/back (top) mic** is non-co-located, which is the ApneaApp lesson and is preferred for breathing. Earpiece + top mic (EchoPrint) is quieter and useful for near-face/short range.
- **Latency:** absolute I/O latency doesn't matter; **stable** latency does. Generate TX and capture RX in the same render callback (JUCE `AudioIODeviceCallback` works), and re-anchor time zero on the direct-path peak every frame [10]. Request an IO buffer of 256–512 frames.
- **Audibility:** dogs hear to ~45 kHz and cats to ~64 kHz [14], so **everything we emit is audible to pets**. Children and teens often hear 18–20 kHz. Mitigations:
  - keep SPL low; ApneaApp reports low amplitude was key [1]
  - Hann-window or fade each chirp, or use continuous FMCW with phase-continuous wrap, to avoid clicks and spectral splatter below 18 kHz
  - high-pass the TX at 17.5–18 kHz [1]
  - start the band ≥18.5 kHz where the device allows
  - duty-cycle: sonar only while the user is scanning, plus a low-rate "alive" mode
  - option to mask under music, CovertBand-style [6]
  - a "pet-friendly" setting and a disclosure in onboarding

## 3. Recommended waveform
- **Band:** 18–22 kHz (B = 4 kHz) where response allows, falling back to 18–20.5 kHz.
- **Range resolution** ΔR = c/2B = 343/(2·4000) ≈ **4.3 cm** (2 kHz gives 8.6 cm). That is enough to separate a chest from a wall behind it, but not enough for breathing. Breathing comes from **phase**.
- **Chirp:** continuous sawtooth FMCW. Use 1024 samples (21.3 ms, ~47 frames/s) in **obstacle mode**: max unambiguous range ≈ c·T/2 ≈ 3.6 m, and it lets the reverb tail decay. Use 512 samples (10.7 ms, ~94 fps) in **alive mode** for ≤1.5 m, matching ApneaApp.
- **Processing:**
  1. Multiply RX by conj(TX), or cross-correlate, then FFT per chirp to get range bins (the channel impulse response).
  2. Subtract a slow-moving average CIR (static clutter / background subtraction, as in FingerIO [8]). This removes the direct path and walls.
  3. **Obstacles:** CFAR peak detection on |CIR| after clutter removal. Also keep a non-subtracted profile for static walls, as the first strong peak after the direct path.
  4. **Alive:** for each range bin 0.4–1.5 m, track unwrapped phase φ(t). Displacement d = λ·Δφ/(4π). At 20 kHz, λ ≈ 17 mm, so one 2π cycle is about 8.6 mm of motion. Adult breathing (several mm) gives large phase swings. Chest heartbeat motion (sub-mm) gives only about 5–20°.
  5. Band-pass 0.1–0.7 Hz for breathing and 0.8–2.5 Hz for heartbeat. Window of 20–30 s; Welch PSD or autocorrelation.
  6. "Alive" = a periodic peak with SNR > threshold in a bin whose |CIR| is non-static, combined across sub-bands weighted by respiratory SNR [3].
- **Direction finding:** mic spacing is ~14 cm and λ ≈ 1.7 cm, so phase-difference DOA is **spatially aliased**. Use **per-mic time of arrival** instead: each mic's range profile gives an ellipse, and intersecting them gives a coarse angle (top vs bottom, left vs right with the phone held landscape). The most useful option for blind users: **the user sweeps the phone like a cane/flashlight** and the IMU heading tags each range profile, a synthetic-aperture "sonar flashlight". Sonify the result as pitch = distance, stereo pan = bearing.

## 4. Failure modes and mitigations
- **Self-interference / direct leakage:** it is 20–40 dB stronger than echoes and saturates or masks the 0–30 cm bins. Mitigations: non-co-located mic [1], background subtraction, and a calibrated leakage template subtracted per frame [10]. Keep TX level below ADC clipping, and check headroom continuously.
- **Multipath / reverb:** floor, ceiling and furniture create ghost targets, and the reverb tail aliases into the next chirp. Use longer chirps or guard gaps (echo is ~25 dB down after 10 ms [8]), take the first-arrival peak, and look for motion-consistent tracks across frames.
- **User motion (handheld):** hand tremor and walking move the phase by centimetres and swamp breathing. Gate "alive" detection to IMU-stationary periods (phone resting or held still for 10–20 s), and subtract IMU-estimated phone displacement. Report "can't tell, hold still" rather than a false negative. Obstacle mode tolerates motion; alive mode doesn't.
- **Environmental noise:** jingling keys, crinkling bags, HVAC, other ultrasonic emitters (some alarms and rodent repellers) and wind on the mic. Use matched filtering (processing gain), band-pass, per-sub-band SNR weighting, and detect and flag in-band noise.
- **Clothing / targets:** thin layers are fine (blankets were OK in [1]). Thick coats damp chest motion and absorb ultrasound. Small or furry animals give weak echoes. Shallow breathers (infants, sleeping pets) were only measured to ~0.5 m [3]. Soft and angled surfaces (glass at angles, curtains) can be missed. **Never present Echo as a safety-critical obstacle detector**: it supplements the cane or dog.
- **Device variability:** cases blocking ports, iOS updates changing DSP, per-model ultrasonic response. Ship a per-launch self-test sweep and refuse to run "alive" when SNR is too low.

## Sources
1. ApneaApp paper: https://homes.cs.washington.edu/~gshyam/Papers/apneaapp.pdf
2. BreathJunior UW News: https://www.washington.edu/news/2019/10/15/smart-speaker-system-white-noise-infants-breathing/
3. BreathJunior paper: https://homes.cs.washington.edu/~gshyam/Papers/whitenoise.pdf
4. Heart rhythm, Commun. Biol. 2021: https://pmc.ncbi.nlm.nih.gov/articles/PMC7943557
5. UW News, heart rhythm: https://washington.edu/news/2021/03/09/first-ai-system-for-contactless-monitoring-of-heart-rhythm-using-smart-speakers
6. CovertBand UW News: https://www.washington.edu/news/2017/08/16/computer-scientists-use-music-to-covertly-track-body-movements-activity
7. FingerIO: https://fingerio.cs.washington.edu/fingerio.pdf
8. Survey, Ubiquitous Acoustic Sensing on Commodity IoT Devices: https://arxiv.org/pdf/1901.03450
9. LLAP: https://samsonsjarkal.github.io/KeSun/files/mobicom16_ultrasound.pdf
10. EchoPrint: https://par.nsf.gov/servlets/purl/10095814
11. Apple Dev Forums, measurement mode routing: https://developer.apple.com/forums/thread/695892
12. Apple QA1799, selecting mic data sources: https://developer.apple.com/library/ios/qa/qa1799/_index.html ; JUCE AGC thread: https://forum.juce.com/t/disable-agc-and-highpass-filter-on-ios/12812
13. WWDC20 "Record stereo audio with AVAudioSession": https://developer.apple.com/wwdc20/10226
14. LSU, animal hearing ranges: https://lsu.edu/deafness/HearingRange.html

*Unverified, confirm on device:* actual iPhone 18–23 kHz response per model; whether stereo built-in capture keeps the phase coherence needed for TOA; exact band of the 2021 heart-rhythm system (not in press text; PMC page blocked).
