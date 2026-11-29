# Echo: Biologist / Physiologist Brief
How breathing and heartbeat show up in 18–22 kHz sonar echoes at 0.5–1.5 m.

## 1. Rates and surface displacement

| Subject | Breathing (/min) | Heart (/min) | Breath displacement | Notes |
|---|---|---|---|---|
| Adult, rest | 12–20 (6–30 outer band) | 60–100 (42–120 band) | 1–10 mm (4–12 mm typical) | [1][2] |
| Adult, walking | 20–30+, irregular | 90–130 | Swamped by whole-body motion | step rate about 1.7–2 Hz [7] |
| Adolescent 12–15 y | 12–20 | 60–100 (sleep 50–90) | ~1–8 mm | [3] |
| School child 6–11 y | 18–25 | 75–118 (sleep 58–90) | ~1–6 mm | [3] |
| Preschool 3–5 y | 20–28 | 80–120 | ~1–5 mm | [3] |
| Toddler 1–2 y | 22–37 | 98–140 | ~1–4 mm | [3] |
| Infant <1 y | 30–53 | 100–190 (sleep 90–160) | ~0.5–3 mm, mostly abdominal | [3] |
| Small dog | 18–24 rest (panting 200–400) | 90–120 | ~1–5 mm | [4] |
| Large dog | 18–24 rest | 60–90 | ~3–15 mm | [4] |
| Cat | 20–30 | 150–200 | ~1–4 mm | [4] |
| Pet bird (budgie to parrot) | ~25–90, smaller is faster | ~150–350+ (resting) | sub-mm to ~2 mm, keel/tail bob | [5][6] |

Displacement values not in a source are estimates scaled from adult numbers by body size, so treat them as order-of-magnitude.

**Heartbeat on the chest surface** is 0.01–0.04 mm in general [2], and up to about 0.1–0.5 mm right over the heart (precordium) in thin adults. That is roughly 100x smaller than breathing. At 20 kHz (wavelength about 17 mm) the round-trip phase shift is 4πd/λ, so 0.05 mm gives only about 0.04 rad. **Heartbeat is a stretch goal. Breathing is the main signal.** Heartbeat also has strong harmonics, and the 2nd–4th breathing harmonics land right in the 0.7–2 Hz heart band.

**Clothing, blankets and fur.** Thin fabric moves with the chest and barely changes displacement. ApneaApp (18–20 kHz FMCW sonar on a phone) tracked breathing through 2–5 cm blankets without a clear accuracy loss, up to about 1 m [8]. Thick coats, puffy jackets and long fur lower the echo strength (porous material absorbs high frequencies) and can add slack, so the surface moves less than the chest wall. Expect a lower SNR on long-haired dogs, cats and fluffed birds, and a weaker heart signal under any thick layer.

## 2. Living vs non-living motion

| Feature | Living (resting) | Fan / AC | Washing machine | Curtain, plant in wind | Clock, pendulum |
|---|---|---|---|---|---|
| Fundamental | 0.1–1 Hz (breath), plus 0.7–3.5 Hz (heart) | 5–25 Hz blade-pass, constant | 0.5–20 Hz drum, constant within a cycle | broadband 0.1–5 Hz, no steady peak | exactly fixed |
| Periodicity | Quasi-periodic | Highly periodic | Periodic, stepped by program | Aperiodic, gusty | Perfectly periodic |
| Variability | Breath-to-breath CV about 10–30%, sighs and pauses; HRV a few % beat-to-beat, coupled to breathing (RSA) | <1% | <2% within a spin phase | Random, wind-driven | ~0% |
| Waveform | Asymmetric (inhale shorter than exhale, I:E about 1:2) | Sinusoid plus blade harmonics | Sinusoid | Noise-like | Symmetric |
| Amplitude | mm, slow | sub-mm to cm, fast | mm–cm | cm, irregular | fixed |

**Decision rules (in priority order):**
1. A peak in 0.1–1 Hz with frequency jitter (period CV >5%) but no random-walk spectrum suggests a breathing candidate. A perfectly stable period (CV <1–2%) points to a machine.
2. Asymmetric inhale/exhale shape supports a living source.
3. A second peak in the heart band that is not an integer multiple of the breath rate, and whose rate rises on inhale (respiratory sinus arrhythmia), is strong evidence of life. RSA is the best "it's alive" tell we have.
4. Broadband energy with no stable peak and big amplitude jumps suggests wind, a curtain or a plant.
5. Anything above about 4 Hz with a narrow line is mechanical.
6. Persistence: require 3–5 consistent breath cycles (about 10–20 s for adults) before announcing "living thing."

