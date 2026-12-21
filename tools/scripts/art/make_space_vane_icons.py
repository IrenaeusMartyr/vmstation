#!/usr/bin/env python3
"""Draws the sprites of Vane (docs/2026-12-21-frontier.md) into client/public/assets/icons/vm/space/vane*.png.

Everything here is drawn by this script from noise, curves and shaded shapes; nothing is copied from anywhere.

  vane_cloud   192 by 112: banks of cloud that stand up out of the rest
  vane_paint   the Company's mark on the pad, cut into tiles
  vane_sky     the sky, 32 by 32: gold cloud over the nets (sky_x_y), the violet deep where there are none (deep_x_y)
               and the storm at the edge of the world (storm_x_y). Each is one picture eight tiles square that repeats,
               cut into tiles, and the first two drift: two copies of the noise run on under each other, one fading in
               as the other fades out, so the loop has no seam
  vane         decks, rails, bridges, the girders under a platform's edge, the lip where gold cloud ends, and what
               stands about, 32 by 32
  vane_tall    64 by 160: the flare stack, the still, the mooring mast
  vane_big     96 by 128: balloons, the gas sphere, the winch, the gallows, the telescope
  vane_spire   96 by 224, the Builders' anchor; vane_chapel, 192 by 224, the chapel's balloon
  vane_ship    the airship's collapsed envelope, one picture cut into tiles
  vane_mob, vane_beast
               what lives there, 32 by 32 and 64 by 64

Run it from anywhere: python3 tools/scripts/art/make_space_vane_icons.py [sheet ...]
"""
import json
import math
import os
import random
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..")
OUT = os.path.join(ROOT, "client", "public", "assets", "icons", "vm", "space")
S = 32
K = 4  # shapes are drawn this much larger and brought down


def H(s, a=255):
    s = s.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), a)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(4))


def shade(pal, t):
    t = max(0.0, min(1.0, t)) * (len(pal) - 1)
    i = min(int(t), len(pal) - 2)
    return mix(pal[i], pal[i + 1], t - i)


def P(*cols):
    return [H(c) for c in cols]


# ---- palettes, dark to light ----
GOLD = P("#6b4568", "#8d5568", "#b06d62", "#cd8a5c", "#e0a65e", "#efc06c", "#f8d886", "#fdeaae")
DEEP = P("#150f2a", "#1d1538", "#281c48", "#352457", "#452e66", "#583a73")
STORM = P("#1c1430", "#2a1d44", "#3a2856", "#503765", "#6d4a70", "#8f6278", "#b58079")
STEEL = P("#1f2a33", "#2f3f49", "#435761", "#5d757d", "#81989c", "#b2c4c2")
TEAL = P("#17343a", "#22505a", "#2f6e74", "#4a918f", "#7dbab0")
RUST = P("#3a1f1c", "#5f3226", "#8a4a2e", "#b4693a")
BRASS = P("#4a3216", "#7a5520", "#ad7f30", "#d9ab4c", "#f5da8c")
WOOD = P("#33261f", "#4c382a", "#6a4f38", "#876849", "#a5845e")
RED = P("#4e1620", "#84222a", "#b83a34", "#dc6648", "#f0966a")
CREAM = P("#6e5a50", "#a08a74", "#cbb698", "#e8d8b6", "#fbf2d8")
BLUE = P("#1a2a48", "#28446e", "#3d6796", "#6394ba", "#9cc4d8")
OCHRE = P("#5a3414", "#8f5a1e", "#c4852c", "#e6ad48", "#f8d482")
BLACK = P("#0a0a12", "#14141f", "#20212f", "#303346", "#474c63")
GLOW = P("#7a3aa8", "#b060e0", "#e0a0ff", "#fff0c8")
YEL = H("#e8b830")
INK = H("#14101c")


def new(w=S, h=S):
    return Image.new("RGBA", (w, h), (0, 0, 0, 0))


def px(im, x, y, c):
    if 0 <= x < im.width and 0 <= y < im.height:
        if len(c) == 4 and c[3] < 255:
            o = im.getpixel((x, y))
            a, oa = c[3] / 255, o[3] / 255
            na = a + oa * (1 - a)
            if na <= 0:
                return
            im.putpixel((x, y), tuple(int(round((c[i] * a + o[i] * oa * (1 - a)) / na)) for i in range(3)) + (int(round(na * 255)),))
        else:
            im.putpixel((x, y), c)


def rect(im, x0, y0, x1, y1, c):
    for y in range(int(y0), int(y1) + 1):
        for x in range(int(x0), int(x1) + 1):
            px(im, x, y, c)


def line(im, x0, y0, x1, y1, c):
    n = max(abs(x1 - x0), abs(y1 - y0), 1)
    for i in range(int(n) + 1):
        px(im, int(round(x0 + (x1 - x0) * i / n)), int(round(y0 + (y1 - y0) * i / n)), c)


def outline(im, c=INK, t=150):
    a = np.array(im)
    m = a[..., 3] > t
    n = np.zeros_like(m)
    n[1:] |= m[:-1]
    n[:-1] |= m[1:]
    n[:, 1:] |= m[:, :-1]
    n[:, :-1] |= m[:, 1:]
    e = n & ~m
    a[e] = c
    return Image.fromarray(a, "RGBA")


def tube(im, x0, y0, x1, y1, pal, vertical=True, lo=0.1, hi=0.95):
    """A cylinder: lit from the upper left"""
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            u = (x - x0) / max(1, x1 - x0) if vertical else (y - y0) / max(1, y1 - y0)
            t = max(0, 1 - abs(u - 0.3) * 1.6)
            px(im, x, y, shade(pal, lo + (hi - lo) * t))


def ball(im, cx, cy, rx, ry, pal, lo=0.05, hi=1.0, fn=None):
    """A shaded ellipsoid; fn(u, v, t) may give its own colour from the place on it and how light it is"""
    for y in range(int(cy - ry) - 1, int(cy + ry) + 2):
        for x in range(int(cx - rx) - 1, int(cx + rx) + 2):
            u, v = (x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry
            d = u * u + v * v
            if d > 1:
                continue
            z = math.sqrt(1 - d)
            t = max(0.0, (-u * 0.45 - v * 0.6 + z * 0.66))
            t = lo + (hi - lo) * t
            c = fn(u, v, t) if fn else shade(pal, t)
            if c:
                px(im, x, y, c)


# ================= noise =================
def torus(n, seed, power, lo=1, hi=99):
    """Noise n pixels square that wraps: random waves, the long ones strongest"""
    rs = np.random.RandomState(seed)
    f = np.fft.fft2(rs.randn(n, n))
    k = np.fft.fftfreq(n) * n
    r = np.hypot(k[None, :], k[:, None])
    r[0, 0] = 1
    amp = r ** -power
    amp[(r < lo) | (r > hi)] = 0
    out = np.real(np.fft.ifft2(f * amp))
    return (out - out.mean()) / out.std()


def roll(a, dx, dy):
    return np.roll(np.roll(a, dx, 1), dy, 0)


BAYER = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]) / 16.0 - 0.5


