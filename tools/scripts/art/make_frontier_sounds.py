#!/usr/bin/env python3
"""Makes the sounds of the frontier: ships, their guns, the race for the Reach and its music, in
client/public/assets/sound/vm/space/, beside those of make_space_sounds.py.

Every one is synthesized here from sine waves, plucked strings and filtered noise: nothing is sampled from anywhere, and
the tunes were written for this. The noise of each sound is seeded from its name, so a run gives the same sounds again,
and one sound can be remade without the rest.

Needs numpy, and ffmpeg with libvorbis. All of them: python3 tools/scripts/art/make_frontier_sounds.py
Some of them: python3 tools/scripts/art/make_frontier_sounds.py red_alert drift_1
"""
import os
import subprocess
import sys
import tempfile
import wave
import zlib
from multiprocessing import Pool

import numpy as np

import make_space_sounds as base
from make_space_sounds import OUT, SR, add, at, bell, decay, grains, noise, sine, swell, t

SOUNDS = {}


def sound(level=-15, loop=False):
    """level: how loud its loudest 0.4 seconds is, in dB under full scale. loop: its end runs into its start"""
    def keep(f):
        SOUNDS[f.__name__] = (f, level, loop)
        return f
    return keep


# ---- tools ----
def hz(note):
    """A MIDI note number's pitch"""
    return 440 * 2 ** ((note - 69) / 12)


def glide(a, b, seconds, bend=1.0):
    return a * (b / a) ** (np.linspace(0, 1, int(SR * seconds)) ** bend)


def lowpass(x, cut, order=2):
    """Zero phase, and circular, so a loop stays one"""
    f = np.fft.rfftfreq(len(x), 1 / SR)
    return np.fft.irfft(np.fft.rfft(x) / (1 + (f / cut) ** (2 * order)), len(x))


def highpass(x, cut, order=2):
    f = np.fft.rfftfreq(len(x), 1 / SR)
    f[0] = 1e-6
    return np.fft.irfft(np.fft.rfft(x) / (1 + (cut / f) ** (2 * order)), len(x))


def room(x, seconds=1.2, wet=0.3, lo=150, hi=5000, tail=None):
    """The place it is heard in: an echo of noise that dies away"""
    n = int(SR * seconds)
    ir = noise(seconds, lo, hi) * np.exp(-np.arange(n) / SR * 6.9 / seconds)
    ir[:int(SR * 0.012)] = 0
    ir /= np.sqrt(np.sum(ir ** 2))
    size = len(x) + n
    y = np.fft.irfft(np.fft.rfft(x, size) * np.fft.rfft(ir, size), size)
    y[:len(x)] = y[:len(x)] * wet + x
    y[len(x):] *= wet
    return y[:len(x) + int(SR * (seconds * 0.6 if tail is None else tail))]


def drive(x, k):
    return np.tanh(x * k) / np.tanh(k)


def metal(freq, seconds, rate, n=9, spread=0.02):
    """A struck plate: partials that belong to no chord"""
    x = np.zeros(int(SR * seconds))
    for i in range(n):
        f = freq * (1 + i * 0.83 + 0.21 * i ** 1.6) * (1 + base.rng.uniform(-spread, spread))
        if f < 16000:
            x += sine(f, seconds, base.rng.uniform(0, 6)) * decay(seconds, rate * (1 + i * 0.45), 0.001) / (1 + i * 0.5)
    return x


def thump(seconds, a=140, b=38, rate=6, bend=0.25):
    return sine(glide(a, b, seconds, bend), seconds) * decay(seconds, rate, 0.002)


def groan(seconds, freq, wander=0.12, rough=0.5):
    """A hull taking a load: a low rasp whose pitch creeps, through the ship's own resonances"""
    n = int(SR * seconds)
    k = max(4, int(seconds * 5))
    line = np.interp(np.linspace(0, k - 1, n), np.arange(k), freq * (1 + base.rng.uniform(-wander, wander, k)))
    phase = np.cumsum(line * (1 + rough * 0.05 * noise(seconds, 5, 60))) / SR
    saw = 2 * (phase % 1) - 1
    y = np.zeros(n)
    for f, w, g in ((210, 25, 1.0), (340, 30, 0.8), (555, 45, 0.6), (890, 70, 0.35), (1430, 100, 0.18)):
        fr = np.fft.rfftfreq(n, 1 / SR)
        y += g * np.fft.irfft(np.fft.rfft(saw) / (1 + ((fr - f) / w) ** 2), n)
    return y / np.max(np.abs(y))


def pluck(note, seconds, bright=0.5, rate=3.0):
    """A string: every partial a little sharp of the last, the high ones gone first"""
    f, x = hz(note), np.zeros(int(SR * seconds))
    for i in range(1, 14):
        g = f * i * (1 + 0.0004 * i * i)
        if g < 15000:
            x += abs(np.sin(i * 0.9)) * bright ** (i * 0.35) / i * sine(g, seconds) * decay(seconds, rate * (0.7 + 0.3 * i), 0.002)
    return x


def horn(note, seconds, bright=1.0, attack=0.05, release=0.12, vibrato=0.004):
    """Brass: it opens as it is blown"""
    x = t(seconds)
    f = hz(note) * (1 + vibrato * np.sin(2 * np.pi * 5.2 * x) * np.minimum(1, x / 0.5)) * (1 - 0.02 * np.exp(-x * 40))
    env = np.minimum(1, x / attack) * np.minimum(1, (seconds - x) / release) * (0.72 + 0.28 * np.exp(-x * 5))
    y, phase = np.zeros(len(x)), 2 * np.pi * np.cumsum(f) / SR
    for i in range(1, 16):
        if hz(note) * i < 14000:
            y += np.sin(phase * i) / i ** 0.75 * env ** (1 + i * 0.22 / bright)
    return y * 0.4


def strings(note, seconds, attack=0.4, release=0.6, bright=1800):
    """Five players, none quite on the note"""
    y = np.zeros(int(SR * seconds))
    x = t(seconds)
    for k in range(5):
        f = hz(note) * 2 ** (base.rng.uniform(-7, 7) / 1200) * (1 + 0.003 * np.sin(2 * np.pi * base.rng.uniform(4.6, 5.6) * x + k))
        y += 2 * ((np.cumsum(f) / SR + base.rng.uniform()) % 1) - 1
    return lowpass(y, bright) * swell(seconds, attack, release) * 0.25


def voices(note, seconds, attack=0.8, release=1.2, vowel=(500, 900, 2500)):
    """A choir on an open vowel"""
    y = strings(note, seconds, 0.01, 0.01, 6000)
    f = np.fft.rfftfreq(len(y), 1 / SR)
    shape = sum(g / (1 + ((f - v) / w) ** 2) for v, w, g in zip(vowel, (90, 110, 200), (1, 0.6, 0.2)))
    return np.fft.irfft(np.fft.rfft(y) * shape, len(y)) * swell(seconds, attack, release)


def drum(freq=70, seconds=0.7, rate=7, skin=0.4):
    return thump(seconds, freq * 2.2, freq, rate) + skin * noise(seconds, 150, 2500) * decay(seconds, 45)


