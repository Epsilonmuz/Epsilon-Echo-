// Echo — "is something alive in front of me?" from breathing micro-motion in sonar phase.
//
// Physics: a reflector moving by Δ changes the echo phase by 4π·Δ/λ (λ ≈ 1.7 cm at 20 kHz), so 1–10 mm
// of chest motion is 0.7–7 rad — easy to see. Heartbeat skin motion (0.01–0.04 mm) is ~0.01–0.03 rad,
// so heartbeat is reported only as an optional "heartbeat-like rhythm" when it clearly stands out.
//
// Living vs not: breathing is periodic at 0.1–0.75 Hz but *irregular* (period varies > 2%);
// fans/washers are rigidly periodic; curtains/plants are aperiodic (no clear peak). We never report
// "nobody is there" — only "no breathing rhythm found".
#pragma once
#include "Config.h"
#include "FFT.h"
#include <vector>
#include <algorithm>
#include <numeric>

namespace echo {

enum class AliveState { Off, Warming, HoldStill, NoRhythm, SteadyMachine, AliveLikely };

struct AliveResult {
    AliveState state = AliveState::Off;
    double confidence   = 0.0;   // 0..1
    double rangeM       = 0.0;   // where the breathing reflector is
    double breathPerMin = 0.0;
    double periodCv     = 0.0;   // breath-to-breath variability
    double snr          = 0.0;
    double motionRmsMm  = 0.0;
    double concentration = 0.0;  // share of 0.05–3 Hz motion energy sitting in the breathing peak   // breathing-band motion of the reflector
    bool   heartLike    = false; // optional bonus, never a health measurement
    double heartPerMin  = 0.0;
    bool   held         = false; // true when reporting a recent detection during a quiet spell
    bool   smallBody    = false; // fast breathing: small animal or young child likely
};

inline const char* toString(AliveState s) {
    switch (s) {
        case AliveState::Off: return "off";
        case AliveState::Warming: return "listening";
        case AliveState::HoldStill: return "hold still";
        case AliveState::NoRhythm: return "no breathing rhythm found";
        case AliveState::SteadyMachine: return "steady machine-like motion";
        case AliveState::AliveLikely: return "living thing likely";
    }
    return "?";
}

class AliveDetector {
public:
    void prepare(const Config& c) {
        cfg = c;
        fr = c.frameRate();
        loBin = std::max(1, int(std::floor(c.aliveMinRange / c.rangePerBin())));
        hiBin = int(std::ceil(c.aliveMaxRange / c.rangePerBin()));
        nb = hiBin - loBin + 1;
        W = int(c.aliveWindowSec * fr);
        minFrames = int(12.0 * fr);
        hop = std::max(1, int(c.aliveHopSec * fr));
        ring.assign(size_t(nb) * W, {});
        M = nextPow2(2 * W);
        fft.prepare(M);
        spec.assign(M, {}); tmp.assign(M, {});
        series.assign(W, {}); binMag.assign(nb, 0.0); disp.assign(W, 0.0); power.assign(M / 2, 0.0); scratch.assign(M / 2, 0.0);
        reset();
    }

    void reset() {
        writePos = 0; stillFrames = 0; framesSinceAnalysis = 0;
        result = {}; result.state = AliveState::Warming;
        lastAliveFrame = -1e9; frameCount = 0; floorAvg = 0;
    }

    // Push one range profile (complex, from RangeProcessor) plus whether the phone was still this frame.
    // Returns true when a fresh analysis was run.
    bool push(const std::vector<cfloat>& profile, bool deviceStill, float noiseFloor = 0.0f) {
        ++frameCount;
        floorAvg = floorAvg <= 0 ? noiseFloor : 0.98 * floorAvg + 0.02 * noiseFloor;
        for (int i = 0; i < nb; ++i) ring[size_t(i) * W + writePos] = profile[loBin + i];
        writePos = (writePos + 1) % W;
        if (!deviceStill) { stillFrames = 0; framesSinceAnalysis = 0; result.state = AliveState::HoldStill; return false; }
        stillFrames = std::min(stillFrames + 1, W);
        if (stillFrames < minFrames) {
            if (!holding()) result.state = AliveState::Warming;
            return false;
        }
        if (++framesSinceAnalysis < hop) return false;
        framesSinceAnalysis = 0;
        analyse();
        return true;
    }

