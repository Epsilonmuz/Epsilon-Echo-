// Echo — streaming engine. The app calls:
//   renderOutput()   from the audio output callback (real-time safe: table lookup only)
//   processInput()   from the mic tap / processing queue (frames, FFTs, analysis)
//   setMotion()      from CoreMotion (~100 Hz)
// and reads latest() for the UI / spatial cues / haptics.
#pragma once
#include "RangeProcessor.h"
#include "AliveDetector.h"
#include <atomic>

namespace echo {

enum class EchoQuality { Calibrating, Good, Weak, Clipping };

struct EchoSnapshot {
    EchoQuality quality = EchoQuality::Calibrating;
    Obstacle    nearest;
    Obstacle    echoes[4];        // up to 4 distinct echoes this frame, nearest first
    int         numEchoes = 0;
    AliveResult alive;
    bool        deviceStill = false;
    long        frames = 0;
    int         offset = -1;       // calibrated chirp offset in the input stream
    float       directPathPeak = 0;
};

class EchoEngine {
public:
    void prepare(const Config& c) {
        cfg = c;
        chirp.prepare(c);
        range.prepare(c, chirp);
        alive.prepare(c);
        N = c.chirpLength;
        calib.assign(size_t(N) * 6, 0.0f);
        frame.assign(N, 0.0f);
        calibFill = 0; offset = -1; inputIndex = 0; frameFill = 0; outPos = 0;
        snap = {};
        aliveEnabled = false;
        level.store(c.outputLevel);
    }

    // ---- output (real-time) ----
    void renderOutput(float* out, int numSamples) {
        const auto& tx = chirp.transmit();
        const float g = transmitting.load(std::memory_order_relaxed) ? level.load(std::memory_order_relaxed) : 0.0f;
        for (int i = 0; i < numSamples; ++i) { out[i] = g * tx[outPos]; if (++outPos == N) outPos = 0; }
    }
    void setTransmitting(bool on) { transmitting.store(on); }
    void setOutputLevel(float lin) { level.store(lin); }   // e.g. lower in pet-friendly mode

    // ---- motion ----
    void setMotion(double rotationRateRadPerSec, double userAccelG) {
        still.store(rotationRateRadPerSec < cfg.stillRotRate && userAccelG < cfg.stillAccel);
    }

    void setAliveMode(bool on) { if (on && !aliveEnabled) alive.reset(); aliveEnabled = on; }

    // ---- input ----
    void processInput(const float* in, int numSamples) {
        for (int i = 0; i < numSamples; ++i) {
            const float x = in[i];
            if (std::abs(x) > 0.98f) ++clipCount;
            if (offset < 0) {                      // gather input until we can calibrate
                if (calibFill == 0) calibStart = inputIndex;
                calib[calibFill++] = x;
                if (calibFill == int(calib.size())) calibrate();
                ++inputIndex;
                continue;
            }
            if (frameFill == 0 && ((inputIndex - offset) % N) != 0) { ++inputIndex; continue; }
            frame[frameFill++] = x;
            ++inputIndex;
            if (frameFill == N) { frameFill = 0; onFrame(); }
        }
    }

    // Re-run latency/direct-path calibration (e.g. after an audio route change).
    void recalibrate() { offset = -1; calibFill = 0; frameFill = 0; snap.quality = EchoQuality::Calibrating; }

    const EchoSnapshot& latest() const { return snap; }
    const RangeProcessor& rangeProcessor() const { return range; }
    const AliveDetector& aliveDetector() const { return alive; }
    const Chirp& getChirp() const { return chirp; }
    const Config& config() const { return cfg; }

private:
    void calibrate() {
        // skip first period (filters/AGC settling), use the rest
        float p2m = 0;
        const int o = chirp.estimateOffset(calib.data() + N, int(calib.size()) - N, &p2m);
        snap.directPathPeak = p2m;
        if (p2m < 6.0f) { calibFill = 0; snap.quality = EchoQuality::Weak; return; } // no clean chirp heard: retry
        // o is relative to calib[N], whose absolute input index is calibStart + N
        offset = int((calibStart + N + o) % N);
        snap.offset = offset;
        snap.quality = EchoQuality::Good;
    }

    void onFrame() {
        range.process(frame.data());
        const bool st = still.load();
        snap.deviceStill = st;
        snap.nearest = range.nearestObstacle();   // also refreshes range.noiseFloor()
        snap.numEchoes = range.obstacles(snap.echoes, 4);
        if (aliveEnabled) { alive.push(range.getProfile(), st, range.noiseFloor()); snap.alive = alive.latest(); }
        else snap.alive = {};
        snap.quality = clipCount > N / 50 ? EchoQuality::Clipping
                     : (range.noiseFloor() < 1e-7f ? EchoQuality::Weak : EchoQuality::Good);
        clipCount = 0;
        ++snap.frames;
    }

    Config cfg;
    Chirp chirp;
    RangeProcessor range;
    AliveDetector alive;
    int N = 0;
    std::vector<float> calib, frame;
    int calibFill = 0, frameFill = 0, offset = -1, outPos = 0, clipCount = 0;
    long inputIndex = 0, calibStart = 0;
    bool aliveEnabled = false;
    std::atomic<bool> transmitting{true}, still{true};
    std::atomic<float> level{0.25f};
    EchoSnapshot snap;
};

} // namespace echo
