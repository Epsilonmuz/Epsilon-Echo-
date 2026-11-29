// Echo — periodic FMCW chirp: transmit table, complex dechirp reference, and latency calibration.
#pragma once
#include "Config.h"
#include "FFT.h"
#include <vector>
#include <algorithm>

namespace echo {

class Chirp {
public:
    void prepare(const Config& c) {
        cfg = c;
        const int N = c.chirpLength;
        tx.assign(N, 0.0f);
        ref.assign(N, {});
        const double fs = c.sampleRate, k = c.bandwidth() / (N / fs);
        for (int n = 0; n < N; ++n) {
            const double t = n / fs;
            const double phi = 2.0 * M_PI * (c.f0 * t + 0.5 * k * t * t);
            double g = 1.0;
            if (n < c.edgeTaper)          g = 0.5 - 0.5 * std::cos(M_PI * n / c.edgeTaper);
            else if (n >= N - c.edgeTaper) g = 0.5 - 0.5 * std::cos(M_PI * (N - 1 - n) / c.edgeTaper);
            tx[n]  = float(g * std::cos(phi));
            ref[n] = std::polar(1.0f, float(-phi));
        }
        fft.prepare(N);
        work.assign(N, {});
    }

    // Phase of the transmitted chirp at an arbitrary (fractional) sample time — used by the simulator.
    double phaseAt(double sampleTime) const {
        const int N = cfg.chirpLength;
        double s = std::fmod(sampleTime, double(N)); if (s < 0) s += N;
        const double fs = cfg.sampleRate, k = cfg.bandwidth() / (N / fs), t = s / fs;
        return 2.0 * M_PI * (cfg.f0 * t + 0.5 * k * t * t);
    }
    float taperAt(double sampleTime) const {
        const int N = cfg.chirpLength, T = cfg.edgeTaper;
        double s = std::fmod(sampleTime, double(N)); if (s < 0) s += N;
        if (s < T) return float(0.5 - 0.5 * std::cos(M_PI * s / T));
        if (s >= N - T) return float(0.5 - 0.5 * std::cos(M_PI * (N - 1 - s) / T));
        return 1.0f;
    }

    const std::vector<float>&  transmit()  const { return tx; }
    const std::vector<cfloat>& reference() const { return ref; }
    int length() const { return cfg.chirpLength; }

    // Estimate where chirps start in the input stream (mod N) from a block of >= 2 periods of input.
    // The direct speaker->mic path dominates, so the correlation peak marks "range zero".
    // Returns offset in [0, N) such that input index i starts a chirp frame when (i - offset) % N == 0.
    int estimateOffset(const float* input, int numSamples, float* peakToMedian = nullptr) {
        const int N = cfg.chirpLength;
        std::fill(work.begin(), work.end(), cfloat{});
        const int periods = numSamples / N;
        for (int p = 0; p < periods; ++p)
            for (int n = 0; n < N; ++n) work[n] += input[p * N + n];
        std::vector<cfloat> t(N);
        for (int n = 0; n < N; ++n) t[n] = tx[n];
        fft.perform(work.data()); fft.perform(t.data());
        for (int n = 0; n < N; ++n) work[n] *= std::conj(t[n]);
        fft.perform(work.data(), true);
        int best = 0; float bestMag = -1.0f;
        std::vector<float> mags(N);
        for (int n = 0; n < N; ++n) { mags[n] = std::abs(work[n]); if (mags[n] > bestMag) { bestMag = mags[n]; best = n; } }
        if (peakToMedian) {
            std::nth_element(mags.begin(), mags.begin() + N / 2, mags.end());
            *peakToMedian = bestMag / std::max(1e-12f, mags[N / 2]);
        }
        return best;
    }

private:
    Config cfg;
    std::vector<float> tx;
    std::vector<cfloat> ref, work;
    FFT fft;
};

} // namespace echo