def score(total, *parts):
    """parts: (when, sound, how loud)"""
    out = np.zeros(int(SR * total))
    for when, x, g in parts:
        i = int(SR * when)
        n = min(len(x), len(out) - i)
        out[i:i + n] += x[:n] * g
    return out


# ---- the ship's alarms and shields ----
@sound(-14)
def red_alert():
    # Two tones a tritone apart, twice over: the first sits, the second leans up into the next
    def tone(f, d, up=1.0):
        x = np.linspace(0, 1, int(SR * d))
        p = np.cumsum(f * (1 + (up - 1) * x ** 2)) / SR
        y = np.tanh(2.5 * np.sin(2 * np.pi * p)) + 0.5 * np.tanh(3 * np.sin(2 * np.pi * p * 1.504)) + 0.35 * np.sin(4 * np.pi * p)
        return y * swell(d, 0.012, 0.03)
    one = np.concatenate([tone(415, 0.42), np.zeros(int(SR * 0.03)), tone(587, 0.5, 1.06), np.zeros(int(SR * 0.1))])
    return room(lowpass(np.concatenate([one, one]), 3800), 0.9, 0.3)


@sound(-18)
def alert_clear():
    return room(score(1.5, (0, bell(hz(74), 0.9, 4, ((1, 1), (2, 0.3), (3, 0.1))), 1), (0.2, bell(hz(69), 0.9, 4, ((1, 1), (2, 0.3), (3, 0.1))), 1), (0.4, bell(hz(66), 1.1, 3, ((1, 1), (2, 0.3), (3, 0.1))), 1)), 1, 0.25)


@sound(-16)
def shield_up():
    d = 1.5
    hum = sum(sine(glide(f, f * 2, d, 0.4), d) / (i + 1) for i, f in enumerate((110, 165.5, 221, 331)))
    air = noise(d, 1500, 7000) * swell(d, 0.7, 0.6) * (0.6 + 0.4 * np.sin(2 * np.pi * glide(6, 30, d) * t(d)))
    return room(score(1.6, (0, hum * swell(d, 0.5, 0.7), 1), (0, air, 0.35), (0.62, bell(880, 0.9, 5), 0.35)), 1, 0.3)


@sound(-16)
def shield_down():
    d = 1.4
    hum = sum(sine(glide(f, f * 0.3, d, 1.6), d) / (i + 1) for i, f in enumerate((220, 331, 442, 663)))
    flutter = 0.55 + 0.45 * np.sign(np.sin(2 * np.pi * np.cumsum(glide(34, 5, d)) / SR))
    return room(score(1.6, (0, hum * lowpass(flutter, 200) * swell(d, 0.01, 0.7), 1), (0, noise(0.3, 800, 6000) * decay(0.3, 14), 0.4), (1.0, thump(0.5, 80, 40, 8), 0.8)), 0.8, 0.25)


@sound(-14)
def shield_hit():
    d = 1.2
    ring = sum(sine(f * (1 + 0.012 * np.sin(2 * np.pi * 9 * t(d))), d) * decay(d, r, 0.002) for f, r in ((523, 4), (787, 5), (1244, 7), (1971, 10)))
    return room(add(ring * 0.5, noise(0.25, 1200, 9000) * decay(0.25, 22) * 0.7, thump(0.5, 200, 60, 9)), 1, 0.35)


@sound(-11)
def hull_hit():
    d = 2.6
    boom = drive(thump(1.6, 150, 30, 3) + 0.7 * noise(1.6, 25, 220) * decay(1.6, 4), 2)
    return room(score(d, (0, boom, 1), (0, noise(0.2, 300, 7000) * decay(0.2, 26), 0.8), (0.01, metal(96, 1.8, 2.4, 11), 0.35), (0.3, groan(1.9, 62) * swell(1.9, 0.25, 1.1), 0.6), (0.25, grains(1.6, 60, 1500, 8000), 0.18)), 1.6, 0.3)


@sound(-17)
def hull_groan():
    d = 3.2
    return room(score(3.4, (0, groan(d, 48, 0.2) * swell(d, 0.9, 1.3), 1), (0.8, groan(1.7, 83, 0.18) * swell(1.7, 0.5, 0.8), 0.5), (2.1, metal(170, 1, 6, 8), 0.12)), 1.8, 0.4)


# ---- the guns ----
@sound(-13)
def gun_laser():
    d = 0.75
    f = glide(2300, 190, d, 0.4)
    beam = np.sin(2 * np.pi * np.cumsum(f) / SR + 2.2 * np.sin(2 * np.pi * np.cumsum(f * 1.5) / SR)) * decay(d, 5.5, 0.002)
    return room(score(1.1, (0, sine(glide(300, 1800, 0.12), 0.12) * swell(0.12, 0.1, 0.01), 0.3), (0.12, beam, 1), (0.12, thump(0.7, 170, 45, 7), 1), (0.12, noise(0.35, 2500, 11000) * decay(0.35, 16), 0.4)), 1, 0.25)


@sound(-10)
def gun_cannon():
    blast = drive(thump(1.3, 210, 34, 4.2) * 1.2 + noise(1.3, 30, 900) * decay(1.3, 7, 0.001), 3)
    return room(score(1.8, (0, blast, 1), (0, noise(0.09, 800, 12000) * decay(0.09, 50, 0.0005), 1), (0.05, metal(140, 1, 5, 9), 0.22), (0.5, metal(310, 0.5, 11, 6), 0.2), (0.62, noise(0.5, 1500, 7000) * swell(0.5, 0.05, 0.4), 0.07)), 1.6, 0.3)


@sound(-12)
def gun_missile():
    d = 1.9
    roar = lowpass(noise(d, 60, 9000), 2600) * np.minimum(1, t(d) / 0.05) * np.exp(-t(d) * 1.7) * (1 + 0.35 * noise(d, 8, 45))
    whistle = sine(glide(700, 1500, d, 0.5), d) * swell(d, 0.3, 1.4)
    return room(score(2.1, (0, metal(260, 0.4, 14, 6), 0.35), (0, thump(0.3, 120, 60, 14), 0.8), (0.1, roar, 1.6), (0.1, thump(1.2, 110, 40, 4), 0.7), (0.15, whistle, 0.05)), 1.4, 0.3)


@sound(-16)
def breech_open():
    d = 0.9
    slide = noise(0.32, 700, 5000) * swell(0.32, 0.05, 0.1) * (0.7 + 0.3 * np.sin(2 * np.pi * 55 * t(0.32)))
    return room(score(d, (0, metal(420, 0.3, 18, 7), 0.7), (0.09, slide, 0.35), (0.42, metal(230, 0.45, 11, 8), 1), (0.42, thump(0.25, 130, 70, 18), 0.8), (0.5, noise(0.35, 3000, 12000) * decay(0.35, 9, 0.02), 0.2)), 0.5, 0.2)