    const AliveResult& latest() const { return result; }

private:
    bool holding() const { return (frameCount - lastAliveFrame) < cfg.aliveHoldSec * fr; }

    // Unwrapped phase displacement (metres) of one bin's complex series around its fitted circle centre.
    // Falls back to principal-axis projection when the arc is too short for a stable circle fit.
    void displacement(int L) {
        double mx = 0, my = 0;
        for (int i = 0; i < L; ++i) { mx += series[i].real(); my += series[i].imag(); }
        mx /= L; my /= L;
        double sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
        double cxx = 0, cyy = 0, cxy = 0;
        for (int i = 0; i < L; ++i) {
            const double x = series[i].real() - mx, y = series[i].imag() - my, z = x * x + y * y;
            sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z;
        }
        cxx = sxx / L; cyy = syy / L; cxy = sxy / L;
        // Kåsa fit on centred data: solve [sxx sxy; sxy syy][a b] = 0.5[sxz syz]  (centre = (a,b)+mean)
        const double det = sxx * syy - sxy * sxy;
        bool circleOk = false; double a = 0, b = 0, r = 0;
        if (std::abs(det) > 1e-30) {
            a = 0.5 * (sxz * syy - syz * sxy) / det;
            b = 0.5 * (syz * sxx - sxz * sxy) / det;
            r = std::sqrt(a * a + b * b + sz / L);
            const double spread = std::sqrt(std::max(cxx, cyy));
            // A circle fit is only meaningful when the echo actually sweeps an arc. If the cloud is a tiny
            // blob (static reflector + noise), a fit would chase noise and invent "motion".
            const double meanMag = std::sqrt(mx * mx + my * my);
            circleOk = std::isfinite(r) && r > 0 && r < 25.0 * spread && spread > 0.1 * meanMag;
        }
        const double k = cfg.wavelength() / (4.0 * M_PI);
        if (circleOk) {
            double prev = 0, acc = 0;
            for (int i = 0; i < L; ++i) {
                const double ph = std::atan2(series[i].imag() - my - b, series[i].real() - mx - a);
                if (i == 0) { prev = ph; acc = ph; }
                else { double d = ph - prev; while (d > M_PI) d -= 2 * M_PI; while (d < -M_PI) d += 2 * M_PI; acc += d; prev = ph; }
                disp[i] = acc * k;
            }
        } else {
            // principal axis
            const double tr = cxx + cyy, dt = cxx * cyy - cxy * cxy;
            const double l1 = 0.5 * tr + std::sqrt(std::max(0.0, 0.25 * tr * tr - dt));
            double vx = cxy, vy = l1 - cxx;
            if (std::abs(vx) + std::abs(vy) < 1e-30) { vx = 1; vy = 0; }
            const double nrm = std::sqrt(vx * vx + vy * vy); vx /= nrm; vy /= nrm;
            const double mag = std::max(1e-30, std::sqrt(mx * mx + my * my));
            for (int i = 0; i < L; ++i)
                disp[i] = ((series[i].real() - mx) * vx + (series[i].imag() - my) * vy) / mag * k;
        }
        // remove linear trend
        double st = 0, sd = 0, stt = 0, std_ = 0;
        for (int i = 0; i < L; ++i) { st += i; sd += disp[i]; stt += double(i) * i; std_ += i * disp[i]; }
        const double den = L * stt - st * st;
        const double slope = den != 0 ? (L * std_ - st * sd) / den : 0, icpt = (sd - slope * st) / L;
        for (int i = 0; i < L; ++i) disp[i] -= slope * i + icpt;
    }

