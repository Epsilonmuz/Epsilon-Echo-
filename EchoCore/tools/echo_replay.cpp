// echo_replay — run a recorded phone session (mic.wav from Echo's "Record sessions") through the exact
// same EchoCore on your Mac/PC. Prints one line per second: nearest obstacle + alive decision.
//
//   echo_replay Sessions/<stamp>/mic.wav [--alive] [--f1 20500] [--still]
//
// Motion: pass --still if you held the phone still (motion.csv gating is a TODO).
#include "echo/EchoEngine.h"
#include <cstdio>
#include <cstring>
#include <fstream>
#include <string>
#include <vector>

using namespace echo;

static bool readWav(const char* path, std::vector<float>& out, double& fs) {
    std::ifstream f(path, std::ios::binary);
    if (!f) return false;
    char riff[12]; f.read(riff, 12);
    if (std::strncmp(riff, "RIFF", 4) || std::strncmp(riff + 8, "WAVE", 4)) return false;
    uint16_t fmt = 0, ch = 0, bits = 0; uint32_t sr = 0;
    while (f) {
        char id[4]; uint32_t sz = 0; f.read(id, 4); f.read(reinterpret_cast<char*>(&sz), 4);
        if (!f) break;
        if (!std::strncmp(id, "fmt ", 4)) {
            std::vector<char> b(sz); f.read(b.data(), sz);
            std::memcpy(&fmt, &b[0], 2); std::memcpy(&ch, &b[2], 2); std::memcpy(&sr, &b[4], 4); std::memcpy(&bits, &b[14], 2);
        } else if (!std::strncmp(id, "data", 4)) {
            if (fmt != 3 || bits != 32) { std::fprintf(stderr, "expected float32 WAV\n"); return false; }
            if (sz == 0) { // header not patched (app killed): read to EOF
                const auto pos = f.tellg(); f.seekg(0, std::ios::end); sz = uint32_t(f.tellg() - pos); f.seekg(pos);
            }
            std::vector<float> all(sz / 4); f.read(reinterpret_cast<char*>(all.data()), (sz / 4) * 4);
            out.clear();
            for (size_t i = 0; i < all.size(); i += ch) out.push_back(all[i]);
            fs = sr; return true;
        } else f.seekg(sz, std::ios::cur);
    }
    return false;
}

int main(int argc, char** argv) {
    if (argc < 2) { std::fprintf(stderr, "usage: %s mic.wav [--alive] [--f1 Hz] [--still]\n", argv[0]); return 2; }
    bool aliveOn = false, still = false; double f1 = 22000;
    for (int i = 2; i < argc; ++i) {
        if (!std::strcmp(argv[i], "--alive")) aliveOn = true;
        else if (!std::strcmp(argv[i], "--still")) still = true;
        else if (!std::strcmp(argv[i], "--f1") && i + 1 < argc) f1 = std::atof(argv[++i]);
    }
    std::vector<float> x; double fs = 0;
    if (!readWav(argv[1], x, fs)) { std::fprintf(stderr, "could not read %s\n", argv[1]); return 1; }
    Config cfg; cfg.sampleRate = fs; cfg.f1 = f1;
    EchoEngine eng; eng.prepare(cfg); eng.setAliveMode(aliveOn);
    eng.setMotion(still ? 0.0 : 1.0, still ? 0.0 : 1.0);
    std::printf("%s: %.1f s @ %.0f Hz, band %.0f–%.0f Hz, %.1f cm/bin\n", argv[1], x.size() / fs, fs, cfg.f0, cfg.f1,
                cfg.rangePerBin() * 100);
    const int block = 1024; long nextPrint = long(fs);
    for (size_t i = 0; i + block <= x.size(); i += block) {
        eng.processInput(&x[i], block);
        if (long(i) >= nextPrint) {
            nextPrint += long(fs);
            const auto& s = eng.latest();
            std::printf("t=%5.1fs offset=%4d direct=%6.1f nearest=%s", i / fs, s.offset, s.directPathPeak,
                        s.nearest.valid ? (std::to_string(s.nearest.rangeM).substr(0, 5) + " m").c_str() : "  —   ");
            if (aliveOn) std::printf("  alive=%s %.0f/min cv=%.3f conc=%.2f rms=%.2fmm @%.2fm", toString(s.alive.state),
                                     s.alive.breathPerMin, s.alive.periodCv, s.alive.concentration, s.alive.motionRmsMm, s.alive.rangeM);
            std::printf("\n");
        }
    }
    return 0;
}