@sound(-15)
def breech_close():
    slide = noise(0.24, 700, 5000) * swell(0.24, 0.15, 0.02)
    return room(score(0.9, (0, slide, 0.35), (0.24, metal(185, 0.55, 9, 9), 1), (0.24, thump(0.3, 150, 60, 14), 1.1), (0.4, metal(520, 0.25, 22, 6), 0.7)), 0.5, 0.2)


@sound(-16)
def shell_load():
    roll = grains(0.35, 26, 300, 2500, 0.02) * np.linspace(0.4, 1, int(SR * 0.35))
    return room(score(0.95, (0, metal(610, 0.35, 12, 5), 0.5), (0.05, roll, 0.8), (0.42, thump(0.25, 160, 80, 16), 1), (0.42, metal(340, 0.45, 10, 7), 0.8)), 0.5, 0.2)


@sound(-12)
def pod_launch():
    d = 1.8
    rush = noise(d, 120, 5000) * np.minimum(1, t(d) / 0.03) * np.exp(-t(d) * 2.2)
    return room(score(2, (0, metal(150, 0.6, 9, 8), 0.5), (0, noise(0.3, 2500, 12000) * decay(0.3, 9), 0.4), (0.14, rush, 1), (0.14, thump(1, 170, 36, 4), 1.2), (0.2, sine(glide(520, 130, 1.4), 1.4) * swell(1.4, 0.1, 1.2), 0.12)), 1.3, 0.3)


@sound(-11)
def pod_impact():
    # It strikes, then its teeth go through the plate, then the hatch blows
    cut = noise(1, 900, 7000) * (0.5 + 0.5 * np.sign(np.sin(2 * np.pi * np.cumsum(glide(38, 60, 1)) / SR))) * swell(1, 0.1, 0.1)
    return room(score(2.5, (0, drive(thump(1, 170, 36, 4.5), 2), 1), (0, metal(120, 1.4, 4, 11), 0.5), (0, noise(0.2, 300, 8000) * decay(0.2, 25), 0.7), (0.5, lowpass(cut, 5000), 0.28), (0.5, groan(1, 95) * swell(1, 0.1, 0.1), 0.35), (1.6, metal(200, 0.8, 7, 8), 0.7), (1.6, thump(0.6, 140, 45, 8), 0.8)), 1.2, 0.25)


# ---- the sensors ----
@sound(-19)
def sensor_ping():
    d = 1.3
    return room(sine(1180, d) * decay(d, 4.5, 0.006) + 0.25 * sine(2363, d) * decay(d, 8, 0.004), 1.8, 0.5)


@sound(-17)
def sensor_contact():
    b = lambda n: (sine(hz(n), 0.16) + 0.3 * sine(hz(n) * 2, 0.16)) * swell(0.16, 0.006, 0.07)
    return room(score(0.75, (0, b(79), 1), (0.13, b(79), 1), (0.27, b(86), 1)), 0.9, 0.3)


@sound(-19)
def scan_sweep():
    d = 1.6
    s = sum(sine(glide(f, f * 3.2, d), d) for f in (240, 361)) * swell(d, 0.6, 0.4) * (0.65 + 0.35 * np.sin(2 * np.pi * 17 * t(d)))
    return room(s + 0.7 * noise(d, 2000, 6000) * swell(d, 1.2, 0.3), 1, 0.3)


@sound(-17)
def scan_found():
    b = lambda n: bell(hz(n), 0.8, 5, ((1, 1), (2, 0.4), (3.01, 0.15)))
    return room(score(1.2, (0, b(76), 0.8), (0.09, b(81), 0.8), (0.18, b(83), 0.8), (0.32, b(88), 1)), 1, 0.3)


@sound(-21)
def scanner_tick():
    return add(noise(0.05, 1800, 7000) * decay(0.05, 160, 0.0004), sine(1650, 0.07) * decay(0.07, 90, 0.0005) * 0.7, np.zeros(int(SR * 0.08)))


# ---- talk and trade ----
@sound(-18)
def hail_in():
    b = lambda n, d: (np.tanh(1.6 * sine(hz(n), d)) + 0.3 * sine(hz(n + 7), d)) * swell(d, 0.01, 0.05)
    click = noise(0.05, 1000, 5000) * decay(0.05, 90)
    return room(lowpass(score(1.0, (0, click, 0.5), (0.05, b(71, 0.14), 1), (0.21, b(76, 0.14), 1), (0.45, b(71, 0.14), 1), (0.61, b(78, 0.24), 1)), 3600), 0.6, 0.2)


@sound(-19)
def hail_out():
    b = lambda n, d: (np.tanh(1.6 * sine(hz(n), d)) + 0.3 * sine(hz(n + 7), d)) * swell(d, 0.01, 0.05)
    return room(lowpass(score(0.6, (0, b(78, 0.12), 1), (0.14, b(71, 0.2), 1), (0.38, noise(0.08, 1000, 5000) * decay(0.08, 60), 0.4)), 3600), 0.6, 0.2)


@sound(-16)
def power_shift():
    d = 1.0
    w = sum(sine(glide(f, f * 1.5, d, 0.6), d) / (i + 1) for i, f in enumerate((82, 164, 247, 329))) * swell(d, 0.25, 0.5)
    return room(score(1.2, (0, metal(330, 0.25, 20, 6), 0.6), (0, thump(0.2, 140, 80, 20), 0.6), (0.05, w, 0.6), (0.7, metal(480, 0.2, 24, 5), 0.35)), 0.6, 0.2)


def whole(freq, d):
    """The nearest pitch that fits the loop a whole number of times"""
    return round(freq * d) / d


@sound(-22, loop=True)
def reactor_hum():
    d = 6.0
    y = np.zeros(int(SR * d))
    for f, g, wob in ((55, 1, 2), (110, 0.6, 3), (110.5, 0.5, 1), (165, 0.3, 4), (220.3, 0.18, 5), (440.5, 0.07, 9), (661, 0.04, 6)):
        y += g * sine(whole(f, d), d) * (1 + 0.25 * np.sin(2 * np.pi * wob / d * t(d)))
    pulse = 0.5 + 0.5 * np.cos(2 * np.pi * 9 / d * t(d))
    return y + 0.35 * noise(d, 90, 420) * (0.6 + 0.4 * pulse) + 0.08 * noise(d, 900, 3000) * pulse ** 3


@sound(-20, loop=True)
def space_engine_hum():
    d = 6.0
    y = np.zeros(int(SR * d))
    for i, f in enumerate((41, 82.3, 82.8, 123, 164.5, 246)):
        y += sine(whole(f, d), d, i) / (1 + i * 0.45)
    flame = noise(d, 45, 700) * (1 + 0.3 * noise(d, 2, 14))
    return drive(y * 0.35, 1.4) + 0.9 * lowpass(flame, 320) + 0.06 * noise(d, 1500, 4500)


@sound(-17)
def plant_alarm():
    # Not the red alert: a low two-note cough from somewhere below, three times
    def hoot(f, d):
        return drive(sine(f, d) + 0.6 * sine(f * 1.5, d) + 0.4 * sine(f * 2.01, d), 1.8) * swell(d, 0.02, 0.06)
    one = [(i * 0.52, hoot(174, 0.2), 1) for i in range(3)] + [(i * 0.52 + 0.21, hoot(147, 0.22), 0.9) for i in range(3)]
    return room(lowpass(score(1.8, *one), 2600), 0.9, 0.35)