    // Hann-windowed, zero-padded power spectrum of disp[0..L).
    void spectrum(int L) {
        for (int i = 0; i < M; ++i) spec[i] = 0;
        for (int i = 0; i < L; ++i) spec[i] = float(disp[i] * (0.5 - 0.5 * std::cos(2 * M_PI * i / (L - 1))));
        fft.perform(spec.data());
        for (int i = 0; i < M / 2; ++i) power[i] = std::norm(spec[i]);
    }

    int hzToBin(double hz) const { return std::clamp(int(std::lround(hz * M / fr)), 0, M / 2 - 1); }
    double binToHz(double b) const { return b * fr / M; }

    double peakIn(double lo, double hi, int& at, double exclF = -1) const {
        double best = -1; at = hzToBin(lo);
        for (int k = hzToBin(lo); k <= hzToBin(hi); ++k) {
            if (exclF > 0) { // skip breathing harmonics 2f..5f (±0.06 Hz)
                bool skip = false;
                for (int h = 2; h <= 5; ++h) if (std::abs(binToHz(k) - h * exclF) < 0.06) skip = true;
                if (skip) continue;
            }
            if (k > 0 && k < M / 2 - 1 && power[k] >= power[k - 1] && power[k] >= power[k + 1] && power[k] > best) { best = power[k]; at = k; }
        }
        return best;
    }

    double medianIn(double lo, double hi) {
        int a = hzToBin(lo), b = hzToBin(hi), n = 0;
        for (int k = a; k <= b; ++k) scratch[n++] = power[k];
        std::nth_element(scratch.begin(), scratch.begin() + n / 2, scratch.begin() + n);
        return std::max(1e-40, scratch[n / 2]);
    }

    // Breath-to-breath period variability: band-pass by FFT mask, then rising zero crossings.
    double periodVariability(int L, double& rmsOut) {
        for (int i = 0; i < M; ++i) tmp[i] = i < L ? cfloat(float(disp[i])) : cfloat(0);
        fft.perform(tmp.data());
        const int a = hzToBin(cfg.breathLoHz), b = hzToBin(cfg.breathHiHz);
        for (int k = 0; k < M; ++k) { const int kk = k <= M / 2 ? k : M - k; if (kk < a || kk > b) tmp[k] = 0; }
        fft.perform(tmp.data(), true);
        double ss = 0; for (int i = 0; i < L; ++i) ss += double(tmp[i].real()) * tmp[i].real();
        rmsOut = std::sqrt(ss / L);
        std::vector<double> crossings;
        for (int i = 1; i < L; ++i) {
            const double y0 = tmp[i - 1].real(), y1 = tmp[i].real();
            if (y0 < 0 && y1 >= 0) crossings.push_back(i - 1 + y0 / (y0 - y1));
        }
        if (crossings.size() < 4) return -1;
        std::vector<double> per;
        for (size_t i = 1; i < crossings.size(); ++i) per.push_back(crossings[i] - crossings[i - 1]);
        const double m = std::accumulate(per.begin(), per.end(), 0.0) / per.size();
        double v = 0; for (double p : per) v += (p - m) * (p - m);
        return std::sqrt(v / per.size()) / m;
    }

