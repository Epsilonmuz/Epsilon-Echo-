// Echo — simulated-room tests. Builds a virtual room (speaker->mic leakage, a wall, and a target that
// is a breathing person / a pillow / an oscillating fan / a curtain), streams it through EchoEngine
// exactly like the phone would, and checks range + alive decisions.
#include "echo/EchoEngine.h"
#include <cstdio>
#include <random>
#include <functional>
#include <memory>
#include <cstdlib>
#include <cstdint>
#include <string>

using namespace echo;

struct Path { double rangeM; double amp; std::function<double(double)> motion; }; // motion(t) metres

struct Scenario {
    std::string name;
    std::vector<Path> paths;
    bool phoneMoving = false;
    double seconds = 30.0;
};

struct Outcome { EchoSnapshot snap; double meanNearest; };

static void writeWav(const char* path, const std::vector<float>& x, int fs) {
    FILE* f = std::fopen(path, "wb"); if (!f) return;
    auto u32 = [&](uint32_t v) { std::fwrite(&v, 4, 1, f); }; auto u16 = [&](uint16_t v) { std::fwrite(&v, 2, 1, f); };
    const uint32_t bytes = uint32_t(x.size() * 4);
    std::fwrite("RIFF", 1, 4, f); u32(36 + bytes); std::fwrite("WAVEfmt ", 1, 8, f); u32(16); u16(3); u16(1);
    u32(fs); u32(fs * 4); u16(4); u16(32); std::fwrite("data", 1, 4, f); u32(bytes);
    std::fwrite(x.data(), 4, x.size(), f); std::fclose(f);
}

static Outcome run(const Scenario& sc, unsigned seed = 1, const char* dumpPath = nullptr) {
    std::vector<float> dump;
    Config cfg;
    EchoEngine eng; eng.prepare(cfg);
    eng.setAliveMode(true);
    const double fs = cfg.sampleRate;
    const double latency = 417.37;  // samples of round-trip I/O latency (unknown to the engine)
    const int block = 256;
    std::mt19937 rng(seed); std::normal_distribution<double> noise(0.0, 0.0005);
    std::vector<float> out(block), in(block);
    const Chirp& ch = eng.getChirp();
    const long total = long(sc.seconds * fs);
    double nearestSum = 0; int nearestN = 0;
    for (long s = 0; s < total; s += block) {
        eng.renderOutput(out.data(), block);   // keeps the engine's tx clock running
        for (int i = 0; i < block; ++i) {
            const double n = double(s + i), t = n / fs;
            double y = 0;
            // direct speaker->mic path (strong, ~2 samples)
            const double dd = n - latency - 2.0;
            y += 0.6 * cfg.outputLevel * ch.taperAt(dd) * std::cos(ch.phaseAt(dd));
            for (const auto& p : sc.paths) {
                const double r = p.rangeM + (p.motion ? p.motion(t) : 0.0);
                const double d = n - latency - 2.0 * r / kSpeedOfSound * fs - 2.0;
                y += p.amp * cfg.outputLevel * ch.taperAt(d) * std::cos(ch.phaseAt(d));
            }
            y += noise(rng);
            in[i] = float(y);
        }
        const double t = double(s) / fs;
        eng.setMotion(sc.phoneMoving && t > 5.0 ? 1.0 : 0.01, sc.phoneMoving && t > 5.0 ? 0.2 : 0.005);
        eng.processInput(in.data(), block);
        if (dumpPath) dump.insert(dump.end(), in.begin(), in.end());
        if (t > 3.0 && eng.latest().nearest.valid) { nearestSum += eng.latest().nearest.rangeM; ++nearestN; }
    }
    if (dumpPath) writeWav(dumpPath, dump, int(fs));
    return { eng.latest(), nearestN ? nearestSum / nearestN : -1 };
}

// Breathing with natural breath-to-breath variation, plus a tiny heartbeat.
static std::function<double(double)> breathing(double bpm, double ampM, unsigned seed) {
    auto phaseTable = std::make_shared<std::vector<double>>();
    std::mt19937 rng(seed); std::normal_distribution<double> jitter(0.0, 0.15);
    double ph = 0, f = bpm / 60.0;
    const double dt = 0.01;
    for (int i = 0; i < 100 * 120; ++i) {            // 120 s table at 100 Hz
        if (i % 300 == 0) f = (bpm / 60.0) * (1.0 + jitter(rng));
        ph += 2 * M_PI * f * dt;
        phaseTable->push_back(ph);
    }
    return [=](double t) {
        const size_t i = std::min(phaseTable->size() - 1, size_t(t * 100));
        const double p = (*phaseTable)[i];
        // asymmetric breath (faster inhale) + heartbeat 0.03 mm @ 72 bpm
        return ampM * (0.5 - 0.5 * std::cos(p) + 0.15 * std::sin(2 * p)) + 3e-5 * std::sin(2 * M_PI * 1.2 * t);
    };
}