@sound(-12)
def scram():
    # Four rods dropping home, and the hum going down after them
    d = 2.4
    down = sum(sine(glide(f, f * 0.22, d, 0.7), d) / (i + 1) for i, f in enumerate((110, 165, 220, 440))) * swell(d, 0.01, 1.4)
    drops = [(0.02 + i * 0.13, thump(0.5, 190 - i * 18, 44, 9), 1) for i in range(4)] + [(0.02 + i * 0.13, metal(410 - i * 45, 0.5, 9, 7), 0.4) for i in range(4)]
    return room(score(2.7, *drops, (0.45, down, 0.7), (0.5, noise(1.6, 300, 3000) * decay(1.6, 3), 0.16)), 1.4, 0.3)


@sound(-15)
def relight():
    d = 2.6
    up = sum(sine(glide(f * 0.25, f, d, 0.5), d) / (i + 1) for i, f in enumerate((110, 165, 220, 330, 440))) * swell(d, 1.4, 0.7)
    clicks = [(i * 0.17, metal(900, 0.08, 60, 4), 0.35) for i in range(5)]
    return room(score(2.8, *clicks, (0.85, thump(0.6, 130, 50, 6), 0.9), (0.2, up, 0.8), (1.7, bell(hz(69), 1.0, 4), 0.2)), 1.2, 0.3)


@sound(-20)
def crank():
    teeth = [(i * 0.075, metal(620 + 60 * (i % 3), 0.06, 70, 4), 0.5) for i in range(9)]
    return room(score(0.95, *teeth, (0, lowpass(noise(0.8, 60, 500), 400) * swell(0.8, 0.2, 0.3), 0.7), (0.72, thump(0.2, 120, 70, 18), 0.8)), 0.4, 0.2)


@sound(-23)
def in_tune():
    d = 1.6
    # Two notes that beat against each other until they don't
    y = sine(glide(431, 440, d, 0.4), d) + sine(440, d) + 0.4 * sine(660, d) + 0.25 * sine(880, d)
    return room(y * swell(d, 0.3, 0.8), 1.2, 0.35)


@sound(-24)
def assay_run():
    # Four drops, and something small going round
    d = 1.5
    y = 0.12 * noise(d) * swell(d, 0.2, 0.5) * (0.6 + 0.4 * np.sin(2 * np.pi * 11 * t(d)))
    return room(score(d, (0, lowpass(y, 1400), 1.0), *((0.1 + i * 0.24, bell(hz(n), 0.35, 14), 0.4) for i, n in enumerate((84, 79, 86, 81)))), 0.6, 0.25)


@sound(-21)
def assay_done():
    return room(score(1.4, (0, bell(hz(76), 1.0, 4), 0.4), (0.12, bell(hz(83), 1.0, 4), 0.4), (0.26, bell(hz(88), 1.1, 3.5), 0.45)), 1.2, 0.35)


@sound(-20)
def paper_filed():
    # A stamp, a sheet pulled away, and somebody pleased about it
    paper = highpass(grains(0.35, 260, 2500, 9000), 1800)
    return room(score(2.2, (0, thump(0.2, 150, 60, 20), 0.8), (0.02, metal(320, 0.3, 18, 7), 0.25), (0.22, paper, 0.3), *((0.5 + i * 0.13, pluck(n, 1.5, 0.55, 2.4), 0.45) for i, n in enumerate((60, 67, 72, 76)))), 1.1, 0.3)


@sound(-16)
def stilling_horn():
    # Too low to hear, so there is something above it that you can
    d = 4.2
    y = horn(31, d, 0.35, 0.6, 1.6, 0.002) + 0.6 * sine(hz(24), d) * swell(d, 0.7, 1.5) + 0.25 * sine(glide(hz(43) * 1.01, hz(43), d), d) * swell(d, 1.0, 1.6)
    return room(y, 2.6, 0.5)


@sound(-19)
def fault():
    d = 0.9
    return room(score(1.1, (0, metal(210, 0.7, 7, 9), 0.5), (0, thump(0.25, 160, 70, 16), 0.7), (0.16, grains(0.5, 50, 1800, 7000), 0.25), (0.34, bell(hz(63), 0.6, 7), 0.4), (0.5, bell(hz(57), 0.6, 7), 0.4)), 0.8, 0.3)


@sound(-20)
def fault_fixed():
    return room(score(1.0, (0, metal(300, 0.2, 22, 5), 0.6), (0.1, thump(0.15, 170, 90, 24), 0.5), (0.22, bell(hz(69), 0.6, 6), 0.4), (0.34, bell(hz(76), 0.7, 5), 0.4)), 0.7, 0.25)


@sound(-13)
def supply_drop():
    # It falls, its chute cracks open, its jets catch it, it lands
    f = sine(glide(1500, 420, 1.1), 1.1) * swell(1.1, 0.7, 0.08)
    jets = lowpass(noise(0.8, 80, 6000), 1800) * swell(0.8, 0.1, 0.15)
    return room(score(3, (0, f, 0.14), (0, noise(1.1, 400, 3000) * swell(1.1, 0.9, 0.1), 0.3), (1.08, noise(0.25, 200, 5000) * decay(0.25, 20), 0.6), (1.2, jets, 1), (1.98, drive(thump(0.8, 150, 40, 6), 2), 1), (1.98, metal(170, 0.9, 6, 9), 0.4), (2.05, grains(0.7, 40, 700, 5000), 0.25)), 1.2, 0.25)


@sound(-19)
def trade_chime():
    b = lambda n: bell(hz(n), 0.9, 6, ((1, 1), (2.76, 0.3), (5.4, 0.12)))
    return room(score(1.1, (0, b(84), 1), (0.08, b(88), 1), (0.2, b(91), 0.9), (0.2, grains(0.25, 12, 4000, 11000, 0.01), 0.35)), 0.7, 0.2)


@sound(-18)
def contract_new():
    paper = noise(0.18, 1500, 9000) * swell(0.18, 0.05, 0.1)
    return room(score(1.0, (0, paper, 0.5), (0.14, pluck(67, 0.8, 0.8, 4), 1), (0.28, pluck(74, 0.8, 0.8, 4), 1)), 0.7, 0.25)


@sound(-16)
def contract_done():
    stamp = score(0.3, (0, thump(0.25, 160, 70, 18), 1), (0, noise(0.06, 500, 5000) * decay(0.06, 60), 0.7))
    return room(score(1.9, (0, stamp, 1), (0.22, horn(67, 0.16, 1.2, 0.015, 0.05), 0.5), (0.38, horn(71, 0.16, 1.2, 0.015, 0.05), 0.5), (0.54, horn(74, 0.7, 1.2, 0.02, 0.35), 0.5), (0.54, horn(62, 0.7, 0.9, 0.02, 0.35), 0.35), (0.54, bell(hz(86), 1.1, 4), 0.25)), 1, 0.3)


