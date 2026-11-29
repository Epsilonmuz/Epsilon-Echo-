"""Local research instrument. Analyze a fingertip movie or demodulated sonar phase."""
import argparse
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np
from scipy import signal

RATE = 30
SECONDS = 24


def estimate(trace):
    """Require a dominant, repeatable candidate in three overlapping segments."""
    x = np.asarray(trace, dtype=float)
    if len(x) < RATE * SECONDS or not np.isfinite(x).all() or np.ptp(x) < 1e-6:
        return None
    x = signal.detrend(x[:RATE * SECONDS])
    sos = signal.butter(3, [0.7, 3.0], fs=RATE, btype="bandpass", output="sos")
    filtered = signal.sosfiltfilt(sos, x)
    if np.std(filtered) < 0.12 * np.std(x):
        return None
    rates = []
    for start in (0, 6, 12):
        segment = filtered[start*RATE:(start+12)*RATE]
        freqs, power = signal.periodogram(segment, RATE, window="hann", nfft=4096)
        band = (freqs >= 0.8) & (freqs <= 2.8)
        peak = freqs[band][np.argmax(power[band])]
        near = np.abs(freqs-peak) < 0.15
        if power[near & band].sum() < 0.60 * power[band].sum():
            return None
        rates.append(60 * peak)
    return round(np.median(rates)) if np.ptp(rates) <= 5 else None


def movie_trace(path):
    # Normalize variable frame timing, then average RGB for a central patch.
    args = ["ffmpeg", "-v", "error", "-nostdin", "-i", str(path.resolve()), "-an",
            "-vf", "fps=30,crop=iw/3:ih/3,scale=1:1:flags=area", "-frames:v",
            str(RATE*SECONDS), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    rgb = np.frombuffer(subprocess.check_output(args), dtype=np.uint8).reshape(-1, 3)
    if len(rgb) < RATE*SECONDS:
        return []
    red, green, blue = rgb.T.astype(float)
    covered = (red > 1.15 * green) & (red > 1.15 * blue) & (green > 5) & (green < 250)
    if covered.mean() < 0.95:
        return []
    return green


def render_rate(path, bpm):
    sr = 22050
    t = np.arange(int(0.13*sr))/sr
    pulse = 0.20*np.sin(2*np.pi*145*t)*np.sin(np.pi*t/t[-1])**2
    audio = np.zeros(int(sr*(7*60/bpm + 0.15)))
    for beat in range(8):
        i = round(beat*60/bpm*sr)
        audio[i:i+len(t)] += pulse
    with wave.open(str(path), "wb") as f:
        f.setparams((1, 2, sr, 0, "NONE", "not compressed"))
        f.writeframes((audio*32767).astype("<i2").tobytes())


def self_test():
    t = np.arange(RATE*SECONDS)/RATE
    rng = np.random.default_rng(17)
    for bpm in (54, 72, 108, 144):
        phase = 0.12*np.sin(2*np.pi*t*bpm/60) + 0.3*np.sin(2*np.pi*t*0.24)
        assert abs(estimate(phase + rng.normal(0, 0.01, len(t))) - bpm) <= 1
    for trace in (np.zeros_like(t), np.sin(2*np.pi*t*0.24), rng.normal(size=len(t))):
        assert estimate(trace) is None
    with tempfile.TemporaryDirectory() as tmp:
        rgb = np.zeros((len(t), 8, 8, 3), dtype=np.uint8)
        rgb[...,0] = 190
        rgb[...,1] = (80 + 4*np.sin(2*np.pi*1.2*t)).astype("uint8")[:,None,None]
        rgb[...,2] = 38
        path = Path(tmp)/"synthetic.mkv"
        subprocess.run(["ffmpeg","-v","error","-f","rawvideo","-pix_fmt","rgb24","-s","8x8",
                        "-r","30","-i","-","-c:v","ffv1",str(path)],input=rgb.tobytes(),check=True)
        assert estimate(movie_trace(path)) == 72
    print("Passed four synthetic sonar-phase rates, three rejection cases, and synthetic video at 72 BPM.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--movie", type=Path)
    group.add_argument("--phase", type=Path, help="Single-column unwrapped phase, sampled uniformly at 30 Hz.")
    group.add_argument("--self-test", action="store_true")
    parser.add_argument("--audio", type=Path, help="New WAV file for eight pulses at estimated mean rate.")
    args = parser.parse_args()
    if args.self_test:
        self_test()
    else:
        trace = movie_trace(args.movie) if args.movie else np.loadtxt(args.phase, ndmin=1)
        if np.ndim(trace) != 1:
            parser.error("Phase input requires one column.")
        bpm = estimate(trace)
        if bpm is None:
            print("Signal unavailable.")
        else:
            print(f"Periodic signal candidate: {bpm} BPM. Source identity unverified.")
            if args.audio:
                if args.audio.exists():
                    parser.error("Choose a new audio filename.")
                render_rate(args.audio, bpm)
