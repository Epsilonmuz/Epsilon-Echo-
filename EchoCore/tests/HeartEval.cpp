// Heartbeat accuracy harness: many heart rates × breathing rates × seeds in the virtual room.
#include "echo/EchoEngine.h"
#include "echo/RoomSim.h"
#include <cstdio>
#include <cstdlib>
#include <vector>
#include <string>
using namespace echo;

struct Res { double est; bool reported; bool stable; double snr; };

static Res runOne(double hr, double br, double ampMm, double noise, double range, unsigned seed) {
    Config c; EchoEngine e; e.prepare(c); e.setAliveMode(true); e.setMotion(0, 0);
    RoomParams p; p.kind = TargetKind::Breathing; p.rangeM = range; p.bpm = br; p.heartBpm = hr;
    p.heartAmpMm = ampMm; p.noise = noise; p.seed = seed;
    RoomSim room; room.prepare(c, p);
    std::vector<float> buf(1024);
    for (int i = 0; i < int(40.0 * c.sampleRate / 1024); ++i) { room.generate(buf.data(), 1024); e.processInput(buf.data(), 1024); }
    const auto& a = e.latest().alive;
    return { a.heartPerMin, a.heartLike, a.heartStable, a.heartSnr };
}

int main(int argc, char** argv) {
    const double amp = argc > 1 ? std::atof(argv[1]) : 0.03, noise = argc > 2 ? std::atof(argv[2]) : 0.0005;
    const double range = argc > 3 ? std::atof(argv[3]) : 1.0;
    const double hrs[] = {55, 68, 80, 95, 115}, brs[] = {10, 15, 22};
    int n = 0, reported = 0, within5 = 0, wrongReported = 0; double absErr = 0;
    for (double hr : hrs) for (double br : brs) for (unsigned s = 1; s <= 4; ++s) {
        const Res r = runOne(hr, br, amp, noise, range, s * 97 + unsigned(hr));
        ++n;
        if (std::getenv("VERBOSE")) std::printf("hr %3.0f br %2.0f -> est %5.1f snr %5.1f stable %d rep %d\n", hr, br, r.est, r.snr, r.stable, r.reported);
        if (r.reported) {
            ++reported; const double err = std::abs(r.est - hr); absErr += err;
            if (err <= 5) ++within5; else ++wrongReported;
        }
    }
    std::printf("heart amp %.3f mm, noise %.4f, range %.1f m: reported %d/%d (%.0f%%), within ±5/min %d/%d of reported (%.0f%%), "
                "wrong-but-reported %d, mean abs err %.1f/min\n", amp, noise, range, reported, n, 100.0 * reported / n,
                within5, reported, reported ? 100.0 * within5 / reported : 0, wrongReported, reported ? absErr / reported : 0);
    // CI gate:  HeartEval 0.03 0.0005 1.0 --gate
    if (argc > 4 && std::string(argv[4]) == "--gate") {
        const bool ok = reported >= 0.8 * n && within5 >= 0.9 * reported;
        std::printf("%s\n", ok ? "HEART GATE PASSED" : "HEART GATE FAILED");
        return ok ? 0 : 1;
    }
    return 0;
}