@sound(-17)
def influence_gain():
    return room(score(1.6, (0, horn(62, 0.22, 0.8, 0.03, 0.08), 0.6), (0.2, horn(69, 0.7, 0.9, 0.03, 0.4), 0.6), (0.2, strings(74, 0.9, 0.1, 0.5), 0.5), (0.2, bell(hz(81), 1.1, 4), 0.25)), 1.1, 0.35)


@sound(-14)
def marker_taken():
    d = 2.6
    clank = score(0.8, (0, metal(260, 0.7, 7, 9), 0.8), (0, thump(0.5, 150, 55, 9), 1))
    flap = noise(0.5, 200, 2500) * (0.4 + 0.6 * np.abs(np.sin(2 * np.pi * 7 * t(0.5)))) * swell(0.5, 0.05, 0.3)
    return room(score(d, (0, clank, 0.9), (0.22, flap, 0.4), (0.5, horn(57, 0.2, 1, 0.02, 0.06), 0.6), (0.7, horn(64, 0.2, 1, 0.02, 0.06), 0.6), (0.9, horn(69, 1.2, 1.2, 0.03, 0.6), 0.6), (0.9, horn(61, 1.2, 1, 0.03, 0.6), 0.45), (0.9, horn(45, 1.2, 0.8, 0.03, 0.6), 0.5), (0.9, drum(62, 0.9), 0.8)), 1.4, 0.3)


@sound(-14)
def marker_lost():
    snap = score(0.6, (0, metal(330, 0.5, 9, 8), 0.7), (0.0, noise(0.3, 400, 5000) * decay(0.3, 15), 0.6))
    return room(score(2.7, (0, snap, 0.9), (0.4, horn(64, 0.24, 0.9, 0.02, 0.08), 0.6), (0.64, horn(60, 0.24, 0.9, 0.02, 0.08), 0.6), (0.88, horn(56, 1.3, 0.8, 0.03, 0.8), 0.6), (0.88, horn(50, 1.3, 0.8, 0.03, 0.8), 0.5), (0.88, drum(48, 1.2, 4), 0.9)), 1.6, 0.35)


@sound(-15)
def lift_off():
    d = 4.6
    x = t(d)
    rise = np.minimum(1, (x / 1.6) ** 1.5) * np.minimum(1, (d - x) / 1.8)
    roar = lowpass(noise(d, 30, 5000), 700) * (1 + 0.4 * noise(d, 6, 30))
    return room(score(5, (0, metal(140, 0.6, 10, 8), 0.25), (0.05, roar * rise, 1.6), (0.05, sine(glide(34, 88, d, 1.4), d) * rise, 0.25), (0.05, sine(glide(190, 760, d, 1.3), d) * rise, 0.06), (0.6, groan(2.2, 58) * swell(2.2, 0.6, 1), 0.2)), 1.5, 0.25)


@sound(-13)
def atmosphere_entry():
    d = 5.2
    x = t(d)
    env = np.sin(np.pi * np.clip(x / d, 0, 1)) ** 1.4
    wind = noise(d, 250, 3500) * (0.7 + 0.5 * noise(d, 1, 9))
    shake = noise(d, 28, 160) * (1 + 0.8 * np.sin(2 * np.pi * 11 * x) * noise(d, 1, 4))
    return room(score(5.4, (0, lowpass(wind, 1900) * env, 1), (0, shake * env, 1.2), (1.4, groan(2.6, 70, 0.2) * swell(2.6, 0.8, 1.2), 0.3), (1, grains(3.2, 70, 400, 3500, 0.03) * swell(3.2, 1, 1), 0.3)), 1.4, 0.25)


# ---- music ----
@sound(-14)
def victory():
    # Climbs by fourths and lands a step higher than it promised
    parts, beat = [], 0.3
    for when, n, long in ((0, 62, 1), (1, 67, 1), (2, 69, 1), (3, 74, 3), (6, 72, 1), (7, 69, 1), (8, 74, 1), (9, 76, 2), (11, 78, 1), (12, 81, 8)):
        parts += [(when * beat, horn(n, long * beat + 0.08, 1.3, 0.025, 0.1 if long < 8 else 1.2), 0.6), (when * beat, strings(n + 12, long * beat + 0.2, 0.05, 0.2 if long < 8 else 1.2, 3500), 0.3)]
    for when, chord, long in ((0, (43, 50, 59), 3), (3, (47, 54, 62), 3), (6, (41, 53, 60), 3), (9, (45, 52, 61), 3), (12, (38, 50, 57, 62, 66), 8)):
        for n in chord:
            parts.append((when * beat, horn(n, long * beat, 0.8, 0.04, 0.2 if long < 8 else 1.3), 0.32))
    for k in (0, 3, 6, 9, 10, 11, 12):
        parts.append((k * beat, drum(58, 0.9, 5), 0.9))
    parts += [(12 * beat, noise(2.4, 3000, 14000) * decay(2.4, 2.2, 0.005), 0.35), (12 * beat, bell(hz(86), 2.2, 2), 0.2), (12 * beat, bell(hz(93), 2.2, 2.4), 0.12)]
    return room(score(6.6, *parts), 2.2, 0.35, tail=1.4)


@sound(-16)
def defeat():
    parts = []
    for when, n, long in ((0, 69, 0.7), (0.7, 65, 0.7), (1.4, 64, 1.0), (2.5, 60, 0.7), (3.2, 57, 2.8)):
        parts += [(when, strings(n, long + 0.35, 0.12, 0.3 if long < 2 else 1.6, 1500), 0.7), (when, horn(n - 12, long + 0.1, 0.6, 0.08, 0.2 if long < 2 else 1.6), 0.35)]
    for when, chord, long in ((0, (38, 53), 1.4), (1.4, (40, 56), 1.1), (2.5, (41, 53), 0.7), (3.2, (33, 45, 52, 60), 2.8)):
        parts += [(when, strings(n, long + 0.4, 0.2, 0.4 if long < 2 else 1.6, 900), 0.5) for n in chord]
    parts += [(3.2, drum(42, 2.2, 2, 0.15), 0.8), (0, drum(42, 1.6, 3, 0.15), 0.5), (3.2, bell(hz(45), 3, 1.2), 0.25)]
    return room(score(6.4, *parts), 2.4, 0.4, tail=1.3)


@sound(-15)
def stinger_nanotrasen():
    # Polished: a jingle with an orchestra's budget. Up a ninth, and the logo rings
    parts = []
    for when, n, long in ((0, 65, 0.15), (0.17, 70, 0.15), (0.34, 72, 0.32), (0.68, 77, 0.32), (1.02, 79, 1.7)):
        parts += [(when, horn(n, long + 0.05, 1.4, 0.015, 0.06 if long < 1 else 0.9), 0.5), (when, bell(hz(n + 12), 1.2, 4), 0.22)]
    for n in (46, 58, 62, 65, 69):
        parts.append((1.02, strings(n, 1.9, 0.05, 1.0, 2600), 0.35))
    for i, n in enumerate((70, 74, 77, 81, 84, 89)):
        parts.append((1.3 + i * 0.09, bell(hz(n + 5), 1.2, 4), 0.16))
    parts += [(0.34, drum(65, 0.6), 0.6), (1.02, drum(55, 0.9, 5), 0.9), (1.02, noise(1.4, 4000, 14000) * decay(1.4, 3.5), 0.2)]
    return room(score(3.0, *parts), 1.6, 0.3, tail=0.8)


