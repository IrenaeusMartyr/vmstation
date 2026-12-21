#!/usr/bin/env python3
"""Makes the sounds of the space branch (docs/2026-12-20-space.md, row 21) in client/public/assets/sound/vm/space/.

Every one is synthesized here from sine waves and filtered noise: nothing is sampled from anywhere. The noise is
seeded, so a run gives the same sounds again.

Needs numpy, and ffmpeg with libvorbis. Run it from anywhere: python3 tools/scripts/art/make_space_sounds.py
"""
import os
import subprocess
import tempfile
import wave

import numpy as np

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..")
OUT = os.path.join(ROOT, "client", "public", "assets", "sound", "vm", "space")
SR = 44100
rng = np.random.default_rng(20261220)


def t(seconds):
    return np.arange(int(SR * seconds)) / SR


def noise(seconds, lo=20, hi=20000):
    """White noise kept between two frequencies"""
    n = int(SR * seconds)
    spec = np.fft.rfft(rng.standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / SR)
    spec[(f < lo) | (f > hi)] = 0
    x = np.fft.irfft(spec, n)
    return x / (np.max(np.abs(x)) + 1e-9)


def sine(freq, seconds, phase=0.0):
    """freq: a number, or an array the length of the sound for a pitch that moves"""
    x = t(seconds)
    if np.isscalar(freq):
        return np.sin(2 * np.pi * freq * x + phase)
    return np.sin(2 * np.pi * np.cumsum(freq) / SR + phase)


def decay(seconds, rate, attack=0.004):
    x = t(seconds)
    return np.minimum(1, x / attack) * np.exp(-x * rate)


def swell(seconds, up, down):
    """Rises over `up` seconds, falls over the last `down`"""
    x = t(seconds)
    return np.minimum(1, x / up) * np.minimum(1, (seconds - x) / down)


def at(total, start, sound):
    """A sound placed at a time in a longer silence"""
    out = np.zeros(int(SR * total))
    i = int(SR * start)
    n = min(len(sound), len(out) - i)
    out[i:i + n] = sound[:n]
    return out


def add(*sounds):
    """Sounds of different lengths, one on top of another from the start"""
    out = np.zeros(max(len(x) for x in sounds))
    for x in sounds:
        out[:len(x)] += x
    return out


def bell(freq, seconds, rate, partials=((1, 1.0), (2.76, 0.5), (5.4, 0.25), (8.93, 0.12))):
    x = np.zeros(int(SR * seconds))
    for mult, amp in partials:
        x += amp * sine(freq * mult, seconds) * decay(seconds, rate * (0.6 + 0.4 * mult))
    return x


def grains(seconds, count, lo, hi, length=0.012):
    """Many short clicks of filtered noise: sand, grit, gravel"""
    out = np.zeros(int(SR * seconds))
    for _ in range(count):
        g = noise(length, lo, hi) * decay(length, 300)
        i = rng.integers(0, len(out) - len(g))
        out[i:i + len(g)] += g * rng.uniform(0.3, 1.0)
    return out


