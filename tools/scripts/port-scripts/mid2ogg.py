#!/usr/bin/env python3
"""Renders the original's one-note MIDI instrument samples (sound/instruments/<instrument>/<note>.mid) to Ogg Vorbis.

BYOND hands a .mid to the player's General MIDI synthesiser; browsers have none, so each sample is rendered here
through a General MIDI SoundFont instead: the file's program, key, velocity and note length, played on the preset's
sample with its tuning, loop and volume envelope. Every note of an instrument is scaled by the same amount, so their
relative loudness is kept.

usage: mid2ogg.py <soundfont.sf2> <instrument folder> [<instrument folder> ...]
"""
import math
import os
import struct
import subprocess
import sys
import tempfile
import wave

import numpy as np

RATE = 44100
# The SoundFont 2.01 generators used here
START_OFS, END_OFS, STARTLOOP_OFS, ENDLOOP_OFS, START_COARSE = 0, 1, 2, 3, 4
END_COARSE = 12
DELAY_VOL, ATTACK_VOL, HOLD_VOL, DECAY_VOL, SUSTAIN_VOL, RELEASE_VOL = 33, 34, 35, 36, 37, 38
KEYNUM_TO_HOLD, KEYNUM_TO_DECAY = 39, 40
INSTRUMENT, KEY_RANGE, VEL_RANGE = 41, 43, 44
STARTLOOP_COARSE = 45
INITIAL_ATTENUATION = 48
ENDLOOP_COARSE = 50
COARSE_TUNE, FINE_TUNE, SAMPLE_ID, SAMPLE_MODES = 51, 52, 53, 54
SCALE_TUNING, OVERRIDING_ROOT_KEY = 56, 58
DEFAULTS = {DELAY_VOL: -12000, ATTACK_VOL: -12000, HOLD_VOL: -12000, DECAY_VOL: -12000, SUSTAIN_VOL: 0, RELEASE_VOL: -12000, SCALE_TUNING: 100, OVERRIDING_ROOT_KEY: -1}
SIGNED = {START_OFS, END_OFS, STARTLOOP_OFS, ENDLOOP_OFS, START_COARSE, END_COARSE, DELAY_VOL, ATTACK_VOL, HOLD_VOL, DECAY_VOL, RELEASE_VOL, KEYNUM_TO_HOLD, KEYNUM_TO_DECAY, STARTLOOP_COARSE, ENDLOOP_COARSE, COARSE_TUNE, FINE_TUNE}


