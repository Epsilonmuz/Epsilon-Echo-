# Echo Field
Generate the audio fixtures with `python3 Lab/echo.py --demo Audio`, then listen to Audio/Listen-Near-Far.wav. It presents four groups of three pulses in the order near, far, near, far. The cue is synthesized. The three simulated WAV recordings in the same directory instead contain acoustic test pulses plus digitally delayed copies.

## iPhone seated depth experiment
On macOS with a compatible Xcode and XcodeGen installed, open Terminal in this folder. Run `xcodegen generate`, then `open EchoField.xcodeproj`. In Signing & Capabilities choose your team and a unique bundle identifier. Select your physical LiDAR iPhone and run. Allow camera access. Use a comfortable volume and enable the ringer for ambient audio. Stay seated. Play the two practice examples. Aim the center of the rear camera at a large fixed surface. Tap Start depth camera, wait for tracking, then Sample center distance. Switch between surfaces. The three-pulse sequence gets faster as measured distance decreases. The last result is readable with VoiceOver. Stop releases the camera. Audio ends after each sample.

Only the center patch is sampled. The median of consistent high-confidence depth pixels drives a distance cue from 0.35 to 2.5 m. No left/right direction is encoded. Rejected or stale readings produce a distance-unavailable message. These thresholds are engineering choices. Glass, thin objects, drops and obstacles outside the patch may be missed. Even a valid distance does not indicate that any route is clear. Use only as a stationary listening experiment.

## Real echo lab
Requires Python 3 and NumPy. Run `python3 Lab/echo.py --demo Audio` to regenerate fixtures, validate three distances and two no-echo cases, and render the listening example. For a short bench recording with a known emitted reference, run `python3 Lab/echo.py --reference Audio/reference.wav --recording Audio/simulated-1.0m.wav`. Supply mono 16-bit PCM files of the same sample rate. The calculation assumes the strongest correlation peak is the direct arrival, one dominant reflector, and an approximately co-located source and mic. Reflections from unrelated surfaces or audio processing can violate these assumptions. This is offline DSP. No live phone microphone capture or acoustic obstacle guidance is implemented.

## Human evaluation
Work with paid blind co-designers and an orientation and mobility specialist. Begin seated, randomize near/far distances, mix in missing-signal trials and record confusion, response time, comfort, accessibility problems and missed environmental sounds. Bench-test target material, angle and room reflections. Any future mobility evaluation needs supervision, usual mobility aids, and explicit testing of dangerous misses and wrong-direction cues.

## Research
- Norman et al., human click-based echolocation training: https://doi.org/10.1371/journal.pone.0252330
- Thaler et al., distance discrimination by experienced blind echolocators: https://pmc.ncbi.nlm.nih.gov/articles/PMC6797687/
- Spatial navigation with horizontally spatialized sounds: https://pmc.ncbi.nlm.nih.gov/articles/PMC7909643/
- Apple ARKit scene depth: https://developer.apple.com/documentation/arkit/arframe/scenedepth

## Verification
The Python bench checks ran on synthetic signals. The iOS target requires compilation, signing, physical-device testing, VoiceOver testing and user evaluation.

## Pulse research extension (Mac, offline)
Use Python 3 with NumPy and SciPy, and FFmpeg on PATH. From the EchoField folder run:
```
python3 Lab/pulse.py --self-test
python3 Lab/pulse.py --movie fingertip.mov --audio pulse-preview.wav
python3 Lab/pulse.py --phase unwrapped-phase.txt
```
For the movie experiment use a voluntarily recorded, steady, well-lit close-up of a fingertip covering the camera. Provide at least 24 seconds after exposure settles. The preview sonifies the estimated average rate with eight evenly spaced low tones. Actual individual beat times are not recovered. Analysis stays local. The iPhone app itself still runs the depth experiment.

For the acoustic experiment supply a one-column text trace of unwrapped return phase already demodulated and uniformly sampled at 30 Hz. Raw microphone recordings require a synchronized carrier, demodulation, and isolation of the target reflection first. The program does not implement that acquisition front end. The same algorithm estimates dominant frequency in overlapping windows and rejects unstable candidates. The 48–168 BPM search band is an experimental setting. Periodic mechanical motion, breathing harmonics and lighting fluctuations can still produce convincing false positives. No estimate has no medical meaning. Do not use for presence, emergency assessment, or navigation decisions.

Evidence: Wang et al., Using smart speakers to contactlessly monitor heart rhythms, https://doi.org/10.1038/s42003-021-01824-9 ; smartphone PPG prospective validation, https://pmc.ncbi.nlm.nih.gov/articles/PMC9053269/ . Results of these studies are not validation of this code.