@sound(-13)
def stinger_lizard():
    # War drums in five, a horn of bone, and a throat behind it
    parts = []
    for when, g in ((0, 1), (0.36, 0.6), (0.54, 0.6), (0.9, 1), (1.26, 0.7), (1.8, 1), (2.16, 0.6), (2.34, 0.6), (2.52, 0.8), (2.7, 1.2)):
        parts.append((when, drum(50, 0.9, 6, 0.5), g))
        parts.append((when, thump(0.12, 420, 300, 40), 0.25 * g))
    for when, n, long in ((0.9, 52, 0.5), (1.38, 53, 0.4), (1.8, 56, 0.55), (2.34, 53, 0.35), (2.7, 52, 1.3)):
        for k, g in ((0, 0.6), (-12, 0.5), (0.13, 0.3)):
            parts.append((when, horn(n + k, long + 0.05, 1.1, 0.06, 0.1 if long < 1 else 0.7, 0.008), g))
    parts.append((0.9, voices(40, 3.0, 0.3, 1, (350, 700, 2200)), 0.8))
    return room(drive(score(4.0, *parts) * 0.5, 1.2), 1.8, 0.35, tail=0.8)


@sound(-15)
def stinger_syndicate():
    # A clock, a bass that slides, and a chord with a knife in it
    parts = [(i * 0.25, noise(0.04, 5000, 12000) * decay(0.04, 130), 0.3 + 0.2 * (i % 2 == 0)) for i in range(9)]
    for when, n, long in ((0, 36, 0.4), (0.5, 36, 0.2), (0.75, 39, 0.2), (1.0, 42, 0.4), (1.5, 41, 0.4), (2.0, 35, 0.25)):
        parts.append((when, drive(pluck(n, long + 0.3, 0.9, 4) * 1.5, 1.6), 0.9))
    for when, n in ((0.25, 67), (0.625, 66), (1.25, 72), (1.75, 71)):
        parts.append((when, pluck(n, 0.6, 0.6, 6), 0.5))
    for n in (36, 48, 55, 59, 63, 66):
        parts.append((2.25, horn(n, 1.4, 1.5, 0.008, 0.9), 0.32))
    parts += [(2.25, drum(46, 1.2, 4), 1.1), (2.25, sine(glide(hz(24), hz(23), 1.6), 1.6) * decay(1.6, 1.6), 0.6)]
    return room(score(3.7, *parts), 1.5, 0.28, tail=0.7)


@sound(-16)
def stinger_settlers():
    # Two strings of a guitar, a fiddle over them, and somebody stamping on the deck
    parts, q = [], 0.21
    for i, n in enumerate((43, 55, 59, 62, 55, 62, 41, 53, 57, 60, 53, 60, 43, 50, 55, 59, 62, 67)):
        parts.append((i * q if i < 12 else 12 * q + (i - 12) * 0.035, pluck(n, 1.6 if i < 12 else 2.2, 0.75, 2.2 if i < 12 else 1.4), 0.7))
    for when, n, long in ((0, 71, 2), (2, 74, 1), (3, 76, 2), (5, 74, 1), (6, 72, 2), (8, 69, 1), (9, 72, 1.5), (10.5, 69, 1.5), (12, 67, 5)):
        parts.append((when * q, strings(n, long * q + 0.12, 0.05, 0.1 if long < 4 else 0.7, 2800), 0.55))
    for i in (0, 3, 6, 9, 12):
        parts += [(i * q, drum(75, 0.35, 14, 0.25), 0.6)]
    return room(score(4.0, *parts), 1.2, 0.28, tail=0.6)


# ---- what the whole Reach hears (events.ts) ----
@sound(-16)
def reach_bell():
    # Candlewick's harbour bell, over the open channel: three strokes, and the carrier under them
    parts = []
    for i in range(3):
        for k, g in ((1, 1.0), (2.0, 0.55), (2.76, 0.4), (5.4, 0.18), (0.5, 0.5)):
            parts.append((i * 0.95, sine(196 * k, 3.2) * decay(3.2, 1.1 + k * 0.5, 0.002), 0.4 * g))
        parts.append((i * 0.95, noise(0.05, 900, 5000) * decay(0.05, 60), 0.3))
    parts.append((0, noise(4.6, 500, 2600) * swell(4.6, 0.1, 0.5), 0.05))
    return room(score(5.0, *parts), 1.8, 0.35, tail=0.8)


@sound(-17)
def town_bell():
    # A smaller bell than the harbour's, and a kinder one: one stroke, over open ground
    parts = [(0, sine(392 * k, 3.0) * decay(3.0, 1.0 + k * 0.6, 0.002), 0.4 * g) for k, g in ((1, 1.0), (2.01, 0.5), (2.74, 0.35), (3.76, 0.2), (0.5, 0.45), (5.2, 0.1))]
    return room(score(3.2, (0, metal(700, 0.1, 40, 5), 0.3), *parts), 1.5, 0.3, tail=0.5)


@sound(-20)
def stone_voice():
    # A very large, very old throat, a long way down: three slow notes, and the stone round it humming after
    parts = [(i * 0.75, voices(n, 1.5, 0.5, 0.8), 0.5) for i, n in enumerate((38, 45, 41))]
    parts += [(i * 0.75, sine(hz(n - 12), 1.5) * swell(1.5, 0.5, 0.8), 0.5) for i, n in enumerate((38, 45, 41))]
    return room(score(3.4, *parts, (0.2, lowpass(noise(3.0, 60, 400), 300) * swell(3.0, 1.0, 1.6), 0.25)), 2.2, 0.5, tail=0.8)


@sound(-24)
def rack_hiss():
    # Somebody else's voice, coming up out of the hiss and going again: no words, only that there are some
    hiss = noise(1.1, 900, 6000) * swell(1.1, 0.25, 0.5)
    talk = lowpass(noise(1.1, 250, 1900) * (0.5 + 0.5 * sine(5.3, 1.1)) * (0.5 + 0.5 * sine(2.1, 1.1)), 1700) * swell(1.1, 0.3, 0.4)
    return score(1.1, (0, hiss, 0.4), (0, talk, 0.8), (0.1, sine(glide(900, 1400, 0.5, 0.6), 0.5) * swell(0.5, 0.3, 0.15), 0.12))


@sound(-18)
def rack_keys():
    # A run of tones that means nothing to anybody else, and a relay dropping
    tones = [(0.05 + i * 0.075, sine(hz(n), 0.07) * swell(0.07, 0.01, 0.03), 0.4) for i, n in enumerate((79, 84, 77, 86, 81, 74, 88, 83, 76, 91))]
    return room(score(1.2, *tones, (0.86, metal(900, 0.12, 40, 4), 0.5), (0.86, thump(0.1, 200, 90, 30), 0.5)), 0.5, 0.18)


