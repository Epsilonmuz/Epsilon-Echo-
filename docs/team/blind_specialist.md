# Echo: Blind / Low-Vision Accessibility Brief

## 1. What users need, and what they dislike in current aids
- **Keep the ears free.** Hearing is the main mobility sense: traffic, the cane tip, reflections off walls. Anything that blocks the ear canal is dangerous. Open-ear and bone-conduction headsets (e.g., Shokz) are the common choice ([Guide Dogs UK on headphones](https://www.guidedogs.org.uk/getting-support/information-and-advice/how-can-technology-help-me/headphones/), [Reviewed: Shokz OpenComm for blind users](https://reviewed.com/accessibility/content/shokz-opencomm-review-ideal-headset-blind-users), [AppleVis open-ear thread](https://applevis.com/forum/assistive-technology/thoughts-open-ear-buds)). AirPods Pro Transparency mode is acceptable to some users. Echo must also work from the phone speaker alone, and haptics alone.
- **Sparse output, no chatter.** The top complaint about aids is too much speech. Speak only when asked, or for rare important events. Everything else should be non-verbal.
- **Hands-free.** One hand holds the cane or the dog's harness. Many users also carry bags or coffee. Echo cannot require holding and aiming the phone all the time.
- **Battery and heat.** Continuous audio processing, DSP and haptics will drain the phone that is also the user's GPS, phone, and Be My Eyes. Offer a duty-cycled "scan on demand" mode and show the expected drain.
- **No stigma.** Users want discreet hardware and no audible beeping in public. The ultrasonic chirp is a plus here, but check that it isn't audible to children or dogs (guide-dog distraction is a real concern).
- **Trust.** One confident wrong answer ends trust in the aid. Showing uncertainty is better than a wrong answer.

## 2. Existing tools and gaps
| Tool | Strength | Gap Echo could fill |
|---|---|---|
| White cane | Reliable; finds ground, drop-offs and texture | Misses head and chest height obstacles; no idea what an object is |
| Guide dog | Avoids obstacles, keeps a line | Expensive, long waitlists; doesn't say what something is |
| Apple Magnifier Detection Mode (People/Door detection) | Free, built in | Requires LiDAR (Pro models); camera must point forward; poor in the dark ([Apple support](https://support.apple.com/en-mn/guide/iphone/iph32deb9296/ios), [iPhoneInCanada](https://www.iphoneincanada.ca/2022/12/19/use-detection-mode-in-ios-magnifier-with-lidar/)) |
| Seeing AI / Envision / Be My Eyes | Rich scene description, a human volunteer, reading | Camera and light needed; pull-out-and-point style; no continuous low-latency ranging |
| Sunu Band (ultrasonic wristband, haptic) | Proved that sonar plus haptics works; NFB collaborated on it ([APH](https://www.aph.org/product/sunu-band), [NFB](https://nfb.org/node/2595)) | Separate device to buy and charge |
| WeWALK Smart Cane 2 (ultrasonic upper-body detection plus app) | Built into the cane ([Electronic Design](https://www.electronicdesign.com/technologies/test-measurement/video/55320815/electronic-design-introducing-the-ultrasonic-wewalk-smart-cane-2), [RNIB shop](https://shop.rnib.org.uk/products/wewalk-smart-cane-2-ai)) | Costly; users have to switch canes |
| The vOICe (image to sound) | Powerful for trained users | Steep learning curve, cognitively tiring |
| Human echolocation (Daniel Kish, FlashSonar) | Proves echoes carry rich spatial info; no hardware ([NFB FlashSonar](https://nfb.org/node/9980), [Smithsonian](https://www.smithsonianmag.com/innovation/how-does-human-echolocation-work-180965063/)) | Takes months of training; hard in noisy places |

**Where Echo adds value:** works in the **dark**; **no camera aiming**, so it can run from a chest mount or lanyard; runs on **non-Pro iPhones** (no LiDAR); **no extra hardware**; and the unique feature, "**is that a person or a coat/pole/mannequin?**", for queues, doorways, a quiet person in a room, or a sleeping pet underfoot. Keep the claim modest: a short-range (about 0.5 to 1.5 m) "something alive is there" cue, not identification.

**Caution:** Kish-trained echolocators may find Echo's chirps conflict with their own clicks, or prefer their own. Test with them too, because they are the expert users.

## 3. Interaction design
- **Layered output (user picks the layer):**
  1. *Ambient:* soft spatial tone. Pan gives direction, pitch or pulse rate gives distance (faster means closer, like a parking sensor). It plays only when something is inside the chosen range (default 1.5 m), and is silent otherwise.
  2. *Haptic:* Core Haptics pulses, sharper and faster as things get closer. Use one distinct "heartbeat" pattern (two soft taps) for an alive target. Haptics alone must be fully usable, for deaf-blind users and noisy streets.
  3. *Speech, on demand:* a gesture or Action Button press gives "Person, about 1 metre, slightly left. Low confidence."
- **Alive cue must be separate from the obstacle cue** and never louder than it. A missed obstacle matters more than a missed person.
- **VoiceOver:** don't fight it. Use `.allowsDirectInteraction` for a scan area, post announcements with `UIAccessibility.post(.announcement)` at a lower priority than VoiceOver focus, duck Echo audio while VoiceOver speaks, and support Magic Tap (two-finger double-tap) to start/stop. Every control needs a label; no gesture should exist only as a custom gesture. Support Dynamic Type and high contrast for low-vision users.
- **AVAudioSession:** mix with others so navigation apps (BlindSquare, Apple Maps, Goodmaps) still talk. Route AirPods spatial audio with head tracking when available; otherwise use simple stereo.
- **Carry modes (selected in setup; each needs its own calibration):** chest harness or shirt clip, speaker forward (best and hands-free); lanyard (swings, needs motion compensation); hand scan (sweep like a flashlight; good for "who's there?"); pocket or bag (alive mode only, probably poor; be honest about it).
- **Onboarding (under 10 minutes, fully audio):** (1) safety statement, read once and confirmed; (2) "hold your hand in front of the phone, now move it away" to learn the distance sound; (3) wall test; (4) person test with a friend; (5) choose the output layer. Include a practice mode that can be replayed at any time.

## 4. Safety, liability, ethics
- **Main message, repeated in onboarding, the App Store text and help:** "Echo is a supplementary awareness aid. It does not detect drop-offs, stairs, curbs, holes, traffic or moving vehicles reliably. Always use your cane or guide dog and your usual orientation and mobility skills." Have a lawyer review the terms (limitation of liability, no medical-device claims). Avoid wording like "detects heartbeat" that sounds like a health claim, which could bring FDA or medical-device scrutiny. Say "motion consistent with breathing."
- **False negatives are the dangerous case.** The chirp, aimed forward, will mostly miss **downward drop-offs, stairs going down, curbs**, and thin poles or overhanging branches. Don't imply that silence means clear. Use a "low signal / can't see" cue (for example a soft tick) when echo quality is poor: noise, phone covered, wrong orientation.
- **Fail loudly:** distinct cues for mic interrupted (phone call, Siri), thermal throttling, low battery.
- **Privacy:** detecting people's breathing is sensitive. Process on-device only and store no audio by default. Keep any research logs opt-in, store echo features rather than raw audio, and delete them on request. Don't build person *identification* or tracking. Be ready to explain to bystanders: "It tells me someone is nearby, not who."
- **Animals:** check that 18 to 22 kHz at the levels used doesn't distress guide dogs. Test with dog handlers early.

## 5. Recruiting and running tests
- **Where to find testers:** [NFB research program](https://nfb.org/research) and its [participant solicitation form](https://www.nfb.org/research_participant_solicitation_request_form); ACB chapters and email lists; state and local blind associations; RNIB (UK); [AppleVis](https://www.applevis.com) forums (very active iOS testers); guide-dog schools; orientation and mobility (O&M) instructors, who are key co-designers.
- **Pay testers** (about $50 to $100 an hour plus travel or rideshare). Unpaid "help us out" requests come across badly. Offer accessible consent forms (plain text by email, readable with VoiceOver) and deliver TestFlight builds with fully labeled UI.
- **Protocol:**
  1. Remote interview (30 min): current aids, carry habits, what annoys them.
  2. Bench test, seated: distance and direction accuracy on known targets; person vs. coat on a rack vs. pillar, done blind (randomized, tester doesn't know which); measure hit rate, false alarms, latency.
  3. Controlled corridor with an **O&M instructor present as a spotter**, cane or dog always in use; obstacles at head height; record collisions and near misses with and without Echo.
  4. Real-world walk with a spotter.
  5. Questionnaires: System Usability Scale (SUS), NASA-TLX for mental workload, and an open debrief ("what would make you turn it off?").
- Test a mix of totally blind, low-vision, guide-dog users, cane users, older adults, at least one deaf-blind haptics-only user, and one trained echolocator. Start with 5 to 8 people per round and iterate.
- **Never** test without a sighted spotter near traffic, stairs or platforms.