class SoundFont:
    def __init__(self, path):
        data = open(path, "rb").read()
        self.chunks = {}
        self._walk(data, 12, len(data))
        self.samples = np.frombuffer(self.chunks["smpl"], dtype="<i2").astype(np.float32) / 32768.0
        self.phdr = [struct.unpack("<20sHHHIII", self.chunks["phdr"][i:i + 38]) for i in range(0, len(self.chunks["phdr"]), 38)]
        self.pbag = [struct.unpack("<HH", self.chunks["pbag"][i:i + 4]) for i in range(0, len(self.chunks["pbag"]), 4)]
        self.pgen = [struct.unpack("<HH", self.chunks["pgen"][i:i + 4]) for i in range(0, len(self.chunks["pgen"]), 4)]
        self.inst = [struct.unpack("<20sH", self.chunks["inst"][i:i + 22]) for i in range(0, len(self.chunks["inst"]), 22)]
        self.ibag = [struct.unpack("<HH", self.chunks["ibag"][i:i + 4]) for i in range(0, len(self.chunks["ibag"]), 4)]
        self.igen = [struct.unpack("<HH", self.chunks["igen"][i:i + 4]) for i in range(0, len(self.chunks["igen"]), 4)]
        self.shdr = [struct.unpack("<20sIIIIIBbHH", self.chunks["shdr"][i:i + 46]) for i in range(0, len(self.chunks["shdr"]), 46)]

    def _walk(self, data, i, end):
        while i < end:
            cid = data[i:i + 4].decode("latin1")
            size = struct.unpack("<I", data[i + 4:i + 8])[0]
            if cid == "LIST":
                self._walk(data, i + 12, i + 8 + size)
            else:
                self.chunks[cid] = data[i + 8:i + 8 + size]
            i += 8 + size + (size & 1)

    @staticmethod
    def _gens(gens, lo, hi):
        out = {}
        for oper, amount in gens[lo:hi]:
            if oper in (KEY_RANGE, VEL_RANGE):
                out[oper] = (amount & 0xFF, amount >> 8)
            else:
                out[oper] = amount - 65536 if oper in SIGNED and amount >= 32768 else amount
        return out

    def _zones(self, bags, gens, lo, hi, terminal):
        zones = [self._gens(gens, bags[b][0], bags[b + 1][0]) for b in range(lo, hi)]
        glob = zones[0] if zones and terminal not in zones[0] else {}
        return glob, [z for z in zones if terminal in z]

    def regions(self, program, key, vel):
        """The instrument zones sounding for this key and velocity, each with the preset's offsets added"""
        index = next(i for i, p in enumerate(self.phdr[:-1]) if p[1] == program and p[2] == 0)
        pglob, pzones = self._zones(self.pbag, self.pgen, self.phdr[index][3], self.phdr[index + 1][3], INSTRUMENT)
        out = []
        for pz in pzones:
            pz = {**pglob, **pz}
            if not self._in(pz, key, vel):
                continue
            inst = pz[INSTRUMENT]
            iglob, izones = self._zones(self.ibag, self.igen, self.inst[inst][1], self.inst[inst + 1][1], SAMPLE_ID)
            for iz in izones:
                g = {**DEFAULTS, **iglob, **iz}
                if not self._in(g, key, vel):
                    continue
                for oper, amount in pz.items():
                    if oper not in (INSTRUMENT, KEY_RANGE, VEL_RANGE) and oper in SIGNED | {INITIAL_ATTENUATION, SUSTAIN_VOL, SCALE_TUNING}:
                        g[oper] = g.get(oper, DEFAULTS.get(oper, 0)) + amount
                out.append(g)
        return out

    @staticmethod
    def _in(g, key, vel):
        klo, khi = g.get(KEY_RANGE, (0, 127))
        vlo, vhi = g.get(VEL_RANGE, (0, 127))
        return klo <= key <= khi and vlo <= vel <= vhi


def seconds(timecents):
    return 2.0 ** (timecents / 1200.0)


def render(sf, program, key, vel, length):
    """One note held for `length` seconds, then released"""
    voices = []
    for g in sf.regions(program, key, vel):
        _, start, end, loop_start, loop_end, rate, root, correction, _, _ = sf.shdr[g[SAMPLE_ID]]
        start += g.get(START_OFS, 0) + 32768 * g.get(START_COARSE, 0)
        end += g.get(END_OFS, 0) + 32768 * g.get(END_COARSE, 0)
        loop_start += g.get(STARTLOOP_OFS, 0) + 32768 * g.get(STARTLOOP_COARSE, 0)
        loop_end += g.get(ENDLOOP_OFS, 0) + 32768 * g.get(ENDLOOP_COARSE, 0)
        if g[OVERRIDING_ROOT_KEY] >= 0:
            root = g[OVERRIDING_ROOT_KEY]
        cents = (key - root) * g[SCALE_TUNING] + g.get(COARSE_TUNE, 0) * 100 + g.get(FINE_TUNE, 0) + correction
        step = 2.0 ** (cents / 1200.0) * rate / RATE
        looping = g.get(SAMPLE_MODES, 0) in (1, 3) and loop_end > loop_start
        hold = g[HOLD_VOL] + g.get(KEYNUM_TO_HOLD, 0) * (60 - key)
        decay = g[DECAY_VOL] + g.get(KEYNUM_TO_DECAY, 0) * (60 - key)
        release = min(seconds(g[RELEASE_VOL]), 3.0)
        total = int((length + release) * RATE)
        # Where in the sample each output frame reads
        pos = np.arange(total) * step
        if looping:
            first = loop_start - start
            span = loop_end - loop_start
            past = pos >= first
            pos[past] = first + np.mod(pos[past] - first, span)
        idx = start + pos
        ok = idx < end - 1
        i0 = np.minimum(idx.astype(np.int64), end - 2)
        frac = (idx - i0).astype(np.float32)
        wav = sf.samples[i0] * (1 - frac) + sf.samples[i0 + 1] * frac
        wav[~ok] = 0
        # The volume envelope: delay, attack, hold, decay to the sustain level, then the release from wherever it is
        t = np.arange(total) / RATE
        d, a, h, dc = seconds(g[DELAY_VOL]), seconds(g[ATTACK_VOL]), seconds(hold), seconds(decay)
        sustain_db = -min(max(g[SUSTAIN_VOL], 0), 1440) / 10.0
        env_db = np.where(t < d, -100.0, 0.0)
        att = (t >= d) & (t < d + a)
        env = np.zeros(total, dtype=np.float32)
        env[att] = (t[att] - d) / a
        steady = t >= d + a
        db = np.zeros(total)
        in_decay = t >= d + a + h
        db[in_decay] = np.maximum(sustain_db, -100.0 * (t[in_decay] - d - a - h) / dc)
        env[steady] = 10 ** (db[steady] / 20)
        env *= 10 ** (env_db / 20)
        held = int(length * RATE)
        if held < total:
            level = env[held - 1] if held else 0
            rel_t = t[held:] - length
            env[held:] = level * 10 ** (-100.0 * rel_t / release / 20)
        # initialAttenuation, and the default velocity-to-attenuation modulator
        gain_db = -g.get(INITIAL_ATTENUATION, 0) / 10.0 + 40 * math.log10(max(vel, 1) / 127)
        voices.append(wav * env * (10 ** (gain_db / 20)))
    if not voices:
        return np.zeros(1, dtype=np.float32)
    n = max(len(v) for v in voices)
    out = np.zeros(n, dtype=np.float32)
    for v in voices:
        out[: len(v)] += v
    return out


