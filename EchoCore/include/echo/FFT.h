// Echo — minimal in-place radix-2 complex FFT (portable; swap for vDSP later if profiling asks).
#pragma once
#include <cmath>
#include <complex>
#include <vector>
#include <cassert>

namespace echo {

using cfloat = std::complex<float>;

class FFT {
public:
    void prepare(int n) {
        assert(n > 1 && (n & (n - 1)) == 0);
        size = n;
        twiddles.resize(n / 2);
        for (int k = 0; k < n / 2; ++k)
            twiddles[k] = std::polar(1.0f, float(-2.0 * M_PI * k / n));
        rev.resize(n);
        int bits = 0; while ((1 << bits) < n) ++bits;
        for (int i = 0; i < n; ++i) {
            int r = 0;
            for (int b = 0; b < bits; ++b) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
            rev[i] = r;
        }
    }

    int getSize() const { return size; }

    // Forward transform (no scaling). inverse=true -> conjugate twiddles, scaled by 1/N.
    void perform(cfloat* data, bool inverse = false) const {
        const int n = size;
        for (int i = 0; i < n; ++i) if (i < rev[i]) std::swap(data[i], data[rev[i]]);
        for (int len = 2; len <= n; len <<= 1) {
            const int half = len / 2, step = n / len;
            for (int i = 0; i < n; i += len)
                for (int j = 0; j < half; ++j) {
                    cfloat w = twiddles[j * step];
                    if (inverse) w = std::conj(w);
                    const cfloat u = data[i + j], v = data[i + j + half] * w;
                    data[i + j] = u + v;
                    data[i + j + half] = u - v;
                }
        }
        if (inverse) { const float s = 1.0f / n; for (int i = 0; i < n; ++i) data[i] *= s; }
    }

private:
    int size = 0;
    std::vector<cfloat> twiddles;
    std::vector<int> rev;
};

inline int nextPow2(int v) { int p = 1; while (p < v) p <<= 1; return p; }

} // namespace echo
