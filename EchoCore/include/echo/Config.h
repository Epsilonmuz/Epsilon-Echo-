// Echo — sonar core configuration
// Epsilon Sounds. Header-only, C++17, no allocation after prepare().
#pragma once

namespace echo {

constexpr double kSpeedOfSound = 343.0; // m/s at ~20 °C

struct Config {
    double sampleRate   = 48000.0;
    double f0           = 18000.0;  // chirp start (Hz)
    double f1           = 22000.0;  // chirp end   (Hz)  — lowered to ~20500 on phones that roll off
    int    chirpLength  = 2048;     // samples per chirp (power of 2). 2048 @48k = 42.7 ms, 23.4 frames/s
    int    edgeTaper    = 48;       // raised-cosine fade at each chirp edge (kills audible clicks)
    float  outputLevel  = 0.25f;    // linear. Keep low: pets and some kids hear 18–22 kHz.

    // Navigation
    double navMinRange  = 0.25;     // m — closer than this is speaker→mic leakage
    double navMaxRange  = 3.0;      // m
    double navThreshDb  = 12.0;     // detection threshold above median floor

    // Alive detection (breathing / heartbeat micro-motion)
    double aliveMinRange   = 0.35;  // m
    double aliveMaxRange   = 1.5;   // m
    double aliveWindowSec  = 20.0;  // analysis window
    double aliveHopSec     = 1.0;   // re-analyse every hop
    double breathLoHz      = 0.10;  // 6 breaths/min
    double breathHiHz      = 0.75;  // 45 breaths/min (covers kids, dogs, cats at rest)
    double heartLoHz       = 0.80;
    double heartHiHz       = 2.50;
    double aliveSnrThresh  = 8.0;   // breathing-peak power / median band power
    double aliveMinBinRel  = 0.10;
    double aliveMinEchoDb  = 15.0;  // candidate echo must stand >= 15 dB above the range-profile noise floor  // candidate echo must be within 20 dB of the strongest echo in range
    bool   reportHeartLike = true;  // "heartbeat-like rhythm" shown only when stable; research feature, not medical
    double heartBandLoHz   = 1.6;   // listen for the systolic "knock" above breathing's overtones
    double heartBandHiHz   = 6.0;
    double heartMinBpm     = 43.0;
    double heartMaxBpm     = 150.0;
    double heartSnrThresh  = 3.0;   // harmonic-sum score vs median candidate score
    double aliveMinRmsM    = 0.00015; // breathing-band motion must be >= 0.15 mm RMS (chest moves 1–10 mm)
    double aliveMinConcentration = 0.45; // breathing energy must be concentrated in its rhythm
    double machineCvThresh = 0.02;
    int    machineMinPeriods = 5;   // need >= 5 steady cycles before calling something a machine
    double heartUniqueHarmRatio = 4.0; // a lower heart rate's own harmonics must be 4x the band median  // period variation below this = steady machine (fan, washer)
    double aliveHoldSec    = 60.0;  // keep "alive" through breath-holds / quiet breathing

    // Motion gating (device must be still for alive analysis)
    double stillRotRate = 0.20;     // rad/s
    double stillAccel   = 0.04;     // g (user acceleration, gravity removed)

    double centreFrequency() const { return 0.5 * (f0 + f1); }
    double bandwidth()       const { return f1 - f0; }
    double rangePerBin()     const { return kSpeedOfSound / (2.0 * bandwidth()); }
    double frameRate()       const { return sampleRate / chirpLength; }
    double wavelength()      const { return kSpeedOfSound / centreFrequency(); }
};

} // namespace echo