def paint(v, pal, dither=0.5):
    """Values 0 to 1 to the colours of a palette, a little dithered between them"""
    h, w = v.shape
    b = np.tile(BAYER, (h // 4 + 1, w // 4 + 1))[:h, :w]
    i = np.clip(np.round(v * (len(pal) - 1) + b * dither), 0, len(pal) - 1).astype(int)
    return Image.fromarray(np.array(pal, dtype=np.uint8)[i], "RGBA")


N = 256
FR = 8


def flow(seed, power, step, frames=FR, hi=40):
    """The same drifting noise in every frame of a loop"""
    a, b = torus(N, seed, power, 2, hi), torus(N, seed + 1, power, 2, hi)
    out = []
    for f in range(frames):
        ta, tb = f / frames, ((f / frames) + 0.5) % 1
        wa, wb = math.sin(math.pi * ta), math.sin(math.pi * tb)
        k = 1 / math.hypot(wa, wb)
        out.append((roll(a, int(round((ta - 0.5) * step)), 0) * wa + roll(b, int(round((tb - 0.5) * step)), 0) * wb) * k)
    return out


def sky(pal, seed, still_power, base, gain, relief):
    big = torus(N, seed + 9, 1.5, lo=2.2, hi=14)
    frames = []
    for n in flow(seed, 1.7, 24):
        h = big * 0.75 + n * 0.5
        # Towers of cloud: rounded above, lit from the upper left, their hollows in shadow
        puff = np.abs(h) ** 0.8 * np.sign(h)
        lit = (puff - roll(puff, 3, 4)) * relief
        frames.append(paint(np.clip(base + puff * gain + np.clip(lit, -0.22, 0.3), 0, 1), pal, 0.7))
    return frames


def storm():
    a, b = torus(N, 71, 1.8, hi=20), torus(N, 72, 1.5, hi=60)
    h = a + b * 0.35
    lit = np.clip((h - roll(h, 4, 5)) * 0.35, -0.3, 0.42)
    return paint(np.clip(0.34 + h * 0.1 + lit, 0, 1), STORM, 0.7)


def cut8(prefix, frames, delay=None):
    out = []
    for ty in range(8):
        for tx in range(8):
            # ty counts north, as the game does
            box = (tx * S, (7 - ty) * S, tx * S + S, (7 - ty) * S + S)
            out.append((f"{prefix}_{tx}_{ty}", 1, [f.crop(box) for f in frames], delay))
    return out


CW, CH = 192, 112


def cloudbank(seed, pal, lift, wide):
    """A bank of cloud standing up out of the rest: heads of all sizes heaped on a flat foot, lit from the upper left"""
    r = rnd(seed)
    ys, xs = np.mgrid[0:CH, 0:CW].astype(float)
    z = np.full((CH, CW), -1.0)
    foot = CH * 0.72
    for _ in range(46):
        u = r.uniform(-1, 1)
        x = CW / 2 + u * wide
        top = (1 - u * u) * 40
        y = foot - r.uniform(0, 1) * top
        q = r.uniform(8, 20) * (1.15 - abs(u) * 0.55)
        d = q * q - (xs - x) ** 2 - ((ys - y) * 1.15) ** 2
        z = np.maximum(z, np.where(d > 0, np.sqrt(np.maximum(d, 0)) + (foot - y) * 0.35, -1))
    inside = z >= 0
    zz = np.where(inside, z, 0)
    lit = np.clip((zz - np.roll(np.roll(zz, 2, 0), 2, 1)) * 0.07, -0.25, 0.3)
    up = np.clip((foot + 6 - ys) / 60, 0, 1)
    grainy = torus(256, seed, 1.4, 3, 60)[:CH, :CW] * 0.035
    v = np.clip(lift + up * 0.3 + lit + grainy, 0, 1)
    a = np.array(paint(v, pal, 0.7))
    fade = np.clip((foot + 22 - ys + torus(256, seed + 1, 1.6, 3, 40)[:CH, :CW] * 5) / 26, 0, 1)
    steps = np.round(fade * 5) / 5
    a[..., 3] = (np.where(inside, 1, 0) * steps * 255).astype(np.uint8)
    return Image.fromarray(a, "RGBA")


EMB = 12


def emblem():
    """The Company's mark on the pad, forty feet across: an M over an anchor in a ring, in paint that ships have burned"""
    n = EMB * S
    big = Image.new("RGBA", (n * 2, n * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(big)
    c = H("#d8b03c")
    m = n
    d.ellipse([12, 12, n * 2 - 12, n * 2 - 12], outline=c, width=22)
    d.ellipse([52, 52, n * 2 - 52, n * 2 - 52], outline=c, width=6)
    d.line([(m, 150), (m, 610)], fill=c, width=30)
    d.ellipse([m - 42, 100, m + 42, 184], outline=c, width=22)
    d.line([(m - 120, 240), (m + 120, 240)], fill=c, width=26)
    d.arc([m - 210, 250, m + 210, 650], 15, 165, fill=c, width=34)
    for sx in (-1, 1):
        d.polygon([(m + sx * 236, 430), (m + sx * 160, 500), (m + sx * 236, 545)], fill=c)
    d.line([(m - 250, 400), (m - 250, 250), (m - 200, 330), (m - 150, 250), (m - 150, 400)], fill=c, width=22, joint="curve")
    d.line([(m + 150, 400), (m + 150, 250), (m + 200, 330), (m + 250, 250), (m + 250, 400)], fill=c, width=22, joint="curve")
    im = np.array(big.resize((n, n), Image.LANCZOS))
    w = torus(512, 800, 1.3, 2, 200)[:n, :n]
    im[..., 3] = (im[..., 3] * np.clip(0.55 - w * 0.4, 0.0, 0.75)).astype(np.uint8)
    return Image.fromarray(im, "RGBA")


# ================= decks =================
def rnd(seed):
    return random.Random(seed)


def grain(im, r, n, pal, a=60, box=(0, 0, 31, 31)):
    for _ in range(n):
        x, y = r.randint(box[0], box[2]), r.randint(box[1], box[3])
        c = r.choice(pal)
        px(im, x, y, c[:3] + (a,))


def deck_plate(v):
    """Riveted plate, painted teal once; v makes it plain, worn, patched or holed"""
    r = rnd(v)
    im = new()
    rect(im, 0, 0, 31, 31, H("#4b6066"))
    for y0, y1, x0, x1 in ((0, 15, 0, 31), (16, 31, 0, 15), (16, 31, 16, 31)):
        base = H(r.choice(["#4b6066", "#4f656a", "#475b62"]))
        rect(im, x0, y0, x1, y1, base)
        line(im, x0, y0, x1, y0, H("#6b8286"))
        line(im, x0, y0, x0, y1, H("#5f767b"))
        line(im, x0, y1, x1, y1, H("#2c3a42"))
        line(im, x1, y0, x1, y1, H("#33434b"))
        for x in range(x0 + 3, x1, 6):
            for y in (y0 + 2, y1 - 2):
                px(im, x, y, H("#7f9598"))
                px(im, x, y + 1, H("#33434b"))
    grain(im, r, 60, [STEEL[1], STEEL[4]], 40)
    if v in (1, 3):
        cx, cy = r.randint(8, 22), r.randint(8, 22)
        for _ in range(70):
            x, y = int(r.gauss(cx, 6)), int(r.gauss(cy, 5))
            px(im, x % 32, y % 32, r.choice(RUST[1:])[:3] + (70,))
    if v == 2:
        rect(im, 6, 5, 20, 13, H("#566568"))
        line(im, 6, 5, 20, 5, H("#7d9090"))
        line(im, 6, 13, 20, 13, H("#2f3a40"))
        for x, y in ((7, 6), (19, 6), (7, 12), (19, 12)):
            px(im, x, y, H("#9fb0ae"))
    return im


def deck_grate(v):
    im = new()
    rect(im, 0, 0, 31, 31, H("#33303f"))
    # What shows through the grating is the cloud, a long way down
    r = rnd(40 + v)
    for y in range(32):
        for x in range(32):
            if (x % 4) in (1, 2) and (y % 4) in (1, 2):
                px(im, x, y, mix(H("#8d5d62"), H("#c98f60"), r.random() * 0.6 + 0.1))
            elif (y % 4) == 0:
                px(im, x, y, H("#7b9094"))
            else:
                px(im, x, y, H("#4d6066"))
    for i in range(32):
        px(im, i, 0, H("#93a7a8"))
        px(im, i, 31, H("#27343c"))
        px(im, 0, i, H("#64797e"))
        px(im, 31, i, H("#27343c"))
    return im


def deck_pad(v):
    r = rnd(60 + v)
    im = new()
    rect(im, 0, 0, 31, 31, H("#3c4550"))
    line(im, 0, 0, 31, 0, H("#515c68"))
    line(im, 0, 0, 0, 31, H("#4a5460"))
    line(im, 0, 31, 31, 31, H("#262d37"))
    line(im, 31, 0, 31, 31, H("#2b333d"))
    for x, y in ((3, 3), (28, 3), (3, 28), (28, 28)):
        px(im, x, y, H("#75828c"))
        px(im, x, y + 1, H("#262d37"))
    # chequer tread
    for y in range(5, 28, 4):
        for x in range(5 + (y // 4 % 2) * 2, 28, 4):
            px(im, x, y, H("#4c5763"))
            px(im, x + 1, y, H("#333b46"))
    grain(im, r, 50, [BLACK[1], STEEL[3]], 36)
    if v == 1:
        for _ in range(140):
            x, y = int(r.gauss(16, 8)), int(r.gauss(16, 6))
            px(im, x % 32, y % 32, H("#1a1c26", 60))
    if v == 2:
        for _ in range(60):
            x, y = int(r.gauss(16, 7)), int(r.gauss(16, 7))
            px(im, x % 32, y % 32, RUST[2][:3] + (80,))
    return im


def planks(v):
    r = rnd(80 + v)
    im = new()
    for i in range(4):
        y0 = i * 8
        b = shade(WOOD, r.uniform(0.42, 0.72))
        rect(im, 0, y0, 31, y0 + 7, b)
        line(im, 0, y0, 31, y0, mix(b, WOOD[4], 0.5))
        line(im, 0, y0 + 7, 31, y0 + 7, WOOD[0])
        for _ in range(5):
            x = r.randint(0, 24)
            y = y0 + r.randint(2, 5)
            line(im, x, y, x + r.randint(3, 9), y, mix(b, WOOD[0], 0.35))
        j = (r.randint(4, 27) + i * 9) % 32
        line(im, j, y0, j, y0 + 7, WOOD[0])
        for dx in (-2, 2):
            px(im, j + dx, y0 + 2, H("#1b1512"))
            px(im, j + dx, y0 + 5, H("#1b1512"))
    if v == 2:
        rect(im, 9, 8, 24, 15, H("#5a6f74"))
        line(im, 9, 8, 24, 8, H("#8ea3a4"))
        line(im, 9, 15, 24, 15, H("#2c3a42"))
    return im


def frost_deck(v):
    im = deck_plate(v % 2)
    r = rnd(90 + v)
    w = torus(64, 5 + v, 1.4, hi=16)[:32, :32]
    for y in range(32):
        for x in range(32):
            t = w[y, x]
            if t > -0.2:
                px(im, x, y, H("#d6ecf4", int(min(200, 70 + t * 80))))
    grain(im, r, 30, [H("#ffffff")], 160)
    return im


def netting():
    """Catch net: heavy rope, with the dark under it"""
    im = new()
    rect(im, 0, 0, 31, 31, H("#2c2147"))
    r = rnd(5)
    grain(im, r, 160, [H("#3f2e5c"), H("#231a3a")], 160)
    for k in range(-32, 64, 8):
        for t in range(32):
            for s, (x, y) in enumerate(((t, t + k), (t, 31 - t - k))):
                if 0 <= y < 32:
                    px(im, x, y, H("#c9a877") if (t + s) % 3 else H("#98784f"))
                    px(im, x, y + 1, H("#5d4636"))
    for y in range(0, 33, 8):
        for x in range(4 if (y // 8) % 2 else 0, 33, 8):
            rect(im, x - 1, y - 1, x + 0, y + 0, H("#e6cc9c"))
    return im


def marble(v):
    """The Builders' stone: black, close-grained, with gold in the joints"""
    im = new()
    w = torus(64, 300 + v, 1.6, hi=20)[:32, :32]
    for y in range(32):
        for x in range(32):
            px(im, x, y, shade(BLACK, 0.45 + w[y, x] * 0.1))
    line(im, 0, 0, 31, 0, H("#4d5068"))
    line(im, 0, 31, 31, 31, H("#0d0c14"))
    line(im, 0, 0, 0, 31, H("#3a3d52"))
    line(im, 31, 0, 31, 31, H("#0d0c14"))
    if v == 1:
        for a in range(0, 360, 4):
            for rr in (9, 12):
                px(im, int(16 + math.cos(math.radians(a)) * rr), int(16 + math.sin(math.radians(a)) * rr), BRASS[3 if rr == 9 else 2])
        rect(im, 15, 15, 16, 16, GLOW[2])
    if v == 2:
        line(im, 15, 0, 15, 31, BRASS[2])
        line(im, 16, 0, 16, 31, BRASS[1])
    if v == 3:
        line(im, 0, 15, 31, 15, BRASS[2])
        line(im, 0, 16, 31, 16, BRASS[1])
    return im


# ================= the edge of things =================
def skirt(v):
    """What hangs under the south edge of a deck: a box girder, a truss below it, and the cloud over that"""
    im = new()
    r = rnd(110 + v)
    tr = new()
    for y in range(7, 26):
        for x in range(32):
            d1 = abs(((x + (y - 7)) % 16))
            d2 = abs(((x - (y - 7)) % 16))
            if d1 in (0, 1) or d2 in (0, 1):
                px(tr, x, y, H("#3b4b55") if d1 == 0 or d2 == 0 else H("#1d2630"))
    rect(tr, 0, 23, 31, 25, H("#2c3a44"))
    line(tr, 0, 23, 31, 23, H("#566b72"))
    for y in range(7, 26):
        for x in range(32):
            p = tr.getpixel((x, y))
            if p[3]:
                px(im, x, y, p[:3] + (int(255 - (y - 7) * 7),))
            else:
                px(im, x, y, H("#2a1c38", max(0, 120 - (y - 7) * 7)))
    for y in range(26, 32):
        rect(im, 0, y, 31, y, H("#2a1c38", max(0, 40 - (y - 26) * 7)))
    rect(im, 0, 0, 31, 6, H("#34444e"))
    line(im, 0, 0, 31, 0, H("#1b242c"))
    line(im, 0, 1, 31, 1, H("#6f868b"))
    line(im, 0, 6, 31, 6, H("#141a22"))
    for x in range(3, 32, 7):
        px(im, x, 3, H("#8ca1a4"))
        px(im, x, 4, H("#1b242c"))
    if v == 1:
        x = 9
        tube(im, x, 2, x + 6, 21, RUST)
        rect(im, x - 1, 20, x + 7, 22, H("#2b1814"))
    if v == 2:
        for y in range(5, 32):
            px(im, 22, y, STEEL[4 if y % 4 < 2 else 1])
            px(im, 23, y, STEEL[2 if y % 4 < 2 else 0])
    if v == 3:
        rect(im, 4, 8, 13, 16, H("#5a3a22"))
        line(im, 4, 8, 13, 8, H("#a07a4c"))
        rect(im, 6, 10, 11, 14, H("#ffd98a"))
    if v == 4:
        for y in range(7, 24):
            o = int(math.sin(y / 3) * 1.5)
            rect(im, 14 + o, y, 19 + o, y, shade(RED, 0.3 + 0.5 * (y - 7) / 17))
    return im


def rim(d):
    """The lit edge of a deck with nothing beyond it: worn yellow and black"""
    im = new()
    for i in range(32):
        c = H("#d6a72c", 190) if (i // 4) % 2 else H("#1d1c22", 190)
        for j in range(3):
            x, y = {"n": (i, j), "s": (i, 31 - j), "e": (31 - j, i), "w": (j, i)}[d]
            if rnd(i * 31 + j).random() < 0.8:
                px(im, x, y, c)
    return im


def bumps(v):
    """How far cloud reaches over an edge, along a tile: round heads of all sizes, and the same height at both ends"""
    r = rnd(420 + v)
    heads = []
    x = -r.uniform(0, 3)
    while x < 31:
        w = r.uniform(4, 10)
        heads.append((x + w, w * r.uniform(0.9, 1.2), r.uniform(0, 5)))
        x += w * 1.35
    out = []
    for i in range(32):
        h = 5.0
        for hx, w, up in heads:
            k = 1 - ((i - hx) / w) ** 2
            if k > 0:
                h = max(h, up + math.sqrt(k) * w * 1.15)
        e = min(1.0, min(i, 31 - i) / 5)
        out.append(7 + (h - 7) * e)
    return out


def edge_cloud(d, v, pal, base, reach, haze):
    im = new()
    hs = bumps(v + "nsew".index(d) * 5)
    w = torus(64, 430 + v, 1.3, hi=12)
    for i in range(32):
        h = hs[i] * reach
        for j in range(32):
            if j > h + 6:
                break
            if j <= h:
                k = j / max(1, h)
                c = shade(pal, base + (0.16 if d == "s" else -0.1 if d == "n" else 0.05) * k + 0.05 * w[j, i] + (0.1 if h - j < 1.5 and d in "sw" else 0))
            else:
                c = pal[haze][:3] + (int(130 * (1 - (j - h) / 6)),)
            x, y = {"n": (i, j), "s": (i, 31 - j), "e": (31 - j, i), "w": (j, i)}[d]
            px(im, x, y, c)
    return im


def lip(d, v):
    """Gold cloud rolling over the edge of the deep, from the side d"""
    return edge_cloud(d, v, GOLD, 0.5, 0.9, 0)


def stormlip(d, v):
    """Storm cloud reaching in over the sky, from the side d"""
    return edge_cloud(d, v, STORM, 0.42, 1.35, 2)


def corner_cloud(d, pal, base, reach, haze):
    """The same cloud where it only touches at a corner: it closes the notch between two edges"""
    im = new()
    r = 7 * reach
    for i in range(32):
        for j in range(32):
            h = math.hypot(i + 0.5, j + 0.5)
            if h > r + 6:
                continue
            c = shade(pal, base + 0.06 * h / r) if h <= r else pal[haze][:3] + (int(130 * (1 - (h - r) / 6)),)
            px(im, 31 - i if "e" in d else i, 31 - j if "s" in d else j, c)
    return im


def hailrock(v):
    """Storm ice, stacked: a boulder that fills its tile, with the rings showing where it has split"""
    im = frost_deck(v % 2)
    pal = P("#2f4058", "#4c6684", "#7596b2", "#a6c5d8", "#d6ebf2", "#ffffff")
    r = rnd(610 + v)
    lay = new()
    cx, cy = 15.5 + r.uniform(-2, 2), 15 + r.uniform(-2, 2)
    n = [r.uniform(0.9, 1.08) for _ in range(9)]
    w = torus(64, 620 + v, 1.5, hi=14)[:32, :32]
    for y in range(32):
        for x in range(32):
            a = (math.atan2(y - cy, x - cx) / math.tau * 9) % 9
            k = n[int(a)] * (1 - a % 1) + n[(int(a) + 1) % 9] * (a % 1)
            q = (abs((x - 15.5) / 16.2) ** 3 + abs((y - 15.5) / 16.2) ** 3) ** (1 / 3) / k
            if q > 1:
                continue
            t = 0.56 - (x - 15.5) * 0.011 - (y - 15.5) * 0.02 + w[y, x] * 0.07 - max(0, q - 0.8) * 0.9
            ring = math.hypot(x - cx, (y - cy) * 1.15) + w[y, x] * 1.1
            if ring % 5 < 1.1 and ring < 15:
                t -= 0.14
            px(lay, x, y, shade(pal, t))
    x, y = r.uniform(6, 12), 3
    for _ in range(r.randint(12, 20)):
        px(lay, int(x), int(y), pal[0]), px(lay, int(x) + 1, int(y), pal[5])
        x, y = x + r.uniform(-0.6, 1.7), y + 1
    grain(lay, r, 14, [pal[5], RUST[2]], 190, (5, 5, 26, 26))
    im.alpha_composite(outline(lay, H("#22304a")))
    return im


def cowl():
    """A deck ventilator: a brass-lipped trumpet turned out of the wind"""
    im = new()
    ball(im, 16, 27, 9, 4, STEEL, 0.1, 0.7)
    tube(im, 12, 13, 20, 27, TEAL, True, 0.15, 0.95)
    ball(im, 16, 10, 9.5, 8.5, TEAL, 0.2, 1.0)
    ball(im, 13.5, 11, 7, 6.4, BRASS, 0.35, 1.0)
    ball(im, 13, 11.2, 5.4, 4.9, BLACK, 0.0, 0.5)
    return outline(im)


def bollard():
    """A pair of mooring posts with a few turns of rope left on them"""
    im = new()
    rect(im, 3, 23, 28, 27, STEEL[1]), line(im, 3, 23, 28, 23, STEEL[3])
    for x in (6, 19):
        tube(im, x, 11, x + 6, 24, STEEL, True, 0.1, 0.8)
        ball(im, x + 3, 10.5, 4.6, 2.8, STEEL, 0.4, 1.0)
        for y in (16, 18, 20):
            line(im, x - 1, y, x + 7, y, WOOD[4]), line(im, x - 1, y + 1, x + 7, y + 1, WOOD[1])
    line(im, 13, 17, 18, 21, WOOD[4]), line(im, 13, 18, 18, 22, WOOD[1])
    return outline(im)


def pallet(v):
    """Freight under a lashed tarpaulin, on a pallet"""
    im = new()
    for x in (3, 13, 23):
        rect(im, x, 26, x + 5, 29, WOOD[1])
    rect(im, 2, 24, 29, 26, WOOD[3]), line(im, 2, 24, 29, 24, WOOD[4])
    pal = [OCHRE, TEAL, CREAM][v]
    w = torus(64, 640 + v, 1.4, hi=12)[:32, :32]
    for x in range(3, 29):
        top = int(6 + [3, 0, 2][v] * (x > 15) + abs(math.sin(x * 0.5 + v)) * 1.5)
        for y in range(top, 25):
            t = (0.78 if y < top + 6 else 0.45) - (x - 16) * 0.012 + w[y, x] * 0.06 - (0.1 if x % 7 == 3 and y > top + 6 else 0)
            px(im, x, y, shade(pal, t))
    for x in (9, 22):
        line(im, x, 6, x, 25, WOOD[0]), line(im, x + 1, 6, x + 1, 25, WOOD[4])
    line(im, 3, 17, 28, 17, WOOD[4]), line(im, 3, 18, 28, 18, WOOD[0])
    return outline(im)


def pipestack():
    """Spare main, chocked and stacked"""
    im = new()
    for row, xs in ((22, (7, 16, 25)), (14, (11, 20)), (6, (16,))):
        for x in xs:
            ball(im, x, row, 4.8, 4.8, STEEL, 0.15, 0.95)
            ball(im, x, row, 3, 3, BLACK, 0.0, 0.4)
            px(im, x - 3, row - 3, STEEL[5])
    rect(im, 1, 27, 30, 29, WOOD[2]), line(im, 1, 27, 30, 27, WOOD[4])
    return outline(im)


def hatch():
    """A hatch in the deck, dogged down"""
    im = new()
    rect(im, 4, 4, 27, 27, STEEL[0]), rect(im, 5, 5, 26, 26, TEAL[2])
    line(im, 5, 5, 26, 5, TEAL[4]), line(im, 5, 5, 5, 26, TEAL[3])
    rect(im, 8, 8, 23, 23, TEAL[1]), rect(im, 9, 9, 23, 23, TEAL[2])
    for a in range(0, 360, 6):
        px(im, int(16 + math.cos(math.radians(a)) * 5), int(16 + math.sin(math.radians(a)) * 5), BRASS[3])
    line(im, 11, 16, 21, 16, BRASS[2]), line(im, 16, 11, 16, 21, BRASS[2])
    for x, y in ((6, 6), (25, 6), (6, 25), (25, 25)):
        px(im, x, y, STEEL[5])
    grain(im, rnd(660), 30, [RUST[1], RUST[2]], 110, (5, 5, 26, 26))
    return im


def coaming():
    """The plate along the edge of a deck: heavier, darker, double riveted"""
    im = new()
    rect(im, 0, 0, 31, 31, H("#3a4c54"))
    line(im, 0, 0, 31, 0, H("#566a70"))
    line(im, 0, 31, 31, 31, H("#222d35"))
    line(im, 0, 0, 0, 31, H("#4a5d64"))
    line(im, 31, 0, 31, 31, H("#26323a"))
    for i in range(4, 32, 8):
        for x, y in ((i, 3), (i, 28), (3, i), (28, i)):
            px(im, x, y, H("#72878b"))
            px(im, x, y + 1, H("#222d35"))
    grain(im, rnd(33), 70, [STEEL[1], STEEL[3], RUST[1]], 45)
    return im


def rail(d, kind="rail", broken=False):
    """A handrail along one side of a tile: steel with a kick plate, or rope on stanchions"""
    im = new()
    top, mid_, dark = (H("#d6a72c"), H("#a87c1e"), H("#4a3614")) if kind == "rail" else (H("#d8bb8a"), H("#a88a5c"), H("#54402c"))
    post = STEEL[4] if kind == "rail" else WOOD[3]
    if d in "ns":
        y = 2 if d == "n" else 19
        for x in (1, 11, 21, 30):
            if broken and x in (11, 21):
                rect(im, x, y + 7, x + 1, y + 11, post)
                continue
            rect(im, x, y, x + 1, y + 11, post)
            px(im, x + 1, y + 11, dark)
            line(im, x + 1, y + 1, x + 1, y + 11, mix(post, INK, 0.45))
        for x in range(32):
            if broken and 5 < x < 27:
                continue
            s = 0 if kind == "rail" else [0, 1, 1, 2, 2, 2, 2, 1, 1, 0][(x + 9) % 10]
            px(im, x, y + s, top)
            px(im, x, y + s + 1, mid_)
            px(im, x, y + s + 2, dark[:3] + (170,))
            px(im, x, y + s + 6, mid_)
            px(im, x, y + s + 7, dark[:3] + (170,))
        if broken and kind == "rail":
            line(im, 6, y, 10, y + 5, top)
            line(im, 26, y, 23, y + 6, top)
        elif broken:
            line(im, 5, y + 1, 7, y + 12, top)
            line(im, 27, y + 1, 25, y + 9, top)
        elif kind == "rail":
            rect(im, 0, y + 10, 31, y + 11, mix(STEEL[2], INK, 0.2))
    else:
        x = 1 if d == "w" else 28
        for y in range(32):
            if broken and 7 < y < 25:
                continue
            px(im, x, y, top)
            px(im, x + 1, y, mid_)
            px(im, x + 2 if d == "w" else x - 1, y, dark[:3] + (130,))
        for y in (0, 10, 20, 29):
            if broken and y in (10, 20):
                rect(im, x, y + 3, x + 1, y + 4, post)
                continue
            rect(im, x - (d == "e"), y, x + 1 + (d == "w"), y + 2, post)
            px(im, x, y, mix(post, H("#ffffff"), 0.4))
    return im


def bridge(kind, way):
    """Rope and plank, or steel grating on two cables; the sky shows either side"""
    im = new()
    r = rnd(len(way) * 7 + (3 if kind == "plank" else 5))
    v = "n" in way or "s" in way
    h = "e" in way or "w" in way

    def slat(x0, y0, x1, y1):
        if kind == "plank":
            b = shade(WOOD, r.uniform(0.45, 0.8))
            rect(im, x0, y0, x1, y1, b)
            rect(im, x0, y1, x1, y1, WOOD[0]) if v and not h else rect(im, x1, y0, x1, y1, WOOD[0])
            rect(im, x0, y0, x1, y0, mix(b, WOOD[4], 0.6))
        else:
            rect(im, x0, y0, x1, y1, H("#4d6066"))
    if v and h:
        for i in range(5):
            slat(1, 1 + i * 6, 30, 5 + i * 6)
    elif v:
        for i in range(5):
            y = i * 6 + 1
            o = r.randint(-1, 1) if kind == "plank" else 0
            slat(4 + o, y, 27 + o, y + 4)
    else:
        for i in range(5):
            x = i * 6 + 1
            o = r.randint(-1, 1) if kind == "plank" else 0
            slat(x, 6 + o, x + 4, 28 + o)
    if kind != "plank":
        for y in range(32):
            for x in range(32):
                if im.getpixel((x, y))[3] or (v and not h and 4 <= x <= 27) or (h and not v and 6 <= y <= 28):
                    g = (x % 4 in (1, 2)) and (y % 4 in (1, 2))
                    px(im, x, y, H("#8f6460", 150) if g else H("#6d8388") if y % 4 == 0 else H("#46585f"))
    cable, dk = (H("#c8a878"), H("#5d4636")) if kind == "plank" else (H("#93a7a8"), H("#27343c"))
    if v and not h:
        for x in (3, 28):
            line(im, x, 0, x, 31, cable)
            line(im, x + 1, 0, x + 1, 31, dk)
    if h and not v:
        line(im, 0, 5, 31, 5, cable)
        line(im, 0, 6, 31, 6, dk)
        line(im, 0, 29, 31, 29, cable)
        rect(im, 0, 30, 31, 31, dk[:3] + (180,))
    return im


def chain(way):
    """Links as thick as a man, black, with the gold worn into them"""
    big = new(S * 3, S * 3)
    ang = {"ew": 0, "ns": 90, "ne": 45, "nw": -45}[way]
    step = S if way in ("ew", "ns") else S * math.sqrt(2)
    c = S * 1.5
    lay = Image.new("RGBA", (S * 3 * K, S * 3 * K), (0, 0, 0, 0))
    d = ImageDraw.Draw(lay)
    n = 2 if way in ("ew", "ns") else 3
    pitch = step / n
    for i in range(-n * 2, n * 2 + 1):
        x = (c + i * pitch) * K
        y = c * K
        L, W = pitch * 0.62 * K, 6.2 * K
        if i % 2 == 0 or n == 3:
            d.rounded_rectangle([x - L, y - W, x + L, y + W], radius=W, outline=H("#0b0a12"), width=int(4.4 * K))
            d.rounded_rectangle([x - L + K, y - W + K, x + L - K, y + W - K], radius=W - K, outline=H("#3a3d52"), width=int(2.6 * K))
            d.line([x - L + W, y - W + 1.6 * K, x + L - W, y - W + 1.6 * K], fill=H("#8a8fae"), width=K)
            d.line([x - L + W, y + W - 1.8 * K, x + L - W, y + W - 1.8 * K], fill=BRASS[2], width=K)
        d.rounded_rectangle([x + pitch / 2 * K - L * 0.7, y - 2.4 * K, x + pitch / 2 * K + L * 0.7, y + 2.4 * K], radius=2 * K, fill=H("#0b0a12"))
        d.rounded_rectangle([x + pitch / 2 * K - L * 0.6, y - 1.4 * K, x + pitch / 2 * K + L * 0.6, y + 1.2 * K], radius=K, fill=H("#565b78"))
    lay = lay.rotate(ang, resample=Image.BICUBIC).resize((S * 3, S * 3), Image.LANCZOS)
    big.alpha_composite(lay)
    return big.crop((S, S, S * 2, S * 2)) if way in ("ew", "ns") else big


# ================= what stands about =================
def lamp(on):
    im = new(32, 64)
    tube(im, 15, 22, 17, 60, STEEL)
    rect(im, 12, 58, 20, 61, STEEL[1])
    line(im, 12, 58, 20, 58, STEEL[4])
    rect(im, 11, 10, 21, 22, BRASS[1])
    rect(im, 13, 12, 19, 20, H("#ffe6a0") if on else H("#3b3a48"))
    if on:
        rect(im, 15, 14, 17, 18, H("#ffffff"))
    line(im, 11, 10, 21, 10, BRASS[4])
    rect(im, 13, 7, 19, 9, BRASS[2])
    px(im, 16, 5, BRASS[3])
    px(im, 16, 6, BRASS[3])
    return outline(im)


def bottles(v):
    """Pressure bottles, racked"""
    im = new()
    cols = [TEAL, RED, OCHRE] if v == 0 else [BLUE, BLUE, CREAM]
    for i, pal in enumerate(cols):
        x = 3 + i * 9
        tube(im, x, 9, x + 7, 28, pal)
        ball(im, x + 4, 9.5, 4, 4, pal)
        rect(im, x + 3, 3, x + 4, 6, BRASS[3])
        rect(im, x + 1, 3, x + 6, 3, BRASS[2])
        rect(im, x, 15, x + 7, 16, CREAM[4] if v == 0 else INK)
    rect(im, 1, 20, 30, 21, STEEL[3])
    rect(im, 1, 22, 30, 22, STEEL[0])
    return outline(im)


def manifold():
    im = new()
    tube(im, 1, 17, 30, 24, TEAL, False)
    for x in (6, 16, 26):
        tube(im, x - 1, 9, x + 1, 18, STEEL)
        for a in range(0, 360, 20):
            px(im, int(round(x + math.cos(math.radians(a)) * 3.6)), int(round(7 + math.sin(math.radians(a)) * 3.6)), RED[3 if a > 180 else 1])
        px(im, x, 7, RED[4])
    for x in (2, 11, 21, 29):
        rect(im, x, 16, x + 1, 25, TEAL[4])
    rect(im, 3, 25, 6, 30, STEEL[1])
    rect(im, 25, 25, 28, 30, STEEL[1])
    return outline(im)


def gauge():
    im = new()
    rect(im, 9, 10, 23, 29, STEEL[2])
    line(im, 9, 10, 23, 10, STEEL[4])
    line(im, 23, 10, 23, 29, STEEL[0])
    ball(im, 16, 9, 8, 8, CREAM, 0.7, 1.0)
    for a in range(150, 400, 30):
        px(im, int(16 + math.cos(math.radians(a)) * 6), int(9 + math.sin(math.radians(a)) * 6), INK)
    line(im, 16, 9, 21, 12, RED[2])
    rect(im, 11, 20, 21, 22, INK)
    rect(im, 12, 21, 16, 21, H("#ff7a3a"))
    rect(im, 12, 25, 14, 27, RED[2])
    rect(im, 18, 25, 20, 27, TEAL[3])
    return outline(im)


def cable_drum():
    im = new()
    ball(im, 16, 17, 14, 12, WOOD, 0.35, 0.95)
    ball(im, 16, 17, 10.5, 9, STEEL, 0.1, 0.9)
    for rr in (9, 7, 5):
        for a in range(0, 360, 5):
            px(im, int(16 + math.cos(math.radians(a)) * rr), int(17 + math.sin(math.radians(a)) * rr * 0.86), STEEL[1])
    ball(im, 16, 17, 3, 2.6, WOOD, 0.2, 0.8)
    line(im, 25, 24, 30, 29, STEEL[4])
    line(im, 25, 25, 29, 30, STEEL[1])
    return outline(im)


def trolley(v):
    im = new()
    rect(im, 3, 12, 28, 23, WOOD[2])
    line(im, 3, 12, 28, 12, WOOD[4])
    rect(im, 3, 22, 28, 23, WOOD[0])
    for x in (7, 24):
        ball(im, x, 26, 3.2, 3.2, STEEL, 0.1, 0.8)
    if v == 0:
        rect(im, 6, 5, 14, 14, RED[1]), line(im, 6, 5, 14, 5, RED[3])
        rect(im, 15, 8, 25, 14, OCHRE[1]), line(im, 15, 8, 25, 8, OCHRE[4])
        rect(im, 19, 6, 21, 7, INK)
        rect(im, 9, 3, 11, 4, INK)
    else:
        for i in range(3):
            ball(im, 8 + i * 8, 10, 5, 5, BLUE, 0.5, 1.0)
    return outline(im)


def bench():
    im = new()
    rect(im, 2, 13, 29, 16, WOOD[3])
    line(im, 2, 13, 29, 13, WOOD[4])
    rect(im, 2, 18, 29, 22, WOOD[2])
    line(im, 2, 18, 29, 18, WOOD[4])
    for x in (4, 27):
        rect(im, x, 11, x + 1, 27, STEEL[2])
    return outline(im)


def hammock(v):
    im = new()
    pal = [RED, TEAL, OCHRE][v]
    rect(im, 1, 5, 2, 27, STEEL[3])
    rect(im, 29, 5, 30, 27, STEEL[3])
    for x in range(3, 29):
        s = math.sin((x - 3) / 25 * math.pi)
        y0 = 8 + s * 5
        for y in range(int(y0), int(y0 + 5 + s * 7)):
            px(im, x, y, shade(pal, 0.75 - (y - y0) / 18 + 0.12 * ((x // 4) % 2)))
    return outline(im)


def washing(v):
    im = new()
    for x in range(32):
        px(im, x, int(6 + math.sin(x / 31 * math.pi) * 3), H("#d8bb8a"))
    r = rnd(130 + v)
    x = 2
    while x < 27:
        w = r.randint(4, 8)
        h = r.randint(7, 14)
        pal = r.choice([RED, CREAM, BLUE, OCHRE, TEAL])
        y0 = int(6 + math.sin(x / 31 * math.pi) * 3) + 1
        for i in range(w):
            for j in range(h):
                px(im, x + i, y0 + j + (i % 3 == 0), shade(pal, 0.8 - 0.25 * (i % 3 == 2) - j * 0.02))
        x += w + r.randint(1, 3)
    return outline(im)


def bunting():
    im = new()
    for x in range(32):
        y = int(5 + math.sin(x / 31 * math.pi) * 4)
        px(im, x, y, H("#e8d8b6"))
        k = x % 8
        if k < 6:
            for j in range(1, 6 - abs(k - 3) * 2 + 1):
                px(im, x, y + j, shade([RED, OCHRE, TEAL, CREAM][x // 8], 0.75))
    return im


def anemometer(f):
    im = new(32, 64)
    tube(im, 15, 20, 16, 60, STEEL)
    line(im, 6, 61, 15, 46, STEEL[2])
    line(im, 26, 61, 16, 46, STEEL[2])
    for i in range(3):
        a = f / 4 * math.pi * 2 / 3 + i * math.pi * 2 / 3
        x, y = 16 + math.cos(a) * 11, 16 + math.sin(a) * 4
        line(im, 16, 16, int(x), int(y), STEEL[4])
        ball(im, x, y, 3.2, 3, RED, 0.3, 1)
    rect(im, 14, 14, 17, 21, BRASS[2])
    rect(im, 7, 30, 24, 31, STEEL[3])
    for i in range(6):
        rect(im, 22 + i // 2, 26 + i, 28, 26 + i, RED[2]) if i < 3 else None
    return outline(im)


def barometer():
    im = new(32, 64)
    rect(im, 9, 12, 22, 60, WOOD[2])
    line(im, 9, 12, 9, 60, WOOD[4])
    line(im, 22, 12, 22, 60, WOOD[0])
    rect(im, 12, 16, 19, 54, H("#d9e8e4"))
    rect(im, 15, 22, 16, 54, H("#8a93a0"))
    for y in range(18, 54, 4):
        line(im, 17, y, 19, y, INK)
    ball(im, 16, 10, 7, 6, BRASS, 0.2, 1)
    ball(im, 16, 10, 4.6, 4, CREAM, 0.8, 1)
    line(im, 16, 10, 13, 8, INK)
    rect(im, 11, 55, 20, 57, BRASS[3])
    return outline(im)


def chart_table():
    im = new()
    rect(im, 1, 8, 30, 23, WOOD[2])
    line(im, 1, 8, 30, 8, WOOD[4])
    rect(im, 1, 22, 30, 24, WOOD[0])
    rect(im, 4, 25, 6, 30, WOOD[1])
    rect(im, 25, 25, 27, 30, WOOD[1])
    rect(im, 4, 10, 26, 20, CREAM[3])
    r = rnd(7)
    for k in range(4):
        for a in range(0, 360, 6):
            px(im, int(15 + math.cos(math.radians(a)) * (2 + k * 2.4)), int(15 + math.sin(math.radians(a)) * (1 + k * 1.3)), BLUE[2] if k < 3 else RED[2])
    line(im, 15, 15, 24, 11, RED[2])
    rect(im, 26, 5, 28, 12, BRASS[3])
    return outline(im)


def bell():
    im = new(32, 64)
    for x in (4, 26):
        tube(im, x, 14, x + 2, 60, WOOD)
    rect(im, 2, 10, 30, 14, WOOD[3])
    line(im, 2, 10, 30, 10, WOOD[4])
    for y in range(17, 42):
        w = 4 + 7 * ((y - 17) / 25) ** 1.5
        for x in range(int(16 - w), int(16 + w) + 1):
            u = (x - 16 + w) / (2 * w)
            px(im, x, y, shade(BRASS, max(0.1, 1 - abs(u - 0.3) * 1.5)))
    rect(im, 4, 41, 28, 43, BRASS[1])
    line(im, 5, 41, 27, 41, BRASS[4])
    ball(im, 16, 46, 2.5, 2.5, STEEL, 0.1, 0.9)
    line(im, 16, 48, 16, 58, H("#d8bb8a"))
    return outline(im)


def altar():
    im = new()
    rect(im, 2, 10, 29, 27, CREAM[3])
    rect(im, 2, 10, 29, 12, CREAM[4])
    rect(im, 2, 24, 29, 27, CREAM[1])
    rect(im, 12, 10, 19, 27, BLUE[2])
    # An anchor worked on the cloth
    line(im, 16, 14, 16, 23, BRASS[4])
    line(im, 13, 16, 19, 16, BRASS[4])
    for a in range(20, 161, 10):
        px(im, int(16 + math.cos(math.radians(a)) * 4), int(19 + math.sin(math.radians(a)) * 4), BRASS[4])
    for x in (5, 26):
        rect(im, x, 5, x + 1, 10, CREAM[4])
        px(im, x, 3, H("#ffd060"))
        px(im, x, 4, H("#ff9a3a"))
    return outline(im)


def link(broken=False):
    """One link of a mooring chain, cut out and stood on a trolley: a man could sit in it"""
    big = Image.new("RGBA", (32 * K, 32 * K), (0, 0, 0, 0))
    d = ImageDraw.Draw(big)
    d.ellipse([3 * K, 5 * K, 29 * K, 27 * K], outline=H("#0b0a12"), width=7 * K)
    d.ellipse([4 * K, 6 * K, 28 * K, 26 * K], outline=H("#3a3d52"), width=5 * K)
    d.arc([5 * K, 7 * K, 27 * K, 25 * K], 180, 300, fill=H("#9a9fc0"), width=K)
    d.arc([6 * K, 8 * K, 26 * K, 24 * K], 20, 130, fill=BRASS[3], width=K)
    im = big.resize((32, 32), Image.LANCZOS)
    if broken:
        rect(im, 13, 0, 18, 13, (0, 0, 0, 0))
        for y in range(3, 13):
            for x in range(13, 19):
                im.putpixel((x, y), (0, 0, 0, 0))
    return im


def desk(v):
    im = new()
    rect(im, 2, 9, 29, 20, WOOD[2])
    line(im, 2, 9, 29, 9, WOOD[4])
    rect(im, 2, 20, 29, 28, WOOD[1])
    for x in (4, 21):
        rect(im, x, 22, x + 6, 26, WOOD[2])
        px(im, x + 3, 24, BRASS[3])
    if v == 0:
        rect(im, 5, 11, 12, 17, CREAM[4])
        for y in (12, 14, 16):
            line(im, 6, y, 11, y, BLUE[2])
        rect(im, 17, 4, 26, 13, BLACK[3])
        rect(im, 18, 11, 25, 12, CREAM[4])
        for x in range(18, 26, 2):
            px(im, x, 9, CREAM[4])
        rect(im, 19, 2, 24, 4, CREAM[4])
    else:
        for i in range(3):
            rect(im, 5 + i * 7, 5 + i, 10 + i * 7, 16, CREAM[3 + (i % 2)])
            for y in range(7 + i, 16, 2):
                line(im, 5 + i * 7, y, 10 + i * 7, y, CREAM[1])
    return outline(im)


def pay_packets():
    im = new()
    r = rnd(3)
    for i in range(9):
        x, y = 3 + (i % 3) * 9 + r.randint(-1, 1), 5 + (i // 3) * 8 + r.randint(-1, 1)
        rect(im, x, y, x + 7, y + 5, H("#c8a468"))
        line(im, x, y, x + 7, y, H("#ecd49a"))
        line(im, x, y + 5, x + 7, y + 5, H("#7d5e34"))
        rect(im, x + 2, y + 2, x + 5, y + 2, INK)
        px(im, x + 6, y + 1, RED[2])
    return outline(im)


def signboard(kind):
    im = new(32, 64)
    for x in (7, 23):
        tube(im, x, 30, x + 1, 60, STEEL)
    c, k = {"warn": (H("#e8b830"), INK), "town": (TEAL[2], CREAM[4]), "keep": (RED[1], CREAM[4]), "pay": (CREAM[3], INK)}[kind]
    rect(im, 2, 12, 29, 34, c)
    line(im, 2, 12, 29, 12, mix(c, H("#ffffff"), 0.5))
    line(im, 2, 34, 29, 34, mix(c, INK, 0.5))
    if kind == "warn":
        # A figure, falling
        ball(im, 19, 17, 2.4, 2.4, P("#14101c", "#14101c"))
        line(im, 17, 20, 12, 25, k)
        line(im, 17, 21, 12, 26, k)
        line(im, 15, 21, 21, 24, k)
        line(im, 16, 22, 10, 20, k)
        line(im, 12, 25, 8, 24, k)
        line(im, 12, 26, 11, 31, k)
    else:
        r = rnd(len(kind))
        for y, a in ((16, 24), (20, 20), (24, 22), (28, 14)):
            x = 5
            while x < a:
                w = r.randint(2, 5)
                rect(im, x, y, x + w, y + (1 if y == 16 else 0), k)
                x += w + 2
    return outline(im)


def kiosk(v):
    im = new(32, 64)
    rect(im, 2, 34, 29, 60, WOOD[2])
    rect(im, 2, 44, 29, 46, WOOD[4])
    for x in range(4, 29, 5):
        line(im, x, 47, x, 60, WOOD[1])
    rect(im, 4, 26, 27, 43, H("#241a28"))
    pal = [RED, TEAL, OCHRE][v]
    for x in range(0, 32):
        c = shade(pal, 0.8) if (x // 4) % 2 else CREAM[4]
        for y in range(16, 28):
            if y < 27 or (x % 4) in (1, 2):
                px(im, x, y, mix(c, INK, max(0, (y - 20) / 24)))
    line(im, 0, 16, 31, 16, CREAM[4])
    if v == 0:
        ball(im, 11, 40, 5, 4, STEEL, 0.2, 0.9)
        rect(im, 18, 36, 24, 42, CREAM[3])
    elif v == 1:
        for i in range(4):
            rect(im, 5 + i * 6, 34, 9 + i * 6, 42, CREAM[2 + i % 3])
            line(im, 5 + i * 6, 36, 9 + i * 6, 36, INK)
    else:
        for i in range(5):
            ball(im, 7 + i * 4.5, 40, 2.6, 2.6, OCHRE, 0.3, 1)
    return outline(im)


def tray(v):
    """A growing tray hung from a gutter; what is in it has long gone over"""
    im = new()
    rect(im, 1, 14, 30, 27, TEAL[1])
    line(im, 1, 14, 30, 14, TEAL[4])
    rect(im, 3, 16, 28, 21, H("#33241f"))
    r = rnd(150 + v)
    gr = P("#1f3a20", "#38602c", "#5f8a38", "#a3b850") if v < 2 else P("#4a3a20", "#7a5e30", "#a5854a", "#cdb070")
    for _ in range(9):
        x = r.randint(4, 27)
        h = r.randint(5, 13)
        for j in range(h):
            px(im, x + int(math.sin(j / 3 + x) * 1.4), 20 - j, shade(gr, j / h))
            if j % 3 == 1:
                px(im, x + 1, 20 - j, gr[2])
                px(im, x - 1, 20 - j, gr[1])
        if v == 0:
            ball(im, x + 1, 20 - h, 1.8, 1.8, RED, 0.3, 1)
    return outline(im)


def crane_hook():
    im = new()
    line(im, 16, 0, 16, 10, STEEL[4])
    line(im, 17, 0, 17, 10, STEEL[1])
    rect(im, 12, 10, 21, 15, OCHRE[2])
    for a in range(-90, 150, 8):
        x, y = 16 + math.cos(math.radians(a)) * 6, 22 + math.sin(math.radians(a)) * 6
        rect(im, int(x), int(y), int(x) + 1, int(y) + 1, STEEL[4 if a < 40 else 2])
    return outline(im)


def hailstone():
    """A stone out of the storm belt, netted for the scales"""
    im = new()
    ball(im, 16, 17, 13, 12, P("#3d4f68", "#6d8aa6", "#a4c3d6", "#d8eef4", "#ffffff"), 0.1, 0.95)
    for rr in (4, 8, 11):
        for a in range(0, 360, 7):
            px(im, int(16 + math.cos(math.radians(a)) * rr), int(17 + math.sin(math.radians(a)) * rr * 0.92), H("#5f7d98", 130))
    for k in range(0, 32, 6):
        for t in range(32):
            for x, y in ((t, t + k - 14), (t, 46 - t - k)):
                if 0 <= x < 32 and 0 <= y < 32 and im.getpixel((x, y))[3] > 200:
                    px(im, x, y, H("#a88a5c"))
    return outline(im)


def lichen(v):
    """Aeroplankton settled on old steel"""
    im = new()
    w = torus(64, 500 + v, 1.5, hi=14)[:32, :32]
    for y in range(32):
        for x in range(32):
            e = min(x, y, 31 - x, 31 - y) / 8
            t = w[y, x] + min(0, e - 1) * 1.6
            if t > 0.35:
                px(im, x, y, shade(P("#4c5a3a", "#6f7c48", "#939a60"), (t - 0.35) * 0.6)[:3] + (130,))
    return im


def rubbish(v):
    im = new()
    r = rnd(170 + v)
    for _ in range(9):
        x, y = r.randint(2, 26), r.randint(4, 26)
        k = r.randint(0, 3)
        if k == 0:
            rect(im, x, y, x + 4, y + 3, CREAM[3]), line(im, x + 1, y + 1, x + 3, y + 1, CREAM[1])
        elif k == 1:
            line(im, x, y, x + 5, y + 2, H("#d8bb8a"))
        elif k == 2:
            rect(im, x, y, x + 2, y + 1, RUST[2])
        else:
            rect(im, x, y, x + 1, y + 2, STEEL[4])
    return outline(im)


def hoarding(v):
    """Company boards round something the company would rather was not looked at"""
    im = new(32, 64)
    for i in range(4):
        x = i * 8
        b = shade(CREAM, 0.42 + 0.1 * ((i + v) % 2))
        top = 20 + [0, 2, 1, 3][(i + v) % 4] + (14 if v == 2 and i in (1, 2) else 0)
        rect(im, x, top, x + 6, 60, b)
        line(im, x, top, x, 60, CREAM[3])
        line(im, x + 7, top, x + 7, 60, WOOD[0])
    rect(im, 0, 30 if v != 2 else 46, 31, 32 if v != 2 else 48, WOOD[1])
    rect(im, 0, 52, 31, 54, WOOD[1])
    if v == 1:
        rect(im, 5, 36, 26, 48, RED[1])
        line(im, 5, 36, 26, 36, RED[3])
        for y in (39, 42, 45):
            rect(im, 8, y, 23, y, CREAM[4])
    return outline(im)


def halves(name, frames, delay=None):
    """A thing two tiles high: its lower half under its own name, its upper as name_top"""
    return [(name, 1, [f.crop((0, 32, 32, 64)) for f in frames], delay), (name + "_top", 1, [f.crop((0, 0, 32, 32)) for f in frames], delay)]


# ================= the tall and the big =================
def flare(f):
    im = new(64, 160)
    for y in range(52, 156):
        w = 9 + (y - 52) * 0.11
        for s in (-1, 1):
            rect(im, int(32 + s * w), y, int(32 + s * w) + 1, y, STEEL[3 if s < 0 else 1])
        k = (y - 52) % 18
        t = k / 18
        px(im, int(32 - w + 2 * w * t), y, STEEL[2])
        px(im, int(32 + w - 2 * w * t), y, STEEL[2])
        if k == 0:
            rect(im, int(32 - w), y, int(32 + w), y + 1, STEEL[3])
    tube(im, 29, 44, 35, 156, RUST)
    for y in range(60, 156, 16):
        rect(im, 28, y, 36, y + 1, RUST[0])
    tube(im, 26, 38, 38, 46, BLACK)
    rect(im, 22, 152, 42, 157, STEEL[1])
    line(im, 22, 152, 42, 152, STEEL[4])
    im = outline(im)
    fl = P("#a02818", "#e8501c", "#ff9a30", "#ffd860", "#fffbe0")
    r = rnd(200 + f)
    ph = f / 6 * math.pi * 2
    for y in range(2, 42):
        u = (41 - y) / 39
        lean = 14 * u ** 1.5 + math.sin(ph + u * 6) * 3 * u
        w = 9.5 * math.sin(min(1, u * 2.2 + 0.25) * math.pi / 2) * (1 - u) ** 0.7 * (1 + 0.18 * math.sin(ph * 2 + u * 11))
        for x in range(64):
            d = abs(x - 32 - lean) / max(0.6, w)
            if d < 1:
                px(im, x, y, shade(fl, (1 - d) * 1.15 - u * 0.4 + r.uniform(-0.05, 0.05))[:3] + (235,))
    return im


def still(v):
    """A column of the refinery, lagged and hooped, with a ladder and a landing"""
    pal = [TEAL, CREAM][v]
    im = new(64, 160)
    tube(im, 16, 24, 46, 152, pal, lo=0.02, hi=0.9)
    ball(im, 31.5, 25, 15.8, 13, pal, 0.1, 1)
    for y in range(36, 150, 19):
        rect(im, 15, y, 47, y + 2, STEEL[2])
        line(im, 15, y, 47, y, STEEL[4])
        line(im, 15, y + 3, 47, y + 3, STEEL[0])
    rect(im, 8, 84, 55, 87, STEEL[2])
    line(im, 8, 84, 55, 84, STEEL[5])
    for x in range(8, 56, 6):
        line(im, x, 74, x, 84, YEL)
    line(im, 8, 74, 55, 74, YEL)
    for y in range(28, 152):
        px(im, 40, y, STEEL[4])
        px(im, 45, y, STEEL[4])
        if y % 4 == 0:
            line(im, 40, y, 45, y, STEEL[3])
    tube(im, 49, 30, 53, 150, RUST)
    tube(im, 36, 10, 40, 26, RUST)
    tube(im, 38, 8, 53, 12, RUST, False)
    tube(im, 49, 10, 53, 32, RUST)
    r = rnd(220 + v)
    for _ in range(12):
        x, y = r.randint(18, 38), r.randint(40, 140)
        for j in range(r.randint(4, 14)):
            px(im, x, y + j, RUST[2][:3] + (150 - j * 8,))
    rect(im, 12, 150, 50, 157, STEEL[1])
    line(im, 12, 150, 50, 150, STEEL[4])
    return outline(im)


def mast(f):
    im = new(64, 160)
    for y in range(20, 156):
        w = 3 + (y - 20) * 0.13
        for s in (-1, 1):
            rect(im, int(32 + s * w), y, int(32 + s * w) + 1, y, OCHRE[3 if s < 0 else 1] if (y // 16) % 2 else CREAM[4 if s < 0 else 2])
        k = (y - 20) % 14
        px(im, int(32 - w + 2 * w * k / 14), y, STEEL[3])
        px(im, int(32 + w - 2 * w * k / 14), y, STEEL[3])
        if k == 0:
            rect(im, int(32 - w), y, int(32 + w), y, STEEL[4])
    rect(im, 20, 38, 44, 42, STEEL[2])
    line(im, 20, 38, 44, 38, STEEL[5])
    ball(im, 32, 18, 8, 6, STEEL, 0.1, 1)
    rect(im, 14, 16, 26, 19, STEEL[3])
    rect(im, 30, 6, 33, 13, STEEL[3])
    ball(im, 32, 5, 3.4, 3.4, P("#ff4030", "#ffb0a0") if f else P("#4a1a20", "#7a2a2a"), 0.2, 1)
    rect(im, 14, 152, 50, 157, STEEL[1])
    line(im, 14, 152, 50, 152, STEEL[4])
    return outline(im)


def balloon(v, f):
    """A lifting balloon in its net, its cables drawn down to one ring"""
    im = new(96, 128)
    bob = [0, 1, 2, 1][f]
    cx, cy, rx, ry = 48, 42 + bob, 40, 39
    A, B = [(OCHRE, CREAM), (RED, CREAM), (TEAL, TEAL), (CREAM, BLUE)][v]
    r = rnd(240 + v)
    patches = [(r.uniform(-0.6, 0.6), r.uniform(-0.5, 0.6), r.uniform(0.09, 0.16), r.choice([RED, BLUE, OCHRE, CREAM])) for _ in range(4)]

    def skin(u, vv, t):
        z = math.sqrt(max(0.0, 1 - vv * vv))
        g = math.asin(max(-1, min(1, u / max(0.05, z)))) / (math.pi / 2)
        n = int((g + 1) * 4.0 + 0.5)
        c = shade(A if n % 2 else B, t * 0.95)
        gi = ((g + 1) * 4.0 + 0.5) % 1
        if gi < 0.07:
            c = mix(c, INK, 0.4)
        for pu, pv, ps, pal in patches:
            if v in (1, 2) and abs(u - pu) < ps and abs(vv - pv) < ps:
                c = shade(pal, t * 0.9)
                if abs(abs(u - pu) - ps) < 0.03 or abs(abs(vv - pv) - ps) < 0.03:
                    c = CREAM[4]
        if abs(vv - 0.12) < 0.035 or abs(vv - 0.5) < 0.02:
            c = mix(c, WOOD[0], 0.55)
        return c
    ball(im, cx, cy, rx, ry, None, 0.05, 1.05, skin)
    # The throat
    for y in range(int(cy + ry) - 3, int(cy + ry) + 7):
        w = 8 - (y - (cy + ry)) * 0.35
        rect(im, int(cx - w), y, int(cx + w), y, shade(A, 0.35 if y % 2 else 0.25))
    im = outline(im)
    ring = 112
    for s in (-1, -0.6, -0.25, 0.25, 0.6, 1):
        x0 = cx + s * rx * 0.86
        y0 = cy + ry * math.sqrt(max(0, 1 - (s * 0.86) ** 2)) - 1
        line(im, int(x0), int(y0), int(cx + s * 7), ring, WOOD[1])
        line(im, int(x0) + 1, int(y0), int(cx + s * 7) + 1, ring, H("#c8a878"))
    rect(im, 39, 111, 57, 114, BRASS[2])
    line(im, 39, 111, 57, 111, BRASS[4])
    for s in (-6, 6):
        line(im, cx + s, 115, cx + s // 2, 126, STEEL[4])
        line(im, cx + s + 1, 115, cx + s // 2 + 1, 126, STEEL[1])
    rect(im, 42, 124, 54, 127, STEEL[1])
    line(im, 42, 124, 54, 124, STEEL[4])
    return im


def sphere():
    """A gas sphere on legs"""
    im = new(96, 128)
    for x in (18, 34, 58, 74):
        tube(im, x, 80, x + 3, 122, STEEL)
        rect(im, x - 2, 120, x + 5, 123, STEEL[1])
    line(im, 20, 118, 60, 88, STEEL[2])
    line(im, 76, 118, 36, 88, STEEL[2])
    ball(im, 48, 64, 42, 41, CREAM, 0.08, 1.02)
    for y in (46, 64, 82):
        w = 42 * math.sqrt(1 - ((y - 64) / 41) ** 2)
        for x in range(int(48 - w), int(48 + w)):
            u = (x - 48) / w
            yy = int(y + 5 * math.sqrt(max(0, 1 - u * u)))
            px(im, x, yy, H("#54443e", 150))
    for x in range(8, 88):
        u = (x - 48) / 41
        yy = int(66 + 5 * math.sqrt(max(0, 1 - u * u)))
        if abs(u) < 0.98:
            rect(im, x, yy, x, yy + 6, shade(RED, 0.75 - abs(u + 0.3) * 0.5))
    r = rnd(9)
    for _ in range(16):
        x, y = r.randint(20, 74), r.randint(50, 80)
        for j in range(r.randint(5, 16)):
            px(im, x, y + j, RUST[2][:3] + (150 - j * 8,))
    rect(im, 40, 16, 56, 24, STEEL[2])
    line(im, 40, 16, 56, 16, STEEL[5])
    for x in range(36, 61, 4):
        line(im, x, 10, x, 22, YEL)
    line(im, 36, 10, 60, 10, YEL)
    return outline(im)


def winch(f):
    """The great drum, seen a little from above, with cable on it as thick as a leg"""
    im = new(96, 128)
    rect(im, 4, 108, 91, 121, STEEL[1])
    line(im, 4, 108, 91, 108, STEEL[4])
    for x in range(8, 90, 9):
        px(im, x, 113, STEEL[5])
    tube(im, 14, 58, 81, 104, STEEL, False, 0.05, 0.95)
    for x in range(20, 76, 5):
        for y in range(58, 105):
            k = (y + f * 4 + x) % 8
            u = (y - 58) / 46
            t = max(0, 1 - abs(u - 0.3) * 1.5)
            px(im, x, y, shade(BLACK, t * 0.6))
            px(im, x + 1, y, shade(STEEL, t * (0.95 if k < 4 else 0.7)))
            px(im, x + 2, y, shade(STEEL, t * (0.8 if k < 4 else 0.55)))
    for x in (8, 78):
        ball(im, x + 5, 80, 9, 38, OCHRE, 0.1, 0.9)
        ball(im, x + 5, 80, 6, 30, RUST, 0.1, 0.8)
        for i in range(6):
            a = i * math.pi / 3 + f * math.pi / 12
            line(im, x + 5, 80, int(x + 5 + math.cos(a) * 6), int(80 + math.sin(a) * 30), OCHRE[3])
        ball(im, x + 5, 80, 3, 6, STEEL, 0.3, 1)
    rect(im, 30, 36, 66, 52, TEAL[1])
    line(im, 30, 36, 66, 36, TEAL[4])
    for x in range(33, 64, 5):
        rect(im, x, 40, x + 2, 48, TEAL[0])
    tube(im, 60, 22, 66, 38, RUST)
    rect(im, 34, 52, 62, 58, STEEL[1])
    return outline(im)


def gallows():
    """The skyhook's headframe: two legs, a sheave, and the cable going straight down"""
    im = new(96, 128)
    for x0, x1 in ((10, 40), (85, 55)):
        for t in range(0, 101):
            x = x0 + (x1 - x0) * t / 100
            y = 122 - 100 * t / 100
            rect(im, int(x) - 2, int(y), int(x) + 2, int(y), OCHRE[2])
            px(im, int(x) - 2, int(y), OCHRE[4])
            px(im, int(x) + 2, int(y), OCHRE[0])
    for y in (96, 70, 46):
        t = (122 - y) / 100
        rect(im, int(10 + 30 * t), y, int(85 - 30 * t), y + 3, OCHRE[2])
        line(im, int(10 + 30 * t), y, int(85 - 30 * t), y, OCHRE[4])
    ball(im, 48, 22, 15, 15, STEEL, 0.1, 0.95)
    ball(im, 48, 22, 11, 11, BLACK, 0.2, 0.7)
    for i in range(6):
        a = i * math.pi / 3
        line(im, 48, 22, int(48 + math.cos(a) * 11), int(22 + math.sin(a) * 11), STEEL[4])
    ball(im, 48, 22, 3, 3, BRASS, 0.3, 1)
    im = outline(im)
    for y in range(24, 128):
        rect(im, 47, y, 49, y, STEEL[4 if (y // 3) % 2 else 2])
        px(im, 50, y, INK)
    rect(im, 3, 119, 17, 125, STEEL[1])
    rect(im, 78, 119, 92, 125, STEEL[1])
    return im


def telescope():
    im = new(96, 128)
    ball(im, 48, 104, 32, 14, WOOD, 0.3, 0.9)
    ball(im, 48, 101, 27, 11, BRASS, 0.1, 0.8)
    tube(im, 42, 70, 53, 102, STEEL)
    for a in range(200, 341, 2):
        x, y = 48 + math.cos(math.radians(a)) * -22, 62 + math.sin(math.radians(a)) * -22
        rect(im, int(x) - 1, int(y) - 1, int(x) + 1, int(y) + 1, BRASS[3])
    big = Image.new("RGBA", (96, 128), (0, 0, 0, 0))
    tube(big, 38, 8, 56, 96, CREAM)
    tube(big, 35, 4, 59, 16, BRASS)
    tube(big, 36, 46, 58, 54, BRASS)
    tube(big, 40, 92, 54, 106, BLACK)
    tube(big, 43, 104, 51, 114, BRASS)
    big = big.rotate(-32, resample=Image.BICUBIC, center=(48, 62))
    im.alpha_composite(big)
    ball(im, 48, 62, 6, 6, BRASS, 0.3, 1)
    return outline(im, t=120)


def spire(f):
    """The Builders' anchor: the head of something that goes down, with the four circles round the fifth on its face"""
    im = new(96, 224)
    g = [0.4, 0.65, 1.0, 0.65][f]
    w = torus(256, 610, 1.6, hi=50)
    for y in range(8, 214):
        t = (y - 8) / 206
        half = 7 + 25 * t ** 0.8
        ch = int(half * 0.36)
        for x in range(int(48 - half), int(48 + half) + 1):
            u = (x - 48) / half
            s = 0.62 if u < -0.36 else 0.36 if u < 0.42 else 0.12
            c = shade(BLACK, s + w[y, x] * 0.05 + (1 - t) * 0.12)
            if abs(u + 0.36) < 0.03 or abs(u - 0.42) < 0.03:
                c = mix(c, BRASS[3], 0.55)
            px(im, x, y, c)
    # The cap
    for y in range(2, 9):
        rect(im, 48 - y, y, 48 + y, y, shade(BLACK, 0.8 - y * 0.03))
    for y0 in (40, 84, 176, 196):
        t = (y0 - 8) / 206
        half = 7 + 25 * t ** 0.8
        rect(im, int(48 - half) - 2, y0, int(48 + half) + 2, y0 + 4, H("#242538"))
        line(im, int(48 - half) - 2, y0, int(48 + half) + 2, y0, BRASS[3])
        line(im, int(48 - half) - 2, y0 + 4, int(48 + half) + 2, y0 + 4, H("#07070c"))
    im = outline(im)
    # Four circles round a fifth, and the fifth has a ring through it
    def circ(cx, cy, r, c):
        for a in range(0, 360, 5):
            px(im, int(round(cx + math.cos(math.radians(a)) * r)), int(round(cy + math.sin(math.radians(a)) * r)), c)
    lit = mix(GLOW[0], GLOW[3], g)
    cx, cy = 49, 130
    for dx, dy in ((0, -14), (0, 14), (-13, 0), (13, 0)):
        circ(cx + dx, cy + dy, 5, mix(lit, INK, 0.25))
        line(im, cx + dx // 3, cy + dy // 3, cx + int(dx * 0.6), cy + int(dy * 0.6), mix(lit, INK, 0.4))
    circ(cx, cy, 5, lit)
    circ(cx, cy, 4, lit)
    ball(im, cx, cy, 2, 2, [lit, GLOW[3]], 0.3, 1)
    # Light runs down the joints, always down
    for k in range(3):
        y = 20 + ((f * 16 + k * 64) % 190)
        for j in range(12):
            t = (y + j - 8) / 206
            half = 7 + 25 * max(0, t) ** 0.8
            if y + j < 212:
                px(im, int(48 - half * 0.36), y + j, lit[:3] + (int(230 * j / 12),))
                px(im, int(48 + half * 0.42), y + j, lit[:3] + (int(230 * j / 12),))
    # Its foot is in cloud
    for y in range(204, 224):
        for x in range(8, 88):
            h = 212 + 4 * math.sin(x / 6.0) + 3 * math.sin(x / 2.7 + 1)
            if y > h and abs(x - 48) < 40 - (y - 204) * 0.3:
                px(im, x, y, shade(DEEP, 0.55 + 0.3 * math.sin(x / 5)) [:3] + (210,))
    return im


def chapel_balloon(f):
    im = new(192, 224)
    bob = f
    cx, cy, rx, ry = 96, 84 + bob, 88, 78

    def skin(u, v, t):
        z = math.sqrt(max(0.0, 1 - v * v))
        g = math.asin(max(-1, min(1, u / max(0.05, z)))) / (math.pi / 2)
        k = (g + 1) * 6 + 0.5
        n = int(k)
        c = shade(CREAM if n % 2 else BLUE, t * 0.97)
        if k % 1 < 0.05:
            c = mix(c, INK, 0.35)
        # Painted windows of the sky: gold suns on the blue gores, a band of anchors
        if n % 2 == 0 and abs(v + 0.22) < 0.2:
            gu = (k % 1 - 0.5) * 2
            d = math.hypot(gu * 0.9, (v + 0.22) * 6)
            if d < 0.55:
                c = shade(BRASS, 0.45 + t * 0.55)
            elif d < 0.9 and int((math.atan2((v + 0.22) * 6, gu) + math.pi) * 8 / math.pi) % 2:
                c = shade(BRASS, 0.3 + t * 0.5)
        if abs(v - 0.3) < 0.05:
            c = shade(BRASS, t * 0.9)
        if abs(v - 0.62) < 0.03:
            c = shade(RED, t * 0.9)
        return c
    ball(im, cx, cy, rx, ry, None, 0.05, 1.05, skin)
    for y in range(int(cy + ry) - 5, int(cy + ry) + 12):
        w = 20 - (y - (cy + ry)) * 0.5
        rect(im, int(cx - w), y, int(cx + w), y, shade(BLUE, 0.45 if y % 3 else 0.25))
    im = outline(im)
    for s in (-1, -0.75, -0.5, -0.25, 0.25, 0.5, 0.75, 1):
        x0 = cx + s * rx * 0.9
        y0 = cy + ry * math.sqrt(max(0, 1 - (s * 0.9) ** 2)) - 1
        x1 = cx + s * 80
        line(im, int(x0), int(y0), int(x1), 222, WOOD[1])
        line(im, int(x0) + 1, int(y0), int(x1) + 1, 222, H("#d8bb8a"))
    return im


# ================= the airship =================
SHIP_W, SHIP_H = 38, 19


def airship():
    """Her envelope, come down round her: a hull of doped canvas over ribs, split along the back"""
    W, HH = SHIP_W * S, SHIP_H * S
    im = new(W, HH)
    a = np.zeros((HH, W, 4), dtype=np.uint8)
    n1 = torus(1024, 700, 1.5, hi=120)
    cx, cy = W / 2, HH / 2
    ys, xs = np.mgrid[0:HH, 0:W]
    u = (xs - cx) / (W / 2)
    # A blunt nose to the west, and a long taper aft
    prof = np.where(u < 0, (1 - np.abs(u) ** 3.2), (1 - np.abs(u) ** 2.1)) * (HH / 2 - 6)
    prof = np.maximum(prof, 0) + n1[(xs // 3) % 1024, 5] * 3
    v = (ys - cy) / np.maximum(prof, 1)
    inside = np.abs(v) < 1
    z = np.sqrt(np.clip(1 - v * v, 0, 1))
    t = 0.12 + 0.62 * np.clip(-v * 0.55 + z * 0.6, 0, 1)
    slack = n1[ys % 1024, xs % 1024]
    t = t + (slack - np.roll(slack, 3, 0)) * 0.35 + (slack > 1.2) * -0.05
    rib = xs % 96
    t = np.where((rib < 3), t + 0.16, np.where(rib < 6, t - 0.14, t))
    # Longerons
    for k in (-0.75, -0.45, 0.45, 0.75):
        d = np.abs(v - k) * prof
        t = np.where(d < 1.5, t + 0.1, np.where((v - k > 0) & (d < 4), t - 0.1, t))
    red = (np.abs(v + 0.6) < 0.09) | (np.abs(v - 0.6) < 0.09)
    pc, pr = np.array(CREAM, float), np.array(RED, float)
    def ramp(p, t):
        q = np.clip(t, 0, 0.999) * (len(p) - 1)
        q = np.round(q * 2.5) / 2.5
        i = np.clip(q.astype(int), 0, len(p) - 2)
        f = (q - i)[..., None]
        return p[i] * (1 - f) + p[i + 1] * f
    col = np.where(red[..., None], ramp(pr, t), ramp(pc, t))
    a[..., :3] = np.clip(col[..., :3], 0, 255)
    a[..., 3] = np.where(inside, 255, 0)
    im = Image.fromarray(a, "RGBA")
    return outline(im)


# Where she can be split, in tiles from her bottom left corner: x, y, across, up. planet_vane_sites.ts has the same list
TEARS = [(8, 14, 4, 3), (20, 14, 6, 3), (21, 2, 5, 3), (27, 3, 3, 2), (2, 8, 3, 3)]


def torn(im, tear, seed):
    """The piece of her with a hole in it: ragged canvas round bare ribs"""
    x, y, w, h = tear
    c = im.crop((x * S, (SHIP_H - y - h) * S, (x + w) * S, (SHIP_H - y) * S))
    n = torus(256, 800 + seed, 1.2, 2, 40)
    a = np.array(c)
    ys, xs = np.mgrid[0:h * S, 0:w * S]
    d = (np.abs((xs + 0.5) / (w * S) * 2 - 1) ** 2.4 + np.abs((ys + 0.5) / (h * S) * 2 - 1) ** 2.4) + n[: h * S, : w * S] * 0.13
    gone, edge = d < 0.72, (d >= 0.72) & (d < 0.8)
    a[edge, :3] = (a[edge, :3] * 0.55).astype(np.uint8)
    a[gone] = 0
    rib = gone & (((xs + x * S) % 24 < 3) | ((ys + y * S) % 40 < 3))
    a[rib] = WOOD[2]
    a[gone & (((xs + x * S) % 24 == 0) | ((ys + y * S) % 40 == 0))] = WOOD[4]
    a[gone & (((xs + x * S) % 24 == 2) & ~((ys + y * S) % 40 < 3))] = WOOD[0]
    return Image.fromarray(a, "RGBA")


def fin():
    """A tail fin, red, with the company's M on it"""
    im = new(96, 128)
    d = ImageDraw.Draw(im)
    d.polygon([(10, 118), (30, 20), (84, 8), (88, 96), (60, 122)], fill=RED[2])
    d.line([(10, 118), (30, 20), (84, 8)], fill=RED[4], width=3)
    d.line([(88, 96), (60, 122), (10, 118)], fill=RED[0], width=3)
    for x in (36, 52, 68):
        d.line([(x, 20), (x - 8, 116)], fill=RED[1], width=2)
    d.line([(40, 82), (46, 50), (54, 70), (64, 46), (66, 78)], fill=CREAM[4], width=5)
    return outline(im)


# ================= life =================
def ray(d, f, dead=False):
    """A sky ray, sixty-four pixels: a kite of thin muscle with lanterns down its back"""
    im = new(64, 64)
    pal = P("#2e3f66", "#4a6a94", "#7aa0bc", "#b4d2d8", "#eaf6ee")
    if dead:
        pal = [mix(c, H("#5a5660"), 0.55) for c in pal]
    flap = [0, 5, 0, -4][f]
    lay = Image.new("RGBA", (64 * K, 64 * K), (0, 0, 0, 0))
    q = ImageDraw.Draw(lay)

    def poly(p, c):
        q.polygon([(x * K, y * K) for x, y in p], fill=c)
    # Drawn heading north, then turned
    span = 27 - abs(flap) * 0.8
    poly([(32, 10), (32 - 8, 18), (32 - span, 30 + flap), (32 - 14, 34), (32 - 5, 46), (32, 48), (32 + 5, 46), (32 + 14, 34), (32 + span, 30 + flap), (32 + 8, 18)], pal[1])
    poly([(32, 12), (32 - 7, 19), (32 - span + 5, 29 + flap), (32 - 12, 31), (32 - 4, 43), (32, 45), (32 + 3, 40), (32 + 8, 28), (32 + 10, 22)], pal[2])
    poly([(32, 14), (28, 20), (27, 32), (32, 42), (35, 32), (35, 20)], pal[3])
    q.line([(32 * K, 46 * K), (32 * K, 62 * K)], fill=pal[1], width=2 * K)
    for y in (20, 26, 32, 38):
        q.ellipse([(31 - 0.6) * K, y * K, (33 + 0.6) * K, (y + 2.6) * K], fill=H("#ffe28a") if not dead else pal[1])
    for s in (-1, 1):
        q.ellipse([(32 + s * 5 - 1.2) * K, 16 * K, (32 + s * 5 + 1.2) * K, 18.4 * K], fill=INK)
    lay = lay.rotate({"n": 0, "s": 180, "e": -90, "w": 90}[d], resample=Image.BICUBIC).resize((64, 64), Image.LANCZOS)
    im.alpha_composite(lay)
    return outline(im, t=110)


def drifter(f, dead=False):
    """A lantern drifter: a bell of gas with a light in it"""
    im = new()
    pal = P("#6a3a7a", "#b060a0", "#e890b0", "#ffd0c0", "#fff4e0")
    if dead:
        for x in range(5, 27):
            for y in range(22, 27):
                if abs(x - 16) < 11 - (26 - y):
                    px(im, x, y, shade(pal, 0.15 + (26 - y) * 0.06))
        for x in (8, 13, 19, 24):
            line(im, x, 26, x + 3, 29, pal[0])
        return outline(im)
    sq = [0, 1, 2, 1][f]
    r = rnd(1)
    for i, x in enumerate((9, 12, 15, 18, 21, 23)):
        for j in range(14 - (i % 2) * 3):
            px(im, int(x + math.sin(j / 2.2 + f * 1.57 + i) * 1.5), 16 + j, pal[1 if j < 6 else 0][:3] + (230 - j * 10,))
    ball(im, 16, 11, 11 - sq * 0.6, 8 + sq * 0.6, pal, 0.15, 1)
    ball(im, 16, 12, 4, 3.6, P("#ffd860", "#fffbe0"), 0.4, 1)
    rect(im, 6 + sq, 16, 26 - sq, 17, pal[1])
    for x in range(7 + sq, 26 - sq, 3):
        px(im, x, 18, pal[3])
    return outline(im)


def hookwing(d, f, dead=False):
    """A hookwing: mostly mouth, on two pairs of stiff wings"""
    im = new()
    pal = P("#2a1a24", "#5a2a34", "#8f3f3c", "#c46a48", "#ecb070")
    up = f % 2
    if dead:
        ball(im, 16, 23, 9, 4, pal, 0.1, 0.7)
        line(im, 5, 22, 1, 28, pal[2])
        line(im, 27, 22, 31, 27, pal[2])
        return outline(im)
    if d in "ns":
        for s in (-1, 1):
            for k, (l, y) in enumerate(((14, 11), (10, 17))):
                y1 = y + (-6 if up else 5) + k
                for w in range(4):
                    line(im, 16 + s * 4, y + w, 16 + s * l, y1 + w // 2, pal[1 + (w == 0) * 2])
                px(im, 16 + s * l, y1 + 2, CREAM[4])
        ball(im, 16, 15, 5.4, 9, pal, 0.15, 1)
        if d == "s":
            rect(im, 12, 18, 19, 22, H("#1a0c14"))
            for x in range(12, 20, 2):
                px(im, x, 18, CREAM[4])
                px(im, x + 1, 22, CREAM[4])
            px(im, 13, 13, H("#ffe060"))
            px(im, 18, 13, H("#ffe060"))
        else:
            for y in range(9, 24, 3):
                line(im, 14, y, 17, y, pal[4])
        line(im, 16, 24, 16, 29, pal[1])
    else:
        ball(im, 16, 16, 10, 5, pal, 0.15, 1)
        for w in range(6):
            line(im, 13 + w, 13, 9 + w, 3 if up else 27, pal[1 + (w == 0) * 2])
            line(im, 19 + w // 2, 13, 18 + w // 2, 6 if up else 24, pal[1])
        rect(im, 20, 16, 26, 19, H("#1a0c14"))
        for x in range(20, 27, 2):
            px(im, x, 16, CREAM[4])
            px(im, x + 1, 19, CREAM[4])
        px(im, 21, 13, H("#ffe060"))
        line(im, 6, 16, 1, 13, pal[1])
        if d == "w":
            im = im.transpose(Image.FLIP_LEFT_RIGHT)
    return outline(im)


def auditor(d, dead=False):
    """An auditor: a brass clerk on one wheel, with a lamp for a face"""
    im = new()
    if dead:
        ball(im, 11, 24, 7, 5, BRASS, 0.1, 0.8)
        ball(im, 24, 25, 4, 4, STEEL, 0.1, 0.7)
        rect(im, 15, 21, 22, 27, BLUE[1])
        line(im, 17, 27, 27, 29, STEEL[3])
        return outline(im)
    ball(im, 16, 27, 4, 4, STEEL, 0.1, 0.8)
    px(im, 16, 27, BRASS[4])
    rect(im, 10, 13, 21, 24, BLUE[1])
    line(im, 10, 13, 10, 24, BLUE[3])
    line(im, 21, 13, 21, 24, BLUE[0])
    ball(im, 16, 8, 6, 5.6, BRASS, 0.15, 1)
    rect(im, 11, 2, 20, 4, H("#1f5a3c"))
    line(im, 9, 5, 22, 5, H("#2f8a5a"))
    if d == "s":
        ball(im, 16, 9, 3, 2.6, P("#ff8a3a", "#ffe8b0"), 0.3, 1)
        rect(im, 14, 14, 17, 22, CREAM[4])
        rect(im, 15, 15, 16, 18, RED[2])
    elif d in "ew":
        ball(im, 20 if d == "e" else 12, 9, 2, 2.4, P("#ff8a3a", "#ffe8b0"), 0.3, 1)
    a = {"s": (6, 25), "n": (6, 25), "e": (19, 25), "w": (6, 13)}[d]
    for x in a:
        rect(im, x, 14, x + 1, 21, BRASS[2])
        rect(im, x - 1, 21, x + 2, 23, BRASS[3])
    x = a[1]
    rect(im, x - 1, 17, x + 5, 25, CREAM[4])
    for y in (19, 21, 23):
        line(im, x, y, x + 4, y, INK)
    return outline(im)


# ================= sheets =================
def write(name, w, h, states):
    n = sum(len(f) for _, _, f, _ in states)
    cols = max(1, min(n, 2048 // w if w <= 64 else max(4, 1024 // w)))
    rows = (n + cols - 1) // cols
    sh = Image.new("RGBA", (cols * w, rows * h), (0, 0, 0, 0))
    meta = {"width": w, "height": h, "columns": cols, "states": {}}
    i = 0
    for state, dirs, frames, delay in states:
        e = {"offset": i, "dirs": dirs, "frames": len(frames) // dirs}
        if delay:
            e["delay"] = [float(delay)] * (len(frames) // dirs)
        meta["states"][state] = e
        for f in frames:
            assert f.size == (w, h), (state, f.size)
            sh.paste(f, ((i % cols) * w, (i // cols) * h))
            i += 1
    os.makedirs(OUT, exist_ok=True)
    sh.save(os.path.join(OUT, name + ".png"), optimize=True)
    json.dump(meta, open(os.path.join(OUT, name + ".json"), "w"))
    print("wrote", name, len(meta["states"]), "states", sh.size)


def dirs(fn, frames=1, *a):
    """Frames of a thing that faces four ways, as the game wants them: each frame south, north, east, west"""
    return [fn(d, f, *a) for f in range(frames) for d in "snew"]


def sheet_sky():
    write("vane_sky", 32, 32, cut8("sky", sky(GOLD, 11, 1.8, 0.62, 0.13, 0.17), 5) + cut8("deep", sky(DEEP, 31, 1.8, 0.4, 0.14, 0.16), 6) + cut8("storm", [storm()]))


def sheet_vane():
    st = []
    one = lambda n, im: st.append((n, 1, [im], None))
    for v in range(4):
        one(f"plate{v}", deck_plate(v))
        one(f"marble{v}", marble(v))
    for v in range(2):
        one(f"grate{v}", deck_grate(v))
        one(f"frost{v}", frost_deck(v))
    for v in range(3):
        one(f"pad{v}", deck_pad(v))
        one(f"planks{v}", planks(v))
    one("coaming", coaming()), one("net", netting()), one("blank", new())
    for v in range(5):
        one(f"skirt{v}", skirt(v))
    for d in "nsew":
        one(f"rim_{d}", rim(d))
        for v in range(4):
            one(f"lip_{d}{v}", lip(d, v))
            one(f"stormlip_{d}{v}", stormlip(d, v))
    for d in ("ne", "nw", "se", "sw"):
        one(f"lipc_{d}", corner_cloud(d, GOLD, 0.5, 0.9, 0))
        one(f"stormlipc_{d}", corner_cloud(d, STORM, 0.42, 1.35, 2))
    for v in range(4):
        one(f"hailrock{v}", hailrock(v))
    one("cowl", cowl()), one("bollard", bollard()), one("pipestack", pipestack()), one("hatch", hatch())
    for v in range(3):
        one(f"pallet{v}", pallet(v))
    for kind in ("rail", "rope"):
        st.append((kind, 4, [rail(d, kind) for d in "snew"], None))
        st.append((kind + "_broken", 4, [rail(d, kind, True) for d in "snew"], None))
    for kind in ("plank", "steel"):
        for way in ("ns", "ew", "nsew"):
            one(f"{kind}_{way}", bridge(kind, way))
    one("chain_ew", chain("ew"))
    one("chain_ns", chain("ns"))
    st.extend(halves("lamp", [lamp(True)]))
    st.extend(halves("lamp_dead", [lamp(False)]))
    one("bottles", bottles(0)), one("bottles_spent", bottles(1)), one("manifold", manifold()), one("gauge", gauge())
    one("cable_drum", cable_drum()), one("trolley", trolley(0)), one("trolley_wash", trolley(1)), one("bench", bench())
    for v in range(3):
        one(f"hammock{v}", hammock(v)), one(f"washing{v}", washing(v)), one(f"tray{v}", tray(v)), one(f"lichen{v}", lichen(v)), one(f"rubbish{v}", rubbish(v))
        st.extend(halves(f"kiosk{v}", [kiosk(v)]))
        st.extend(halves(f"hoarding{v}", [hoarding(v)]))
    one("bunting", bunting()), one("chart_table", chart_table()), one("altar", altar()), one("link", link())
    one("desk", desk(0)), one("desk_files", desk(1)), one("pay_packets", pay_packets()), one("hook", crane_hook()), one("hailstone", hailstone())
    st.extend(halves("anemometer", [anemometer(f) for f in range(4)], 2))
    st.extend(halves("barometer", [barometer()]))
    st.extend(halves("bell", [bell()]))
    for k in ("warn", "town", "keep", "pay"):
        st.extend(halves(f"sign_{k}", [signboard(k)]))
    write("vane", 32, 32, st)


def sheet_tall():
    write("vane_tall", 64, 160, [("flare", 1, [flare(f) for f in range(6)], 1.5), ("still0", 1, [still(0)], None), ("still1", 1, [still(1)], None), ("mast", 1, [mast(0), mast(1)], 9)])


def sheet_big():
    st = [(f"balloon{v}", 1, [balloon(v, f) for f in range(4)], 7) for v in range(4)]
    st += [("sphere", 1, [sphere()], None), ("winch", 1, [winch(0)], None), ("gallows", 1, [gallows()], None), ("telescope", 1, [telescope()], None), ("fin", 1, [fin()], None)]
    write("vane_big", 96, 128, st)
    write("vane_chain", 96, 96, [("chain_ne", 1, [chain("ne")], None), ("chain_nw", 1, [chain("nw")], None)])


def sheet_spire():
    write("vane_spire", 96, 224, [("spire", 1, [spire(f) for f in range(4)], 5)])
    write("vane_chapel", 192, 224, [("chapel", 1, [chapel_balloon(f) for f in (0, 1, 2, 1)], 8)])


def sheet_ship():
    im = airship()
    st = []
    for y in range(SHIP_H):
        for x in range(SHIP_W):
            c = im.crop((x * S, y * S, x * S + S, y * S + S))
            if np.array(c)[..., 3].any():
                st.append((f"env_{x}_{SHIP_H - 1 - y}", 1, [c], None))
    for k, (x, y, w, h) in enumerate(TEARS):
        c = torn(im, TEARS[k], k)
        for j in range(h):
            for i in range(w):
                st.append((f"torn_{x + i}_{y + h - 1 - j}", 1, [c.crop((i * S, j * S, i * S + S, j * S + S))], None))
    write("vane_ship", 32, 32, st)


def sheet_mob():
    write("vane_mob", 32, 32, [
        ("drifter", 1, [drifter(f) for f in range(4)], 4), ("drifter_dead", 1, [drifter(0, True)], None),
        ("hookwing", 4, dirs(hookwing, 2), 1.5), ("hookwing_dead", 1, [hookwing("s", 0, True)], None),
        ("auditor", 4, [auditor(d) for d in "snew"], None), ("auditor_dead", 1, [auditor("s", True)], None),
    ])
    write("vane_beast", 64, 64, [("ray", 4, dirs(ray, 4), 4), ("ray_dead", 1, [ray("n", 0, True)], None)])


def sheet_cloud():
    st = [(f"bank{i}", 1, [cloudbank(900 + i, GOLD, 0.52, 60 + 6 * i)], None) for i in range(4)]
    st += [(f"trough{i}", 1, [cloudbank(920 + i, GOLD, 0.2, 56 + 8 * i)], None) for i in range(2)]
    st += [(f"murk{i}", 1, [cloudbank(940 + i, DEEP, 0.38, 58 + 8 * i)], None) for i in range(2)]
    write("vane_cloud", CW, CH, st)
    im = emblem()
    write("vane_paint", 32, 32, [(f"mark_{x}_{EMB - 1 - y}", 1, [im.crop((x * S, y * S, x * S + S, y * S + S))], None) for y in range(EMB) for x in range(EMB)])


SHEETS = {"cloud": sheet_cloud, "sky": sheet_sky, "vane": sheet_vane, "tall": sheet_tall, "big": sheet_big, "spire": sheet_spire, "ship": sheet_ship, "mob": sheet_mob}

if __name__ == "__main__":
    for k in sys.argv[1:] or SHEETS:
        SHEETS[k]()