    void analyse() {
        const int L = stillFrames;               // only the still part of the window
        double bestSnr = 0; int bestBin = -1, bestPk = 0;
        // Only bins holding a real echo: a noise-only bin has a random phase that fakes "motion".
        double maxMag = 0;
        for (int i = 0; i < nb; ++i) {
            double m = 0;
            for (int t = 0; t < L; ++t) m += std::abs(ring[size_t(i) * W + (writePos - L + t + W) % W]);
            binMag[i] = m / L; maxMag = std::max(maxMag, binMag[i]);
        }
        for (int i = 0; i < nb; ++i) {
            if (binMag[i] < cfg.aliveMinBinRel * maxMag) continue;
            // No real reflector here (empty space): noise phase is random and would fake a "rhythm".
            if (floorAvg > 0 && binMag[i] < floorAvg * std::pow(10.0, cfg.aliveMinEchoDb / 20.0)) continue;
            for (int t = 0; t < L; ++t) series[t] = ring[size_t(i) * W + (writePos - L + t + W) % W];
            displacement(L);
            spectrum(L);
            int pk; const double p = peakIn(cfg.breathLoHz, cfg.breathHiHz, pk);
            const double snr = p / medianIn(0.05, 3.0);
            if (snr > bestSnr) { bestSnr = snr; bestBin = i; bestPk = pk; }
        }
        AliveResult r;
        r.snr = bestSnr;
        if (bestBin < 0 || bestSnr < cfg.aliveSnrThresh) {
            r.state = AliveState::NoRhythm;
        } else {
            for (int t = 0; t < L; ++t) series[t] = ring[size_t(bestBin) * W + (writePos - L + t + W) % W];
            displacement(L);
            spectrum(L);
            // parabolic refine of breathing peak
            const double y0 = power[bestPk - 1], y1 = power[bestPk], y2 = power[bestPk + 1];
            const double den = y0 - 2 * y1 + y2, off = std::abs(den) > 0 ? 0.5 * (y0 - y2) / den : 0;
            const double fb = binToHz(bestPk + off);
            r.breathPerMin = fb * 60.0;
            {   // spectral concentration: breathing is a tone (+harmonics); sway/drift is broadband red noise
                const int w = std::max(2, int(std::ceil(0.04 * M / fr)));  // ±0.04 Hz
                double inPk = 0, tot = 0;
                for (int k = hzToBin(0.05); k <= hzToBin(3.0); ++k) {
                    tot += power[k];
                    for (int h = 1; h <= 3; ++h) if (std::abs(k - h * (bestPk + off)) <= w) { inPk += power[k]; break; }
                }
                r.concentration = tot > 0 ? inPk / tot : 0;
            }
            r.rangeM = (loBin + bestBin) * cfg.rangePerBin();
            double rms = 0;
            r.periodCv = periodVariability(L, rms);
            r.motionRmsMm = rms * 1000.0;
            int hk; const double hp = peakIn(cfg.heartLoHz, cfg.heartHiHz, hk, fb);
            const double hsnr = hp / medianIn(0.05, 3.0);
            if (cfg.reportHeartLike && hsnr > 2.0 * cfg.aliveSnrThresh) { r.heartLike = true; r.heartPerMin = binToHz(hk) * 60.0; }
            r.smallBody = r.breathPerMin > 40.0;
            if (r.periodCv < 0 || rms < cfg.aliveMinRmsM || r.concentration < cfg.aliveMinConcentration) {
                r.state = AliveState::NoRhythm;        // too few breaths or too little motion (noise)
            } else if (r.periodCv < cfg.machineCvThresh) {
                r.state = AliveState::SteadyMachine;
                r.confidence = 0.0;
            } else {
                r.state = AliveState::AliveLikely;
                r.confidence = 1.0 / (1.0 + std::exp(-(bestSnr - 2.0 * cfg.aliveSnrThresh) / cfg.aliveSnrThresh));
                lastAliveFrame = frameCount;
                lastAlive = r;
            }
        }
        if (r.state == AliveState::NoRhythm && holding()) { r = lastAlive; r.held = true;
            r.confidence *= 1.0 - (frameCount - lastAliveFrame) / (cfg.aliveHoldSec * fr); }
        result = r;
    }

    Config cfg;
    double fr = 0;
    int loBin = 0, hiBin = 0, nb = 0, W = 0, M = 0, minFrames = 0, hop = 1;
    int writePos = 0, stillFrames = 0, framesSinceAnalysis = 0;
    long frameCount = 0; double lastAliveFrame = -1e9, floorAvg = 0;
    std::vector<cfloat> ring, spec, tmp, series;
    std::vector<double> disp, power, scratch, binMag;
    FFT fft;
    AliveResult result, lastAlive;
};

} // namespace echo
