# Echo: Algorithms Brief (Computer Scientist, Signal Processing + ML)

## 0. Key numbers (18–22 kHz FMCW, 48 kHz, c = 343 m/s)
- Bandwidth B = 4 kHz, so range resolution c/2B ≈ **4.3 cm**. Wavelength at 20 kHz λ ≈ **17 mm**.
- Phase-to-displacement: Δd = λ·Δφ/(4π). That is ≈1.4 mm per radian. Chest breathing (4–12 mm) wraps the phase several times. Heartbeat surface motion (~0.1–0.5 mm) gives only ~0.07–0.35 rad, so the heartbeat signal is weak.
- Two chirp profiles:
  - **Nav**: T = 20 ms (960 samples), 50 frames/s, max range c·T/2 ≈ 3.4 m.
  - **Alive**: T = 10 ms (480 samples), 100 frames/s slow-time, max range ≈ 1.7 m, which covers the 0.5–1.5 m target.
- Taper each chirp with a Tukey window so the speaker doesn't click audibly. Run the AVAudioSession in `.measurement` mode so voice processing and AGC are off. Measure each device's speaker and mic response above 18 kHz (it varies by model).

## 1. Pipeline
```
setup: tx = tukey(chirp(18k→22k, T)); tx_a = analytic(tx)
       leak_tpl[m] = mean over 1 s of dechirped profile, phone held in open air  # per mic m
loop per frame k, per mic m:
  rx   = mic[m][frame k aligned to tx start]          # sample-accurate via shared IO clock
  beat = lowpass(rx_a * conj(tx_a))                   # dechirp: range -> beat freq f_b = 2RB/(cT)
  P    = FFT(hann(beat), Nfft=2048)                   # complex range profile, bin ≈ 2 cm after zero-pad
  P   -= leak_tpl[m]                                  # direct-path leakage cancellation
  leak_tpl[m] += μ * gate_static_phone * (P_near - leak_tpl_near)   # slow LMS on bins < 20 cm only
  # --- navigation branch (NO background subtraction: static walls matter) ---
  det  = CA_CFAR(|P|, guard=2, train=8, Pfa=1e-3), ignore R < 0.2 m
  tracks = alpha_beta_track(det, heading=gyro_yaw)    # range + heading map
  # --- alive branch ---
  B[m] = (1-α)B[m] + α P          # α≈0.005 at 100 Hz (~2 s): static clutter estimate
  D    = P - B[m]                 # dynamic residual
  push D into slow-time buffer S[m][bin][k]  (20 s ring)
```
Matched filtering by cross-correlation with tx gives the same range information. Dechirping is cheaper and gives per-bin phase directly, which is what micro-motion needs. This is the approach used by ApneaApp ([Nandakumar et al.](https://homes.cs.washington.edu/~gshyam/Papers/apneaapp.pdf), [project page](https://apnea.cs.washington.edu)). Its successors showed phone-based acoustic tracking at the millimetre level from phase ([LLAP, MobiCom'16](https://samsonsjarkal.github.io/KeSun/files/mobicom16_ultrasound.pdf); [FingerIO](https://fingerio.cs.washington.edu/fingerio.pdf); [Strata](https://www.cs.sjtu.edu.cn/~yichao/pmwiki/assets/publications/mobisys17_strata.pdf); [MilliSonic](https://arxiv.org/pdf/1901.06601); survey: [arXiv 1901.03450](https://arxiv.org/pdf/1901.03450)).

## 2. Micro-motion → "alive" score (update at 1 Hz, 20 s window)
```
candidates = bins in [0.4, 1.6] m with high var(|S|) AND low var of motion-reference (see §3)
for b in candidates:
  x  = angle(S[b]) ; x = unwrap(x)                    # or DACM / arctangent-demod to avoid unwrap errors
  x -= φ_ref                                         # common-mode phone motion removal (§3)
  d  = λ/(4π) * detrend(x)                           # displacement, mm
  br = bandpass(d, 0.15–0.6 Hz, Butter4, zero-phase)
  hb = bandpass(d, 0.8–2.2 Hz) after removing breath harmonics (2f_br, 3f_br notch)
  for band in {br, hb}:
     f0, SNR   = spectral peak / median noise floor in band (Welch, 0.05 Hz res)
     ac        = max normalized autocorr at lag ∈ [1/f_hi, 1/f_lo]
     stab      = 1 - std(f0 over sliding 10 s windows)/f0   # breathing varies a little; fans don't vary at all
     coh       = fraction of adjacent bins (body spans 3–8 bins) sharing f0 within 0.05 Hz
pick best bin cluster
features = [SNR_br, ac_br, stab_br, coh_br, SNR_hb, ac_hb, amp_mm_br, Q_br, harmonics>2Hz, imu_rms]
p_alive = logistic(w·features)  (or Core ML model, §5), calibrated (Platt) on held-out data
state machine: report "possible living presence" if p>0.7 for 3 consecutive updates; clear if p<0.4 for 5
```
Phase extraction, range-bin selection and band separation follow standard FMCW radar vital-sign practice ([arXiv 2303.09400](https://arxiv.org/pdf/2303.09400), [arXiv 2205.05152](https://arxiv.org/pdf/2205.05152)). Acoustic heartbeat recovery has been shown with smart speakers, using a stationary device and a cooperative subject at close range ([Wang et al., Commun. Biol. 2021](https://link.springer.com/article/10.1038/s42003-021-01824-9)).

**Realistic expectation:** breathing should be robust at 0.5–1 m with a steady phone. Heartbeat should be treated as a bonus feature and kept out of the user-facing promise. Its phase amplitude is near hand-tremor noise, and in the papers it works only for a still device and a still subject.

## 3. Compensating for the user's own motion
Hand sway (0.1–1 Hz, millimetres to centimetres) overlaps the breathing band directly. This is the single biggest risk in the whole design.
1. **Acoustic common-mode reference (primary):** when the phone moves along the line of sight, every static reflector's phase shifts by the same Δφ (scaled by frequency). Pick 2–3 strong static bins (wall, floor, table), estimate φ_ref(k) as their phase change, and subtract it from the candidate bins. This removes translation far better than integrating the IMU.
2. **IMU (CoreMotion `CMDeviceMotion`, 100 Hz):** high-pass `userAcceleration` (>0.1 Hz) and double-integrate over short windows (<2 s), projected onto the beam axis using the attitude quaternion. Use it as a regressor in an LMS canceller (`d_clean = d − h * imu_disp`), not as an absolute correction. Rotation from the gyro changes the target's angle and range slightly; use it to re-associate bins.
3. **Gating:** if gyro rate > ~5°/s or accel RMS above a threshold, freeze the alive score ("hold still to check for people/animals"). Alive mode is a deliberate "brace the phone and wait 10–20 s" interaction, not something done while walking.

## 4. Direction of arrival
Depending on the model, iPhones expose up to 3 mics: bottom, front-top (earpiece) and rear (camera). The top–bottom baseline is ~14 cm, much larger than λ/2 ≈ 8.6 mm, so **phase DoA is badly spatially aliased**. Use these instead:
- **TDOA per range bin:** cross-correlate the dechirped profiles (or compare the peak range of the same target) across mics. With ~2 cm effective range resolution after interpolation and a 14 cm baseline, this gives roughly **±15–30°** on one axis, with front/back ambiguity. Use the phase only for fine refinement inside a TDOA-resolved lobe.
- **Platform caveat:** iOS gives stereo capture via `AVAudioSessionDataSource` polar patterns. Raw, simultaneous access to all mics is not guaranteed, so prototype on the target models.
- **Recommended UX:** "flashlight scanning." The user sweeps the phone, the phone's directivity plus gyro yaw gives a range-vs-heading map, and the strongest return per heading is announced. Speaker and phone-body shadowing make this more reliable than array DoA. Prior phone obstacle work takes a similar approach ([ObstacleWatch](https://www.cs.trinity.edu/~stan/pdf/obstaclewatch.pdf), [arXiv 2106.01838](https://arxiv.org/abs/2106.01838), [arXiv 2301.08327](https://arxiv.org/pdf/2301.08327.pdf)).

## 5. Does ML help?
**Yes, as a narrow, small classifier layered on the hand-crafted features above. Not end-to-end.**
- **Model:** the feature vector from §2, plus a 64-bin × 20 s micro-Doppler spectrogram of the best bin cluster. Use a gradient-boosted tree or a tiny 1-D/2-D CNN (<100 k params), exported to Core ML (runs on the Neural Engine in <1 ms).
- **Classes:** human, animal, periodic-mechanical (fan, AC louvre, clock), aperiodic-moving (curtain, plant, TV), and empty/static.
- **Discriminative cues:**
  - Fans are very high-Q, strictly constant, and usually have harmonics above 2 Hz.
  - Curtains are broadband and non-stationary.
  - Breathing has moderate Q, ±10–20% rate drift, an asymmetric inhale/exhale waveform, and multi-bin coherence.
- **Data plan:**
  - Instrumented sessions with a chest-belt or reference respiration strap and a pulse-ox for labels.
  - Diversity: ≥30 people (sitting, standing, lying; clothing; facing and turned away), dogs and cats via volunteer owners, and ≥10 rooms.
  - Distractor set: fans at all speeds, heaters, curtains near vents, plants, TVs, pet-free beds.
  - Phone held by hand (the critical case), braced, and on a table.
  - Splits: leave-person-out and leave-room-out.
  - Report the false-alarm rate per hour and the miss rate per distance bin.
- **Avoid overclaiming:**
  - Output "possible living presence" with a confidence level. Never output "nobody is there." A miss must never read as a clearance.
  - Small animals beyond ~0.5 m, and people under heavy blankets or behind objects, will often be missed.
  - Note: many animals (dogs, cats) can hear 18–22 kHz. Keep levels low and duty-cycle alive mode.

## 6. Real-time budget (Accelerate / vDSP)
- **Audio I/O:** `AVAudioEngine`, 48 kHz, 256-sample buffers (5.3 ms). Tx and rx share one clock, so alignment comes from the sample count (re-sync to the leakage peak every second).
- **Per frame (nav, 3 mics):** complex multiply (`vDSP.multiply`), decimating lowpass (`vDSP.downsample`), 2048-pt FFT (`vDSP.FFT` / `vDSP_DFT_zop`, ~5–10 µs each), CFAR via `vDSP` sliding sums. Total well under 1 ms per frame, so CPU use is negligible.
- **Alive branch (1 Hz):** 20 s × 100 Hz = 2000-sample slow-time series × ~40 candidate bins, i.e. ~40 FFTs + biquad filters (`vDSP.Biquad`). This is about 1 ms.
- **Navigation latency:** 20 ms chirp + 10 ms I/O + <2 ms DSP + 2-frame tracker (40 ms) ≈ **70–80 ms** to the haptic or audio cue, which meets the <100 ms target. Don't add a filter latency above 1 frame on the nav path.
- **Alive latency:** inherently **10–20 s** (at least 3 breaths are needed). The UX must say so.
- **Threading:** run the DSP on a real-time-safe audio thread. Use lock-free ring buffers to the analysis queue, and keep allocations out of the render callback.

## 7. Top risks
1. Hand motion swamping the breathing band (mitigated by §3 and the "hold still" UX).
2. Per-model speaker/mic roll-off above 18 kHz.
3. Multi-mic access limits on iOS.
4. Multipath ghosts near walls (mitigated by tracking and requiring persistence).
5. Ultrasonic audibility to pets and children.