// Aperiodic, gusty sway: low-pass filtered random walk.
static std::function<double(double)> curtain(unsigned seed) {
    auto tab = std::make_shared<std::vector<double>>();
    std::mt19937 rng(seed); std::normal_distribution<double> g(0.0, 1.0);
    double v = 0, x = 0;
    for (int i = 0; i < 100 * 120; ++i) { v = 0.97 * v + 0.03 * g(rng); x = 0.995 * x + 0.0004 * v; tab->push_back(x); }
    return [=](double t) { return (*tab)[std::min(tab->size() - 1, size_t(t * 100))]; };
}

int main() {
    int failures = 0;
    auto check = [&](bool ok, const char* what) { std::printf("  [%s] %s\n", ok ? "PASS" : "FAIL", what); if (!ok) ++failures; };

    const Path wall{2.2, 0.03, nullptr};
    std::vector<Scenario> scs = {
        {"person 1.0 m, 15 breaths/min", {wall, {1.0, 0.012, breathing(15, 0.004, 7)}}},
        {"child/dog 0.8 m, 28 breaths/min", {wall, {0.8, 0.006, breathing(28, 0.002, 9)}}},
        {"pillow 1.0 m (no motion)", {wall, {1.0, 0.012, nullptr}}},
        {"oscillating fan 1.0 m (rigid 0.3 Hz)", {wall, {1.0, 0.012, [](double t) { return 0.003 * std::sin(2 * M_PI * 0.3 * t); }}}},
        {"curtain 1.0 m (random sway)", {wall, {1.0, 0.012, curtain(11)}}},
        {"empty room (wall only)", {wall}},
        {"person 1.4 m, 12 breaths/min", {wall, {1.4, 0.008, breathing(12, 0.004, 5)}}},
        {"person but phone moving", {wall, {1.0, 0.012, breathing(15, 0.004, 7)}}, true},
    };

    for (auto& sc : scs) {
        std::printf("\n%s\n", sc.name.c_str());
        const char* dump = (std::getenv("ECHO_DUMP_WAV") && &sc == &scs[0]) ? std::getenv("ECHO_DUMP_WAV") : nullptr;
        const auto o = run(sc, 1, dump);
        const auto& a = o.snap.alive;
        std::printf("  offset=%d  direct-path peak/median=%.1f  nearest(mean)=%.3f m  frames=%ld\n",
                    o.snap.offset, o.snap.directPathPeak, o.meanNearest, o.snap.frames);
        std::printf("  alive: %s  conf=%.2f  range=%.2f m  breaths/min=%.1f  cv=%.3f  rms=%.2f mm  conc=%.2f  snr=%.1f  heartLike=%d (%.0f/min)%s\n",
                    toString(a.state), a.confidence, a.rangeM, a.breathPerMin, a.periodCv, a.motionRmsMm, a.concentration, a.snr,
                    a.heartLike, a.heartPerMin, a.smallBody ? "  [small body]" : "");
        const double expectR = sc.paths.back().rangeM;
        check(o.snap.offset >= 0, "calibrated chirp offset");
        if (sc.paths.size() >= 2) {   // wall at 2.2 m must show up as a second echo
            bool sawWall = false;
            for (int i = 0; i < o.snap.numEchoes; ++i) if (std::abs(o.snap.echoes[i].rangeM - 2.2) < 0.1) sawWall = true;
            check(sawWall, "back wall reported as a separate echo");
        }
        check(std::abs(o.meanNearest - expectR) < 0.10, "nearest obstacle within ±10 cm");
        if (sc.name.rfind("person 1.0", 0) == 0) {
            check(a.state == AliveState::AliveLikely, "detected as living");
            check(std::abs(a.breathPerMin - 15) < 2.0, "breathing rate within ±2/min");
            check(std::abs(a.rangeM - 1.0) < 0.15, "located the breathing at ~1 m");
        } else if (sc.name.rfind("child", 0) == 0) {
            check(a.state == AliveState::AliveLikely, "detected as living");
            check(std::abs(a.breathPerMin - 28) < 3.0, "breathing rate within ±3/min");
        } else if (sc.name.rfind("pillow", 0) == 0) {
            check(a.state != AliveState::AliveLikely, "pillow NOT called alive");
        } else if (sc.name.rfind("oscillating", 0) == 0) {
            check(a.state != AliveState::AliveLikely, "rigid fan NOT called alive");
        } else if (sc.name.rfind("empty", 0) == 0) {
            check(a.state != AliveState::AliveLikely, "empty room NOT called alive");
        } else if (sc.name.rfind("person 1.4", 0) == 0) {
            check(a.state == AliveState::AliveLikely, "far person detected as living");
        } else if (sc.name.rfind("curtain", 0) == 0) {
            check(a.state != AliveState::AliveLikely, "curtain NOT called alive");
        } else if (sc.name.rfind("person but", 0) == 0) {
            check(a.state == AliveState::HoldStill, "asks user to hold still");
        }
    }
    std::printf("\n%s (%d failure%s)\n", failures ? "FAILED" : "ALL PASSED", failures, failures == 1 ? "" : "s");
    return failures ? 1 : 0;
}
