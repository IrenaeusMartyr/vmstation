#!/usr/bin/env python3
"""Plays the music of the frontier (docs/2026-12-21-frontier.md) into client/public/assets/sound/vm/space/: the title
theme, two battles, Candlewick's waltz, and a quiet piece for each world.

Everything here was written for this. The tunes, the chords under them and the drum patterns are the tables in each
piece; the instruments are synthesized (sine waves, wavetables, filtered noise), and so is the room they stand in.
Nothing is sampled. One tune runs through all of it: a fifth up, then steps down and a turn (D A G | F G E).

The players are uneven on purpose, in time and weight, but seeded from the piece's name, so a run gives the same music.

Needs numpy, and ffmpeg with libvorbis. Name the pieces to make, or none for the lot (about ten minutes):
    python3 tools/scripts/art/make_frontier_music.py theme_lantern world_vane
--stems prints how loud each instrument is, and how far the tune stands over the rest.
"""
import os
import subprocess
import sys
import tempfile
import wave
import zlib
from itertools import product

import numpy as np

import make_frontier_sounds as fs
import make_space_sounds as base
from make_frontier_sounds import highpass, hz, lowpass
from make_space_sounds import OUT, SR, decay, swell, t

PIECES = {}
TAU = 2 * np.pi
rng = np.random.default_rng(1)


def piece(f):
    PIECES[f.__name__] = f
    return f


def quick(n):
    """The next length up that a Fourier transform is fast at"""
    while True:
        k = n
        for p in (2, 3, 5):
            while k % p == 0:
                k //= p
        if k == 1:
            return n
        n += 1


