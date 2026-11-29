// EchoCore → WebAssembly for the Echo Lab website. Same engine as the iPhone app, byte for byte.
#include "echo/EchoEngine.h"
#include "echo/RoomSim.h"
#include <emscripten/emscripten.h>
#include <memory>

using namespace echo;

static std::unique_ptr<EchoEngine> g_engine;
static std::unique_ptr<RoomSim> g_room;
static Config g_cfg;
static RoomParams g_room_params;

extern "C" {

EMSCRIPTEN_KEEPALIVE void echo_create(double sampleRate, double f1, double outputLevel) {
    g_cfg = Config{};
    g_cfg.sampleRate = sampleRate;
    g_cfg.f1 = f1;
    if (sampleRate < 46000.0) { g_cfg.f0 = 17000.0; g_cfg.f1 = std::min(f1, sampleRate * 0.45); }
    g_cfg.outputLevel = float(outputLevel);
    g_engine = std::make_unique<EchoEngine>();
    g_engine->prepare(g_cfg);
}

EMSCRIPTEN_KEEPALIVE int  echo_chirp_length() { return g_cfg.chirpLength; }
EMSCRIPTEN_KEEPALIVE void echo_chirp(float* out) {   // one period of the transmit signal, at output level
    const auto& tx = g_engine->getChirp().transmit();
    for (size_t i = 0; i < tx.size(); ++i) out[i] = tx[i] * g_cfg.outputLevel;
}
EMSCRIPTEN_KEEPALIVE void echo_process(const float* in, int n) { g_engine->processInput(in, n); }
EMSCRIPTEN_KEEPALIVE void echo_set_motion(double rot, double acc) { g_engine->setMotion(rot, acc); }
EMSCRIPTEN_KEEPALIVE void echo_set_alive(int on) { g_engine->setAliveMode(on != 0); }
EMSCRIPTEN_KEEPALIVE void echo_recalibrate() { g_engine->recalibrate(); }

// 20 doubles: quality, nearestValid, nearestRange, strengthDb, aliveState, conf, aliveRange, bpm, cv,
// rmsMm, concentration, held, smallBody, still, frames, offset, directPeak, rangePerBin, numBins, snr
EMSCRIPTEN_KEEPALIVE void echo_get(double* o) {
    const auto& s = g_engine->latest();
    const auto& a = s.alive;
    const double v[20] = { double(s.quality), double(s.nearest.valid), s.nearest.rangeM, s.nearest.strength,
        double(a.state), a.confidence, a.rangeM, a.breathPerMin, a.periodCv, a.motionRmsMm, a.concentration,
        double(a.held), double(a.smallBody), double(s.deviceStill), double(s.frames), double(s.offset),
        double(s.directPathPeak), g_cfg.rangePerBin(), double(g_engine->rangeProcessor().bins()), a.snr };
    for (int i = 0; i < 20; ++i) o[i] = v[i];
}
EMSCRIPTEN_KEEPALIVE int echo_mags(float* out, int maxN) {
    const auto& m = g_engine->rangeProcessor().getMagnitudes();
    const int n = std::min<int>(maxN, int(m.size()));
    for (int i = 0; i < n; ++i) out[i] = m[i];
    return n;
}

// ---- virtual room ----
EMSCRIPTEN_KEEPALIVE void room_create(int kind, double rangeM, double bpm, double ampMm, double echoAmp,
                                      double wallM, double noise, int seed) {
    g_room_params = RoomParams{};
    g_room_params.kind = TargetKind(kind); g_room_params.rangeM = rangeM; g_room_params.bpm = bpm;
    g_room_params.ampMm = ampMm; g_room_params.echoAmp = echoAmp; g_room_params.wallM = wallM;
    g_room_params.noise = noise; g_room_params.seed = unsigned(seed);
    g_room = std::make_unique<RoomSim>();
    g_room->prepare(g_cfg, g_room_params);
}
EMSCRIPTEN_KEEPALIVE void room_update(int kind, double rangeM, double bpm, double ampMm, double echoAmp,
                                      double wallM, double noise) {
    if (!g_room) return;
    RoomParams p = g_room_params;
    p.kind = TargetKind(kind); p.rangeM = rangeM; p.bpm = bpm; p.ampMm = ampMm; p.echoAmp = echoAmp;
    p.wallM = wallM; p.noise = noise;
    g_room_params = p; g_room->setParams(p);
}
EMSCRIPTEN_KEEPALIVE void room_generate(float* out, int n) { if (g_room) g_room->generate(out, n); }
EMSCRIPTEN_KEEPALIVE double room_motion_mm() { return g_room ? g_room->currentMotionMm() : 0; }

}