@sound(-17)
def cold_lamp():
    # A light going out a long way off: three notes the wrong way down, and the air going after them
    parts = [(i * 0.55, bell(hz(n), 2.2, 1.6, ((1, 1), (2.4, 0.35), (3.1, 0.15))), 0.5) for i, n in enumerate((71, 66, 60))]
    return room(score(3.6, *parts, (0.4, lowpass(noise(2.6, 120, 900), 700)[::-1] * swell(2.6, 1.8, 0.4), 0.35), (1.1, sine(glide(110, 55, 2.0), 2.0) * swell(2.0, 0.6, 1.0), 0.45)), 2.0, 0.45, tail=0.8)


@sound(-16)
def lamp_lit():
    # A match, a wick that takes, and the same three notes the right way up
    parts = [(0.8 + i * 0.28, bell(hz(n), 2.4, 1.3, ((1, 1), (2, 0.35), (3, 0.12))), 0.45) for i, n in enumerate((60, 66, 71))]
    return room(score(3.6, (0, noise(0.35, 1800, 8000) * decay(0.35, 9), 0.5), (0.35, lowpass(noise(1.0, 90, 700), 600) * swell(1.0, 0.1, 0.7), 0.6), *parts), 1.6, 0.35, tail=0.7)


@sound(-14)
def dark_keg():
    # A stave goes, and what was in there comes out in a hurry
    return room(score(1.9, (0, thump(0.35, 170, 45, 14), 0.8), (0, metal(500, 0.2, 30, 5), 0.35), (0.04, lowpass(noise(1.5, 70, 1600), 1100) * swell(1.5, 0.03, 1.2), 0.7), (0.05, sine(glide(160, 48, 1.4), 1.4) * decay(1.4, 2.2), 0.45)), 1.0, 0.25)


@sound(-20)
def physic_mix():
    # Two corks, a pour, and a glass rod going round
    pops = [(t, thump(0.07, 620, 300, 45), 0.6) for t in (0.0, 0.22)]
    pour = [(0.42 + i * 0.045, sine(glide(520 + 45 * i, 700 + 60 * i, 0.06), 0.06) * swell(0.06, 0.01, 0.04), 0.22) for i in range(12)]
    rod = [(1.05 + i * 0.13, sine(2350 + 90 * (i % 2), 0.22) * decay(0.22, 16), 0.3) for i in range(5)]
    return room(score(2.0, *pops, *pour, *rod), 0.4, 0.15)


@sound(-19)
def physic_right():
    # A breath let go, and something settling back into its place
    notes = [(0.25 + i * 0.16, bell(hz(n), 1.6, 1.8, ((1, 1), (2, 0.3), (3, 0.08))), 0.4) for i, n in enumerate((67, 71, 74, 79))]
    return room(score(2.2, (0, lowpass(noise(0.7, 200, 2400), 1500) * swell(0.7, 0.12, 0.5), 0.4), *notes), 1.0, 0.3, tail=0.4)


@sound(-24)
def billy_can():
    # Something coming to the boil in a tin, with a lid on it
    d = 6.0
    bubbles = [(base.rng.uniform(0.1, d - 0.4), sine(glide(f, f * 1.7, 0.07), 0.07) * swell(0.07, 0.01, 0.05), 0.3) for f in base.rng.uniform(180, 420, 60)]
    lid = [(t, metal(1500, 0.09, 45, 5), 0.25) for t in np.arange(2.6, d - 0.3, 0.31) + base.rng.uniform(0, 0.1, len(np.arange(2.6, d - 0.3, 0.31)))]
    return room(score(d, (0, lowpass(noise(d, 100, 1400), 900) * swell(d, 1.5, 1.5), 0.35), *bubbles, *lid), 0.5, 0.15)


@sound(-19)
def sight_taken():
    # A wire drawn taut, plucked, and a tick of chalk
    return room(score(1.6, (0, pluck(74, 1.2, 0.8, 4), 0.5), (0.12, pluck(81, 1.1, 0.8, 4), 0.4), (0.62, noise(0.09, 2500, 7000) * decay(0.09, 30), 0.35), (0.75, noise(0.14, 2200, 6500) * decay(0.14, 20), 0.35)), 0.7, 0.2)


@sound(-15)
def house_up():
    # Straps, boards going down one after another, a door that shuts
    boards = [(0.15 + i * 0.13, thump(0.16, 190 + 30 * (i % 3), 95, 24), 0.55) for i in range(9)]
    creak = lowpass(sine(glide(180, 260, 0.9, 0.5), 0.9) * noise(0.9, 20, 300), 1200) * swell(0.9, 0.3, 0.4)
    return room(score(2.4, (0, grains(0.2, 80, 900, 4000), 0.4), *boards, (0.5, creak, 0.5), (1.6, thump(0.3, 140, 60, 14), 0.9), (1.62, metal(520, 0.15, 30, 4), 0.2)), 0.8, 0.25)


@sound(-13)
def star_flare():
    # The star breathes in, holds it, and lets it go over the hull
    parts = [(0, sine(glide(30, 74, 3.2, 1.2), 3.2) * swell(3.2, 2.6, 0.2), 0.8), (0, noise(3.2, 200, 1500) * swell(3.2, 3.0, 0.1), 0.3)]
    parts += [(3.1, thump(2.4, 120, 26, 2.0), 1.1), (3.1, noise(4.6, 80, 2200) * decay(4.6, 1.0, 0.05), 0.75), (3.3, groan(3.2, 52), 0.35)]
    for _ in range(26):
        parts.append((3.2 + base.rng.uniform(0, 2.8), noise(0.05, 2500, 9000) * decay(0.05, 70), 0.25))
    for n in (50, 57, 62, 66):
        parts.append((3.0, voices(n, 4.2, 0.4, 3.2), 0.25))
    return room(score(7.8, *parts), 2.0, 0.35, tail=0.6)


@sound(-13)
def shard_fall():
    # Something small and very heavy, from very high up; then glass, ringing
    parts = [(0, sine(glide(1500, 260, 1.5, 1.0), 1.5) * swell(1.5, 1.2, 0.08), 0.25), (0, noise(1.5, 500, 4000) * swell(1.5, 1.4, 0.05), 0.35)]
    parts += [(1.48, thump(1.6, 160, 30, 3.2), 1.2), (1.48, noise(1.2, 60, 1800) * decay(1.2, 4.5), 0.9)]
    for i, f in enumerate((880, 1318, 1760, 2637, 3520)):
        parts.append((1.62 + i * 0.09, bell(f, 2.6, 1.6, ((1, 1), (2.7, 0.3), (5.1, 0.1))), 0.22))
    return room(score(4.6, *parts), 1.4, 0.3, tail=0.6)


# ---- music for the long way between worlds: two channels, slow, and quiet enough to talk over ----
def pan(x, p):
    return np.stack([x * np.cos((p + 1) * np.pi / 4), x * np.sin((p + 1) * np.pi / 4)])


