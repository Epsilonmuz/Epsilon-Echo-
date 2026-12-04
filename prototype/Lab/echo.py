"""Bench experiment using a known pulse, a direct arrival and a distinct echo."""
import argparse
import math
import wave
from pathlib import Path

import numpy as np


def write(path, samples, rate):
    pcm = (np.clip(samples, -1, 1) * 32767).astype("<i2")
    with wave.open(str(path), "wb") as f:
        f.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        f.writeframes(pcm.tobytes())


def read(path):
    with wave.open(str(path), "rb") as f:
        if f.getnchannels() != 1 or f.getsampwidth() != 2:
            raise ValueError("Use mono 16-bit PCM WAV.")
        return f.getframerate(), np.frombuffer(f.readframes(f.getnframes()), dtype="<i2").astype(float) / 32768


def estimate(pulse, recording, rate):
    if len(recording) < len(pulse) or not np.any(pulse):
        raise ValueError("Insufficient signal.")
    corr = abs(np.correlate(recording, pulse, mode="valid"))
    direct = int(np.argmax(corr))  # Bench assumption: direct arrival is strongest.
    start = direct + max(len(pulse), math.ceil(2 * 0.35 / 343 * rate))
    end = min(len(corr), direct + int(2 * 2.5 / 343 * rate) + 1)
    if end <= start or corr[direct] == 0:
        return None
    peak = start + int(np.argmax(corr[start:end]))
    if corr[peak] < max(0.12 * corr[direct], 8 * np.median(corr)):
        return None
    return 343 * (peak - direct) / (2 * rate)


def demo(folder):
    folder.mkdir(exist_ok=True, parents=True)
    rate = 48000
    t = np.arange(72) / rate
    pulse = 0.25 * np.hanning(len(t)) * np.sin(2*np.pi*(1800*t + 0.5*(6500/0.0015)*t*t))
    write(folder / "reference.wav", pulse, rate)
    rng = np.random.default_rng(42)
    for distance in (0.5, 1.0, 2.0):
        signal = rng.normal(0, 0.0004, 4096)
        direct = 450
        reflected = direct + round(2*distance*rate/343)
        signal[direct:direct+len(t)] += pulse
        signal[reflected:reflected+len(t)] += 0.4*pulse
        path = folder / f"simulated-{distance:.1f}m.wav"
        write(path, signal, rate)
        _, recorded = read(path)
        result = estimate(pulse, recorded, rate)
        assert result is not None and abs(result-distance) < 0.01
        print(f"Simulated {distance:.1f} m, estimated {result:.3f} m")
    signal = np.zeros(4096)
    signal[450:450+len(t)] = pulse
    assert estimate(pulse, signal, rate) is None
    assert estimate(pulse, np.zeros_like(signal), rate) is None
    # Play the iOS distance code in near/far order without requiring Xcode.
    parts = []
    for distance in (0.5, 2.0, 0.5, 2.0):
        interval = 0.12 + 0.15*distance
        cue = np.zeros(int((2*interval+0.04)*rate))
        local = np.arange(round(0.035*rate))/rate
        burst = 0.12*np.sin(np.pi*local/0.035)**2*np.sin(2*np.pi*850*local)
        for p in range(3):
            i = round(p*interval*rate)
            cue[i:i+len(burst)] = burst
        parts.extend((cue, np.zeros(rate//2)))
    write(folder / "Listen-Near-Far.wav", np.concatenate(parts), rate)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--demo", type=Path)
    parser.add_argument("--recording", type=Path)
    parser.add_argument("--reference", type=Path)
    args = parser.parse_args()
    if args.demo:
        demo(args.demo)
    elif args.reference and args.recording:
        rate, pulse = read(args.reference)
        other, recording = read(args.recording)
        if rate != other:
            parser.error("Sample rates must match.")
        distance = estimate(pulse, recording, rate)
        print("No distinct candidate echo." if distance is None else f"Candidate reflector: {distance:.2f} m")
    else:
        parser.error("Choose --demo DIRECTORY or --reference WAV --recording WAV.")
