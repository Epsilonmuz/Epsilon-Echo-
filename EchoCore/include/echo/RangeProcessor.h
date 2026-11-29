// Echo — dechirp one aligned frame into a complex range profile, cancel leakage, find obstacles.
#pragma once
#include "Chirp.h"
#include <algorithm>

namespace echo {

struct Obstacle {
    bool   valid    = false;
    double rangeM   = 0.0;
    float  strength = 0.0f;   // dB above floor
};

class RangeProcessor {
public:
    void prepare(const Config& c, const Chirp& chirp) {
        cfg = c;
        N = c.chirpLength;
        fft.prepare(N);
        buf.assign(N, {});
        win.assign(N, 0.0f);
        for (int n = 0; n < N; ++n) win[n] = float(0.5 - 0.5 * std::cos(2.0 * M_PI * n / (N - 1)));
        ref = chirp.reference().data();
        numBins = int(std::ceil(std::max(c.navMaxRange, c.aliveMaxRange) / c.rangePerBin())) + 4;
        profile.assign(numBins, {});
        leakage.assign(numBins, {});
        mags.assign(numBins, 0.0f);
        scratch.assign(numBins, 0.0f);
        framesSeen = 0;
    }

    // frame: N input samples aligned to a chirp start. Fills profile() (complex, bin = range/rangePerBin).
    void process(const float* frame) {
        for (int n = 0; n < N; ++n) buf[n] = frame[n] * win[n] * ref[n];
        fft.perform(buf.data());
        // A target at range R beats at a *negative* frequency of 2RB/c bins.
        for (int b = 0; b < numBins; ++b) profile[b] = buf[(N - b) % N] * (2.0f / N);

        // Leakage (speaker->mic path + phone body) is fixed relative to the phone, while real echoes
        // change as the phone moves. A slow average of the near bins tracks it; subtract it there.
        const float a = framesSeen < 20 ? 0.2f : 0.01f;
        const int leakBins = int(std::ceil(cfg.navMinRange / cfg.rangePerBin())) + 2;
        for (int b = 0; b < std::min(leakBins, numBins); ++b) {
            leakage[b] += a * (profile[b] - leakage[b]);
            profile[b] -= leakage[b];
        }
        ++framesSeen;
    }

    // Nearest obstacle in navigation range (first peak above the median floor + threshold).
    Obstacle nearestObstacle() {
        const double rpb = cfg.rangePerBin();
        const int lo = int(std::ceil(cfg.navMinRange / rpb));
        const int hi = std::min(numBins - 2, int(cfg.navMaxRange / rpb));
        for (int b = 0; b < numBins; ++b) mags[b] = std::abs(profile[b]);
        for (int b = lo; b <= hi; ++b) scratch[b - lo] = mags[b];
        const int cnt = hi - lo + 1;
        std::nth_element(scratch.begin(), scratch.begin() + cnt / 2, scratch.begin() + cnt);
        floor = std::max(1e-9f, scratch[cnt / 2]);
        const float thresh = floor * float(std::pow(10.0, cfg.navThreshDb / 20.0));
        Obstacle o;
        for (int b = lo; b <= hi; ++b)
            if (mags[b] > thresh && mags[b] >= mags[b - 1] && mags[b] >= mags[b + 1]) {
                // parabolic interpolation on magnitude for sub-bin range
                const float y0 = mags[b - 1], y1 = mags[b], y2 = mags[b + 1];
                const float den = y0 - 2 * y1 + y2;
                const float off = std::abs(den) > 1e-12f ? 0.5f * (y0 - y2) / den : 0.0f;
                o.valid = true;
                o.rangeM = (b + off) * rpb;
                o.strength = 20.0f * std::log10(y1 / floor);
                break;
            }
        return o;
    }

    // Up to maxN distinct echoes (call after nearestObstacle(), which refreshes magnitudes and floor).
    // Peaks must be >= minSepM apart; each must clear the same threshold. Sorted by range.
    int obstacles(Obstacle* out, int maxN, double minSepM = 0.18) const {
        const double rpb = cfg.rangePerBin();
        const int lo = int(std::ceil(cfg.navMinRange / rpb));
        const int hi = std::min(numBins - 2, int(cfg.navMaxRange / rpb));
        const float thresh = floor * float(std::pow(10.0, cfg.navThreshDb / 20.0));
        int n = 0; int lastBin = -1000;
        const int sep = std::max(2, int(minSepM / rpb));
        for (int b = lo; b <= hi && n < maxN; ++b) {
            if (!(mags[b] > thresh && mags[b] >= mags[b - 1] && mags[b] >= mags[b + 1])) continue;
            // range sidelobes: a peak right after a much stronger one is part of it
            if (b - lastBin < sep) { if (n > 0 && mags[b] > mags[lastBin]) { --n; } else continue; }
            const float y0 = mags[b - 1], y1 = mags[b], y2 = mags[b + 1], den = y0 - 2 * y1 + y2;
            const float off = std::abs(den) > 1e-12f ? 0.5f * (y0 - y2) / den : 0.0f;
            out[n].valid = true; out[n].rangeM = (b + off) * rpb; out[n].strength = 20.0f * std::log10(y1 / floor);
            ++n; lastBin = b;
        }
        return n;
    }

    const std::vector<cfloat>& getProfile() const { return profile; }
    const std::vector<float>&  getMagnitudes() const { return mags; }
    float noiseFloor() const { return floor; }
    int   bins() const { return numBins; }

private:
    Config cfg;
    int N = 0, numBins = 0;
    long framesSeen = 0;
    float floor = 1e-9f;
    FFT fft;
    const cfloat* ref = nullptr;
    std::vector<cfloat> buf, profile, leakage;
    std::vector<float> win, mags, scratch;
};

} // namespace echo