## 3. Can we tell species apart?

**Only coarsely, and not reliably.** Rate ranges overlap a lot. A resting cat (20–30) breathes like an adult human or a toddler. A small dog's heart rate (90–120) overlaps a child's. Excitement, sleep, heat and illness push every species out of its "normal" range.

Usable features:
- **Echo range-extent and height.** This is the strongest cue. A standing adult reflects across about 1.5 m of height, while a cat or small dog gives a small echo low to the floor. For this, the phone's tilt and height from the IMU matter more than physiology.
- **Rate pairs.** Heart over 150 with breathing 20–30 and a small reflector means cat or small animal. Breathing 30–50 with a small reflector means infant or small pet, so we can't tell which.
- **Panting** (very regular 3–7 Hz) is a dog signature.
- **Gait.** Human step rate is about 1.7–2 Hz. Quadruped stride is faster and less regular for small dogs.

**Recommendation:** report "person likely / small animal likely / living thing, unsure" with a confidence level, never a hard species label. Never say "no one is there" from absence of signal (see edge cases).

## 4. Edge cases

- **Breath-holding / apnea.** The breathing signal stops for 10–60+ s, and ApneaApp itself sometimes missed 10–15 s events [8]. The heartbeat may remain but is near the noise floor. Keep the "living" state latched for about 60 s after the last breath, and fall back on the static echo shape.
- **Sleeping.** This is the best case: rates drop and get more regular (adult 8–14 breaths/min, child sleep HR in the table). Regularity can look machine-like, so lean on waveform asymmetry and small drift, not jitter alone.
- **Walking person.** Whole-body Doppler at 1.7–2 Hz [7] plus arm swing swamps breathing and heartbeat. Detect "moving person" directly from the gait signature and range change (cm/s), and don't try vital signs until they're still.
- **Behind glass.** Glass (and walls or doors) reflects nearly all airborne ultrasound because of the huge acoustic impedance mismatch. **Echo can't sense anyone behind glass.** It will just see the glass. The app should state this limit clearly. Radar-based systems can see through clothing and bedding [1], but sound cannot do what RF does.
- **Others:** a person on a moving chair or vehicle, two people close together (ApneaApp separated two subjects 20 cm apart [8]), the user's own breathing and hand tremor (8–12 Hz, so handheld phone motion has to be compensated with the IMU), and pets in carriers (blocked by hard plastic).

## Sources
1. Radar vital signs, respiration 4–12 mm, 0.05–0.5 Hz band, radar penetrates clothing/bedding: https://pmc.ncbi.nlm.nih.gov/articles/PMC6603780
2. mmWave review, breathing 1–10 mm at 0.1–0.5 Hz, heartbeat 0.01–0.04 mm at 0.7–2 Hz: https://ar5iv.labs.arxiv.org/html/2309.08317
3. PALS 2015 pediatric vital signs (U Calgary): https://papers.ucalgary.ca/paediatrics//assets/normal-pediatric-vital-signs.pdf
4. ASPCA Pro, normal TPR for dogs/cats: https://www.aspcapro.org/sites/default/files/NormalTPRDogsCatsPoster.pdf
5. VIN, avian anatomy and physiology (bird resting HR 150–350): https://www.vin.com/doc/?id=3866642
6. Frappell et al., scaling of avian respiratory variables: https://journals.uchicago.edu/doi/pdfplus/10.1086/319300
7. MacDougall & Moore, spontaneous tempo of human locomotion (~2 Hz): https://cspeech.ucd.ie/Fred/docs/MacDougallMoore.pdf
8. Nandakumar et al., ApneaApp, 18–20 kHz smartphone sonar: https://homes.cs.washington.edu/~gshyam/Papers/apneaapp.pdf
Also see: https://www.ncbi.nlm.nih.gov/pmc/articles/PMC5960545/ (single-tone smartphone ultrasound respiration)