def round_up(seconds):
    """A length the transforms are fast at, and that divides by three"""
    return (quick(int(SR * seconds) // 60 + 1) * 60 + 0.5) / SR


def noise(seconds, lo=20, hi=20000):
    """White noise between two frequencies, its loudest at 1"""
    n = int(SR * seconds)
    size = quick(n)
    f = np.fft.rfftfreq(size, 1 / SR)
    spec = rng.standard_normal(len(f)) + 1j * rng.standard_normal(len(f))
    x = np.fft.irfft(np.where((f < lo) | (f > hi), 0, spec), size)[:n]
    return x / (np.max(np.abs(x)) + 1e-9)


# ---- writing it down ----
NAMES = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
KINDS = {
    "": (0, 4, 7), "m": (0, 3, 7), "7": (0, 4, 7, 10), "m7": (0, 3, 7, 10), "maj7": (0, 4, 7, 11), "sus": (0, 5, 7),
    "7sus": (0, 5, 7, 10), "add9": (0, 2, 4, 7), "madd9": (0, 2, 3, 7), "m9": (0, 2, 3, 7, 10), "maj9": (0, 2, 4, 7, 11),
    "5": (0, 7), "dim": (0, 3, 6), "m7b5": (0, 3, 6, 10), "6": (0, 4, 7, 9), "m6": (0, 3, 7, 9), "7b9": (0, 1, 4, 7, 10),
    "sus2": (0, 2, 7), "lyd": (0, 4, 6, 7),
}


def wave_of(freq, x):
    """A sine, wrapped first so that single precision is enough: several times faster over minutes of music"""
    p = freq * x
    return np.sin((TAU * (p - np.floor(p))).astype(np.float32))


def fade(x, rate):
    return np.exp((x * -rate).astype(np.float32))


def pitch_class(name):
    return (NAMES[name[0]] + name.count("#") - name[1:].count("b")) % 12


def midi(name):
    """"C4" is 60"""
    return NAMES[name[0]] + name.count("#") - name[1:].count("b") + 12 * (int(name[-1]) + 1)


def tune(text, start=0, bar=4, up=0, vel=1.0):
    """"A4:1.5 r:.5 | ^E5 F#5:2!" gives (beat, beats, note, weight). ^ is a grace note into the next, ! leans, , holds back.
    A bar line has to fall on a bar."""
    out, beat, grace = [], start, None
    for tok in text.split():
        if tok == "|":
            if abs((beat - start) / bar - round((beat - start) / bar)) > 1e-6:
                raise ValueError("bar line at beat %s in: %s" % (beat - start, text))
            continue
        if tok[0] == "^":
            grace = midi(tok[1:]) + up
            continue
        lean = 1.18 if "!" in tok else 0.8 if "," in tok else 1.0
        name, _, beats = tok.rstrip("!,").partition(":")
        beats = float(beats or 1)
        if name != "r":
            n = midi(name) + up
            if grace is not None:
                out.append((beat, 0.13, grace, vel * lean * 0.75))
                out.append((beat + 0.13, beats - 0.13, n, vel * lean))
            else:
                out.append((beat, beats, n, vel * lean))
        grace = None
        beat += beats
    return out


def chords(text, start=0, bar=4):
    """"Dm C/E Am:2 Dm:2" gives (beat, beats, root, pitch classes, bass)"""
    out, beat = [], start
    for tok in text.replace("|", " ").split():
        name, _, beats = tok.partition(":")
        name, _, low = name.partition("/")
        k = 2 if len(name) > 1 and name[1] in "#b" else 1
        root = pitch_class(name[:k])
        out.append((beat, float(beats or bar), root, tuple((root + s) % 12 for s in KINDS[name[k:]]), pitch_class(low) if low else root))
        beat += out[-1][1]
    return out


def voicings(prog, lo, hi):
    """Each chord as notes between lo and hi, moving as little as it can from the one before"""
    out, last = [], None
    for _, _, _, pcs, _ in prog:
        best = None
        for notes in product(*[[n for n in range(lo, hi + 1) if n % 12 == p] for p in pcs]):
            v = sorted(notes)
            gaps = np.diff(v)
            cost = 3.0 * np.sum(gaps < 3) + 0.4 * np.sum(np.maximum(0, gaps - 7)) + 6 * (v[0] < 50) * (len(gaps) and gaps[0] < 5)
            cost += abs(np.mean(v) - (lo + hi) / 2) * 0.35
            if last:
                cost += sum(min(abs(a - b) for b in last) for a in v) * 0.8
            if best is None or cost < best[0]:
                best = (cost, v)
        last = best[1]
        out.append(last)
    return out


def ladder(chord, lo, n=8):
    """The chord's notes going up from its bass, for a hand to roam over"""
    _, _, _, pcs, low = chord
    first = next(k for k in range(lo, lo + 12) if k % 12 == low)
    return ([first] + [k for k in range(first + 1, first + 60) if k % 12 in pcs])[:n]


class Clock:
    """Beats into seconds. moves: (beat, tempo) from there on; between two of them the tempo slides if the second says so"""
    def __init__(self, bpm, beats, moves=(), bar=4, lead=0.3, breathe=0.03, phrase=8):
        b = np.arange(0, beats + 40, 0.125)
        pts = [(0, bpm)] + list(moves)
        tempo = np.interp(b, [p[0] for p in pts], [p[1] for p in pts])
        # Each phrase leans forward in its middle and settles at its end
        x = (b / bar % phrase) / phrase
        tempo = tempo * (1 + breathe * np.sin(np.pi * x) - breathe * 1.6 * np.clip((x - 0.88) / 0.12, 0, 1))
        self.b, self.s = b, lead + np.concatenate([[0], np.cumsum(0.125 * 60 / tempo[:-1])])

    def __call__(self, beat):
        return float(np.interp(beat, self.b, self.s))


# ---- the instruments ----
SIZE = 4096


def wavetable(amps):
    """One turn of a wave from the weights of its harmonics, their phases scattered so that it doesn't spike"""
    k = np.arange(1, len(amps) + 1)
    phase = np.random.default_rng(7).uniform(0, TAU, 64)[: len(amps)]
    x = np.arange(SIZE) / SIZE
    y = (np.asarray(amps)[:, None] * np.sin(TAU * k[:, None] * x + phase[:, None])).sum(axis=0)
    y /= np.sqrt(np.mean(y ** 2)) * 3
    return np.append(y, y[0])


def spectrum(slope, note, top=12000, even=1.0, n=48):
    n = max(2, min(n, int(top / hz(note))))
    k = np.arange(1, n + 1)
    return np.where(k % 2 == 0, even, 1.0) / k ** slope


def read(table, phase):
    p = (phase % 1.0) * SIZE
    i = p.astype(np.int64)
    return table[i] + (table[i + 1] - table[i]) * (p - i)


def smooth(x, seconds):
    n = max(1, int(SR * seconds))
    for _ in range(2):
        c = np.cumsum(np.concatenate([np.full(n, x[0]), x, np.full(n, x[-1])]))
        x = ((c[n:] - c[:-n]) / n)[n // 2: n // 2 + len(x)]
    return x


def line(clock, notes, total, slopes=(1.9, 1.0), even=1.0, top=9000, attack=0.09, release=0.16, slide=0.03, vibrato=0.22, rate=5.4,
         breath=0.0, air=(1500, 7000), reeds=(0.0,), hold=0.97, late=0.006, chiff=0.0):
    """One player on a voice that sustains, moving from note to note without letting go: bow, breath or bellows.
    slopes: how dull it is when soft, how bright when loud. reeds: cents off, for each reed that sounds at once."""
    n = int(SR * total)
    pitch, env, vib = np.full(n, float(notes[0][2])), np.zeros(n), np.zeros(n)
    mean = np.mean([x[2] for x in notes])
    puffs = np.zeros(n)
    for i, (b, d, note, v) in enumerate(notes):
        a = max(0.0, clock(b) + rng.normal(0, late))
        z = clock(b) + (clock(b + d) - clock(b)) * hold
        nxt = clock(notes[i + 1][0]) if i + 1 < len(notes) else 1e9
        tied = nxt - clock(b + d) < 0.02 and hold > 0.9
        if tied:
            z = nxt + 0.03
        ia, iz = int(a * SR), int(min(total, z + release * 2.5) * SR)
        if ia >= n or iz <= ia:
            continue
        x = np.arange(iz - ia) / SR
        length = z - a
        w = v * (1 + 0.012 * (note - mean)) * (1 + rng.normal(0, 0.04)) * (0.9 + 0.1 * np.sin(np.pi * ((b / 16) % 1)))
        joined = i and b - (notes[i - 1][0] + notes[i - 1][1]) < 0.02
        up = min(attack * (0.6 if joined else 1), length * 0.5)
        e = np.sin(np.pi / 2 * np.minimum(1, x / up)) ** 2
        e *= 1 + (0.16 * np.sin(np.pi * np.minimum(1, x / length)) - 0.05) * min(1, length)
        e *= np.where(x > length, np.exp(-(x - length) / (release * 0.4)), 1)
        env[ia:iz] = np.maximum(env[ia:iz], e * w)
        pitch[ia:] = note + rng.normal(0, 0.02)
        vib[ia:iz] = np.clip((x - 0.18) / 0.5, 0, 1) * min(1, length / 0.7)
        if chiff:
            k = min(iz, ia + int(SR * 0.09)) - ia
            puffs[ia:ia + k] += np.exp(-np.arange(k) / SR * 45) * w
    env = smooth(env, 0.012)
    pitch = smooth(pitch, slide)
    x = np.arange(n) / SR
    wander = np.interp(x, np.arange(0, total + 1, 0.5), rng.normal(0, 0.03, len(np.arange(0, total + 1, 0.5))))
    wobble = np.sin(TAU * np.cumsum(rate * (1 + 2 * wander)) / SR)
    pitch = pitch + vibrato * smooth(vib, 0.05) * wobble + wander
    high = max(q[2] for q in notes) + 0.5
    dull, bright = (wavetable(spectrum(s, high, top, even)) for s in slopes)
    y = np.zeros(n)
    on = np.flatnonzero(env > 1e-5)
    mix = np.clip(env[on], 0, 1.2) ** 1.3 * 0.8
    turn = np.cumsum(440 * 2 ** ((pitch - 69) / 12)) / SR
    for c in reeds:
        phase = (turn * 2 ** (c / 1200) + rng.uniform())[on]
        y[on] += read(dull, phase) * (1 - mix) + read(bright, phase) * mix
    y *= env * (1 + 0.1 * vibrato * wobble * vib) / len(reeds)
    if breath:
        y += noise(total, *air)[:n] * env * breath + noise(total, *air)[:n] * puffs * chiff
    return y


def body(x, peaks, floor=0.35, roll=6000):
    """The box a string is strung over, or the mouth a voice comes out of: it favours some pitches"""
    f = np.fft.rfftfreq(x.shape[-1], 1 / SR)
    g = floor + sum(a / (1 + ((f - c) / w) ** 2) for c, w, a in peaks)
    return np.fft.irfft(np.fft.rfft(x) * g / (1 + (f / roll) ** 4), x.shape[-1])


FIDDLE = ((290, 60, 0.7), (460, 90, 0.9), (720, 160, 0.5), (1150, 250, 0.45), (2600, 600, 0.4))
CELLO = ((110, 30, 0.7), (220, 60, 0.9), (380, 90, 0.6), (650, 150, 0.4), (1500, 500, 0.25))
CHOIR_AH = ((620, 110, 1.6), (1050, 130, 0.9), (2600, 260, 0.25))
CHOIR_OO = ((330, 80, 1.6), (780, 110, 0.5), (2300, 250, 0.08))
REEDBOX = ((520, 200, 0.7), (1100, 300, 0.8), (1900, 500, 0.5))


def pan(x, p):
    return np.stack([x * np.cos((p + 1) * np.pi / 4), x * np.sin((p + 1) * np.pi / 4)])


def put(out, when, x, g=1.0, p=0.0):
    i = int(SR * max(0, when))
    n = min(x.shape[-1], out.shape[1] - i)
    if n > 0:
        out[:, i:i + n] += (pan(x[:n] * g, p) if x.ndim == 1 else x[:, :n] * g)


def blank(total):
    return np.zeros((2, int(SR * total)))


def section(notes, seconds, slope=1.4, top=5000, attack=1.0, release=1.5, players=4, detune=7, width=0.8, shake=0.12):
    """Several players to a note, none quite together: a held chord. notes: (note, weight, place)"""
    n = int(SR * seconds)
    x = np.arange(n) / SR
    slow = np.arange(n // 64 + 2) * 64 / SR
    env = np.sin(np.pi / 2 * np.minimum(1, x / attack)) ** 2 * np.sin(np.pi / 2 * np.clip((seconds - x) / release, 0, 1)) ** 2
    out = np.zeros((2, n))
    for note, g, where in notes:
        table = wavetable(spectrum(slope, note + 0.5, top))
        for k in range(players):
            off = (k - (players - 1) / 2) / max(1, players - 1) * 2 * detune + rng.normal(0, 1.5)
            bend = off / 100 + shake * 0.5 * np.sin(TAU * rng.uniform(4.4, 5.7) * slow + rng.uniform(0, 6)) * np.minimum(1, slow / 1.2)
            turn = np.cumsum(hz(note) * 2 ** (bend / 12)) * 64 / SR + rng.uniform()
            y = read(table, np.interp(x, slow, turn))
            y *= np.interp(x, slow, 1 + 0.18 * np.sin(TAU * rng.uniform(0.12, 0.4) * slow + rng.uniform(0, 6)))
            out += pan(y * g, np.clip(where + (k / max(1, players - 1) - 0.5) * width, -1, 1))
    return out * env / np.sqrt(players)


def pad(clock, prog, total, lo, hi, attack=1.0, release=1.6, over=1.0, weight=None, **how):
    """The chords held, one melting into the next"""
    out = blank(total)
    for c, v in zip(prog, voicings(prog, lo, hi)):
        a, z = clock(c[0]), clock(c[0] + c[1])
        g = weight(c[0]) if weight else 1
        put(out, a - attack * 0.35, section([(n, g * (0.9 if i else 1), (i / max(1, len(v) - 1) - 0.5) * 1.1) for i, n in enumerate(v)],
                                            z - a + attack * 0.35 + release * over, attack=attack, release=release, **how))
    return out


CACHE = {}


def string(note, bright=0.5, ring=3.0, pick=0.18, stiff=0.0002, knock=0.12):
    """A plucked string. bright: 0 a thumb on gut, 1 a plectrum on wire. ring: seconds to die. pick: where along it"""
    key = ("s", note, round(bright, 1), ring, pick, stiff)
    if key not in CACHE:
        f = hz(note)
        ring_here = ring * 2 ** ((60 - note) / 24)
        d = min(6.0, ring_here * 1.3)
        x = t(d)
        y = np.zeros(len(x))
        for i in range(1, 25):
            g = f * i * np.sqrt(1 + stiff * i * i)
            if g > 10000:
                break
            a = np.sin(np.pi * i * pick) / i ** (2.1 - bright * 1.1)
            r = 4.6 / ring_here * (0.8 + (0.42 - 0.2 * bright) * i)
            k = min(len(x), int(SR * 7 / (r * 0.35)))  # beyond this it is under -60 dB
            z = x[:k]
            y[:k] += a * wave_of(g, z) * (0.75 * fade(z, r) + 0.25 * fade(z, r * 0.35)) * (1 + 0.12 * wave_of(0.4 * i, z + 0.6 / i))
        y *= np.minimum(1, x / 0.0025) * np.minimum(1, (d - x) / (d * 0.4))
        y /= np.max(np.abs(y))
        k = np.exp(-x * 70) * np.minimum(1, x / 0.001) * noise(d, 150, 1800 + 2500 * bright)
        CACHE[key] = y + knock * k
    return CACHE[key]


def struck(note, partials, seconds=4.0, attack=0.002, wobble=0.0):
    """Bells, tines, glass: partials are (times the note, weight, how fast it dies)"""
    key = ("b", note, partials, seconds, attack, wobble)
    if key not in CACHE:
        x = t(seconds)
        y = np.zeros(len(x))
        for i, (m, a, r) in enumerate(partials):
            if hz(note) * m < 13000:
                y += a * wave_of(hz(note) * m, x) * fade(x, r) * (1 + wobble * wave_of(2.6 + 0.7 * i, x))
        CACHE[key] = y * np.sin(np.pi / 2 * np.minimum(1, x / attack)) ** 2 * np.minimum(1, (seconds - x) / (seconds * 0.3))
    return CACHE[key]


BUOY = ((0.5, 0.35, 0.5), (1, 1, 0.9), (1.003, 0.4, 0.8), (2, 0.45, 1.6), (3.0, 0.16, 2.6), (4.2, 0.1, 5), (5.4, 0.05, 9))
TINE = ((1, 1, 1.9), (2.0, 0.18, 3.5), (3.01, 0.10, 5), (6.27, 0.16, 11), (9.1, 0.05, 25))
GLASS = ((1, 1, 0.75), (1.004, 0.5, 0.7), (2.32, 0.16, 1.5), (3.0, 0.08, 1.8), (4.25, 0.04, 3))


def hits(clock, notes, total, voice, wide=0.5, late=0.009, middle=0.0):
    """Notes each struck and left to ring"""
    out = blank(total)
    lo, hi = min(n[2] for n in notes), max(n[2] for n in notes)
    for b, d, note, v in notes:
        place = middle + ((note - lo) / max(1, hi - lo) - 0.5) * wide
        put(out, clock(b) + rng.normal(0, late), voice(note, v), v * (1 + rng.normal(0, 0.06)), place)
    return out


def roam(prog, lo, pattern, step=0.5, weights=(1.0, 0.72), rest=0.0):
    """A hand going over each chord. pattern: rungs of the chord's ladder, None for a rest"""
    out = []
    for c in prog:
        rungs = ladder(c, lo, 10)
        for i in range(int(round(c[1] / step))):
            k = pattern[i % len(pattern)]
            if k is not None:
                out.append((c[0] + i * step, step, rungs[k], weights[0] if i == 0 else weights[1] * (1.1 if i % 4 == 0 else 0.95)))
    return out


# ---- skins and metal ----
def low_drum(freq=52, seconds=1.4, slap=0.25, drop=1.7):
    x = t(seconds)
    f = freq * (1 + (drop - 1) * np.exp(-x * 28))
    y = np.sin(TAU * np.cumsum(f) / SR) * np.exp(-x * 4.2 / seconds * 1.4)
    y += 0.35 * np.sin(TAU * np.cumsum(f * 1.59) / SR) * np.exp(-x * 11) + 0.18 * np.sin(TAU * np.cumsum(f * 2.3) / SR) * np.exp(-x * 17)
    y += slap * noise(seconds, 120, 1600) * np.exp(-x * 38)
    return y * np.minimum(1, x / 0.003) * np.minimum(1, (seconds - x) / 0.1)


def tek(freq=390, seconds=0.25):
    x = t(seconds)
    y = np.sin(TAU * freq * x) * np.exp(-x * 34) + 0.5 * np.sin(TAU * freq * 2.4 * x) * np.exp(-x * 50)
    return (y + 0.9 * noise(seconds, 900, 5200) * np.exp(-x * 60)) * np.minimum(1, x / 0.001) * 0.6


def shaker(seconds=0.14):
    x = t(seconds)
    return noise(seconds, 3500, 9500) * np.minimum(1, x / 0.018) * np.exp(-x * 38) * np.minimum(1, (seconds - x) / 0.02)


WEIGHT = {"X": 1.15, "x": 0.8, "o": 0.5, "-": 0.28}


def beats(clock, total, bars, bar, pattern, make, p=0.0, late=0.006, step=0.25, swing=0.0):
    """pattern: a letter to a step (X x o -), over as many bars as it is long. Four takes of the drum, dealt round"""
    out = blank(total)
    takes = [make() for _ in range(4)]
    for b in bars:
        per = int(round(bar / step))
        for i in range(per):
            c = pattern[(b * per + i) % len(pattern)]
            if c in WEIGHT:
                at = b * bar + i * step + (swing if i % 2 else 0)
                put(out, clock(at) + rng.normal(0, late), takes[rng.integers(4)], WEIGHT[c] * rng.uniform(0.9, 1.08), p)
    return out


# ---- the places ----
def drift(total, every, lo, hi):
    """A line that wanders between lo and hi"""
    k = int(total / every) + 3
    pts = rng.uniform(lo, hi, k)
    x = np.arange(int(SR * total)) / SR / every
    i = x.astype(int)
    f = (1 - np.cos(np.pi * (x - i))) / 2
    return pts[i] * (1 - f) + pts[i + 1] * f


def wind(total, lo=150, hi=1200, gust=5.0, whistle=0.0, note=76):
    """Bands of air that swell at different times on either side"""
    out = blank(total)
    edges = np.geomspace(lo, hi, 5)
    for a, b in zip(edges[:-1], edges[1:]):
        for side in (-0.7, 0.7):
            y = noise(total, a, b)[: out.shape[1]]
            out += pan(y / np.std(y) * drift(total, gust, 0.05, 1) ** 1.6 * (lo / a) ** 0.75, side)
    out = np.stack([lowpass(highpass(x, lo * 1.3, 1), hi * 0.6, 1) for x in out])
    if whistle:
        # Air over an edge: a narrow band whose pitch leans with the gust
        g = drift(total, gust * 0.8, 0, 1)
        f = hz(note) * 2 ** ((g - 0.5) * 0.35)
        n = lowpass(rng.standard_normal(out.shape[1]), 14, 1)
        m = lowpass(rng.standard_normal(out.shape[1]), 14, 1)
        ph = TAU * np.cumsum(f) / SR
        out += pan((n / np.std(n) * np.cos(ph) + m / np.std(m) * np.sin(ph)) * g ** 3 * whistle, 0.2)
    return out


def surf(clock, total, every, beats_, depth=1.0):
    """Waves that come in with the bar: drawn up, broken, dragged back"""
    out = blank(total)
    b = -every / 2
    while b < beats_:
        a, d = clock(max(0, b)), (clock(b + every) - clock(max(0, b))) * 1.35
        x = np.linspace(0, 1, int(SR * d))
        env = np.where(x < 0.42, (x / 0.42) ** 2.2, np.exp(-(x - 0.42) * 5.2)) * np.minimum(1, (1 - x) / 0.2)
        low, high = lowpass(noise(d, 60, 2000), 230, 1), noise(d, 400, 6000)
        side = rng.uniform(-0.5, 0.5)
        g = depth * rng.uniform(0.75, 1.1)
        put(out, a, low * env, g * 0.8, side * 0.4)
        put(out, a, lowpass(high, 1700, 1) * env ** 1.7, g * 0.8, side)
        b += every
    return out


def bird(call, high=1.0):
    """call: (seconds, from Hz, to Hz, how it bends) a syllable, 0 Hz a gap"""
    parts = []
    for d, a, b, bend in call:
        x = np.linspace(0, 1, int(SR * d))
        if a == 0:
            parts.append(np.zeros(len(x)))
            continue
        f = (a + (b - a) * x + bend * np.sin(np.pi * x)) * high
        y = np.sin(TAU * np.cumsum(f) / SR) + 0.12 * np.sin(2 * TAU * np.cumsum(f) / SR)
        parts.append(y * np.sin(np.pi * x) ** 0.8)
    return np.concatenate(parts)


def ground(total, lo=24, hi=110, every=6.0):
    y = noise(total, lo, hi)
    n = int(SR * total)
    return pan(y[:n] / np.std(y) * drift(total, every, 0.35, 1), 0) + pan(noise(total, hi, hi * 3)[:n] * drift(total, every, 0, 1), 0.3)


# ---- the room, and the desk ----
def chorus(x, depth=0.0025, rate=0.5, wet=0.5):
    n = x.shape[1]
    i = np.arange(n, dtype=np.float64)
    out = x.copy()
    for ch in range(2):
        for k in range(2):
            lag = SR * (0.012 + 0.005 * k + depth * np.sin(TAU * rate * (1 + 0.3 * k) * i / SR + ch * 1.7 + k * 2.4))
            out[ch] += wet * np.interp(i - lag, i, x[ch], left=0)
    return out / np.sqrt(1 + 2 * wet ** 2)


def echo(x, seconds, back=0.4, times=4, dull=2500):
    """Repeats that cross from side to side, each duller"""
    out, y = x.copy(), x
    for _ in range(times):
        k = int(SR * seconds)
        y = np.stack([lowpass(np.concatenate([np.zeros(k), c[:-k]]), dull, 1) for c in y[::-1]]) * back
        out += y
    return out


def hall(send, seconds, bright=0.5, early=0.022):
    """A room: a few first reflections, then noise that dies away, the high part soonest. Two sides that aren't alike"""
    n = int(SR * seconds * 1.15)
    x = np.arange(n) / SR
    size = quick(send.shape[1] + n)
    out = np.zeros_like(send)
    for ch in range(2):
        ir = np.zeros(n)
        for lo, hi, r in ((90, 300, 1.0), (300, 900, 1.0), (900, 2500, 0.55 + 0.4 * bright), (2500, 6000, 0.25 + 0.4 * bright), (6000, 11000, 0.12 + 0.25 * bright)):
            y = noise((n + 0.5) / SR, lo, hi)
            ir += y / np.std(y) * np.sqrt((hi - lo) / 11000) * np.exp(-x * 6.9 / (seconds * r)) * (0.5 + 0.5 * bright if lo >= 2500 else 1)
        ir *= np.clip((x - early) / 0.03, 0, 1)
        for _ in range(7):
            k = int(SR * rng.uniform(0.009, 0.07))
            ir[k:k + 40] += np.hanning(40) * rng.choice((-1, 1)) * 1.2
        ir /= np.sqrt(np.sum(ir ** 2))
        dry = send[ch] * 0.8 + send[1 - ch] * 0.35
        out[ch] = np.fft.irfft(np.fft.rfft(dry.astype(np.float32), size) * np.fft.rfft(ir.astype(np.float32), size), size)[: send.shape[1]]
    return out


CURVE = {}


def ear(n):
    """BS.1770's weighting, over a spectrum: the head's lift of the highs, and less of the bass. Up to 7 kHz is enough"""
    if n not in CURVE:
        z = np.exp(-1j * TAU * np.fft.rfftfreq(n, 1 / SR)[: n // 6 + 1] / 48000)
        shelf = (1.53512485958697 - 2.69169618940638 * z + 1.19839281085285 * z ** 2) / (1 - 1.69065929318241 * z + 0.73248077421585 * z ** 2)
        cut = (1 - 2 * z + z ** 2) / (1 - 1.99004745483398 * z + 0.99007225036621 * z ** 2)
        CURVE[n] = np.abs(shelf * cut).astype(np.float32)
    return CURVE[n]


def blocks(x=None, spec=None, n=None):
    """The power of each 0.4 seconds, a tenth apart, as heard. Takes the sound, or its spectrum and its length"""
    if spec is None:
        n, spec = x.shape[1], np.fft.rfft(x.astype(np.float32))
    heard = np.fft.irfft(spec[:, : n // 6 + 1] * ear(n), n // 3) / 3
    c = np.cumsum(np.concatenate([np.zeros((2, 1)), heard ** 2], axis=1), axis=1)
    k, h = int(SR / 3 * 0.4), int(SR / 3 * 0.1)
    i = np.arange(0, heard.shape[1] - k, h)
    return ((c[:, i + k] - c[:, i]) / k).sum(axis=0)


def loudness(x=None, **how):
    p = blocks(x, **how)
    p = p[p > 1e-7 * (np.max(p) if np.max(p) > 0 else 1)]
    if not len(p):
        return -99.0
    p = p[p > np.mean(p) / 10]
    return -0.691 + 10 * np.log10(np.mean(p))


def limit(x, top):
    """Turns down ahead of a peak and lets go after it, so nothing is cut off square"""
    k = int(SR * 0.003)
    peak = np.max(np.abs(x), axis=0)
    m = len(peak) // k + 1
    held = np.max(np.pad(peak, (0, m * k - len(peak))).reshape(m, k), axis=1)
    held = np.max(np.stack([np.roll(held, j) for j in range(-3, 4)]), axis=0)
    gain = np.minimum(1, top / np.maximum(held, 1e-9))
    for i in range(1, m):
        gain[i] = min(gain[i], gain[i - 1] + (1 - gain[i - 1]) * 0.025)
    gain = np.convolve(np.pad(gain, 2, mode="edge"), np.ones(5) / 5, "valid")
    return x * np.interp(np.arange(x.shape[1]), (np.arange(m) + 0.5) * k, gain)


class Mix:
    def __init__(self, clock, total):
        self.clock, self.total, self.rows = clock, total, []

    def add(self, name, x, level, send=0.3, lead=False, rides=None, cut=30):
        """level: how loud it is by itself where it plays, against the whole piece's 0. rides: (beat, dB) it is moved through"""
        x = pan(x, 0) if x.ndim == 1 else x
        x = x[:, : int(SR * self.total)]
        if rides:
            s = np.interp(np.arange(x.shape[1]) / SR, [self.clock(b) for b, _ in rides], [g for _, g in rides])
            x = x * 10 ** (s / 20)
        n = x.shape[1]
        f = np.fft.rfftfreq(n, 1 / SR)
        spec = np.fft.rfft(x.astype(np.float32)) * (f ** 4 / (f ** 4 + cut ** 4)).astype(np.float32)
        x = np.fft.irfft(spec, n) * 10 ** ((level - 20 - loudness(spec=spec, n=n)) / 20)
        self.rows.append((name, x.astype(np.float32), send, lead))

    def down(self, seconds, bright, wet, loud, fade_in=0.05, fade_out=4.0, talk=False):
        dry = sum(x.astype(np.float64) for _, x, _, _ in self.rows)
        send = sum(x.astype(np.float64) * s for _, x, s, _ in self.rows)
        if talk:
            tune_ = sum(x.astype(np.float64) for _, x, _, lead in self.rows if lead)
            a, b = blocks(tune_), blocks(dry - tune_)
            on = a > np.mean(a[a > 1e-9]) / 6
            over = 10 * np.log10((a[on] + 1e-12) / (b[on] + 1e-12))
            print("   tune over the rest, dB: median %.1f, worst tenth %.1f" % (np.median(over), np.percentile(over, 10)))
            for name, x, _, lead in self.rows:
                print("   %-12s %6.1f  peak %5.2f%s" % (name, loudness(x), np.max(np.abs(x)), "  tune" if lead else ""))
        out = dry + hall(send, seconds, bright) * wet
        out = np.stack([highpass(c, 32, 3) for c in out])
        x = np.arange(out.shape[1]) / SR
        z = self.total
        out *= np.sin(np.pi / 2 * np.minimum(1, x / fade_in)) ** 2 * np.sin(np.pi / 2 * np.clip((z - 0.03 - x) / fade_out, 0, 1)) ** 2
        for _ in range(3):
            out = limit(out * 10 ** ((loud - loudness(out)) / 20), 10 ** (-3.4 / 20))
        return out


# ---- the theme ----
@piece
def theme_lantern(talk):
    # D minor at 74, and home in D major. The lute has the tune alone; a fiddle takes it over a slow drum; the strings
    # find the other tune, in F; lute and cello pass scraps of the first about; everyone has it, the third now raised; and
    # the lute is left with it.
    c = Clock(74, 188, ((108, 74), (112, 68), (134, 72), (136, 76), (164, 76), (170, 62), (176, 52)), phrase=4, breathe=0.035)
    total = round_up(c(180) + 7)
    A = "D4 A4:2! G4 | F4:1.5 G4:.5 E4:2 | C4 G4:2 F4 | E4:1.5 F4:.5 D4:2 | D4 A4:2 C5! | Bb4:1.5 A4:.5 G4:2 | F4 G4 A4 F4:.5 E4:.5 | D4:4"
    B = "C5:1.5! A4:.5 F4 G4 | A4:3 G4 | D5:1.5! C5:.5 A4 F4 | G4:3 A4 | Bb4:1.5 A4:.5 G4 Bb4 | C5:1.5 Bb4:.5 A4 C5 | D5:1.5 E5:.5 F5:2! | E5:2 C#5 A4"
    HOME = "D4 A4:2! G4 | F#4:1.5 G4:.5 E4:2 | C4 G4:2 F#4 | E4:1.5 F#4:.5 D4:2 | D4 A4:2 D5! | B4:1.5 A4:.5 G4:2 | F#4 G4 A4 C#5 | D5:4!"
    LAST = "D4 A4:2 G4 | F#4:1.5 G4:.5 E4:2 | D4:4"
    ca = "Dm Csus:2 C:2 Bbadd9 Am:2 Dm:2 Dm7/F Gm Bb:2 C:2"
    intro, a1, a2 = chords("Dm9 Dm9 Bbmaj7 Asus:2 A:2"), chords(ca + " Dm", 16), chords(ca + " Dm:2 C7:2", 48)
    b = chords("F Am7 Bbmaj7 C Gm7 F/A Bb Asus:2 A7:2", 80)
    bridge = chords("Gm9 Bbmaj7/D Fadd9 Ebmaj7 Gm7 A7sus:2 A7:2", 112)
    home = chords("D A7/C# Cadd9 G D/F# G Em7:2 A7:2 D", 136)
    coda = chords("D5 A7sus D:12", 168)
    every = intro + a1 + a2 + b + bridge + home + coda
    m = Mix(c, total)

    lute = lambda n, v: string(n, 0.35 + 0.3 * v, 3.6, 0.21)
    harp = lambda n, v: string(n, 0.15 + 0.2 * v, 3.2, 0.4)
    solo = tune(A, 16) + tune("r:2 A4:.5 D5:.5 C5 | r:12 | r:2 F4:.5 A4:.5 D5 ", 60, vel=0.55)
    solo += tune("r:4 | D4 A4:2 G4 | F4:1.5 G4:.5 C4:2 | r:8 | r:4", 112, vel=0.85) + tune(HOME, 136, vel=0.7) + tune(LAST, 168, vel=0.8)
    m.add("lute", echo(hits(c, solo, total, lute, 0.25, 0.012, -0.12), c(1.5) - c(0), 0.22, 2), -3, 0.35, True, ((16, 0), (47, 0), (52, -1), (110, -1), (114, 0), (135, 0), (136, 2), (166, 2), (169, -0.5)))
    roll = roam(a1, 38, (0, 2, 3, 4, 5, 4, 3, 2)) + roam(a2 + b, 38, (0, 2, 3, 5, 4, 3, 5, 3)) + roam(bridge, 38, (0, None, 3, None, 4, None, 5, None)) + roam(home, 38, (0, 2, 3, 5, 6, 5, 3, 2))
    roll += roam(intro[1:], 38, (0, None, 2, 3, 4, None, 3, None))
    roll += [(168, 1, 38, 1), (169, 1, 45, 0.6), (172, 1, 45, 0.8), (173, 1, 52, 0.6)] + [(176 + i * 0.22, 4, n, 0.8 - i * 0.05) for i, n in enumerate((38, 45, 50, 57, 62, 66, 74))]
    m.add("harp", chorus(hits(c, roll, total, harp, 0.7, 0.01, 0.15), wet=0.35), -8.5, 0.35, rides=((0, -2), (46, -2), (80, 1), (112, -2), (136, 3), (167, -1)))

    # Fiddle on the second time round, and over the top at the end
    fid = tune(A, 48) + tune(HOME, 136, up=0, vel=1.05)
    m.add("fiddle", body(line(c, fid, total, (1.7, 0.95), slide=0.035, attack=0.11, vibrato=0.24, breath=0.02), FIDDLE), 0.5, 0.4, True, ((48, -2), (79, -1.5), (136, 1.5)))
    # The strings' own tune, in octaves, and under the homecoming a higher one
    sing = tune(B, 80)
    high = body(line(c, sing, total, (2.0, 1.15), reeds=(-9, -3, 4, 10), attack=0.16, vibrato=0.2, late=0.012), FIDDLE)
    low = body(line(c, [(q, d, n - 12, v) for q, d, n, v in sing], total, (1.9, 1.1), reeds=(-7, 0, 8), attack=0.16, vibrato=0.18, late=0.012), CELLO)
    m.add("strings", pan(high, -0.3) + pan(low * 0.8, 0.3), 1.5, 0.45, True, ((80, -1.5), (104, 1)))
    over = tune("F#5:4 | E5:4 | E5:2 G5:2 | D5:4 | A5:3 F#5 | G5:2 D5:2 | B4:2 C#5:2 | D5:8", 136, vel=0.8)
    m.add("descant", pan(body(line(c, over, total, (2.2, 1.4), reeds=(-8, 1, 8), attack=0.25, vibrato=0.2, late=0.015), FIDDLE), 0.4), -7, 0.5)
    cello = tune("D3:4 | C3:4 | Bb2:4 | A2:2 D3:2 | F3:4 | G3:2 D3:2 | Bb2:2 C3:2 | D3:2 C3:2", 48, vel=0.8)
    cello += tune("F3:2 C3:2 | A2:2 E3:2 | Bb2:2 F3:2 | C3:3 E3 | G3:2 D3:2 | A3:2 F3:2 | Bb2:2 D3:2 | A2:4", 80, vel=0.8)
    m.add("cello", pan(body(line(c, cello, total, (1.8, 1.2), attack=0.14, vibrato=0.16), CELLO), 0.25), -5, 0.3)
    talk_ = tune("G3 D4:2! C4 | r:8 | Eb3 G3 D4:2! | C4:1.5 Bb3:.5 G3:2 | D4:2 E4 C#4", 112)
    m.add("cello solo", pan(body(line(c, talk_, total, (1.7, 1.0), attack=0.12, slide=0.045, vibrato=0.24, breath=0.015), CELLO), 0.15), 0, 0.45, True)
    horns = tune("F#3:2 A3:2 | A3:2 C#4:2 | E4:2 G3 C4 | B3:3 A3 | A3:2 D4:2 | D4:2 B3:2 | B3:2 C#4:2 | D4:4", 136)
    m.add("horn", pan(line(c, horns, total, (2.4, 1.3), top=3800, attack=0.12, release=0.25, vibrato=0.07, reeds=(-3, 4)), -0.35), -6, 0.55)
    m.add("pad", chorus(pad(c, every, total, 50, 69, 1.4, 2.2, slope=1.7, top=2600), wet=0.4), -9, 0.5, rides=((0, 3), (14, 1), (17, -3), (46, -2), (80, 1), (112, 0), (136, 2), (168, 1), (178, 0)))
    bells = tune("r:4 | r:1 D5 A5:2 | r:2 G5 F5 | E5:4", 0, vel=0.8) + tune("A5:4", 176, vel=0.7) + tune("D6:4", 179, vel=0.5)
    m.add("bell", echo(hits(c, bells, total, lambda n, v: struck(n, BUOY, 5.0), 0.8), 0.6, 0.35, 3), -7, 0.8)
    drum = lambda: low_drum(50, 1.8, 0.14)
    slow = beats(c, total, range(12, 20), 4, "X.......o.....o.X.......o.o.....", drum) + beats(c, total, range(20, 28), 4, "X.....o.x.......X.....o.x.....oo", drum)
    slow += beats(c, total, range(34, 42), 4, "X.....o.x...o...X.....o.x...o.oo", drum) + beats(c, total, (28, 30, 42, 44), 4, "x...............", drum)
    m.add("drum", slow, -7, 0.35, rides=((48, -3), (80, 0), (112, -3), (136, 1.5), (176, -4)))
    m.add("shaker", beats(c, total, range(20, 28), 4, "..-...o...-...o.", shaker, 0.5) + beats(c, total, range(34, 41), 4, "..-...o...-...o-", shaker, 0.5), -20, 0.3)
    return m.down(3.4, 0.45, 0.85, -17, 0.3, 5.5, talk)


# ---- battles ----
def stab(note, bright=1.0, seconds=0.2):
    """A row of low strings, struck short"""
    key = ("stab", note, round(bright, 1), seconds)
    if key not in CACHE:
        CACHE[key] = [body(section([(note, 1, 0)], seconds, 1.75 - 0.45 * bright, 5500, 0.012, seconds * 0.7, 4, 9, 0.9, 0), CELLO, 0.5) for _ in range(3)]
    return CACHE[key][rng.integers(3)]


def ostinato(clock, prog, total, lo, pattern, step=0.5, seconds=0.2, bend=None):
    """pattern: (semitones over the chord's bass, weight) to a step, None a rest"""
    out = blank(total)
    for b, d, _, pcs, low in prog:
        first = next(k for k in range(lo, lo + 12) if k % 12 == low)
        for i in range(int(round(d / step))):
            if pattern[i % len(pattern)] is None:
                continue
            up, v = pattern[i % len(pattern)]
            n = first + up
            if up not in (0, 12) and n % 12 not in pcs:
                n = min((k for k in range(first, first + 13) if k % 12 in pcs), key=lambda k: abs(k - n))
            put(out, clock(b + i * step) + rng.normal(0, 0.005), stab(n, v, seconds), v * rng.uniform(0.92, 1.06))
    return out


@piece
def battle_1(talk):
    # D minor at 126. Low strings in three, three and two; the theme on horns with its fifth bent flat on the way down;
    # a clear place in the middle with a clock in it, then the tune again in the strings above, and out on the drums.
    c = Clock(126, 204, ((190, 126), (200, 112)), breathe=0.012)
    total = round_up(c(200) + 4.5)
    A = "D4 A4:2! Ab4 | G4:1.5 Ab4:.5 F4:2 | C#4 G4:2! F4 | E4:1.5 F4:.5 D4:2 | D4 A4:2 C5! | Bb4:1.5 A4:.5 G4:2 | F4 G4 A4 Bb4 | A4:3 r"
    B = "D5:1.5! A4:.5 F4 G4 | A4:3 G4 | Bb4:1.5! A4:.5 F4 D4 | E4:4 | G4:1.5 F4:.5 D4 G4 | A4:1.5 G4:.5 F4 A4 | Bb4:2 D5:2! | C#5:3 r"
    ca, cb = "Dm Bb7 A7/C# Dm Dm7/F Eb Gm A7", "Dm Am7/C Bb C Gm Dm/F Gm A7"
    start, a1, a2 = chords("Dm Dm Dm Dm"), chords(ca, 16), chords(ca, 48)
    b, a3 = chords(cb, 80), chords(ca, 128)
    rise = chords("Gm Eb Cm7 A7sus", 112)
    b2 = chords(cb, 160)
    end = chords("Dm Dm:4", 192)
    m = Mix(c, total)
    p1 = ((0, 1), (0, .5), (0, .5), (7, .9), (0, .5), (0, .5), (12, .85), (7, .6))
    p2 = ((0, 1), (0, .45), (12, .6), (0, .9), (0, .45), (7, .6), (0, .9), (3, .6))
    low = ostinato(c, start[1:] + a1 + a2, total, 36, p1) + ostinato(c, rise + a3 + b2, total, 36, p2) + ostinato(c, end, total, 36, p1)
    m.add("low strings", low, -5, 0.2, rides=((0, -5), (16, 0), (46, 0), (112, -4), (128, 0), (192, 0)))
    m.add("plucked bass", hits(c, [(q, .5, n, v) for ch in b for q, n, v in ((ch[0], ladder(ch, 33)[0], 1), (ch[0] + 1.5, ladder(ch, 33)[0], .6), (ch[0] + 3, ladder(ch, 33)[1], .7))], total, lambda n, v: string(n, 0.5, 2.2, 0.25), 0.1), -4, 0.25)
    horns = tune(A, 48) + tune(A, 128, vel=0.9)
    m.add("horns", pan(line(c, horns, total, (2.2, 0.95), top=5200, attack=0.05, release=0.18, vibrato=0.08, reeds=(-6, 0, 7), hold=0.95), -0.15), 0.5, 0.4, True)
    # First time it is only hinted at, low
    m.add("cello", pan(body(line(c, tune(A, 16, up=-12) + tune(B, 80, up=-12), total, (1.6, 0.9), attack=0.07, vibrato=0.2, reeds=(-4, 4)), CELLO), 0.1), 0, 0.35, True)
    top = tune(A, 128, up=12, vel=0.8) + tune(B, 160, up=0, vel=1.0)
    m.add("high strings", pan(body(line(c, top, total, (1.9, 1.15), reeds=(-9, -2, 4, 10), attack=0.08, vibrato=0.18, late=0.01), FIDDLE, roll=5200), 0.2), 0, 0.45, True, ((128, -5), (158, -5), (160, 0)))
    answers = tune("r:3 A4:.5 D5:.5 | r:4 | r:3 E4:.5 G4:.5 | r:4 | r:3 C5:.5 F5:.5 | r:4 | r:3 D5:.5 G5:.5 | r:2 E5:.5 C#5:.5 A4", 80, vel=0.8)
    m.add("dulcimer", echo(hits(c, answers + [(q + 32, d, n, v) for q, d, n, v in answers[:4]], total, lambda n, v: string(n, 0.8, 1.6, 0.12), 0.6), c(1.5) - c(0), 0.4, 3), -7, 0.4)
    m.add("pad", pad(c, start + a1 + a2 + b + rise + a3 + b2 + end, total, 53, 70, 0.5, 0.9, slope=1.6, top=2800), -10, 0.45, rides=((0, 2), (48, 0), (80, 3), (112, 1), (126, 4), (128, 0)))
    big = lambda: low_drum(56, 1.1, 0.4)
    mid = lambda: low_drum(98, 0.6, 0.55, 1.4)
    drums = beats(c, total, range(1, 4), 4, "X...............", big) + beats(c, total, range(4, 12), 4, "X.....x.....o...", big) + beats(c, total, range(12, 20), 4, "X.....x.....x...X.....x...o.x...", big)
    drums += beats(c, total, range(20, 28), 4, "o...............", big) + beats(c, total, range(28, 32), 4, "x.......x.......", big) + beats(c, total, range(32, 48), 4, "X.....x.....x...X.....x...o.x...", big) + beats(c, total, (48, 49), 4, "X.....X.....X...", big) + beats(c, total, (50,), 4, "X...............", big)
    m.add("great drum", drums, -6, 0.3)
    m.add("drums", beats(c, total, range(12, 20), 4, "..-.o...-.o...o-..-.o...-.o.o.x-", mid, 0.35) + beats(c, total, range(28, 32), 4, "o---o---o---o---o---o---oooooxxx", mid, 0.35) + beats(c, total, range(32, 48), 4, "..-.o...-.o...o-..-.o...-.o.o.x-", mid, 0.35) + beats(c, total, (49,), 4, "o---o---o-o-oxxx", mid, 0.35), -10, 0.3)
    m.add("clock", beats(c, total, range(0, 4), 4, "o.-.o.-.o.-.o.-.", lambda: tek(1250, 0.08), -0.4) + beats(c, total, range(20, 32), 4, "o.-.-.o.-.-.o.-.", lambda: tek(1250, 0.08), -0.4), -15, 0.3)
    m.add("rim", beats(c, total, list(range(4, 20)) + list(range(32, 48)), 4, "....x.......x..-", lambda: tek(420), -0.25), -14, 0.35)
    m.add("last", hits(c, [(200, 4, n, 1) for n in (38, 45, 50)], total, lambda n, v: string(n, 0.5, 4, 0.25)), -8, 0.6)
    return m.down(2.0, 0.4, 0.55, -17, 0.05, 3.5, talk)


@piece
def battle_2(talk):
    # E, with the F over it leaning in, seven to the bar (two, two and three) at 140. A plucked figure keeps the count and
    # a fiddle has the theme squeezed to fit; the middle halves the pulse; the horns bring it back a fourth up.
    c = Clock(140, 252, ((238, 140), (245, 122)), bar=3.5, breathe=0.01)
    total = round_up(c(245) + 4.5)
    A = "E4 B4! A4:1.5 | G4 A4 F4:1.5 | D4 A4! G4:1.5 | F4 G4 E4:1.5 | E4 B4 D5:1.5! | C5 B4 A4:1.5 | G4 A4 C5:1.5 | B4:3 r:.5"
    B = "G4:2 B4:1.5 | E5:2! D5:1.5 | C5:2 A4:1.5 | B4:3.5 | A4:2 C5:1.5 | F5:2! E5:1.5 | D#5:2 F#5:1.5 | E5:3 r:.5"
    ca, cb = "Em Fmaj7 Dm Em Em7/G Am C B7", "Em Em/D C G/B Am F B7 Em"
    bar = 3.5
    at = lambda n: n * bar
    start = chords("Em Em Fmaj7 Em", 0, bar)
    a1, a2 = chords(ca, at(4), bar), chords(ca, at(12), bar)
    b1, slow = chords(cb, at(20), bar), chords("Am7 Am7 Fmaj7 Fmaj7 Dm7 Dm7 B7sus B7", at(28), bar)
    up = chords("Am Bbmaj7 Gm Am Am7/C Dm F E7", at(36), bar)
    a3, b2 = chords(ca, at(44), bar), chords(cb, at(52), bar)
    a4 = chords("Em Fmaj7 Dm Em Em7/G Fmaj7 Am7/C", at(60), bar)
    end = chords("Em Em Em", at(67), bar)
    m = Mix(c, total)
    pluck_ = lambda n, v: string(n, 0.45 + 0.35 * v, 1.1, 0.13)
    fig = []
    for ch in start + a1 + a2 + b1 + up + a3 + b2 + a4 + end:
        r = ladder(ch, 40)
        fig += [(ch[0] + i * 0.5, 0.5, r[k], v) for i, (k, v) in enumerate(((0, 1), (2, .55), (1, .85), (2, .5), (3, .9), (2, .5), (1, .6)))]
    m.add("figure", chorus(hits(c, fig, total, pluck_, 0.5, 0.005, -0.2), wet=0.3), -7, 0.25, rides=((0, 3), (at(4), 0), (at(60), 0)))
    beat7 = ((0, 1), None, (0, .7), None, (0, .9), (0, .45), (7, .6))
    m.add("low strings", ostinato(c, a1 + a2 + b1 + up + a3 + b2 + a4 + end, total, 35, beat7, 0.5, 0.24), -6.5, 0.2, rides=((at(4), -5), (at(12), 0), (at(60), 0)))
    m.add("fiddle", pan(body(line(c, tune(A, at(4), bar) + tune(A, at(44), bar, vel=0.9) + tune(A, at(60), bar)[:-1], total, (1.6, 0.9), attack=0.045, slide=0.02, vibrato=0.2, breath=0.02, late=0.004), FIDDLE, roll=5200), 0.12), 0.5, 0.35, True)
    m.add("strings", pan(body(line(c, tune(B, at(20), bar) + tune(B, at(52), bar), total, (2.0, 1.15), reeds=(-9, -3, 4, 9), attack=0.1, vibrato=0.18, late=0.01), FIDDLE, roll=5000), -0.1), 0.5, 0.45, True)
    m.add("horns", pan(line(c, tune(A, at(12), bar, up=-12) + tune(A, at(36), bar, up=-7), total, (2.1, 0.95), top=5000, attack=0.045, release=0.15, vibrato=0.06, reeds=(-6, 0, 7), hold=0.94), -0.15), 0.5, 0.4, True)
    low = tune("A3:3.5 | E4:2 D4:1.5 | C4:3.5 | A3:2 C4:1.5 | D4:3.5 | F4:2 E4:1.5 | E4:3.5 | D#4:3.5", at(28), bar)
    m.add("cello", pan(body(line(c, low, total, (1.7, 1.0), attack=0.1, slide=0.04, vibrato=0.24), CELLO), 0.15), 0, 0.5, True)
    m.add("pad", pad(c, start + a1 + a2 + b1 + slow + up + a3 + b2 + a4 + end, total, 52, 69, 0.4, 0.8, slope=1.65, top=2600), -11, 0.45, rides=((0, 2), (at(4), 0), (at(28), 4), (at(36), 0)))
    sparks = tune("r:2 E5:.5 B4:.5 r:.5 | r:3.5 | r:2 C5:.5 E5:.5 r:.5 | r:3.5 | r:2 A4:.5 D5:.5 r:.5 | r:3.5 | r:2 F#5:.5 E5:.5 r:.5 | r:2 D#5:.5 B4:.5 r:.5", at(28), bar)
    m.add("glass", echo(hits(c, sparks, total, lambda n, v: struck(n, TINE, 2.0), 0.8), c(1.5) - c(0), 0.45, 4), -8, 0.5)
    big, mid = lambda: low_drum(54, 1.0, 0.4), lambda: low_drum(104, 0.5, 0.6, 1.4)
    great = beats(c, total, range(4, 12), bar, "X...o...x.....", big) + beats(c, total, range(12, 28), bar, "X...o...X.....X...o...X...o.", big) + beats(c, total, range(28, 36), bar, "X.............", big)
    great += beats(c, total, range(36, 67), bar, "X...o...X.....X...o...X...o.", big) + beats(c, total, (67, 68, 69), bar, "X...X...X.....", big)
    m.add("great drum", great + beats(c, total, (70,), bar, "X.............", big), -6.5, 0.3, rides=((at(4), -2), (at(11), -2), (at(12), 0)))
    m.add("drums", beats(c, total, list(range(12, 28)) + list(range(44, 68)), bar, "..o...o...-.o...o...o-..x-o-", mid, 0.35) + beats(c, total, range(36, 44), bar, "..o...o...-.o.", mid, 0.35) + beats(c, total, (35, 69), bar, "o---o---o-xxxx", mid, 0.35), -11, 0.3)
    m.add("rim", beats(c, total, list(range(0, 4)) + list(range(28, 36)), bar, "o...o...o.-.-.", lambda: tek(900, 0.12), -0.35) + beats(c, total, list(range(4, 28)) + list(range(36, 67)), bar, "....x...x...-.", lambda: tek(430), -0.3), -15, 0.35)
    m.add("last", hits(c, [(at(70), 4, n, 1) for n in (28, 40, 47, 52)], total, lambda n, v: string(n, 0.5, 4, 0.25)), -8, 0.6)
    return m.down(1.9, 0.4, 0.5, -17, 0.05, 3.5, talk)


# ---- Candlewick ----
@piece
def port_candlewick(talk):
    # A waltz in G at 132, on a squeezebox with a bad reed. Box, then a fiddle with the box behind it, then E minor and
    # somebody's troubles, then everyone. The tune starts as the theme does, a fifth up and down again, but cheerfully.
    c = Clock(132, 240, ((210, 132), (222, 104), (228, 84)), bar=3, breathe=0.045)
    total = round_up(c(228) + 5)
    A = ("G4 D5:2! | C5 B4 C5 | A4:2 F#4 | D4:3 | F#4 C5:2! | B4 A4 B4 | G4:2 E4 | D4:3 | G4 D5:2! | E5 D5 B4 | C5 E5:2! | Eb5 D5 C5 | B4 D5 G4 | C5 A4 F#4 | ")
    B = ("E4 B4:2! | A4 G4 A4 | F#4:2 D#4 | B3:3 | D#4 A4:2! | G4 F#4 A4 | G4:2 F#4 | E4:3 | C5:1.5! B4:.5 A4 | E5:2 C5 | B4:1.5 A4:.5 G4 | B4:3 | A4 C#5 E5 | G5:2! E5 | F#5 E5 C5 | A4:2 D4")
    ca = "G C D7/A D7 D7/A D7 G G/B G G7 C Cm G/D D7 "
    cb = "Em Am B7/F# B7 B7/D# B7 Em Em/G Am Am/C Em/B Em A7 A7/C# D7 D7/F#"
    turn, home = "G4:3 | G4:2 D4", "G4:2 B4 | G4:3"
    bar = 3
    intro = chords("G D7/A G D7", 0, bar)
    a1, a2 = chords(ca + "G G/D", 12, bar), chords(ca + "G B7", 60, bar)
    b, a3 = chords(cb, 108, bar), chords(ca + "G G7", 156, bar)
    tag = chords("C Cm G/D D7 G:3 D7:3 G:6", 204, bar)
    m = Mix(c, total)
    wheeze = lambda notes, v=1.0: body(line(c, notes, total, (1.5, 0.8), top=6500, attack=0.035, release=0.07, slide=0.006, vibrato=0.05, rate=6, reeds=(-13, 0, 12), hold=0.93, breath=0.03, air=(700, 4000)), REEDBOX, 0.4, 5200)
    G1 = tune(A + turn, 12, bar)
    G3 = tune(A + home, 156, bar)
    last = tune("C5 E5:2! | Eb5 D5 C5 | B4:2 G4 | A4 C5 F#4 | G4 D5:2 | C5 A4 F#4 | G4:5", 204, bar)
    m.add("box", chorus(pan(wheeze(G1 + G3 + last), -0.12), 0.0015, 0.8, 0.25), 0, 0.3, True)
    # Behind the fiddle it only breathes chords
    chug = blank(total)
    for ch, v in zip(a2 + b, voicings(a2 + b, 55, 71)):
        for k in (1, 2):
            put(chug, c(ch[0] + k) + rng.normal(0, 0.008), section([(n, 1, -0.2) for n in v], 0.36, 0.95, 5000, 0.035, 0.12, 3, 12, 0.3, 0), 1 - 0.15 * k)
    m.add("box chords", np.stack([body(x, REEDBOX, 0.4, 4500) for x in chug]), -9.5, 0.3)
    fid = tune(A + "G4:3 | F#4:2 D#4", 60, bar) + tune(B, 108, bar)
    m.add("fiddle", pan(body(line(c, fid, total, (1.6, 0.9), attack=0.06, slide=0.03, vibrato=0.24, breath=0.025, hold=0.96), FIDDLE), 0.2), 0.5, 0.35, True)
    harmony = tune("B4 G4:2 | G4 G4 E4 | F#4:2 D4 | A3:3 | D4 F#4:2 | G4 F#4 G4 | D4:2 C4 | B3:3 | B4 B4:2 | B4 B4 G4 | G4 C5:2 | C5 G4 G4 | G4 B4 D4 | A4 F#4 D4 | D4:2 G4 | D4:3", 156, bar, vel=0.8)
    m.add("fiddle two", pan(body(line(c, harmony, total, (1.7, 1.0), attack=0.06, vibrato=0.2), FIDDLE), 0.35), -7, 0.35)
    every = intro + a1 + a2 + b + a3 + tag[:-1]
    oom, pah = [], []
    for ch in every:
        r = ladder(ch, 36)
        oom.append((ch[0], 1, r[0], 1))
    for ch, v in zip(every, voicings(every, 54, 69)):
        for k in (1, 2):
            pah += [(ch[0] + k + 0.02 * i, 0.5, n, (0.8, 0.62)[k - 1]) for i, n in enumerate(v)]
    pah += [(222 + 0.12 * i, 3, n, 0.9) for i, n in enumerate((55, 59, 62, 67))]
    m.add("bass", hits(c, oom + [(222, 3, 43, 1), (225, 3, 31, 0.8)], total, lambda n, v: string(n, 0.2, 1.5, 0.35), 0.1), -5, 0.15)
    m.add("guitar", hits(c, pah, total, lambda n, v: string(n, 0.5, 0.7, 0.16), 0.2, 0.006, 0.4), -9.5, 0.25)
    m.add("foot", beats(c, total, range(20, 72), 3, "x...........o.......-...", lambda: low_drum(70, 0.5, 0.3), 0, step=0.25), -11, 0.25)
    m.add("spoons", beats(c, total, range(36, 52), 3, "....o...o.-.", lambda: tek(1100, 0.1), 0.5) + beats(c, total, range(52, 70), 3, "....x...o-o.", lambda: tek(1100, 0.1), 0.5), -17, 0.3)
    # The room: talk with no words in it, mugs, and the station's own hum
    murmur = blank(total)
    for k in range(7):
        talker = noise(total, 180, 1100)[: murmur.shape[1]]
        syll = np.clip(drift(total, 0.17, -0.7, 1), 0, 1) * np.clip(drift(total, 2.2, -0.8, 1), 0, 1)
        murmur += pan(body(talker, ((rng.uniform(300, 600), 90, 1.5), (rng.uniform(900, 1300), 130, 0.6)), 0.05, 1800) * syll, rng.uniform(-0.9, 0.9))
    m.add("talk", murmur, -17, 0.5)
    mugs = blank(total)
    for b_ in (5, 34, 58, 83.4, 106.5, 131, 153, 155.2, 183, 203, 227.5, 229):
        put(mugs, c(b_), struck(int(rng.integers(92, 99)), ((1, 1, 14), (2.7, 0.6, 18), (4.1, 0.3, 26)), 0.5), rng.uniform(0.5, 1), rng.uniform(-0.8, 0.8))
    m.add("mugs", mugs, -17, 0.5)
    m.add("hum", ground(total, 45, 120, 9), -24, 0.0)
    return m.down(1.1, 0.4, 0.5, -20, 0.4, 3.5, talk)


# ---- the worlds ----
@piece
def world_verdance(talk):
    # D, with a C natural now and then, three to the bar at 84. A wooden flute over a harp, a green valley, and birds.
    c = Clock(84, 120, ((92, 84), (104, 72), (110, 66)), bar=3, breathe=0.05, phrase=4)
    total = round_up(c(108) + 7)
    A = "A4 D5:1.5 E5:.5 | ^E5 F#5:2! E5 | D5 B4 A4 | A4:3 | A4 D5:1.5 E5:.5 | G5! F#5 D5 | ^D5 E5:3 | r:3"
    B = "E5:1.5! D5:.5 C5 | G4 C5 E5 | ^E5 D5:2 B4 | A4:3 | B4 D5:1.5 A4:.5 | F#4 A4 B4 | ^B4 A4:2 E4 | D4:3"
    A2 = "A4 D5:1.5 E5:.5 | ^E5 F#5:2! A5 | G5 E5 D5 | B4:3 | A4 D5:1.5 B4:.5 | A4 F#4 E4 | D4:3"
    prog = chords("D Dsus2 G/D D | D D G D D G Asus Am7 | C C G D G D/F# Em7 D", 0, 3)
    mid = chords("G D/F# Em7 Asus", 60, 3)
    back = chords("D D Em7 G D/F# A7sus D D Dsus2:9", 72, 3)
    m = Mix(c, total)
    flute = line(c, tune(A, 12, 3) + tune(B, 36, 3) + tune(A2, 72, 3), total, (3.4, 2.1), even=0.55, top=6000, attack=0.07, release=0.14, slide=0.018, vibrato=0.13, rate=4.9, breath=0.06, air=(900, 5000), chiff=0.1)
    m.add("flute", pan(flute, -0.1), 0, 0.5, True)
    hand = roam(prog, 38, (0, None, 3, None, 4, 5)) + roam(mid, 38, (0, 3, 4, 5, 6, 4)) + roam(back[:-1], 38, (0, None, 3, None, 5, 4)) + [(99 + i * 0.3, 3, n, 0.8) for i, n in enumerate((38, 45, 50, 57, 62, 64, 69))]
    answer = tune("r:1 B4:.5 D5:.5 G5 | F#5:2 D5 | r:1 G4:.5 B4:.5 E5 | D5:3", 60, 3, vel=0.9)
    m.add("harp", hits(c, hand, total, lambda n, v: string(n, 0.2 + 0.2 * v, 3.0, 0.4), 0.7, 0.014, 0.2), -8, 0.45)
    m.add("harp tune", hits(c, answer, total, lambda n, v: string(n, 0.4, 3.0, 0.3), 0.4, 0.014, 0.2), -2, 0.5, True)
    m.add("pad", pad(c, prog + mid + back, total, 50, 67, 1.6, 2.4, slope=1.9, top=2000), -13, 0.5)
    # Four birds that have each their own thing to say, and one a long way off
    calls = {
        "a": ((.09, 2900, 3600, 0), (.05, 0, 0, 0), (.09, 2900, 3600, 0), (.05, 0, 0, 0), (.24, 3900, 2700, 300)),
        "b": tuple(x for _ in range(5) for x in ((.045, 4600, 3900, 0), (.035, 0, 0, 0))),
        "c": ((.3, 2100, 2350, 180), (.12, 0, 0, 0), (.42, 2350, 1850, -60)),
        "d": ((.07, 3400, 4300, 0), (.03, 0, 0, 0), (.16, 4300, 3300, 500), (.06, 0, 0, 0), (.07, 3400, 4300, 0), (.03, 0, 0, 0), (.2, 4500, 3000, 200)),
        "e": ((.35, 640, 610, 30), (.12, 0, 0, 0), (.5, 610, 560, 20)),
    }
    birds = blank(total)
    for when, who, g, p in ((1.2, "c", 1, -.6), (3.6, "a", .8, .6), (6.1, "e", .9, -.3), (7.7, "b", .5, .8), (20.2, "a", .7, .6), (21.6, "a", .5, .6), (29.5, "c", .8, -.7), (30.9, "d", .6, .3), (36, "e", .9, -.3),
                            (43.2, "b", .5, .8), (46.8, "a", .8, .5), (48.9, "c", .7, -.7), (53, "d", .6, .2), (55.4, "e", .8, -.3), (66.5, "a", .6, .6), (69, "c", .9, -.6), (72.4, "d", .7, .3), (74.3, "b", .5, .8), (76.2, "e", .8, -.3), (78, "c", .6, -.7)):
        put(birds, when, bird(calls[who], rng.uniform(0.97, 1.03)), g, p)
    m.add("birds", birds, -11, 0.7)
    m.add("leaves", wind(total, 300, 3200, 6), -21, 0.1)
    stream = noise(total, 500, 2600)[: birds.shape[1]] * drift(total, 0.11, 0.3, 1)
    m.add("stream", pan(stream, 0.7), -25, 0.2)
    return m.down(2.6, 0.5, 0.7, -20, 1.5, 5, talk)


@piece
def world_merrow(talk):
    # E flat at 58, as slow as the water: buoy bells have the tune, strings rise and go out with each swell, and a cello
    # answers from underneath.
    c = Clock(58, 90, ((68, 58), (80, 50)), breathe=0.04, phrase=4)
    total = round_up(c(80) + 8)
    TUNE = ("Bb4 Eb5:2! F5 | G5:3 F5 | Eb5:1.5 D5:.5 C5:2 | Bb4:4 | Bb4 Eb5:2 G5! | Ab5:1.5 G5:.5 Eb5:2 | F5:2 Eb5 C5 | D5:4 | "
            "C5 G5:2! F5 | Eb5:1.5 F5:.5 D5:2 | Bb4 F5:2 Eb5 | D5:1.5 Eb5:.5 C5:2 | Eb5 C5 Bb4:2 | Eb5:4")
    prog = chords("Ebadd9 Ebmaj7 | Eb Cm7 Abmaj7 Bbsus Eb/G Abadd9 Fm7 Bbsus | Cm Bbsus:2 Gm/Bb:2 Abadd9 Fm7 Ab:2 Bb:2 Eb | Abmaj7/Eb Cm7 Abadd9 Ebadd9")
    m = Mix(c, total)
    m.add("bells", echo(hits(c, tune(TUNE, 8) + tune("Bb5:4", 72, vel=0.5) + tune("Eb5:4", 78, vel=0.5), total, lambda n, v: struck(n, BUOY, 5.5, 0.004), 0.9, 0.015), c(1.5) - c(0), 0.28, 3), 0, 0.6, True)
    swellings = pad(c, prog, total, 50, 68, 2.1, 2.4, slope=1.7, top=2600, players=5)
    m.add("strings", swellings, -8, 0.5)
    low = tune("r:4 | Eb3:4 | r:8", 0, vel=0.6) + tune("r:2 G3 F3 | Eb3:4 | r:8 | r:2 F3 G3 | C3:4 | r:8", 20, vel=0.8) + tune("C4:2 Eb4 D4 | Bb3:1.5 C4:.5 G3:2 | Ab3:2 C4:2 | Bb3:1.5 Ab3:.5 Eb3:4", 64)
    m.add("cello", pan(body(line(c, low, total, (1.9, 1.15), attack=0.2, slide=0.05, vibrato=0.2, rate=4.8), CELLO), 0.3), -4, 0.5)
    m.add("bass", hits(c, [(ch[0], 4, ladder(ch, 32)[0], 0.8) for ch in prog], total, lambda n, v: string(n, 0.1, 4.0, 0.4)), -10, 0.3)
    m.add("surf", surf(c, total, 8, 88), -10, 0.2)
    # Rigging and a buoy that is not in the tune
    clank = blank(total)
    for b in (3, 3.8, 19.2, 37, 37.6, 50.7, 66.3, 67.1, 77):
        put(clank, c(b), struck(63, ((1, 1, 2), (2.76, 0.5, 4), (5.4, 0.2, 8)), 3.0), rng.uniform(0.4, 0.9), -0.8)
    m.add("buoy", clank, -20, 0.9)
    return m.down(3.6, 0.45, 0.8, -20, 1.5, 6, talk)


@piece
def world_gloam(talk):
    # F minor at 56. Glass, low, bowed rather than struck; under it something that breathes; spores let go in handfuls.
    c = Clock(56, 80, ((60, 56), (72, 48)), breathe=0.04, phrase=4)
    total = round_up(c(70) + 7)
    TUNE = "F4 C5:3! | B4:3 Ab4 | G4:4 | r:4 | Eb4 Bb4:3! | Ab4:1.5 Bb4:.5 Gb4:2 | F4:4 | r:4 | F4 C5:2 Db5! | C5:1.5 Bb4:.5 Ab4:2 | Gb4:2 F4 E4 | F4:4"
    prog = chords("Fmadd9 Fmadd9 | Fm Db7 Gm7b5 Gm7b5 Ebm7 Bmaj7 Bbm C7b9 Fm Dbmaj7 Gb:2 C7:2 Fmadd9 | Dbmaj7 Gbmaj7 Fmadd9 Fm")
    m = Mix(c, total)
    wet_glass = GLASS
    sung = blank(total)
    for b, d, n, v in tune(TUNE, 8) + tune("C5:4 | r:4 | F4:4", 56, vel=0.6):
        put(sung, c(b) + rng.normal(0, 0.015), struck(n, wet_glass, 6.5, 0.11, 0.10), v, (n - 64) / 14)
    m.add("glass", echo(sung, 0.86, 0.33, 4, 1600), 0, 0.6, True)
    under = [(q, d, n - 12, v * 0.7) for q, d, n, v in tune(TUNE, 8) if d >= 2]
    m.add("rubbed", pan(line(c, under, total, (3.2, 2.4), top=2500, attack=0.5, release=0.6, slide=0.06, vibrato=0.1, rate=3.6, reeds=(-5, 5)), 0.3), -6, 0.6)
    m.add("breath", np.stack([body(x, CHOIR_OO, 0.06, 1800) for x in pad(c, prog, total, 41, 60, 2.4, 2.8, slope=1.5, top=2500, shake=0.2)]), -6.5, 0.5)
    m.add("root", hits(c, [(ch[0], 4, ladder(ch, 29)[0], 0.9) for ch in prog[::2]], total, lambda n, v: struck(n, ((1, 1, 0.5), (2, 0.35, 0.8), (3, 0.12, 1.2)), 7.0, 0.25)), -7, 0.3)
    spores = blank(total)
    scale = [n for n in range(84, 106) if n % 12 in (5, 7, 8, 0, 3)]
    for b in (2, 6.5, 13, 20.5, 22.5, 29, 36.5, 38, 46, 52.5, 55, 60, 63.5, 67):
        k = int(rng.integers(2, len(scale) - 6))
        side = rng.uniform(-0.8, 0.8)
        for i in range(int(rng.integers(5, 10))):
            put(spores, c(b) + i * 0.13 + rng.uniform(0, 0.09), struck(scale[min(len(scale) - 1, k + int(rng.integers(-2, 5)))], ((1, 1, 9), (2.01, 0.2, 16)), 0.6, 0.008), rng.uniform(0.25, 0.8), np.clip(side + i * 0.05, -1, 1))
    m.add("spores", echo(spores, 0.31, 0.5, 4, 3000), -12.5, 0.8)
    drips = blank(total)
    for k in range(26):
        d = 0.09
        f = rng.uniform(500, 1100)
        put(drips, rng.uniform(1, total - 5), np.sin(TAU * np.cumsum(np.linspace(f, f * 1.9, int(SR * d))) / SR) * decay(d, 32, 0.004) * np.linspace(1, 0, int(SR * d)), rng.uniform(0.2, 0.9), rng.uniform(-0.9, 0.9))
    m.add("drips", drips, -18, 0.9)
    m.add("cave", ground(total, 40, 150, 5), -22, 0.2)
    return m.down(4.6, 0.3, 0.95, -20, 2, 6, talk)


def organ(clock, notes, total, ranks=((0.5, 0.35), (1, 1), (2, 0.55), (3, 0.24), (4, 0.26), (6, 0.08), (8, 0.09)), release=0.3, shake=0.04):
    """Pipes: each opens with a cough, holds level, and stops"""
    out = blank(total)
    for b, d, n, v in notes:
        a, z = clock(b) + rng.normal(0, 0.006), clock(b + d)
        s = z - a + release
        x = t(s)
        y = np.zeros(len(x))
        for i, (k, g) in enumerate(ranks):
            up = 0.03 + 0.09 / (1 + i)
            e = np.minimum(1, x / up) * np.minimum(1, (s - x) / release) ** 1.5
            y += g * wave_of(hz(n) * k * (1 + rng.normal(0, 0.0007)), x + rng.uniform(0, 0.01)) * e
        y *= 1 + shake * np.sin(TAU * 5.1 * x)
        y += 0.10 * noise(s, hz(n) * 2, min(9000, hz(n) * 7))[: len(x)] * np.exp(-x * 30)
        put(out, a, y, v, np.clip((n - 58) / 40, -0.6, 0.6))
    return out


@piece
def world_vesper(talk):
    # C minor at 64: an organ over a ground that comes down by semitones (C B Bb A Ab G), three times round, under a sea
    # that boils.
    c = Clock(64, 96, ((64, 64), (72, 50)), breathe=0.03, phrase=6)
    total = round_up(c(80) + 7)
    bass = "C3:4 | B2:4 | Bb2:4 | A2:4 | Ab2:4 | G2:4"
    ground_ = "Cm G/B Gm/Bb F/A Abmaj7 G"
    T1 = "C4 G4:2! F4 | D4:1.5 F4:.5 G4:2 | D4 Bb4:2! A4 | G4:1.5 A4:.5 F4:2 | Eb4 C5:2! Bb4 | B4:2 G4:2"
    T2 = "Eb5:2! D5 C5 | D5:3 B4 | D5:1.5 C5:.5 Bb4:2 | C5:2 A4 F4 | C5 Eb5:2! D5 | D5:2 B4 G4"
    prog = chords(ground_) + chords(ground_, 24) + chords(ground_, 48) + chords("Cm:8", 72)
    m = Mix(c, total)
    pedal = tune(bass, 0) + tune(bass, 24) + tune(bass, 48) + tune("C3:8", 72)
    m.add("pedal", organ(c, [(b, d, n - 12, v) for b, d, n, v in pedal], total, ((1, 1), (2, 0.5), (3, 0.16), (4, 0.12)), 0.5, 0.02), -5, 0.35)
    m.add("organ", chorus(organ(c, tune(T1, 24) + tune(T2, 48) + tune("C5:7", 72), total), 0.0012, 0.7, 0.3), 0, 0.5, True)
    held = []
    for ch, v in zip(prog, voicings(prog, 51, 66)):
        held += [(ch[0], ch[1] - 0.12, n, 0.8) for n in v]
    m.add("flues", organ(c, held, total, ((1, 1), (2, 0.25), (4, 0.06)), 0.5, 0.08), -9, 0.5, rides=((0, 2), (24, 0), (48, 1)))
    inner = tune("G4:2 Ab4 G4 | F4:2 G4 D4 | F4:2 G4 D4 | F4:2 C4 A3 | Ab4 C5 G4:2 | F4:2 D4:2", 48, vel=0.7)
    m.add("reed", pan(line(c, inner, total, (1.9, 1.3), top=3500, attack=0.08, release=0.2, vibrato=0.05, reeds=(-4, 4)), -0.4), -8, 0.5)
    m.add("choir", np.stack([body(x, CHOIR_OO, 0.05, 2200) for x in pad(c, prog[12:], total, 48, 64, 2, 2.5, slope=1.2, top=4000)]), -9, 0.6)
    # The sea: slow roll, and bubbles the size of rooms
    boil = blank(total)
    for k in range(120):
        d = rng.uniform(0.12, 0.4)
        f = rng.uniform(70, 260)
        n = int(SR * d)
        put(boil, rng.uniform(0, total - 3), np.sin(TAU * np.cumsum(np.linspace(f, f * rng.uniform(1.5, 2.4), n)) / SR) * np.sin(np.pi * np.linspace(0, 1, n)) ** 1.5, rng.uniform(0.1, 0.8) ** 1.5, rng.uniform(-0.9, 0.9))
    m.add("bubbles", boil, -14, 0.5)
    m.add("sea", surf(c, total, 12, 84) + 0.02 * ground(total, 35, 140, 4), -14, 0.3)
    hiss = noise(total, 2500, 7000)[: boil.shape[1]] * drift(total, 3, 0, 1) ** 3
    m.add("steam", pan(hiss, 0.5), -27, 0.4)
    return m.down(4.2, 0.4, 0.8, -20, 1.5, 6, talk)


@piece
def world_saffra(talk):
    # A, with a B flat and a C sharp, over a drone that never moves; 80 to the minute. A long-necked lute, a hand drum
    # that comes in when the wind lets it, and a reed pipe in the middle.
    c = Clock(80, 120, ((96, 80), (108, 66)), breathe=0.04, phrase=4)
    total = round_up(c(110) + 6)
    free = "A3:3 Bb3 | C#4:1.5 Bb3:.5 A3:2 | r:4"
    L1 = "A3 E4:1.5! D4:.5 C#4 | D4:.5 C#4:.5 Bb3 A3:2 | C#4 D4:.5 E4:.5 F4:1.5! E4:.5 | E4:3 r"
    L2 = "E4:.5 F4:.5 G4! F4:.5 E4:.5 D4 | F4:.5 E4:.5 D4:.5 C#4:.5 Bb3:2 | A3:.5 Bb3:.5 C#4! D4:.5 C#4:.5 Bb3 | A3:4"
    PIPE = "A4:3! G4:.5 F4:.5 | ^F4 E4:4 | G4:1.5 F4:.5 E4 D4 | ^D4 E4:4 | Bb4:1.5! A4:.5 G4 A4 | F4 E4:2 D4 | C#4:1.5 D4:.5 E4:.5 D4:.5 Bb3 | ^Bb3 A3:4"
    m = Mix(c, total)
    oud = lambda n, v: string(n, 0.4 + 0.35 * v, 2.4, 0.12, 0.0001, 0.3)
    notes = tune(free, 4, vel=0.85) + tune(L1, 16) + tune(L2, 32) + tune(L1, 80) + tune("^F4 G4:.5 F4:.5 E4:.5 D4:.5 C#4 Bb3 | A3:4", 96)
    # A tremble on the long ones, as a plectrum gives
    more = [(b + d * f, 0.2, n, v * g) for b, d, n, v in notes if d >= 3 for f, g in ((0.38, .35), (0.44, .4), (0.5, .45), (0.56, .38), (0.62, .3))]
    m.add("oud", hits(c, notes + more, total, oud, 0.2, 0.01, -0.2), 0, 0.35, True)
    pluck_low = [(b, 2, n, v) for bar in list(range(4, 12)) + list(range(20, 24)) for b, n, v in ((bar * 4, 45, .9), (bar * 4 + 2.5, 40, .5))]
    m.add("oud bass", hits(c, pluck_low, total, oud, 0.1, 0.01, -0.1), -8, 0.3)
    pipe = line(c, tune(PIPE, 48), total, (2.6, 1.5), even=0.35, top=5000, attack=0.08, release=0.18, slide=0.045, vibrato=0.3, rate=5.0, breath=0.07, air=(1200, 5500), chiff=0.05)
    m.add("pipe", pan(body(pipe, ((700, 250, 0.7), (1400, 400, 0.4)), 0.6, 5000), 0.2), 0, 0.5, True)
    drone = chords("A5 " * 28)
    m.add("drone", section([(33, 0.8, 0), (45, 1, -0.4), (52, 0.7, 0.4), (57, 0.35, 0)], total, 1.25, 3000, 5, 6, 4, 5, 0.6, 0.03) * drift(total, 5, 0.7, 1), -9, 0.35)
    dum, tak = lambda: low_drum(78, 0.7, 0.2, 1.25), lambda: tek(360, 0.2)
    m.add("dum", beats(c, total, range(4, 24), 4, "X.......x.....o.X.....o.x.......", dum, 0.1), -7, 0.3, rides=((16, -4), (24, 0), (90, 0), (98, -6)))
    m.add("tak", beats(c, total, range(4, 24), 4, "....x.-...o.-...--..x.-...o.x.-.", tak, 0.3), -13, 0.35, rides=((16, -5), (24, 0), (90, 0), (98, -6)))
    m.add("wind", wind(total, 180, 2200, 4.5, 0.5, 69), -11.5, 0.2, rides=((0, 4), (14, 0), (84, 0), (104, 4)))
    sand = noise(total, 4000, 9000)[: int(SR * total)] * drift(total, 2.2, 0, 1) ** 2.5
    m.add("sand", pan(sand, -0.4), -24, 0.1)
    return m.down(2.4, 0.4, 0.55, -20, 2.5, 6, talk)


@piece
def world_isenmark(talk):
    # B minor at 60: one thin fiddle, almost all bow and no wood, over strings that hardly move, and ice that ticks.
    c = Clock(60, 90, ((66, 60), (78, 50)), breathe=0.045, phrase=4)
    total = round_up(c(78) + 7)
    ONE = "B4:2 F#5:2! | E5 D5 C#5:2 | D5:1.5 C#5:.5 A4:2 | B4:4 | B4 D5 F#5:2! | G5 F#5 E5:2 | D5 E5 C#5:2 | B4:4"
    TWO = "D5:2 F#5:2 | A5:1.5! F#5:.5 E5:2 | D5 C#5 B4 A4 | B4:6"
    prog = chords("Bm Bm | Bm A D/F# G Bm Em7 Asus:2 A:2 Bm | Gmaj7 D/F# Em7 F#m7 | G D/A Em7:2 F#7sus:2 Bm | G Bsus2:8")
    m = Mix(c, total)
    thin = line(c, tune(ONE, 8) + tune(TWO, 56), total, (1.5, 0.85), even=0.6, top=7500, attack=0.22, release=0.4, slide=0.05, vibrato=0.12, rate=4.6, breath=0.05, air=(2000, 6500))
    m.add("fiddle", pan(body(thin, ((460, 120, 0.4), (1150, 300, 0.4), (2300, 700, 0.35)), 0.4, 5200), -0.1), 0, 0.6, True)
    m.add("strings", pad(c, prog, total, 54, 72, 2.0, 2.6, slope=1.75, top=3200, players=4, shake=0.05), -9, 0.55)
    low = tune("D4:2 B3 A3 | F#3:2 A3:2 | G3 B3 E4:2 | C#4:4", 40)
    m.add("cello", pan(body(line(c, low, total, (1.8, 1.1), attack=0.18, slide=0.05, vibrato=0.18), CELLO), 0.25), -1, 0.55, True)
    m.add("floor", pad(c, prog, total, 35, 47, 2.0, 2.4, slope=2.2, top=900, players=3), -13, 0.3)
    # High harmonics, one at a time, like light on it
    ice = tune("r:2 F#6:2 | r:4", 0, vel=.8) + tune("r:3 D6 | r:4 | r:3 B5 | r:8 | r:3 E6 | r:4 | r:2 F#6:2", 20, vel=.7) + tune("B5 D6 F#6:2 | A5 D6:3 | G5 B5 D6:2 | C#6:4", 40, vel=.8) + tune("F#6:4", 70, vel=.6) + tune("B5:4", 74, vel=.5)
    m.add("ice", echo(hits(c, ice, total, lambda n, v: struck(n, ((1, 1, 2.2), (2.76, .12, 6), (4.1, .05, 10)), 3.0, 0.003), 0.9), 0.75, 0.3, 3), -10, 0.8)
    cracks = blank(total)
    for k in range(22):
        put(cracks, rng.uniform(1, total - 5), tek(rng.uniform(1500, 3200), 0.12), rng.uniform(0.15, 0.8), rng.uniform(-0.9, 0.9))
    m.add("cracks", cracks, -22, 0.9)
    m.add("wind", wind(total, 220, 3000, 5.5, 0.8, 78), -12.5, 0.25, rides=((0, 4), (9, 0), (40, 2), (54, 0), (74, 4)))
    return m.down(4.0, 0.55, 0.85, -20, 2.5, 6, talk)


@piece
def world_vane(talk):
    # A at 100, three to the bar: a music box on a shelf in a town hung from cables. It is wound; it runs down; it stops a
    # note short, and then finds it.
    c = Clock(100, 150, ((92, 100), (100, 82), (105, 54), (108, 48), (112, 64)), bar=3, breathe=0.02, phrase=8)
    total = round_up(c(117) + 5)
    A = "E5 C#5:.5 D5:.5 E5 | F#5! E5:2 | D5 B4:.5 C#5:.5 D5 | E5! C#5:2 | C#5 A4:.5 B4:.5 C#5 | D5! F#5:2 | E5 D5 B4 | A4:3"
    B = "F#5:1.5! E5:.5 D5 | A5:2 F#5 | E5:1.5 D5:.5 C#5 | E5:3 | D5 C#5 B4 | G#4 B4 E5! | D5 C#5 B4 | A4:3"
    WIND_DOWN = "E5 C#5:.5 D5:.5 E5 | F#5 E5:2 | D5 B4:.5 C#5:.5 D5 | E5 C#5:2 | C#5 A4:.5 B4:.5 C#5 | D5 F#5:2 | E5 D5 B4 | r:3 | A4:3"
    ca = "A D/A Bm7 A/C# F#m7 D E7sus A"
    intro, a1, b = chords("Aadd9 Dlyd/A Aadd9 E7sus/A", 0, 3), chords(ca, 12, 3), chords("D D/F# A A/C# Bm7 E Bm7:1.5 E7:1.5 A", 36, 3)
    cloud = chords("Fmaj7 Fmaj7 Gadd9 Gadd9 Dadd9/F# Dadd9 E7sus E7sus", 60, 3)
    a2, tail = chords(ca, 84, 3), chords("Aadd9:6", 108, 3)
    # What the box plays under its own tune: two teeth to the bar
    def teeth(prog):
        return [n for ch in prog for n in ((ch[0], 1, ladder(ch, 57)[0], .62), (ch[0] + 1, 1, ladder(ch, 57)[2], .42), (ch[0] + 2, 1, ladder(ch, 57)[1], .4))]
    m = Mix(c, total)
    tine = lambda n, v: struck(n, TINE, 3.0, 0.0015)
    box = tune(A, 12, 3, 12) + tune(B, 36, 3, 12)
    box += tune(WIND_DOWN, 84, 3, 12)
    m.add("box", hits(c, box, total, tine, 0.35, 0.004, -0.1), 0, 0.35, True)
    m.add("box low", hits(c, teeth(a1 + b + a2[:-1]), total, tine, 0.35, 0.004, -0.1), -7, 0.35)
    cel = tune("C5:4.5! B4:1.5 | B4:3 D5:3 | A4:4.5 F#4:1.5 | E4:3 G#4:3", 60, 6, -12)
    m.add("cello", pan(body(line(c, cel, total, (1.8, 1.1), attack=0.2, slide=0.05, vibrato=0.2), CELLO), 0.2), -1, 0.55, True)
    m.add("sky", chorus(pad(c, intro + a1 + b + cloud + a2 + tail, total, 52, 71, 1.8, 2.4, slope=1.9, top=2400), wet=0.5), -11, 0.6, rides=((0, 3), (12, 0), (60, 3), (84, 0), (104, 0), (110, 3)))
    m.add("wind", wind(total, 160, 2600, 4.0, 0.9, 73), -10, 0.2, rides=((0, 3), (12, 0), (60, 1), (84, 0), (112, 3)))
    ropes = blank(total)
    for when, f, d, g, p in ((1.6, 88, 2.2, .9, -.7), (4.7, 61, 2.6, 1, .6), (13, 95, 1.6, .5, .7), (21.5, 70, 2.4, .7, -.6), (30, 84, 1.7, .6, .5), (37.5, 58, 2.8, 1, -.5), (44, 92, 2, .8, .7), (52, 66, 2.3, .6, -.7), (63, 88, 2, .7, .6), (69.5, 60, 2.8, .9, -.5)):
        if when + d < total - 1:
            put(ropes, when, lowpass(fs.groan(d, f, 0.14, 0.9), 1500, 1) * swell(d, d * 0.35, d * 0.5), g, p)
    m.add("cables", ropes, -14, 0.5)
    key = blank(total)
    for i in range(9):
        put(key, 5.2 + i * 0.11 + 0.25 * (i > 4), tek(1900, 0.05), 0.5, -0.1)
    m.add("winding", key, -20, 0.3)
    return m.down(2.8, 0.5, 0.65, -20, 1.5, 5, talk)


@piece
def world_carrow(talk):
    # C sharp minor, and so slow it has no beat to speak of: a choir the size of the crater holds each chord for two long
    # breaths, and its top voice goes through the theme once. Nothing else, but what comes up through the ground.
    c = Clock(40, 64, ((44, 40), (56, 34)), breathe=0.03)
    total = round_up(c(52) + 9)
    TOP = "r:4 | C#4 G#4:3! | F#4:2 E4:2 | F#4:1.5 E4:.5 D#4:2 | r:2 B3:2 | F#4:3! E4 | D#4:1.5 E4:.5 C#4:2 | r:4 | C#4 G#4:2 B4! | A4:2 G#4:2 | F#4:2 D#4:2 | C#4:4"
    prog = chords("C#5 C#m A C#m/G#:2 G#sus:2 Emaj7 B C#m:2 F#m:2 F#m C#m/E A:2 E/G#:2 D#m7b5:2 G#sus:2 C#5:8")
    m = Mix(c, total)
    one = line(c, tune(TOP, 0), total, (1.5, 0.9), top=5000, attack=0.55, release=1.0, slide=0.09, vibrato=0.16, rate=4.7, reeds=(-10, -4, 3, 9), breath=0.02, air=(800, 3000))
    m.add("top voice", pan(body(one, CHOIR_AH, 0.06, 3200), 0), 0, 0.9, True)
    m.add("choir", np.stack([body(x, CHOIR_OO, 0.05, 2200) for x in pad(c, prog, total, 45, 61, 2.6, 3.4, slope=1.15, top=4000, players=6, detune=11, shake=0.2)]), -5, 0.8,
          rides=((0, -4), (4, 0), (15, 0), (17, -9), (19, -1), (27, 0), (29.5, -12), (32, -1), (46, 0)))
    m.add("deep voices", np.stack([body(x, ((200, 80, 1.2), (420, 100, 0.8)), 0.1, 1200) for x in pad(c, prog, total, 33, 44, 2.6, 3.4, slope=1.1, top=2500, players=4, detune=9)]), -8, 0.6)
    toll = [(b, 4, n, v) for b, n, v in ((2, 37, 1), (18, 40, .8), (30, 42, .8), (46, 37, 1))]
    m.add("struck stone", hits(c, toll, total, lambda n, v: struck(n, ((1, 1, .5), (2.4, .4, 1.1), (3.9, .2, 2), (6.1, .08, 4)), 8.0, 0.01), 0.3), -11, 1.0)
    m.add("ground", ground(total, 34, 90, 8), -19, 0.1)
    # Somebody's radio, with nobody on it
    static = noise(total, 900, 3000)[: int(SR * total)] * np.clip(drift(total, 1.4, -1.6, 1), 0, 1) ** 2
    m.add("static", pan(static, 0.6), -28, 0.2)
    return m.down(7.0, 0.35, 1.25, -20, 3, 7, talk)


@piece
def world_lavaland(talk):
    # E, with an F on top of it, at 52. Low horns have what is left of the theme; bowls and a far anvil keep a slow three
    # and a half between them; the ground does the rest.
    c = Clock(52, 80, ((60, 52), (68, 44)), breathe=0.035, phrase=4)
    total = round_up(c(68) + 7)
    TUNE = "E3 B3:2! Bb3 | A3:1.5 Bb3:.5 G3:2 | F3 C4:2! B3 | A3:1.5 G3:.5 E3:2 | r:4 | E3 B3:2 D4! | C4:1.5 B3:.5 A3:2 | G3 F3 A3 G3:.5 F3:.5 | E3:4"
    prog = chords("E5 E5 E5 | Em C7 F Am:2 Em:2 E5 Em7/G Am F Em | F E5 E5:8")
    m = Mix(c, total)
    horns = line(c, tune(TUNE, 12) + tune("F3 C4:2 B3 | r:2 G3:.5 F3:.5 E3:4", 48, vel=0.75), total, (2.0, 1.05), top=3800, attack=0.14, release=0.35, slide=0.03, vibrato=0.06, reeds=(-6, 0, 7))
    m.add("horns", pan(horns, -0.1), 0, 0.5, True)
    m.add("low", pad(c, prog, total, 40, 56, 1.8, 2.4, slope=1.6, top=1800, players=4, detune=9), -8.5, 0.4)
    m.add("throat", np.stack([body(x, ((350, 90, 1.2), (700, 130, 0.5)), 0.08, 1500) for x in pad(c, prog[3:], total, 28, 40, 1.8, 2.4, slope=1.0, top=2500, players=3)]), -10, 0.4)
    bowl = ((1, 1, .8), (1.005, .5, .8), (2.71, .5, 1.5), (5.15, .22, 3), (8.2, .08, 6))
    gongs = tune("E3:4 | r:2 B3:2 | r:4 | E3:3 F4 | r:4 | r:1 C4:3 | r:4 | E3:3.5 B3:.5 | r:4 | r:2 E4:2 | r:4 | r:1 F3:3 | r:3 B3 | r:2 C4:2 | E3:4 | r:1.5 F4:2.5 | E3:4", 0, vel=.9)
    m.add("bowls", hits(c, gongs, total, lambda n, v: struck(n, bowl, 6.0, 0.006), 0.9, 0.02), -9, 0.7)
    anvil = blank(total)
    for b, g in ((3, .7), (6.5, 1), (7, .5), (17, .8), (20.5, .9), (21, .5), (27.5, .7), (31, 1), (34.5, .8), (35, .5), (41.5, .8), (45, .9), (48.5, .7), (49, .4), (55.5, .9), (59, .6), (62.5, .8), (63, .4)):
        put(anvil, c(b), lowpass(fs.metal(rng.uniform(395, 415), 1.6, 5, 8, 0.004), 3200), g, 0.55)
    m.add("anvil", anvil, -15, 1.0)
    m.add("drum", beats(c, total, range(3, 17), 4, "X.......................o.....o.", lambda: low_drum(44, 2.2, 0.12)), -9, 0.4)
    m.add("rumble", ground(total, 30, 95, 4), -11, 0.1, rides=((0, 3), (12, 0), (58, 0), (68, 3)))
    spit = blank(total)
    for k in range(38):
        put(spit, rng.uniform(0.5, total - 5), noise(0.09, 500, 3500) * decay(0.09, rng.uniform(40, 90), 0.002), rng.uniform(0.1, 0.8), rng.uniform(-0.9, 0.9))
    m.add("embers", spit, -21, 0.4)
    return m.down(4.0, 0.3, 0.8, -20, 2, 6, talk)


@piece
def world_vigil(talk):
    # F at 76, three to the bar: a lullaby on the ship's music box, then on the chapel organ, both a long way down a
    # corridor. Its seventh bar leans on the C and the eighth, where home is, stays empty every time. The mind has a verse
    # of its own in the middle, by the gardens. The watch bell strikes in pairs, and has the last word, on the wrong note.
    c = Clock(76, 126, ((88, 76), (99, 56), (104, 50)), bar=3, breathe=0.04, phrase=8)
    total = round_up(c(108) + 6)
    A = "F4 C5:2! | A4:1.5 Bb4:.5 G4 | E4 Bb4:2! | G4:1.5 A4:.5 F4 | D4 A4 C5! | Bb4:1.5 A4:.5 G4 | A4 G4 E4 | r:3"
    MIND = "D5:2! C5 | A4:3 | Bb4:2 A4 | F4:3 | Db5:2! Bb4 | C5:3"
    ca = "F Gm7/C C7/E Fadd9 Dm7 Gm7 C7sus:2 C7:1 C7sus"
    prog = chords("Fadd9 Bbadd9/F Fadd9 C7sus", 0, 3) + chords(ca, 12, 3) + chords(ca, 36, 3)
    prog += chords("Bbmaj7 Am7 Gm7 Dm7 Bbm6 C7sus", 60, 3) + chords(ca, 78, 3) + chords("C7sus:6", 102, 3)
    m = Mix(c, total)
    worn = lambda n, v: struck(n, TINE, 3.0, 0.002)
    first, last = tune(A, 12, 3, 12), tune(A, 78, 3, 12, 0.85)
    under = [n for ch in prog if 12 <= ch[0] < 36 or 78 <= ch[0] < 96 for n in ((ch[0], 1, ladder(ch, 53)[0], .5), (ch[0] + 1, 1, ladder(ch, 53)[2], .32))]
    box = hits(c, first + last, total, worn, 0.2, 0.012, -0.25)
    far = lambda x, cut: np.stack([lowpass(y, cut, 1) for y in x])
    m.add("box", echo(far(box, 2600), 0.42, 0.24, 3, 1500), 0, 1.0, True)
    m.add("box low", far(hits(c, under, total, worn, 0.2, 0.012, -0.25), 2000), -8, 1.0)
    answer = tune("r:3 | r:2 C5:.5 D5:.5 | r:3 | r:1 C5:.5 A4:.5 C5 | r:3 | r:2 D5:.5 Bb4:.5 | r:3 | r:1 C5 Bb4", 36, 3, 12, 0.7)
    m.add("box answers", echo(far(hits(c, answer, total, worn, 0.3, 0.015, -0.3), 2400), 0.42, 0.3, 3, 1500), -8, 1.0)
    parish = organ(c, tune(A, 36, 3), total, ((1, 1), (2, 0.42), (3, 0.1), (4, 0.16)), 0.35, 0.07)
    m.add("organ", far(parish, 1800), 0, 1.0, True)
    held = [(ch[0], ch[1] - 0.08, n, 0.8) for ch, v in zip(prog, voicings(prog, 50, 66)) for n in v]
    m.add("flues", far(organ(c, held, total, ((1, 1), (2, 0.2), (4, 0.04)), 0.6, 0.07), 1200), -10, 0.9, rides=((0, 2), (12, -1), (36, 1), (78, -1), (100, 0), (106, -4)))
    # The mind: nearly a voice, and very even
    said = line(c, tune(MIND, 60, 3), total, (3.0, 2.2), even=0.6, top=3500, attack=0.16, release=0.35, slide=0.03, vibrato=0.07, rate=4.2, reeds=(-3, 3), breath=0.015, air=(900, 3000), late=0.0)
    m.add("mind", pan(body(said, CHOIR_OO, 0.45, 3000), 0.15), -0.5, 0.7, True)
    m.add("bass", hits(c, [(ch[0], 3, ladder(ch, 29)[0], 0.8) for ch in prog if 36 <= ch[0] < 78], total, lambda n, v: struck(n, ((1, 1, 0.8), (2, 0.35, 1.3), (3, 0.1, 2)), 4.5, 0.06)), -11, 0.4)
    # The watches, in pairs
    watch = [(b + i * 1.1, 3, 48, 1 - 0.15 * i) for b in (1, 33, 57, 75, 102) for i in range(2)]
    m.add("watch bell", far(hits(c, watch, total, lambda n, v: struck(n, BUOY, 6.5, 0.004), 0, 0.01, 0.3), 1800), -8, 1.0)
    m.add("hull", ground(total, 36, 110, 7), -20, 0.1)
    # Lamps that catch, buzz and fail
    x = np.arange(int(SR * total)) / SR
    buzz = sum(np.sin(TAU * 100 * k * x + k) / k for k in (1, 2, 3, 4, 6, 9))
    lit = np.clip(drift(total, 2.6, -1.3, 1), 0, 1) * (0.6 + 0.4 * np.clip(drift(total, 0.07, -1, 2), 0, 1))
    m.add("lamps", pan(buzz * lit, -0.6), -27, 0.5)
    # The gardens: water finding its way down, and one cricket that came with the seed
    wild = blank(total)
    for k in range(24):
        n = int(SR * 0.09)
        f = rng.uniform(600, 1300)
        put(wild, rng.uniform(1, total - 6), np.sin(TAU * np.cumsum(np.linspace(f, f * 1.8, n)) / SR) * np.exp(-np.arange(n) / SR * 34) * np.sin(np.pi * np.linspace(0, 1, n)) ** 0.3, rng.uniform(0.2, 0.9), rng.uniform(0.1, 0.9))
    m.add("drips", wild, -19, 0.9)
    cricket = blank(total)
    chirp = bird(tuple(q for _ in range(3) for q in ((.022, 4150, 4200, 0), (.018, 0, 0, 0))))
    for b in (55, 57.5, 61, 63.4, 66.1, 68.5, 72.8, 75.1, 80):
        put(cricket, c(b), chirp, rng.uniform(0.6, 1), 0.7)
    m.add("cricket", cricket, -25, 0.7)
    groans = blank(total)
    for when, f, d, g, p in ((6.5, 52, 3.0, .8, -.6), (37, 47, 3.4, 1, .6), (66, 56, 2.8, .7, -.4)):
        put(groans, when, lowpass(fs.groan(d, f, 0.12, 0.7), 700, 1) * swell(d, d * 0.4, d * 0.5), g, p)
    m.add("groans", groans, -19, 0.9)
    return m.down(5.5, 0.35, 0.75, -20, 2, 6, talk)


# ---- out ----
QUALITY = {"theme_lantern": "2.4"}  # the longest: this keeps it under a megabyte and a half


def make(name, talk=False):
    global rng
    seed = zlib.crc32(name.encode())
    rng = np.random.default_rng(seed)
    base.rng = np.random.default_rng(seed + 1)
    CACHE.clear()
    x = PIECES[name](talk)
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, name + ".ogg")
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        pass
    with wave.open(tmp.name, "wb") as w:
        w.setnchannels(2), w.setsampwidth(2), w.setframerate(SR)
        w.writeframes((np.clip(x.T, -1, 1) * 32767).astype("<i2").tobytes())
    # No encoder tag or date in the file: the same script gives the same bytes
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", tmp.name, "-c:a", "libvorbis", "-q:a", QUALITY.get(name, "3"), "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact", path], check=True)
    os.unlink(tmp.name)
    return "wrote %-16s %6.1fs  %5.1f LUFS, peak %5.1f dB, %4d KB" % (name, x.shape[1] / SR, loudness(x), 20 * np.log10(np.max(np.abs(x))), os.path.getsize(path) // 1024)


if __name__ == "__main__":
    names = [a for a in sys.argv[1:] if not a.startswith("-")]
    for wrong in set(names) - set(PIECES):
        sys.exit("no piece called %s; there are: %s" % (wrong, " ".join(PIECES)))
    for name in names or PIECES:
        print(make(name, "--stems" in sys.argv), flush=True)