def wide_room(lr, seconds, wet):
    a, b = room(lr[0], seconds, wet, 120, 3500, 0), room(lr[1], seconds, wet, 120, 3500, 0)
    return np.stack([a, b])


def place(out, when, x, g, p=0.0):
    i = int(SR * when)
    n = min(len(x), out.shape[1] - i)
    if n > 0:
        out[:, i:i + n] += pan(x[:n] * g, p)


def ends(out, up, down):
    return out * swell(out.shape[1] / SR, up, down)


@sound(-21)
def drift_1():
    # Under a dead sun: four chords as slow as breathing, and a few lamps lit over them
    d = 76.0
    out = np.zeros((2, int(SR * d)))
    for i, chord in enumerate(((38, 57, 62, 64), (34, 53, 62, 65), (41, 55, 60, 69), (36, 55, 62, 64), (38, 57, 60, 65), (34, 50, 57, 64), (38, 50, 57, 62))):
        for k, n in enumerate(chord):
            place(out, i * 10, strings(n, 15, 5, 6, 700 + 100 * k), 0.5 if k else 0.8, (k - 1.5) * 0.4)
    for when, n in ((7, 81), (9.5, 76), (17, 77), (18.5, 84), (22, 81), (29, 79), (31.5, 76), (38, 74), (43, 88), (46, 81), (52, 77), (54.5, 76), (60, 69), (64, 74)):
        place(out, when, bell(hz(n), 6, 0.9, ((1, 1), (2.0, 0.25), (3.01, 0.08))), 0.22, base.rng.uniform(-0.7, 0.7))
    place(out, 0, lowpass(noise(d, 60, 900), 300) * (0.6 + 0.4 * np.sin(2 * np.pi * 0.07 * t(d))), 0.25)
    return ends(wide_room(out, 5, 0.6), 4, 8)


@sound(-21)
def drift_2():
    # The night watch: a low string plucked in sevens, voices a long way off
    d = 72.0
    out = np.zeros((2, int(SR * d)))
    bar = 6.3
    roots = (40, 40, 36, 43, 40, 45, 36, 38, 40, 40)
    for b, r in enumerate(roots):
        for k, step in enumerate((0, 7, 12, 15 if r in (40, 45) else 16, 12, 19, 14)):
            if (b * 7 + k) % 5 != 4:
                place(out, 2 + b * bar + k * 0.9, pluck(r + step, 5, 0.45, 0.9), 0.5 if k == 0 else 0.32, np.sin(k * 1.7) * 0.6)
        if b % 2 == 0 and b < 9:
            for k, n in enumerate((r + 12, r + 19, r + 24)):
                place(out, 2 + b * bar + 1, voices(n, 11.5, 4, 5), 0.9, (k - 1) * 0.6)
        place(out, 2 + b * bar, sine(hz(r - 12), 6.2) * swell(6.2, 1.5, 3), 0.28)
    for when, n in ((16, 71), (18.5, 74), (20.5, 67), (41, 76), (43, 74), (45.8, 71), (57, 64)):
        place(out, when, strings(n, 4.5, 1.5, 2.2, 1300), 0.32, 0.25)
    return ends(wide_room(out, 4, 0.5), 2, 7)


@sound(-21)
def drift_3():
    # New ground: the same three-note call, handed about, each time over a brighter floor
    d = 80.0
    out = np.zeros((2, int(SR * d)))
    for i, chord in enumerate(((43, 50, 59, 66), (40, 52, 59, 67), (48, 55, 59, 64), (45, 52, 61, 64), (43, 55, 62, 69), (47, 54, 62, 66), (48, 55, 64, 71), (43, 50, 59, 62))):
        for k, n in enumerate(chord):
            place(out, i * 9, strings(n, 13, 4, 5, 800 + 130 * i), 0.5 if k else 0.7, (k - 1.5) * 0.45)
    calls = ((5, (62, 67, 66)), (14, (64, 71, 69)), (23, (62, 67, 66)), (32, (64, 69, 67)), (41, (69, 74, 71)), (50, (66, 71, 69)), (59, (67, 74, 71)), (67, (62, 67, 66)))
    for i, (when, call) in enumerate(calls):
        for j, (dt, n) in enumerate(zip((0, 1.3, 3.2), call)):
            tone = horn(n, 3.4, 0.45, 0.5, 1.8, 0.003) if i % 2 == 0 else bell(hz(n + 12), 5, 1.1, ((1, 1), (2, 0.3), (3, 0.1)))
            place(out, when + dt, tone, 0.3 if i % 2 == 0 else 0.25, (-0.5, 0.0, 0.5)[j])
    for i in range(40):
        place(out, base.rng.uniform(6, 70), sine(hz(base.rng.choice((86, 91, 93, 98))), 2.5) * swell(2.5, 0.8, 1.6), 0.03, base.rng.uniform(-1, 1))
    return ends(wide_room(out, 5, 0.55), 3, 8)


# ---- out ----
def loudest(x):
    """The loudest 0.4 seconds, in dB, with the bass counted for less, as an ear does"""
    m = highpass(x.mean(axis=0) if x.ndim == 2 else x, 90, 1)
    n = min(len(m), int(SR * 0.4))
    c = np.cumsum(np.concatenate([[0], m ** 2]))
    return 10 * np.log10(np.max(c[n:] - c[:-n]) / n + 1e-12)


def make(name):
    f, level, loop = SOUNDS[name]
    base.rng = np.random.default_rng(zlib.crc32(name.encode()))
    x = np.asarray(f(), dtype=np.float64)
    x = x - x.mean(axis=-1, keepdims=True)
    if not loop:
        k = int(SR * 0.02)
        x[..., -k:] *= np.linspace(1, 0, k)
        x[..., :32] *= np.linspace(0, 1, 32)
    # Up to its level; what would go over the top is rounded off
    for _ in range(4):
        x = x * 10 ** ((level - loudest(x)) / 20)
        over = np.abs(x) > 0.6
        x[over] = np.sign(x[over]) * (0.6 + 0.28 * np.tanh((np.abs(x[over]) - 0.6) / 0.28))
    ch = 2 if x.ndim == 2 else 1
    os.makedirs(OUT, exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        pass
    with wave.open(tmp.name, "wb") as w:
        w.setnchannels(ch), w.setsampwidth(2), w.setframerate(SR)
        w.writeframes(((x.T if ch == 2 else x) * 32767).astype("<i2").tobytes())
    # No encoder tag or date in the file: the same script gives the same bytes
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", tmp.name, "-c:a", "libvorbis", "-q:a", "3" if ch == 2 else "4", "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact", os.path.join(OUT, name + ".ogg")], check=True)
    os.unlink(tmp.name)
    return "wrote %-20s %6.2fs  %6.1f dB, peak %.2f" % (name, x.shape[-1] / SR, loudest(x), np.max(np.abs(x)))


if __name__ == "__main__":
    with Pool() as pool:
        for line in pool.imap(make, sys.argv[1:] or list(SOUNDS), chunksize=1):
            print(line)