def vlq(b, i):
    v = 0
    while True:
        c = b[i]
        i += 1
        v = (v << 7) | (c & 0x7F)
        if not c & 0x80:
            return v, i


def read_note(path):
    """(program, key, velocity, seconds held) of a one-note MIDI file"""
    b = open(path, "rb").read()
    _, ntrk, div = struct.unpack(">HHH", b[8:14])
    i = 14
    events = []
    tempo = 500000
    for _ in range(ntrk):
        size = struct.unpack(">I", b[i + 4:i + 8])[0]
        j, end, tick, status = i + 8, i + 8 + size, 0, None
        while j < end:
            delta, j = vlq(b, j)
            tick += delta
            s = b[j]
            if s == 0xFF:
                kind = b[j + 1]
                n, k = vlq(b, j + 2)
                if kind == 0x51:
                    tempo = int.from_bytes(b[k:k + 3], "big")
                j = k + n
            elif s in (0xF0, 0xF7):
                n, k = vlq(b, j + 1)
                j = k + n
            else:
                if s & 0x80:
                    status = s
                    j += 1
                hi = status & 0xF0
                n = 1 if hi in (0xC0, 0xD0) else 2
                events.append((tick, hi, *b[j:j + n]))
                j += n
        i = end
    events.sort(key=lambda e: e[0])
    program = next((e[2] for e in events if e[1] == 0xC0), 0)
    on = next(e for e in events if e[1] == 0x90 and e[3] > 0)
    off = next((e for e in events if e[0] >= on[0] and ((e[1] == 0x80 and e[2] == on[2]) or (e[1] == 0x90 and e[2] == on[2] and e[3] == 0 and e is not on))), None)
    ticks = (off[0] if off else on[0] + div) - on[0]
    return program, on[2], on[3], ticks * tempo / 1e6 / div


def main():
    sf = SoundFont(sys.argv[1])
    for folder in sys.argv[2:]:
        names = sorted(f for f in os.listdir(folder) if f.endswith(".mid"))
        rendered = {n: render(sf, *read_note(os.path.join(folder, n))) for n in names}
        peak = max(float(np.max(np.abs(w))) for w in rendered.values()) or 1.0
        for n, w in rendered.items():
            pcm = np.clip(w / peak * 0.9, -1, 1)
            with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
                with wave.open(tmp.name, "wb") as out:
                    out.setnchannels(1)
                    out.setsampwidth(2)
                    out.setframerate(RATE)
                    out.writeframes((pcm * 32767).astype("<i2").tobytes())
            target = os.path.join(folder, n[:-4] + ".ogg")
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", tmp.name, "-c:a", "libvorbis", "-q:a", "4", target], check=True)
            os.unlink(tmp.name)
        print(f"{folder}: {len(names)} notes")


if __name__ == "__main__":
    main()
