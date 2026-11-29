# Echo — LiDAR / Depth Sensing Brief
*LiDAR / depth-sensing expert, 2026-11-29. Short brief. "[est]" marks an engineering estimate, not a sourced figure.*

## 1. Hardware and APIs
**Phones with LiDAR:** iPhone 12 Pro/Pro Max through 17 Pro/Pro Max, Pro models only. Base iPhones, Plus, Air and SE have none. ([Apple: Models with a LiDAR Scanner](https://support.apple.com/en-kg/guide/iphone/aside/iphc07537a89/26/ios/27)). So most users will **not** have LiDAR. It has to stay an optional add-on.

**Sensor facts:**
- ARKit depth is a **256×192** map built from **576 laser returns** blended with the RGB image.
- It is delivered at 60 Hz, but the real LiDAR sampling rate measured in one study is **about 15 Hz** (usable signal up to about 7.5 Hz).
- Best working range is **about 0.3–2 m**. A 4 Hz test motion had under 2% error out to 1.5 m, 11% at 2 m, and was unusable at 3 m.
- Range is about 5 m, but quality drops past 2 m.
- Source: [PMC10537187 — iPhone LiDAR vibration study](https://pmc.ncbi.nlm.nih.gov/articles/PMC10537187)

**APIs:**
- **ARKit** `ARWorldTrackingConfiguration.frameSemantics = .sceneDepth` gives the raw per-frame depth plus `confidenceMap` (low / med / high). `.smoothedSceneDepth` averages over time. Use it for geometry, never for breathing, because the averaging erases tiny motion. ARKit also gives you the phone's 6-DoF pose for free, which we need to cancel out hand shake.
- **AVFoundation** `.builtInLiDARDepthCamera` (iOS 15.4+) gives **absolute** (metric) depth: up to **320×240 streaming** and **768×576 photo**. It is an ML blend of the sparse LiDAR points with the wide camera. For computer vision set `isFilteringEnabled = false` so low-confidence points are dropped instead of guessed. ([WWDC22 110429](https://developer.apple.com/videos/play/wwdc2022-110429), [Apple doc](https://developer.apple.com/tutorials/data/documentation/avfoundation/capturing-depth-using-the-lidar-camera.md))
- **RealityKit / ARKit scene reconstruction** `.meshWithClassification` builds a live mesh labeled wall / floor / ceiling / table / seat / door / window. That is good for spotting drop-offs: a floor plane that suddenly ends, or a step change in height.

## 2. Can LiDAR detect breathing?
- **Research says depth cameras can measure breathing rate.** Kinect-class sensors achieved RMSD **0.66 breaths/min** against capnography. Sleep studies got about 87–89% of readings within 1 bpm. Signal-to-noise became "debilitating" near 4 m, and results get worse with small chest areas, low frame rates, body movement and blankets. ([Review, PMC7915793](https://pmc.ncbi.nlm.nih.gov/articles/PMC7915793/), [PMC7447672](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7447672/))
- iPhone TrueDepth (front camera) has also been used for chest-motion analysis ([PMC12607734](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12607734/)).
- **iPhone LiDAR noise:**
  - Static standard deviation is **0.5 mm at 30 cm**.
  - Noise density is **about 5.3 mm/√Hz at 1 Hz** at the center of the view.
  - Overall noise is "substantially higher" than a laser displacement sensor.
  - Source: [PMC10537187](https://pmc.ncbi.nlm.nih.gov/articles/PMC10537187)
- **Verdict:**
  - **Breathing rate:** plausible. It needs the person at **0.5–1.5 m**, a still subject, the phone resting or its motion cancelled using the ARKit pose, and the depth averaged over a chest-sized patch of several hundred pixels for 10–20 s. Quiet breathing moves the chest wall by millimeters, and averaging the patch pushes the noise below that [est].
  - **Heartbeat:** chest movement from the heartbeat is about 0.1–0.5 mm. That is **not realistic** with iPhone LiDAR at 15 Hz [est]. Leave heartbeat to sonar or radar-style phase methods, or drop it.
  - **Handheld while walking:** body sway and hand tremor are centimeter-scale and swamp the signal. "Alive" detection should be a deliberate **stop-and-scan mode**.

## 3. Fusing LiDAR with sonar
| Job | LiDAR | Sonar |
|---|---|---|
| Drop-offs, stairs, curbs | **Primary.** Floor-plane loss or mesh height step | Weak (its beam misses the ground) |
| Poles, thin objects, overhangs | **Primary.** Per-pixel bearing | Weak (wide beam, small echo) |
| Glass, mirrors | Weak (light passes through or reflects away) | **Primary** |
| Darkness | Works (LiDAR emits its own light). The AVFoundation blend and monocular models need the RGB camera | **Primary** |
| Phone in pocket / camera covered | Fails | **Primary** (if a mic and speaker are open to air) |
| "Alive" | Breathing-rate confirmation in stop-and-scan | Detection: Doppler and phase micro-motion |

**Proposed architecture:**
1. Sonar is always on and gives a range for each direction.
2. When LiDAR is present and the camera is uncovered, LiDAR supplies an occupancy grid of the floor and obstacles, fed from the mesh plus the high-confidence depth pixels.
3. Combine both in one 2D polar occupancy map. Weight each sensor by its confidence map / echo SNR, and down-weight LiDAR on surfaces classified as window.
4. If sonar sees a return that LiDAR does not, treat it as a likely glass or transparent obstacle and **warn**.
5. For "alive": sonar flags a candidate, and LiDAR checks it with a 0.1–0.5 Hz periodic signal in the depth of a person-sized blob (Vision `VNDetectHumanRectanglesRequest` can find the chest area).

**Fallback without LiDAR (the majority of users):** monocular depth from the camera.
- [Apple's Core ML Depth Anything V2 Small](https://huggingface.co/apple/coreml-depth-anything-v2-small): Apache-2.0, 24.8M parameters, **about 31–34 ms** on iPhone 12/15 Pro Max on the Neural Engine.
- [DA3-Small](https://huggingface.co/depth-anything/da3-small): Apache-2.0, output is **relative** depth. Only Small was confirmed Apache, so check each size's license before using a larger one.
- Relative depth has no real-world scale. **Scale it using sonar's metric range** at the matching bearing, which is a nice extra benefit of fusion.
- It is good for stairs and pole cues. It is useless for breathing, and it fails in the dark.

## 4. Competitor: Apple Magnifier Detection Mode
- Requires LiDAR. It offers **People Detection** (sound / speech / haptic alerts that speed up as someone gets closer, with distance), **Door Detection** (distance, signs, how the door opens) and Image Descriptions.
- Apple warns not to use it for navigation. ([iPhoneinCanada](https://www.iphoneincanada.ca/2022/12/19/use-detection-mode-in-ios-magnifier-with-lidar/), [Macworld](https://www.macworld.com/article/234975/how-to-use-people-detection-in-ios-14s-magnifier-app.html))
- **What this tells us:**
  1. Apple has shown that live person detection and distance on LiDAR plus Vision works well.
  2. It is free and built in, so LiDAR-only person distance is **not** a differentiator.
  3. Echo's edge is the things Magnifier cannot do: no-LiDAR phones (sonar), use in the pocket or in the dark, glass detection, drop-off warnings, and "alive" (breathing) detection.
- Use the same safety framing ("aid, not a cane replacement").

## 5. Battery and thermal [est]
- A full ARKit session (camera, LiDAR, visual-inertial tracking, GPU) is one of the heaviest loads on an iPhone. Expect roughly **15–25%/hour** and noticeable heat after 20–30 min, plus throttling in sun or heat. Adding mesh reconstruction costs more.
- **Ways to cut the cost:**
  - Run LiDAR **on demand** (stop-and-scan, or when sonar reports something uncertain), not continuously.
  - Use the AVFoundation LiDAR camera at a low resolution and 15 fps instead of ARKit when you don't need pose tracking.
  - Turn off mesh reconstruction except in stair mode.
  - Run monocular depth every 2–3 frames.
  - Watch `ProcessInfo.thermalState` and fall back to sonar only at `.serious`.
- Sonar (audio input and output plus FFT) is far cheaper, so it should be the always-on layer.

## 6. Dev setup: 2019 Intel MacBook Pro
- **Xcode 27 installs and runs only on Apple silicon.** ([Apple Dev Forums 829619](https://developer.apple.com/forums/thread/829619)).
- Edison's ceiling is **Xcode 26.x** (26.5/26.6 needs macOS Tahoe 26.2+, iOS 26.5 SDK, deployment target iOS 15+). ([Xcode system requirements](https://developer.apple.com/xcode/system-requirements))
- That is fine for ARKit, AVFoundation LiDAR, RealityKit and Core ML today.
- **Risk:** Apple usually requires the newest SDK for App Store uploads by spring of the next year. Expect to need an Apple-silicon Mac (or a cloud Mac / Xcode Cloud) **around spring 2027** for shipping builds [est].
- The Simulator has no LiDAR, microphone sonar or Neural Engine realism, so **you need a physical LiDAR Pro iPhone** plus one non-LiDAR iPhone for fallback testing.