def write(name, x, peak=0.89):
    x = np.asarray(x, dtype=np.float64)
    fade = int(SR * 0.01)
    x[-fade:] *= np.linspace(1, 0, fade)
    x = x / (np.max(np.abs(x)) + 1e-9) * peak
    os.makedirs(OUT, exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
        tmp = f.name
    with wave.open(tmp, "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(SR)
        w.writeframes((x * 32767).astype("<i2").tobytes())
    out = os.path.join(OUT, name + ".ogg")
    # No encoder tag or date in the file: the same script gives the same bytes
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", tmp, "-c:a", "libvorbis", "-q:a", "4", "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact", out], check=True)
    os.unlink(tmp)
    print("wrote %-16s %.2fs" % (name, len(x) / SR))


def main():
    # ---- the worm ----
    # Something very large moving under the sand: a low rumble that shudders, and the sand running over it
    d = 2.6
    shudder = 0.6 + 0.4 * np.sin(2 * np.pi * 7 * t(d)) * np.sin(2 * np.pi * 0.9 * t(d))
    write("worm_rumble", (noise(d, 25, 110) * shudder * 1.4 + sine(41, d) * 0.5 + noise(d, 900, 4000) * 0.06 + grains(d, 240, 1500, 7000) * 0.10) * swell(d, 0.7, 1.1))
    # The breach: the dune bursts, a roar comes up from deep in it, and sand rains back down
    d = 2.4
    burst = noise(0.5, 60, 5000) * decay(0.5, 7)
    roar_pitch = 62 + 50 * np.exp(-t(1.8) * 2.2)
    roar = (sine(roar_pitch, 1.8) + 0.5 * sine(roar_pitch * 2.02, 1.8) + 0.3 * sine(roar_pitch * 3.1, 1.8)) * (1 + 0.5 * noise(1.8, 20, 60)) * swell(1.8, 0.12, 1.2)
    growl = noise(1.8, 120, 700) * (0.6 + 0.4 * np.sin(2 * np.pi * 31 * t(1.8))) * swell(1.8, 0.15, 1.2)
    write("worm_breach", at(d, 0, burst) * 1.2 + at(d, 0.08, roar) * 0.9 + at(d, 0.08, growl) * 0.6 + at(d, 0.5, grains(1.9, 520, 1800, 9000) * decay(1.9, 1.6)) * 0.35)
    # The dive: a long hiss of sand closing, falling in pitch as it goes down
    d = 1.5
    hiss = sum(noise(d, lo, lo * 2.2) * np.exp(-((t(d) - c) / 0.35) ** 2) for lo, c in ((3200, 0.2), (1600, 0.5), (800, 0.8), (300, 1.1)))
    write("worm_dive", hiss + sine(48, d) * swell(d, 0.4, 0.8) * 0.5 + grains(d, 200, 1500, 8000) * decay(d, 1.5) * 0.3)
    # The bite: teeth meeting, wet, with weight behind it
    d = 0.55
    write("worm_bite", at(d, 0, noise(0.09, 900, 5000) * decay(0.09, 45)) + at(d, 0.05, noise(0.3, 150, 1100) * decay(0.3, 14)) * 0.9 + at(d, 0.04, sine(70 + 60 * np.exp(-t(0.3) * 20), 0.3) * decay(0.3, 12)) * 0.9)

    # ---- claim flags ----
    # Driven in: the pole goes into the ground, and the cloth snaps once in the wind
    d = 0.9
    thunk = add(sine(95 + 70 * np.exp(-t(0.25) * 40), 0.25) * decay(0.25, 18), noise(0.08, 300, 2500) * decay(0.08, 60) * 0.6)
    flap = sum(at(0.5, s, noise(0.09, 500, 5000) * decay(0.09, 40)) * a for s, a in ((0.0, 1.0), (0.11, 0.6), (0.21, 0.35)))
    write("flag_plant", at(d, 0, thunk) + at(d, 0.02, grains(0.2, 30, 800, 4000)) * 0.4 + at(d, 0.32, flap) * 0.55)
    # Pulled up: the pole scrapes free, earth falls off it
    d = 0.7
    scrape = noise(0.4, 700, 3500) * (0.5 + 0.5 * np.sin(2 * np.pi * 38 * t(0.4))) * swell(0.4, 0.05, 0.2)
    write("flag_pull", at(d, 0, scrape) * 0.8 + at(d, 0.32, sine(160 + 90 * t(0.12) / 0.12, 0.12) * decay(0.12, 25)) * 0.6 + at(d, 0.3, grains(0.35, 40, 600, 3500)) * 0.5)

    # ---- spice ----
    # A hand through sand, and something in it that rings very faintly
    d = 0.9
    scoop = noise(0.45, 1200, 9000) * swell(0.45, 0.12, 0.25) * (0.7 + 0.3 * np.sin(2 * np.pi * 23 * t(0.45)))
    shimmer = sum(at(d, 0.25 + 0.07 * i, bell(f, 0.5, 9, ((1, 1.0), (2.01, 0.3)))) for i, f in enumerate((2093, 2637, 3136, 3951))) * 0.12
    write("spice_scoop", at(d, 0, scoop) + at(d, 0.05, grains(0.5, 110, 2500, 11000)) * 0.5 + shimmer)

    # ---- Vesper IX ----
    # A pick on crystal: it rings like glass, in a chord that is not quite in tune
    d = 1.2
    write("crystal_chime", at(d, 0, noise(0.03, 2000, 9000) * decay(0.03, 150)) * 0.6 + bell(1318, d, 5) + bell(1975 * 1.012, d, 6) * 0.6 + bell(2637 * 0.991, d, 8) * 0.35)
    # It gives: a crack, and the pieces ring as they fall
    d = 1.4
    falling = sum(at(d, s, bell(f, 0.5, 14, ((1, 1.0), (2.9, 0.4)))) for s, f in zip(rng.uniform(0.08, 0.8, 14), rng.uniform(1700, 5200, 14)))
    write("crystal_break", at(d, 0, noise(0.12, 800, 9000) * decay(0.12, 30)) * 1.2 + at(d, 0, sine(180 + 300 * np.exp(-t(0.15) * 50), 0.15) * decay(0.15, 30)) + falling * 0.22 + at(d, 0.05, grains(0.9, 90, 3000, 12000) * decay(0.9, 3)) * 0.3)
    # The Heart: two slow beats from inside a crystal, each with a ring on top of it
    d = 1.5
    beat = sine(46 + 40 * np.exp(-t(0.4) * 30), 0.4) * decay(0.4, 9) + bell(523, 0.4, 14, ((1, 0.25), (3.01, 0.12)))
    write("heart_beat", at(d, 0, beat) + at(d, 0.38, beat) * 0.75 + bell(131, d, 2.2, ((1, 0.2), (2.0, 0.1))))

    # ---- Isenmark ----
    # A fish coming out of the hole: the slap of it, and the water after
    d = 0.9
    drops = sum(at(d, s, sine(f * (1 + 0.6 * t(0.07) / 0.07), 0.07) * decay(0.07, 55)) for s, f in zip(rng.uniform(0.2, 0.75, 9), rng.uniform(700, 1900, 9)))
    write("ice_splash", at(d, 0, noise(0.35, 300, 6000) * decay(0.35, 11)) + at(d, 0, sine(140 + 100 * np.exp(-t(0.2) * 25), 0.2) * decay(0.2, 16)) * 0.7 + drops * 0.35)

    # ---- ships ----
    # The fuel port takes it: a latch, a short breath of gas
    d = 0.75
    latch = add(sine(210, 0.07) * decay(0.07, 60), noise(0.05, 1500, 6000) * decay(0.05, 90), bell(880, 0.2, 30, ((1, 0.3), (2.4, 0.2))))
    write("fuel_latch", at(d, 0, latch) + at(d, 0.11, latch) * 0.7 + at(d, 0.18, noise(0.5, 2500, 11000) * decay(0.5, 7)) * 0.45)
    # A sleeper opening after a very long time: the seal lets go, cold air runs out, and the pod says good morning
    d = 2.2
    seal = noise(1.6, 1800, 12000) * np.minimum(1, t(1.6) / 0.03) * np.exp(-t(1.6) * 2.4)
    chime = sum(at(d, 1.05 + 0.16 * i, bell(f, 0.9, 5, ((1, 1.0), (2.0, 0.35), (3.0, 0.12)))) for i, f in enumerate((659, 880, 1319)))
    write("cryo_open", at(d, 0, sine(120 + 60 * np.exp(-t(0.12) * 30), 0.12) * decay(0.12, 25)) * 0.8 + at(d, 0.03, seal) * 0.7 + at(d, 0.1, noise(1.2, 150, 600) * swell(1.2, 0.3, 0.8)) * 0.25 + chime * 0.4)
    # The registry writes a card: three quick tones and the card's edge
    d = 0.6
    tones = sum(at(d, 0.09 * i, sine(f, 0.07) * swell(0.07, 0.005, 0.02)) for i, f in enumerate((988, 1319, 1760)))
    write("registry_write", tones * 0.6 + at(d, 0.3, noise(0.12, 2000, 8000) * (0.5 + 0.5 * np.sign(np.sin(2 * np.pi * 90 * t(0.12)))) * decay(0.12, 14)) * 0.5)

    # ---- the worm's tooth ----
    # Bone through cloth: a short hard strike with no ring in it
    d = 0.35
    write("tooth_stab", at(d, 0, noise(0.04, 1200, 7000) * decay(0.04, 110)) + at(d, 0.01, sine(240 + 260 * np.exp(-t(0.1) * 70), 0.1) * decay(0.1, 38)) * 0.8 + at(d, 0.03, noise(0.2, 200, 1400) * decay(0.2, 22)) * 0.6)


if __name__ == "__main__":
    main()
