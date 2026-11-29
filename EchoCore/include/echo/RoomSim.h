// Echo — virtual room for tests and the web lab: speaker->mic leakage, a back wall, and one target that
// can be a breathing person/animal, a still object, a rigid oscillating fan, or a swaying curtain.
#pragma once
#include "Chirp.h"
#include <random>

namespace echo {

enum class TargetKind { None = 0, Breathing = 1, Still = 2, Fan = 3, Curtain = 4 };

struct RoomParams {
    TargetKind kind   = TargetKind::Breathing;
    double rangeM     = 1.0;
    double echoAmp    = 0.012;   // relative to the transmitted level
    double bpm        = 15.0;    // breathing rate (or fan rate ×60)
    double ampMm      = 4.0;     // chest / fan displacement
    double jitter     = 0.15;    // breath-to-breath variation
    double wallM      = 2.2;     // 0 = no wall
    double wallAmp    = 0.03;
    double noise      = 0.0005;
    double latency    = 417.37;  // samples, unknown to the engine
    double heartBpm   = 72.0;    // breathing targets also carry a heartbeat
    double heartAmpMm = 0.03;    // chest-wall heartbeat motion (0.01–0.04 mm typical)
    double hrv        = 0.03;    // beat-to-beat variation
    unsigned seed     = 7;
};

class RoomSim {
public:
    void prepare(const Config& c, const RoomParams& p) {
        cfg = c; prm = p; chirp.prepare(c); n = 0;
        rng.seed(p.seed);
        breathPhase = 0; f = p.bpm / 60.0; nextJitter = 0;
        cv = 0; cx = 0; lastMotionT = -1; motionCache = 0; lastBeat = -10; nextBeat = 0.3;
    }
    void setParams(const RoomParams& p) { const bool reseed = p.seed != prm.seed; prm = p; if (reseed) rng.seed(p.seed); }

    // Generates the mic signal for the next `count` samples (as if the engine's chirps were playing).
    void generate(float* out, int count) {
        std::normal_distribution<double> noise(0.0, prm.noise);
        const double fs = cfg.sampleRate, lvl = cfg.outputLevel;
        for (int i = 0; i < count; ++i, ++n) {
            const double t = n / fs;
            double y = 0;
            y += 0.6 * lvl * echoAt(n - prm.latency - 2.0);
            if (prm.wallM > 0) y += prm.wallAmp * lvl * echoAt(n - prm.latency - delay(prm.wallM) - 2.0);
            if (prm.kind != TargetKind::None) {
                const double r = prm.rangeM + motion(t);
                y += prm.echoAmp * lvl * echoAt(n - prm.latency - delay(r) - 2.0);
            }
            out[i] = float(y + noise(rng));
        }
    }

    double currentMotionMm() const { return motionCache * 1000.0; }

private:
    double delay(double r) const { return 2.0 * r / kSpeedOfSound * cfg.sampleRate; }
    double echoAt(double s) const { return chirp.taperAt(s) * std::cos(chirp.phaseAt(s)); }

    double motion(double t) {
        if (t == lastMotionT) return motionCache;
        const double dt = lastMotionT < 0 ? 0 : t - lastMotionT;
        lastMotionT = t;
        const double a = prm.ampMm / 1000.0;
        switch (prm.kind) {
            case TargetKind::Breathing: {
                nextJitter -= dt;
                if (nextJitter <= 0) { std::normal_distribution<double> j(0, prm.jitter); f = prm.bpm / 60.0 * (1 + j(rng)); nextJitter = 3.0; }
                breathPhase += 2 * M_PI * f * dt;
                motionCache = a * (0.5 - 0.5 * std::cos(breathPhase) + 0.15 * std::sin(2 * breathPhase));
                if (prm.heartAmpMm > 0 && prm.heartBpm > 0) {   // systolic pulse + smaller dicrotic bump
                    if (t >= nextBeat) { std::normal_distribution<double> j(0, prm.hrv);
                        lastBeat = nextBeat; nextBeat += 60.0 / prm.heartBpm * (1 + j(rng)); }
                    const double u = t - lastBeat;
                    motionCache += prm.heartAmpMm / 1000.0 * (std::exp(-std::pow((u - 0.10) / 0.06, 2))
                                                             + 0.35 * std::exp(-std::pow((u - 0.38) / 0.08, 2)));
                }
                break;
            }
            case TargetKind::Fan: motionCache = a * std::sin(2 * M_PI * prm.bpm / 60.0 * t); break;
            case TargetKind::Curtain: {
                // smooth random sway (updates at most 100×/s)
                if (std::floor(t * 100) != std::floor((t - dt) * 100)) {
                    std::normal_distribution<double> g(0, 1);
                    cv = 0.97 * cv + 0.03 * g(rng); cx = 0.995 * cx + 0.0004 * cv * (prm.ampMm / 4.0);
                }
                motionCache = cx; break;
            }
            default: motionCache = 0;
        }
        return motionCache;
    }

    Config cfg; RoomParams prm; Chirp chirp; long n = 0;
    std::mt19937 rng;
    double breathPhase = 0, f = 0.25, nextJitter = 0, cv = 0, cx = 0, lastMotionT = -1, motionCache = 0;
    double lastBeat = -10, nextBeat = 0.3;
};

} // namespace echo
