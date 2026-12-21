#!/usr/bin/env python3
"""Draws the sprites of Gloam (docs/2026-12-21-frontier.md) into client/public/assets/icons/vm/space/gloam*.png.

Everything here is drawn by this script from noise, curves and shaded shapes; nothing is copied from anywhere.

  gloam_ground   the land, 32 by 32. Every ground is one picture four tiles square that repeats, cut into tiles, so
                 that it runs on from tile to tile; and glow moss, mycelium, the lamp way and water each have, over the
                 loam, the fourteen ways the corners of a tile can be one or the other. The Table, a cap eleven tiles
                 across, is one picture cut up too
  gloam_orrery   the floor of the Builders' orrery, twenty-one tiles square, cut up the same way
  gloam_rock, gloam_ledge, gloam_stem, gloam_stone
                 rock, ledges, living trunk and the Builders' black stone, in the corner pieces walls join up by
  gloam          what stands about, 32 by 32: growth, lamps, relics, the globes of the orrery
  gloam_big      the great caps, 96 by 128, and other things too big for a tile
  gloam_mob      what lives there, 32 by 32; gloam_beast is 64 by 64

Run it from anywhere: python3 tools/scripts/art/make_space_gloam_icons.py [sheet ...]
"""
import json
import math
import os
import random
import sys

import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..")
OUT = os.path.join(ROOT, "client", "public", "assets", "icons", "vm", "space")
S = 32
SS = 4  # shapes are drawn this much larger and brought down


def H(s, a=255):
    s = s.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), a)


def ramp(*cols):
    return np.array([H(c)[:3] for c in cols], dtype=float)


# ---- palettes, dark to light ----
LOAM = ramp("#1b1c28", "#252737", "#303347", "#3c4056", "#4a5068")
MOSS = ramp("#14403f", "#1d5f58", "#2a8272", "#45b08e", "#86e6b8", "#d2ffe0")
MYC = ramp("#3a3050", "#5c4a7c", "#8a74b0", "#bcaadc", "#ece2ff")
POOL = ramp("#062a3c", "#0a4a62", "#11768c", "#27b0ba", "#7cf0e6")
BONE = ramp("#4a4440", "#6a6058", "#8c8072", "#b0a48e", "#d4cab0")
ROCKP = ramp("#0f1018", "#191b28", "#262a3c", "#363c54", "#4c546e", "#69748e")
STEM = ramp("#33283a", "#574560", "#857088", "#b5a0a8", "#dccdc4", "#f6ecdc")
STONE = ramp("#08090e", "#11131b", "#1c202c", "#2a3040", "#3e4658", "#5a6478")
TEAL = ramp("#0b3440", "#126070", "#1c94a0", "#3fd0c8", "#a0fff0", "#f0fffa")
VIOLET = ramp("#2c1650", "#4c2a86", "#7a48c0", "#ac7cf0", "#dcc0ff", "#faf0ff")
AMBER = ramp("#4a2408", "#8a4a10", "#cc7e1c", "#ffb63c", "#ffe08a", "#fff8dc")
ROSE = ramp("#4a0e2a", "#861c44", "#c83a5e", "#ff7082", "#ffb4b0", "#fff0ea")
RUST = ramp("#2e1a14", "#54301f", "#7e4a2c", "#a86a40")
STEEL = ramp("#20242e", "#363c4a", "#565e70", "#80899c", "#b4bccc", "#e6ebf4")
BRONZE = ramp("#2e2010", "#5a3e18", "#8c6426", "#c09038", "#ecc466", "#fff0b8")
WOOD = ramp("#2a1e1c", "#46322a", "#684a3a", "#8c6a50", "#b08c6a")
CLOTH = ramp("#2a2438", "#483c58", "#6c5c7c", "#988aa4")
INK = (10, 10, 18, 255)


# ================= noise and shading on arrays =================
def tile_noise(n, cell, seed):
    """Smooth noise on an n by n square that repeats, between 0 and 1"""
    k = max(1, n // cell)
    r = np.random.default_rng(seed).random((k, k))
    c = np.arange(n) * k / n
    i = c.astype(int)
    f = c - i
    f = f * f * (3 - 2 * f)
    a = r[i][:, i % k]
    b = r[i][:, (i + 1) % k]
    d = r[(i + 1) % k][:, i % k]
    e = r[(i + 1) % k][:, (i + 1) % k]
    top = a + (b - a) * f[None, :]
    bot = d + (e - d) * f[None, :]
    return top + (bot - top) * f[:, None]


def fbmt(n, cell, seed, octaves=3):
    out = np.zeros((n, n))
    amp = tot = 0.0
    a = 1.0
    for o in range(octaves):
        out += a * tile_noise(n, max(2, cell >> o), seed + o * 17)
        tot += a
        a *= 0.55
    return out / tot


BAYER = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]) / 16.0 - 0.47


def shade(pal, t, dither=0.6):
    """Colours along a palette for an array of lightness from 0 to 1, stepped and dithered as pixel art is"""
    h, w = t.shape
    b = np.tile(BAYER, (h // 4 + 1, w // 4 + 1))[:h, :w]
    i = np.clip(np.round(np.clip(t, 0, 1) * (len(pal) - 1) + b * dither), 0, len(pal) - 1).astype(int)
    return pal[i]


def to_img(rgb, a=None):
    h, w = rgb.shape[:2]
    out = np.zeros((h, w, 4), dtype=np.uint8)
    out[..., :3] = np.clip(rgb, 0, 255)
    out[..., 3] = 255 if a is None else np.clip(a, 0, 255)
    return Image.fromarray(out, "RGBA")


def new(w=S, h=S):
    return Image.new("RGBA", (w, h), (0, 0, 0, 0))


def over(im, other, x=0, y=0):
    t = new(im.width, im.height)
    t.paste(other, (x, y))
    im.alpha_composite(t)
    return im


def pc(pal, t):
    """One colour of a palette"""
    t = max(0.0, min(1.0, t)) * (len(pal) - 1)
    i = min(int(t), len(pal) - 2)
    c = pal[i] + (pal[i + 1] - pal[i]) * (t - i)
    return (int(c[0]), int(c[1]), int(c[2]), 255)


def px(im, x, y, c):
    x, y = int(round(x)), int(round(y))
    if 0 <= x < im.width and 0 <= y < im.height:
        if len(c) == 4 and c[3] < 255:
            t = new(1, 1)
            t.putpixel((0, 0), im.getpixel((x, y)))
            u = new(1, 1)
            u.putpixel((0, 0), c)
            t.alpha_composite(u)
            im.putpixel((x, y), t.getpixel((0, 0)))
        else:
            im.putpixel((x, y), c)


def rect(im, x0, y0, x1, y1, c):
    for y in range(int(y0), int(y1) + 1):
        for x in range(int(x0), int(x1) + 1):
            px(im, x, y, c)


def line(im, x0, y0, x1, y1, c, w=1):
    n = int(max(abs(x1 - x0), abs(y1 - y0), 1))
    for i in range(n + 1):
        for k in range(w):
            px(im, x0 + (x1 - x0) * i / n + k, y0 + (y1 - y0) * i / n, c)


def outline(im, c=INK):
    a = np.array(im)
    s = a[..., 3] > 180
    g = np.zeros_like(s)
    g[1:] |= s[:-1]
    g[:-1] |= s[1:]
    g[:, 1:] |= s[:, :-1]
    g[:, :-1] |= s[:, 1:]
    g &= a[..., 3] < 120
    a[g] = c
    return Image.fromarray(a, "RGBA")


def halo(im, colour, r=3, strength=90, only=None):
    """A soft glow outside whatever is drawn, or outside what `only` (another picture) covers"""
    src = np.array(only if only is not None else im)[..., 3] > 128
    d = np.full(src.shape, 99.0)
    ys, xs = np.nonzero(src)
    if not len(ys):
        return im
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            k = math.hypot(dx, dy)
            if k > r + 0.3:
                continue
            m = np.zeros_like(src)
            m[max(0, dy):src.shape[0] + min(0, dy), max(0, dx):src.shape[1] + min(0, dx)] = src[max(0, -dy):src.shape[0] - max(0, dy), max(0, -dx):src.shape[1] - max(0, dx)]
            d[m] = np.minimum(d[m], k)
    al = np.clip(1 - d / (r + 1), 0, 1) ** 1.4 * strength
    glow = np.zeros(src.shape + (4,), dtype=np.uint8)
    glow[..., :3] = colour[:3]
    glow[..., 3] = al.astype(np.uint8)
    base = Image.fromarray(glow, "RGBA")
    base.alpha_composite(im)
    return base


def shadow(im, cx, cy, rx, ry, a=110):
    t = np.array(new(im.width, im.height))
    yy, xx = np.mgrid[0:im.height, 0:im.width]
    d = ((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2
    t[..., 3] = np.where(d < 1, a * (1 - d * 0.5), 0).astype(np.uint8)
    t[..., 2] = 12
    b = Image.fromarray(t, "RGBA")
    b.alpha_composite(im)
    return b


def write(name, size, states, cols=16):
    """states: (name, dirs, [frames in order], delay or None)"""
    w, h = size if isinstance(size, tuple) else (size, size)
    total = sum(len(f) for _, _, f, _ in states)
    cols = min(total, cols)
    rows = (total + cols - 1) // cols
    sheet = Image.new("RGBA", (cols * w, rows * h), (0, 0, 0, 0))
    meta = {"width": w, "height": h, "columns": cols, "states": {}}
    i = 0
    for state, dirs, frames, delay in states:
        entry = {"offset": i, "dirs": dirs, "frames": len(frames) // dirs}
        if delay:
            entry["delay"] = [float(delay)] * (len(frames) // dirs)
        assert state not in meta["states"], state
        meta["states"][state] = entry
        for f in frames:
            sheet.paste(f, ((i % cols) * w, (i // cols) * h))
            i += 1
    os.makedirs(OUT, exist_ok=True)
    sheet.save(os.path.join(OUT, name + ".png"))
    json.dump(meta, open(os.path.join(OUT, name + ".json"), "w"), indent=1)
    print("wrote", name, len(meta["states"]), "states", sheet.size)


# ================= the land =================
N = 128  # four tiles


def loam_tex(pal=LOAM, seed=1, dark=0.0):
    t = fbmt(N, 32, seed, 4) * 0.75 + np.random.default_rng(seed).random((N, N)) * 0.22 - 0.05 - dark
    rgb = shade(pal, t, 0.5)
    rnd = random.Random(seed)
    # pebbles, crumbs, and threads of mycelium just under the skin of it
    for _ in range(90):
        x, y = rnd.randrange(N), rnd.randrange(N)
        c = pal[rnd.choice([3, 4])]
        rgb[y, x] = c
        rgb[y, (x + 1) % N] = pal[2]
        rgb[(y + 1) % N, x] = pal[0]
    for _ in range(9):
        x, y = rnd.random() * N, rnd.random() * N
        a = rnd.random() * 6.3
        for _ in range(rnd.randint(14, 40)):
            a += rnd.uniform(-0.45, 0.45)
            x += math.cos(a)
            y += math.sin(a)
            i, j = int(y) % N, int(x) % N
            rgb[i, j] = rgb[i, j] * 0.55 + np.array([96, 92, 132]) * 0.45
    return rgb


def moss_tex(seed=5):
    t = fbmt(N, 16, seed, 4) * 0.95 + np.random.default_rng(seed).random((N, N)) * 0.2 - 0.16
    rgb = shade(MOSS[:5], t, 0.7)
    rnd = random.Random(seed)
    # tufts: a light tip over a dark foot
    for _ in range(330):
        x, y = rnd.randrange(N), rnd.randrange(N)
        k = rnd.random()
        rgb[y, x] = MOSS[4] if k < 0.75 else MOSS[5]
        rgb[(y + 1) % N, x] = MOSS[3]
        rgb[(y + 2) % N, x] = MOSS[1]
        rgb[(y + 1) % N, (x + 1) % N] = MOSS[1]
    return rgb


def web_tex(seed=9):
    """Mycelium: a mat of threads that fork and meet"""
    base = loam_tex(seed=seed + 1) * 0.55 + shade(MYC[:3], fbmt(N, 32, seed, 3), 0.6) * 0.45
    lit = np.zeros((N, N))
    rnd = random.Random(seed)
    for k in range(46):
        x, y = rnd.random() * N, rnd.random() * N
        a = rnd.random() * 6.3
        big = k < 12
        for _ in range(rnd.randint(40, 90) if big else rnd.randint(14, 40)):
            a += rnd.uniform(-0.35, 0.35)
            x += math.cos(a)
            y += math.sin(a)
            i, j = int(y) % N, int(x) % N
            lit[i, j] = max(lit[i, j], 1.0 if big else 0.7)
            if big:
                lit[(i + 1) % N, j] = max(lit[(i + 1) % N, j], 0.55)
        # a knot where it ends
        for dx, dy in ((0, 0), (1, 0), (0, 1), (1, 1)):
            lit[(int(y) + dy) % N, (int(x) + dx) % N] = 1.15
    col = shade(MYC, np.clip(lit, 0, 1), 0)
    a = np.clip(lit, 0, 1)[..., None]
    return base * (1 - a) + col * a


def way_tex(seed=13):
    """The lamp way: crushed cap-shell, trodden pale, with flecks of glaze in it"""
    t = fbmt(N, 8, seed, 3) * 0.5 + fbmt(N, 32, seed + 3, 2) * 0.35 + np.random.default_rng(seed).random((N, N)) * 0.25
    rgb = shade(BONE, t - 0.1, 0.6)
    rnd = random.Random(seed)
    for _ in range(150):
        x, y = rnd.randrange(N), rnd.randrange(N)
        w = rnd.randint(2, 4)
        for k in range(w):
            rgb[y, (x + k) % N] = BONE[4]
            rgb[(y + 1) % N, (x + k) % N] = BONE[1]
    for _ in range(40):
        rgb[rnd.randrange(N), rnd.randrange(N)] = TEAL[4]
    return rgb


def water_tex(frame=0, seed=21):
    """A luminous pool: the light is under the water, and moves"""
    yy, xx = np.mgrid[0:N, 0:N] * 2 * math.pi / N
    ph = frame * math.pi / 2
    n = fbmt(N, 32, seed, 3)
    v = np.sin(xx * 3 + n * 9 + ph) * np.sin(yy * 4 + n * 7 - ph)
    w = 1 - np.abs(v) ** 0.45
    t = 0.25 + fbmt(N, 64, seed + 5, 2) * 0.38 + np.clip(w - 0.55, 0, 1) * 1.1
    rgb = shade(POOL, t, 0.4)
    rnd = random.Random(seed)
    for k in range(60):
        x, y = rnd.randrange(N), rnd.randrange(N)
        if (k + frame) % 4 < 2:
            rgb[y, x] = TEAL[5] if k % 3 else VIOLET[4]
    return rgb


def flag_tex(seed=31):
    """The Builders' paving: black stone cut so close that only the light shows the joints"""
    t = fbmt(N, 64, seed, 4) * 0.34 + 0.12 + np.random.default_rng(seed).random((N, N)) * 0.06
    rgb = shade(STONE, t, 0.4)
    rnd = random.Random(seed)
    for ty in range(4):
        off = 16 if ty % 2 else 0
        for tx in range(4):
            x0, y0 = tx * 32 + off, ty * 32
            v = rnd.uniform(-7, 9)
            for y in range(y0, y0 + 32):
                rgb[y, np.arange(x0, x0 + 32) % N] += v
            rgb[y0, np.arange(x0, x0 + 32) % N] = STONE[0]
            rgb[(y0 + 1) % N, np.arange(x0, x0 + 32) % N] = STONE[3]
            rgb[y0:y0 + 32, x0 % N] = STONE[0]
            rgb[y0 + 1:y0 + 32, (x0 + 1) % N] = STONE[3]
    return rgb


def plank_tex(seed=35):
    """Boards sawn from cap stems: pale, fibrous, a little crooked"""
    rgb = np.zeros((N, N, 3))
    rng = np.random.default_rng(seed)
    grain = fbmt(N, 8, seed, 2)
    rnd = random.Random(seed)
    for b in range(16):
        y0 = b * 8
        tone = rnd.uniform(0.3, 0.58)
        off = rnd.randrange(N)
        g = np.roll(grain, off, axis=1)[y0:y0 + 8] * 0.3 + rng.random((8, N)) * 0.1 + tone - 0.12
        rgb[y0:y0 + 8] = shade(STEM[:5] * np.array([0.86, 0.78, 0.76]), g, 0.4)
        rgb[y0 + 7] = STEM[0] * 0.7
        rgb[y0] = rgb[y0] * 1.1
        j = rnd.randrange(N)
        rgb[y0:y0 + 8, j] = STEM[0] * 0.7
        for q in (-2, 2):
            rgb[y0 + 3, (j + q) % N] = STEEL[1]
    return rgb


def cut_tiles(rgb, prefix, a=None):
    out = []
    n = rgb.shape[1] // S
    m = rgb.shape[0] // S
    for r in range(m):
        for c in range(n):
            t = rgb[r * S:r * S + S, c * S:c * S + S]
            al = None if a is None else a[r * S:r * S + S, c * S:c * S + S]
            out.append((f"{prefix}{c}{r}" if n <= 10 else f"{prefix}{c}_{r}", 1, [to_img(t, al)], None))
    return out


def masks(seed):
    """For each of the ways a tile's corners can be one ground or the other: how far into the second each pixel is,
    above 0 inside it. Bits: 1 northwest, 2 northeast, 4 southwest, 8 southeast"""
    u = (np.arange(S) + 0.5) / S
    u = u * u * (3 - 2 * u)
    wob = [(tile_noise(N, 8, seed) - 0.5) * 0.52 + (tile_noise(N, 4, seed + 1) - 0.5) * 0.25][0]
    out = {}
    for m in range(1, 15):
        nw, ne, sw, se = (1.0 if m & b else 0.0 for b in (1, 2, 4, 8))
        top = nw + (ne - nw) * u
        bot = sw + (se - sw) * u
        v = top[None, :] + (bot - top)[None, :] * u[:, None]
        out[m] = v - 0.5
    return out, wob


def blend(under, top, name, seed, rim=None, depth=None):
    """Every mixed tile of one ground over another, at each of the four by four places its picture has"""
    M, wob = masks(seed)
    edge = np.minimum(np.minimum(np.arange(S), S - 1 - np.arange(S))[None, :], np.minimum(np.arange(S), S - 1 - np.arange(S))[:, None]) / 6.0
    fade = np.clip(edge, 0.25, 1)
    out = []
    for m in range(1, 15):
        for r in range(4):
            for c in range(4):
                sl = (slice(r * S, r * S + S), slice(c * S, c * S + S))
                v = M[m] + wob[sl] * fade * 0.8
                t = np.where((v > 0)[..., None], top[sl], under[sl])
                if depth is not None:
                    # water: the bank falls into it
                    t = np.where(((v > -0.12) & (v <= 0))[..., None], under[sl] * 0.55, t)
                    t = np.where(((v > 0) & (v <= 0.07))[..., None], np.array(depth[:3], dtype=float), t)
                if rim is not None:
                    t = np.where(((v > 0) & (v <= 0.06))[..., None], t * 0.4 + np.array(rim[:3]) * 0.6, t)
                    t = np.where(((v > -0.05) & (v <= 0))[..., None], under[sl] * 0.6, t)
                out.append((f"{name}_{m}_{c}{r}", 1, [to_img(t)], None))
    return out


def table_tex():
    """The Table: a cap that came down, eleven tiles across, seen from above"""
    n = 11 * S
    under = np.tile(loam_tex(), (3, 3, 1))[:n, :n]
    yy, xx = np.mgrid[0:n, 0:n] - (n - 1) / 2
    ang = np.arctan2(yy, xx)
    big = np.zeros((n, n))
    for k, amp in ((3, 5), (5, 4), (8, 2.6), (13, 1.5)):
        big += amp * np.sin(ang * k + k * 1.7)
    r = np.hypot(xx, yy) - big
    R = n / 2 - 14
    t = r / R
    rng = np.random.default_rng(77)
    noise = np.tile(fbmt(N, 16, 78, 3), (3, 3))[:n, :n]
    # the flesh of the cap: domed, so lit from the north-west, with rays running out from the middle
    rays = 0.5 + 0.5 * np.sin(ang * 64 + noise * 7)
    v = 0.5 + 0.2 * (1 - t) - (xx * 0.3 + yy * 0.55) / n * 0.6 + (noise - 0.5) * 0.35 + rays * 0.09 * t
    v -= np.clip(t - 0.86, 0, 1) * 1.8
    pal = ramp("#241c3c", "#3c2c5e", "#5a4486", "#7e64ae", "#a88cd2", "#d2bcf0")
    rgb = shade(pal, v, 0.7)
    # growth rings
    for q in (0.3, 0.52, 0.71):
        ring = np.abs(t - q - (noise - 0.5) * 0.04) < 0.007
        rgb[ring] = rgb[ring] * 0.72
    # the warts of its youth, still glowing
    rnd = random.Random(8)
    for _ in range(46):
        a, d = rnd.random() * 6.283, math.sqrt(rnd.random()) * 0.84 * R
        cx, cy, rr = d * math.cos(a), d * math.sin(a), rnd.uniform(3, 9)
        e = np.hypot((xx - cx), (yy - cy) * 1.15) / rr
        rgb[e < 1.22] = rgb[e < 1.22] * 0.6
        m = e < 1
        vv = 0.85 - e * 0.55 - ((xx - cx) + (yy - cy)) / rr * 0.18
        rgb[m] = shade(TEAL, vv, 0.5)[m]
    # the edge, and its shadow on the ground
    out = np.where((t < 1)[..., None], rgb, under)
    sh = (t >= 1) & (np.hypot(xx - 5, yy - 9) - big < R + 2)
    out[sh] = under[sh] * 0.45
    lip = (t < 1) & (t > 0.972)
    out[lip] = pal[1]
    return out


# ---- the orrery's floor ----
OW = 21


def orrery_tex():
    n = OW * S
    base = np.tile(flag_tex(), (6, 6, 1))[:n, :n].astype(float)
    yy, xx = np.mgrid[0:n, 0:n] - (n - 1) / 2
    r = np.hypot(xx, yy) / S
    ang = np.arctan2(yy, xx)
    out = base.copy()
    disc = r < 10.45
    noise = np.tile(fbmt(N, 32, 88, 3), (6, 6))[:n, :n]
    # the disc is darker than the paving, and stars are let into it
    out[disc] = shade(ramp("#05060d", "#0a0c18", "#121628", "#1c2240"), 0.25 + noise * 0.7, 0.5)[disc]
    rnd = random.Random(5)
    for _ in range(420):
        a, d = rnd.random() * 6.283, math.sqrt(rnd.random()) * 10.2 * S
        x, y = int(n / 2 + d * math.cos(a)), int(n / 2 + d * math.sin(a))
        k = rnd.random()
        out[y, x] = (150, 170, 210) if k < 0.7 else (240, 246, 255)
        if k > 0.93:
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                out[y + dy, x + dx] = (96, 120, 180)
    # nine rings, one to a world, and a tenth cut and never filled
    for k in range(2, 11):
        d = np.abs(r - k) * S
        m = d < 2.6
        light = 0.62 - np.clip((xx + yy) / n, -0.5, 0.5) * 0.5 + (d < 1) * 0.2
        out[(d < 4) & ~m & disc] *= 0.45
        out[m] = shade(BRONZE, light, 0.4)[m]
        # graduations, more of them the further out
        c = 24 + k * 12
        tick = (np.abs(((ang * c / (2 * math.pi)) % 1) - 0.5) < 0.5 / (k * 1.6 + 4) * 1.6) & (d < 6) & (r < k)
        out[tick] = BRONZE[4]
    empty = np.abs(r - 1.32) * S < 1.6
    out[empty] = np.array([58, 66, 92])
    # the rim: four circles round a fifth, over and over
    rim = (r > 10.12) & (r < 10.45)
    out[rim] = shade(BRONZE, 0.42 + 0.3 * np.sin(ang * 120), 0.4)[rim]
    edge = np.abs(r - 10.47) < 0.04
    out[edge] = STONE[0]
    # the four ways lead in from the doors, lit
    for ax, ay in ((np.abs(xx), np.abs(yy)), (np.abs(yy), np.abs(xx))):
        m = (ax < 1.2) & (ay / S > 1.7) & disc
        out[m] = TEAL[3]
        m2 = (ax >= 1.2) & (ax < 3) & (ay / S > 1.7) & disc
        out[m2] = out[m2] * 0.5 + TEAL[1] * 0.5
    return out


# ================= walls that join =================
def corners(draw, w, off):
    """The twenty corner pieces of a wall sheet. `draw(n, s, e, w, ne, nw, se, sw)` draws the whole tile joined on those
    sides; each piece is a quarter of one. `off` is how far the picture stands out past the tile on each side"""
    out = []
    half = w // 2
    boxes = {1: (0, 0, half, half), 2: (half, 0, w, half), 3: (0, half, half, w), 4: (half, half, w, w)}
    for q, v, h in ((1, "n", "w"), (2, "n", "e"), (3, "s", "w"), (4, "s", "e")):
        for st in ("i", v, h, v + h, "f"):
            # a piece says nothing of the sides it isn't on: those are taken as joined
            j = {k: k not in (v, h, v + h) for k in ("n", "s", "e", "w", "ne", "nw", "se", "sw")}
            if st == "f":
                j[v] = j[h] = j[v + h] = True
            elif st != "i":
                for ch in st:
                    j[ch] = True
            im = draw(**j)
            t = new(w, w)
            t.paste(im.crop(boxes[q]), boxes[q][:2])
            out.append((f"{q}-{st}", 1, [t], None))
    return out


def wall_field(j, w, off, r, inset, wob):
    """How deep inside the wall each pixel is, in pixels, for one set of joins"""
    yy, xx = np.mgrid[0:w, 0:w] + 0.5
    big = 1000.0
    x0 = -big if j["w"] else off + inset
    x1 = big if j["e"] else w - off - inset
    y0 = -big if j["n"] else off + inset
    y1 = big if j["s"] else w - off - inset
    dx = np.minimum(xx - x0, x1 - xx)
    dy = np.minimum(yy - y0, y1 - yy)
    # rounded outer corners
    d = np.where((dx < r) & (dy < r), r - np.hypot(np.minimum(dx, r) - r, np.minimum(dy, r) - r), np.minimum(dx, dy))
    # inner corners: a bite out of each corner whose diagonal is open
    for v, h, cx, cy in (("n", "w", off, off), ("n", "e", w - off, off), ("s", "w", off, w - off), ("s", "e", w - off, w - off)):
        if j[v] and j[h] and not j[v + h]:
            d = np.minimum(d, np.hypot(xx - cx, yy - cy) - inset - 1)
    return d + wob


def rock_piece(pal, seed, face=12, crest=None, inset=2, low=False):
    w, off = 40, 4
    wob = np.zeros((w, w))
    big = (np.pad(tile_noise(32, 8, seed), 4, mode="wrap") - 0.5) * 3.2 + (np.pad(tile_noise(32, 4, seed + 1), 4, mode="wrap") - 0.5) * 2
    tex = np.pad(fbmt(32, 16, seed + 2, 3), 4, mode="wrap")
    fine = np.pad(tile_noise(32, 2, seed + 3), 4, mode="wrap")

    def draw(**j):
        d = wall_field(j, w, off, 9, inset, big)
        yy, xx = np.mgrid[0:w, 0:w]
        # the face: rock seen from the south has a cliff under its top
        jj = dict(j)
        d_s = wall_field({**jj, "s": True, "se": True, "sw": True}, w, off, 9, inset, big)
        south = (w - off - inset - yy) if not j["s"] else np.full((w, w), 99)
        cliff = (south < face + big * 0.8) & (d > 0)
        slope = np.clip(d / 7.0, 0, 1)
        gx = np.gradient(np.clip(d, 0, 7), axis=1)
        gy = np.gradient(np.clip(d, 0, 7), axis=0)
        t = 0.34 + tex * 0.34 + (fine - 0.5) * 0.12 + (gx * 0.16 + gy * 0.2) * (slope < 1)
        t = np.where(d > 7, 0.2 + tex * 0.36 + (fine - 0.5) * 0.1, t)
        strata = 0.5 + 0.5 * np.sin(yy * 1.15 + tex * 7)
        fv = 0.5 - (yy - (w - off - face)) / face * 0.38 + strata * 0.13 + (fine - 0.5) * 0.22
        t = np.where(cliff, fv, t)
        lipm = np.abs(south - face - big * 0.8) < 1.0
        rgb = shade(pal, t, 0.5)
        rgb[lipm & (d > 1)] = pal[4]
        if crest is not None:
            glow = (fine > 0.8) & (d > 1) & (d < 9) & ~cliff
            rgb[glow] = crest
        rgb[(d > 0) & (d < 1.2)] = pal[0]
        a = np.where(d > 0, 255, 0)
        im = to_img(rgb, a)
        # a shadow at its foot
        sh = (d <= 0) & (d > -3) & (yy > w / 2)
        arr = np.array(im)
        arr[sh] = (4, 4, 12, 110)
        return Image.fromarray(arr, "RGBA")

    return corners(draw, w, off)


def stem_piece(seed=51):
    """The wall of a hollow trunk: fibre standing on end, bark outside, and a glow in the grain"""
    w = 32
    tex = fbmt(32, 16, seed, 3)
    fib = tile_noise(32, 2, seed + 1)

    def draw(**j):
        d = wall_field(j, w, 0, 8, 0.5, (tex - 0.5) * 1.5)
        yy, xx = np.mgrid[0:w, 0:w]
        south = (w - yy) if not j["s"] else np.full((w, w), 99)
        face = south < 15
        # the cut top: rings; the face: fibres running down it
        ring = 0.5 + 0.5 * np.sin(d * 1.9 + tex * 5)
        t = 0.62 + ring * 0.2 + (tex - 0.5) * 0.25
        col = np.repeat(fib[8:9, :], w, axis=0) * 0.5 + fib * 0.12 + 0.5 * (0.5 + 0.5 * np.sin(xx * 0.95 + tex * 4))
        t = np.where(face, 0.56 - (15 - south) / 15 * 0.34 + (col - 0.5) * 0.4, t)
        rgb = shade(STEM, t, 0.5)
        rgb[(d < 2.2) & ~face] = shade(STEM, np.full((w, w), 0.32) + (tex - 0.5) * 0.3, 0.4)[(d < 2.2) & ~face]
        rgb[np.abs(south - 15) < 0.6] = STEM[1]
        rgb[np.abs(south - 14) < 0.6] = STEM[5]
        if not j["s"]:
            # shelves of small caps on the bark, glowing underneath
            for cx, cy, rr in ((8, 24, 4), (23, 27, 3), (17, 21, 3)):
                m = (np.hypot((xx - cx) / 1.0, (yy - cy) * 2.0) < rr) & (yy <= cy)
                rgb[m] = TEAL[2]
                m = (np.abs(xx - cx) <= rr - 1) & (yy == cy)
                rgb[m] = TEAL[4]
                m = (np.abs(xx - cx) <= rr - 1) & (yy == cy + 1)
                rgb[m] = STEM[1]
        rgb[(d < 0.9)] = STEM[0]
        return to_img(rgb, np.where(d > 0, 255, 0))

    return corners(draw, w, 0)


def stone_piece(seed=61):
    """The Builders' walls: black stone, square and without a joint, with a line of light let into the top"""
    w = 32
    tex = fbmt(32, 16, seed, 3)

    def draw(**j):
        d = wall_field(j, w, 0, 2, 0, 0)
        yy, xx = np.mgrid[0:w, 0:w]
        south = (w - yy) if not j["s"] else np.full((w, w), 99)
        face = south <= 14
        t = 0.36 + (tex - 0.5) * 0.3
        t = np.where(face, 0.62 - (14 - south) / 14 * 0.34 + (tex - 0.5) * 0.24, t)
        rgb = shade(STONE, t, 0.4)
        # the top's bevel
        top = np.where(face, 99, np.minimum(d, np.where(j["s"], 99, south - 14)))
        rgb[(top < 2)] = STONE[4]
        rgb[(top >= 2) & (top < 3)] = STONE[1]
        inlay = (top >= 6) & (top < 8)
        rgb[inlay] = TEAL[3]
        rgb[(top >= 5) & (top < 6) | (top >= 8) & (top < 9)] = TEAL[0]
        rgb[np.abs(south - 14) < 0.6] = STONE[5]
        if not j["s"]:
            # five circles cut small along the face
            for cx in (8, 24):
                for ox, oy, rr in ((0, 0, 1.6), (-3, 0, 1), (3, 0, 1), (0, -3, 1), (0, 3, 1)):
                    m = np.hypot(xx - cx - ox, yy - 24 - oy) < rr
                    rgb[m] = BRONZE[3]
            rgb[south == 1] = STONE[0]
        return to_img(rgb, np.where(d > 0, 255, 0))

    return corners(draw, w, 0)


# ================= shaded shapes =================
class Art:
    """A picture shapes are put on one over another, each shaded along a palette and stepped as pixel art"""

    def __init__(self, w=S, h=S, seed=1):
        self.w, self.h = w, h
        self.a = np.zeros((h, w, 4))
        self.yy, self.xx = np.mgrid[0:h, 0:w].astype(float)
        self.n = np.random.default_rng(seed).random((h, w))
        self.rnd = random.Random(seed)

    def put(self, mask, t, pal, dither=0.5, edge=True):
        t = np.broadcast_to(np.asarray(t, dtype=float), mask.shape)
        rgb = shade(pal, t + (self.n - 0.5) * 0.06, dither)
        self.a[mask, :3] = rgb[mask]
        self.a[mask, 3] = 255
        if edge:
            # each shape has a dark edge of its own colour where it lies over another
            out = np.zeros_like(mask)
            out[1:] |= mask[:-1]
            out[:-1] |= mask[1:]
            out[:, 1:] |= mask[:, :-1]
            out[:, :-1] |= mask[:, 1:]
            out &= ~mask & (self.a[..., 3] > 0)
            self.a[out, :3] = self.a[out, :3] * 0.45
        return mask

    def ball(self, cx, cy, rx, ry, pal, lo=0.05, hi=1.0, clip=None, edge=True):
        u, v = (self.xx - cx) / rx, (self.yy - cy) / ry
        d = u * u + v * v
        z = np.sqrt(np.clip(1 - d, 0, 1))
        t = lo + (hi - lo) * np.clip(-u * 0.38 - v * 0.55 + z * 0.62, 0, 1)
        m = d <= 1
        if clip is not None:
            m &= clip
        return self.put(m, t, pal, edge=edge)

    def tube(self, pts, r, pal, lo=0.08, hi=0.95, stripe=0.0, edge=True):
        """A stalk along points; r is a width or a function of how far along it is"""
        best = np.full((self.h, self.w), 1e9)
        side = np.zeros((self.h, self.w))
        along = np.zeros((self.h, self.w))
        n = 60
        P = []
        for i in range(n + 1):
            P.append(curve(pts, i / n))
        for i in range(n):
            (ax, ay), (bx, by) = P[i], P[i + 1]
            L = math.hypot(bx - ax, by - ay) or 1
            s = np.clip(((self.xx - ax) * (bx - ax) + (self.yy - ay) * (by - ay)) / (L * L), 0, 1)
            qx, qy = ax + s * (bx - ax), ay + s * (by - ay)
            d = np.hypot(self.xx - qx, self.yy - qy)
            m = d < best
            best[m] = d[m]
            k = i / n
            R = max(0.3, r(k) if callable(r) else r)
            # which side of the stalk: lit from the left
            sd = (self.xx - qx) / R
            side[m] = sd[m]
            along[m] = k
        rr = np.vectorize(lambda k: max(0.3, r(k) if callable(r) else r))(along)
        m = best <= rr
        t = lo + (hi - lo) * np.clip(0.62 - side * 0.5, 0, 1)
        if stripe:
            t = t + stripe * np.sin(side * 9 + along * 3)
        return self.put(m, t, pal, edge=edge)

    def cap(self, cx, cy, rx, up, down, pal, gill=None, gillpal=None, spots=0, spotpal=None, fringe=0, lo=0.1):
        """A cap seen a little from below: a dome `up` high over an oval opening `down` deep, with gills in it"""
        u = (self.xx - cx) / rx
        inside = np.abs(u) <= 1
        z = np.sqrt(np.clip(1 - u * u, 0, 1))
        topy = cy - up * z ** 0.8
        boty = cy + down * z
        wav = fringe * np.sin(self.xx * 1.7 + cx) if fringe else 0
        if gillpal is not None:
            m = inside & (self.yy >= cy - 1) & (self.yy <= boty)
            k = np.arctan2(self.yy - (cy - down * 1.5), (self.xx - cx))
            rays = 0.5 + 0.5 * np.sin(k * (rx * 1.5 + 8))
            depth = (self.yy - cy) / max(1, down)
            self.put(m, 0.25 + rays * 0.42 + depth * 0.28, gillpal, 0.3)
        rimy = cy + down * z * 0.28 + wav
        m = inside & (self.yy >= topy) & (self.yy <= rimy)
        v = (self.yy - topy) / np.maximum(1, rimy - topy)
        t = lo + (0.95 - lo) * np.clip(0.95 - v * 0.72 - u * 0.34 - np.abs(u) ** 3 * 0.25, 0, 1)
        # rays down the cap, faint
        t = t + 0.05 * np.sin(u * rx * 0.9 + v * 2)
        self.put(m, t, pal)
        rim = inside & (np.abs(self.yy - rimy) < 1.0) & (np.abs(u) < 0.985)
        self.a[rim, :3] = (gillpal if gillpal is not None else pal)[-2]
        sp = spotpal if spotpal is not None else gillpal
        for _ in range(spots):
            a = self.rnd.uniform(-0.8, 0.8)
            b = self.rnd.uniform(0.12, 0.72)
            zz = math.sqrt(1 - a * a)
            x = cx + a * rx
            y = (cy - up * zz ** 0.8) + b * (up * zz ** 0.8)
            q = self.rnd.uniform(0.05, 0.11) * rx * (0.5 + zz * 0.5)
            m = (((self.xx - x) / max(1, q)) ** 2 + ((self.yy - y) / max(0.8, q * 0.75)) ** 2 <= 1) & (self.yy > topy + 1) & (self.yy < rimy - 1) & inside
            self.a[m, :3] = sp[-2]
            m2 = m & (self.yy > y)
            self.a[m2, :3] = sp[-3]
        return self

    def dots(self, pts, col):
        for x, y in pts:
            i, j = int(round(y)), int(round(x))
            if 0 <= i < self.h and 0 <= j < self.w:
                self.a[i, j] = (*col[:3], 255)

    def img(self, glow=None, r=3, strength=80, ink=True, sh=None):
        im = Image.fromarray(np.clip(self.a, 0, 255).astype(np.uint8), "RGBA")
        if ink:
            im = outline(im)
        if glow is not None:
            im = halo(im, tuple(int(v) for v in glow[:3]), r, strength)
        if sh:
            im = shadow(im, *sh)
        return im


def curve(pts, t):
    """A point along a Bezier curve through control points"""
    P = [tuple(map(float, p)) for p in pts]
    while len(P) > 1:
        P = [(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) for a, b in zip(P, P[1:])]
    return P[0]


# ================= the great caps: 96 by 128 =================
BW, BH = 96, 128
DUSK = ramp("#1a1c3a", "#2a3262", "#3e5290", "#5c80bc", "#8cb8e0", "#ccecff")
EMBER = ramp("#36142e", "#642246", "#9c3a54", "#d06460", "#f0a080", "#ffdcc0")
DEEP = ramp("#0e2230", "#163c4c", "#205e6a", "#2f8a8c", "#58bcb0", "#a8f0dc")
PLUM = ramp("#22143a", "#3a2260", "#58368a", "#7c54b0", "#a67ed4", "#dcc0f4")


def skirt(A, cx, y, r, pal=STEM):
    """The ragged ring round a stalk"""
    m = (np.abs(A.xx - cx) <= r) & (A.yy >= y) & (A.yy <= y + 4 + 2.2 * np.sin(A.xx * 1.3)) & (np.abs(A.xx - cx) / r + (A.yy - y) * 0.02 <= 1)
    A.put(m, 0.75 - (A.yy - y) * 0.09 - (A.xx - cx) / r * 0.2, pal)


def roots(A, cx, y, spread, n, pal=STEM):
    for i in range(n):
        s = -1 + 2 * i / max(1, n - 1)
        A.tube([(cx + s * 3, y - 7), (cx + s * spread * 0.6, y - 2), (cx + s * spread, y + 1.5 - abs(s) * 2)], lambda k: 3.2 - 2.4 * k, pal, 0.0, 0.6)


def skylight(v):
    """A tall bell cap, lit from inside"""
    A = Art(BW, BH, 100 + v)
    pal, gl = [(DEEP, TEAL), (DUSK, TEAL), (DEEP, AMBER)][v]
    lean = [4, -5, 1][v]
    cx, by = 48, 121
    tx = cx + lean
    ty = [44, 38, 54][v]
    roots(A, cx, by, 15, 5)
    A.tube([(cx, by), (cx - lean, 95), (tx, 70), (tx, ty)], lambda k: 7.5 - 3.2 * k + 1.2 * math.sin(k * 3), STEM, 0.06, 0.92, 0.05)
    skirt(A, tx, ty + 24, 9)
    rx = [31, 28, 34][v]
    A.cap(tx, ty, rx, ty - 6, 13, pal, gillpal=gl, spots=9, fringe=1.2)
    # what drips from the rim
    for i in range(7):
        x = tx + (-0.8 + i * 0.27) * rx
        L = A.rnd.randint(3, 11)
        y0 = ty + 5
        A.dots([(x, y0 + k) for k in range(L)], gl[3])
        A.dots([(x, y0 + L), (x, y0 + L + 1)], gl[5])
    return A.img(gl[3], 5, 70, sh=(cx, by, 22, 5))


def parasol(v):
    """A broad flat cap on a leaning stalk"""
    A = Art(BW, BH, 200 + v)
    pal, gl = [(EMBER, AMBER), (PLUM, VIOLET), (EMBER, ROSE)][v]
    cx, by = 48, 121
    lean = [7, -6, -2][v]
    ty = [58, 50, 66][v]
    roots(A, cx, by, 13, 4)
    A.tube([(cx - lean, by), (cx - lean * 1.6, 100), (cx + lean, 82), (cx + lean, ty)], lambda k: 6 - 2 * k, STEM, 0.05, 0.9, 0.05)
    # a young one at its foot
    x2 = cx + (16 if lean < 0 else -17)
    A.tube([(x2, by - 1), (x2 - 2, by - 12), (x2, by - 21)], lambda k: 2.6 - 0.8 * k, STEM)
    A.cap(x2, by - 20, 10, 10, 4, pal, gillpal=gl, spots=3)
    A.cap(cx + lean, ty, 41, 25, 11, pal, gillpal=gl, spots=14, fringe=0.8)
    A.cap(cx + lean + 2, ty - 21, 12, 8, 1, pal, spots=0, lo=0.25)
    return A.img(gl[3], 5, 60, sh=(cx - lean, by, 20, 5))


def shelftrunk(v):
    """A dead trunk with brackets up it"""
    A = Art(BW, BH, 300 + v)
    pal, gl = [(DUSK, TEAL), (PLUM, VIOLET)][v]
    cx, by = 48, 121
    roots(A, cx, by, 20, 6, ROCKP + 18)
    top = [30, 46][v]
    A.tube([(cx, by), (cx + 3, 90), (cx - 4, 60), (cx - 2, top)], lambda k: 12.5 - 4.5 * k, ramp("#1c1a26", "#322c40", "#4a4058", "#665a74", "#857890"), 0.05, 0.85, 0.09)
    # a broken top
    for i in range(5):
        x = cx - 10 + i * 4
        A.tube([(x, top + 3), (x + A.rnd.uniform(-1, 1), top - A.rnd.uniform(2, 12))], lambda k: 2.2 - 1.9 * k, ramp("#1c1a26", "#322c40", "#4a4058", "#665a74", "#857890"))
    s = 1
    y = by - 12
    while y > top + 8:
        k = (by - y) / (by - top)
        rx = 17 - 6 * k
        x = cx + s * (12 - 4 * k) - 1
        A.cap(x + s * 4, y, rx, 7, 4, pal, gillpal=gl, spots=2)
        s = -s
        y -= A.rnd.randint(9, 13)
    return A.img(gl[3], 4, 60, sh=(cx, by, 24, 5))


def choir(v, frame=0):
    """A bent stalk hung with bells: the kind that hums"""
    A = Art(BW, BH, 400 + v)
    cx, by = 48, 121
    d = [1, -1][v]
    roots(A, cx, by, 12, 4, PLUM)
    A.tube([(cx, by), (cx - 8 * d, 78), (cx - 14 * d, 18), (cx + 24 * d, 14), (cx + 34 * d, 48)], lambda k: 5.6 - 4.2 * k, PLUM, 0.12, 0.95, 0.05)
    for i, (k, L, r) in enumerate(((0.52, 22, 8), (0.63, 16, 9), (0.75, 17, 9), (0.87, 11, 7), (0.98, 5, 6))):
        x, y = curve([(cx, by), (cx - 8 * d, 78), (cx - 14 * d, 18), (cx + 24 * d, 14), (cx + 34 * d, 48)], k)
        sw = [0, 1, 0, -1][frame] * (1 if i % 2 else -1)
        A.tube([(x, y), (x + sw, y + L)], 0.7, PLUM, 0.3, 0.8)
        A.cap(x + sw, y + L + r * 1.2, r, r * 1.5, r * 0.42, PLUM, gillpal=VIOLET, spots=0, lo=0.25)
        lit = VIOLET[5] if (i + frame) % 4 else AMBER[4]
        A.dots([(x + sw, y + L + r * 1.45), (x + sw, y + L + r * 1.45 + 1), (x + sw + 1, y + L + r * 1.45)], lit)
    return A.img(VIOLET[3], 4, [60, 72, 84, 72][frame], sh=(cx, by, 18, 5))


def hearthcap(v):
    """The red ones that nobody lives near"""
    A = Art(BW, BH, 500 + v)
    cx, by = 48, 121
    roots(A, cx, by, 17, 5, ROSE * 0.55)
    for x, h, r in ([(48, 58, 24), (30, 30, 13), (67, 36, 14)] if v == 0 else [(46, 44, 21), (66, 62, 19), (28, 24, 11)]):
        A.tube([(x, by - 2), (x + 3, by - h * 0.5), (x, by - h)], lambda k: 4.6 - 1.6 * k, ramp("#2a1420", "#4c2434", "#7a4450", "#a87478", "#d8aca4"), 0.05, 0.9)
        A.cap(x, by - h, r, r * 0.95, r * 0.36, ramp("#2a0a1c", "#560f30", "#8e1c40", "#c43448", "#f06a58", "#ffc09a"), gillpal=ROSE, spots=6, spotpal=AMBER, fringe=1.4)
    return A.img(ROSE[2], 4, 60, sh=(cx, by, 26, 5))


# ================= growth: 32 by 32 =================
def glowcaps(k, pal, gl, seed):
    A = Art(S, S, seed)
    sets = [
        [(16, 14, 8, 6), (8, 8, 5, 4), (24, 6, 5, 4)],
        [(11, 17, 7, 6), (21, 10, 7, 5)],
        [(15, 21, 6, 8), (7, 10, 4, 5), (23, 13, 5, 6), (18, 5, 4, 3)],
        [(9, 6, 4, 3), (15, 9, 4, 4), (22, 7, 5, 3), (18, 3, 3, 2), (26, 4, 3, 2)],
    ][k]
    for x, h, r, up in sorted(sets, key=lambda q: -q[1]):
        base = 28 - (h % 3)
        lean = A.rnd.choice([-1, 0, 1])
        A.tube([(x, base), (x + lean, base - h * 0.5), (x + lean, base - h)], lambda q: 1.7 - 0.5 * q, STEM, 0.2, 0.9)
        A.cap(x + lean, base - h, r, up, max(1.5, r * 0.36), pal, gillpal=gl, spots=2 if r > 5 else 0)
    return A.img(gl[3], 3, 80, sh=(16, 28, 12, 3))


def puffs(broken=False):
    A = Art(S, S, 31)
    for x, y, r in ((11, 21, 7), (21, 23, 6), (17, 15, 4.5)):
        A.ball(x, y, r, r * 0.92, STEM, 0.2, 0.95)
        A.dots([(x - 2, y - 2), (x + 1, y - 3), (x + 2, y), (x - 1, y + 1)], TEAL[3])
        if broken:
            m = np.hypot(A.xx - x, (A.yy - y + r * 0.6) * 1.6) < r * 0.55
            A.put(m, 0.0, ramp("#1a1420", "#2a2030"))
    return A.img(TEAL[3], 2, 46, sh=(16, 28, 12, 3))


def fern(v, gl=TEAL):
    """Fiddleheads: dark fronds that uncurl, each with a lit seed at its heart"""
    A = Art(S, S, 60 + v)
    pal = ramp("#122430", "#1c3c48", "#2a5c60", "#46867c", "#7cc0a0")
    for x, h, c in ([(16, 23, 1), (10, 15, -1), (22, 13, 1)] if v == 0 else [(12, 19, -1), (20, 25, 1), (25, 11, 1), (6, 9, -1)]):
        pts = [(x, 28), (x - c * 3, 28 - h * 0.6)]
        A.tube([(x, 28), (x - c * 3, 28 - h * 0.6), (x + c, 28 - h)], lambda k: 1.5 - 0.5 * k, pal, 0.2, 0.9)
        cx, cy = x + c * 3.2, 28 - h + 1.4
        for i in range(26):
            a = math.pi + i * 0.32
            r = 3.4 - i * 0.12
            A.dots([(cx - c * -math.cos(a) * r * -1, cy + math.sin(a) * r)], pal[3 if i % 3 else 4])
        A.dots([(cx, cy), (cx + 1, cy), (cx, cy + 1)], gl[5])
        for i in range(3, int(h * 0.7), 3):
            q = curve(pts, i / h)
            A.dots([(q[0] - 2, q[1] - 1), (q[0] - 3, q[1] - 2), (q[0] + 2, q[1] - 1), (q[0] + 3, q[1] - 2)], pal[3])
    return A.img(gl[3], 2, 50, sh=(16, 28, 10, 3))


def reeds():
    A = Art(S, S, 66)
    for i in range(7):
        x = 5 + i * 3.6
        h = A.rnd.randint(12, 24)
        l = A.rnd.uniform(-3, 3)
        A.tube([(x, 29), (x, 29 - h * 0.6), (x + l, 29 - h)], lambda k: 1.0 - 0.3 * k, ramp("#0e2c38", "#1a5058", "#2c7c7c", "#58b4a4"), 0.2, 0.9)
        A.dots([(x + l, 29 - h), (x + l, 28 - h), (x + l, 30 - h)], TEAL[4])
        A.dots([(x + l, 27 - h)], TEAL[5])
    return A.img(TEAL[3], 2, 60)


def coral(v):
    A = Art(S, S, 70 + v)
    pal = [EMBER, PLUM][v]
    def br(x, y, a, L, w):
        x2, y2 = x + math.cos(a) * L, y - math.sin(a) * L
        A.tube([(x, y), (x2, y2)], w, pal, 0.25, 1.0, edge=False)
        if L > 3.4:
            for s in (-1, 1):
                br(x2, y2, a + s * A.rnd.uniform(0.3, 0.62), L * 0.72, w * 0.76)
        else:
            A.dots([(x2, y2)], [AMBER, VIOLET][v][5])
    for x in (12, 20):
        br(x, 28, math.pi / 2 + (16 - x) * 0.05, 8, 1.9)
    return A.img([AMBER, VIOLET][v][3], 2, 50, sh=(16, 28, 10, 3))


def rootsprite(v):
    """A root as thick as a leg, arching out of the ground and back"""
    A = Art(S, S, 80 + v)
    pal = ramp("#1e1a2a", "#362e46", "#524664", "#746688", "#a090b0")
    if v == 0:
        A.tube([(1, 27), (7, 6), (22, 8), (30, 26)], lambda k: 3 - 1.2 * k, pal, 0.1, 0.9, 0.08)
        A.tube([(14, 14), (18, 24), (13, 29)], lambda k: 1.8 - 1.0 * k, pal)
    elif v == 1:
        A.tube([(2, 10), (12, 4), (14, 30), (30, 22)], lambda k: 2.6 - 1.2 * k, pal, 0.1, 0.9, 0.08)
    else:
        A.tube([(0, 24), (10, 12), (20, 28), (31, 14)], lambda k: 2.4, pal, 0.1, 0.9, 0.08)
        A.tube([(12, 18), (14, 8), (22, 4)], lambda k: 1.6 - 0.9 * k, pal)
    A.dots([(A.rnd.randint(4, 28), A.rnd.randint(8, 26)) for _ in range(5)], MYC[4])
    return A.img(ink=True)


def lichen(v):
    """What grows on the face of a rock"""
    A = Art(S, S, 90 + v)
    pal = [TEAL, VIOLET, AMBER][v]
    for _ in range(5):
        x, y, r = A.rnd.uniform(6, 26), A.rnd.uniform(14, 28), A.rnd.uniform(2.5, 5)
        d = np.hypot(A.xx - x, (A.yy - y) * 1.2) + (A.n - 0.5) * 2
        A.a[(d < r)] = (*pal[1], 255)
        A.a[(np.abs(d - r) < 0.9)] = (*pal[3], 255)
        A.a[(d < r * 0.35)] = (*pal[4], 255)
    return A.img(pal[3], 3, 60, ink=False)


def shelf(v):
    """Brackets on a wall, seen from under"""
    A = Art(S, S, 95 + v)
    gl = [TEAL, VIOLET][v]
    for x, y, r in ((10, 26, 7), (21, 21, 8), (13, 15, 5)):
        A.cap(x, y, r, 4, 3, [DUSK, PLUM][v], gillpal=gl, spots=0)
    return A.img(gl[3], 3, 70)


def threads():
    """A curtain of threads"""
    A = Art(S, S, 99)
    for i in range(11):
        x = 2 + i * 2.8
        L = A.rnd.randint(10, 27)
        for y in range(L):
            A.dots([(x + math.sin(y * 0.4 + i) * 0.8, y)], MYC[3] if y % 5 else MYC[4])
        A.dots([(x + math.sin(L * 0.4 + i) * 0.8, L)], TEAL[5])
    return A.img(TEAL[3], 1, 60, ink=False)


def snare(open_=True):
    """A red mouth that looks like a flower"""
    A = Art(S, S, 111)
    pal = ramp("#2a0a1c", "#560f30", "#8e1c40", "#c43448", "#f06a58", "#ffc09a")
    if open_:
        for a in range(0, 360, 45):
            x, y = 16 + math.cos(math.radians(a)) * 9, 19 + math.sin(math.radians(a)) * 6
            A.ball(x, y, 5.4, 4, pal, 0.1, 0.95)
        A.ball(16, 19, 6, 4.4, ramp("#12040c", "#2a0818", "#46102a"), 0, 1)
        for a in range(0, 360, 30):
            A.dots([(16 + math.cos(math.radians(a)) * 6, 19 + math.sin(math.radians(a)) * 4.3)], STEM[5])
        A.dots([(15, 18), (17, 20), (16, 19)], AMBER[5])
    else:
        for x, r in ((12, 5), (20, 5), (16, 6)):
            A.ball(x, 19, r, 8, pal, 0.1, 0.9)
        A.dots([(16, y) for y in range(12, 25, 2)], STEM[5])
    return A.img(ROSE[2], 3, 70, sh=(16, 24, 13, 5))


def driftlight(frame):
    """Spores hanging in the air"""
    im = new()
    rnd = random.Random(7)
    for i in range(9):
        x = rnd.random() * 32 + math.sin(frame * math.pi / 2 + i) * 1.6
        y = (rnd.random() * 32 - frame * 1.4 + i) % 32
        c = [TEAL, VIOLET, TEAL, AMBER][i % 4]
        on = (i + frame) % 4 != 0
        px(im, x, y, (*[int(q) for q in c[5]], 255 if on else 110))
        if on:
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                px(im, x + dx, y + dy, (*[int(q) for q in c[3]], 90))
    return im


# ================= what people left =================
def lamp_post(frame=0, lit=True, broken=False):
    """32 by 64: a crook of stem wood with a spore lamp on it"""
    A = Art(32, 64, 120)
    if broken:
        A.tube([(12, 60), (13, 42), (17, 36)], lambda k: 2 - 0.3 * k, WOOD, 0.1, 0.95)
        A.tube([(18, 59), (28, 55)], 1.6, WOOD, 0.1, 0.9)
        A.dots([(24, 58), (26, 59), (22, 60), (27, 57)], TEAL[4])
        return A.img(sh=(15, 60, 11, 3))
    A.tube([(12, 60), (12, 26), (11, 8), (22, 6), (22, 14)], lambda k: 2.1 - 0.8 * k, WOOD, 0.1, 0.95)
    A.tube([(8, 60), (16, 60)], 1.6, WOOD)
    A.tube([(12, 34), (18, 24)], 0.8, WOOD)
    A.tube([(22, 13), (22, 17)], 0.5, STEEL)
    lamp_glass(A, 22, 23, 5, AMBER if lit else ramp("#1c2026", "#2c343c", "#424c56", "#5c6872"), lit)
    A.dots([(x, 60) for x in range(7, 18)], WOOD[1])
    im = A.img(sh=(13, 60, 9, 3))
    if lit:
        im = halo(im, (255, 190, 90), 5, [120, 104][frame % 2], only=im.crop((16, 16, 29, 30)) and mask_only(im, 16, 17, 28, 30))
    return im


def mask_only(im, x0, y0, x1, y1):
    t = new(im.width, im.height)
    t.paste(im.crop((x0, y0, x1, y1)), (x0, y0))
    return t


def lamp_glass(A, x, y, r, pal, lit=True):
    """A blown globe in a cage of wire, with the culture glowing in it"""
    A.ball(x, y, r, r * 1.15, pal, 0.3 if lit else 0.05, 1.05 if lit else 0.8)
    if lit:
        m = np.hypot(A.xx - x, (A.yy - y - 1)) < r * 0.5
        A.a[m, :3] = pal[5]
    m = (np.abs(A.xx - x) <= r * 0.62) & (np.abs(A.yy - (y - r * 1.15)) < 1)
    A.a[m] = (*BRONZE[3], 255)
    m = (np.abs(A.xx - x) <= r * 0.7) & (np.abs(A.yy - (y + r * 1.15)) < 1)
    A.a[m] = (*BRONZE[2], 255)
    m = (np.abs(np.abs(A.xx - x) - r * 0.85) < 0.6) & (np.abs(A.yy - y) < r)
    A.a[m] = (*BRONZE[2], 255)


def hand_lamp(pal=AMBER, lit=True):
    A = Art(S, S, 121)
    lamp_glass(A, 16, 19, 6, pal if lit else ramp("#1c2026", "#2c343c", "#424c56", "#5c6872"), lit)
    A.tube([(10, 13), (16, 3), (22, 13)], 0.7, BRONZE)
    im = A.img()
    return halo(im, tuple(int(q) for q in pal[3]), 3, 90) if lit else im


def lamp_string(frame):
    """Small lamps on a line between two houses"""
    A = Art(S, S, 122)
    for x in range(32):
        y = 6 + math.sin(x / 31 * math.pi) * 5
        A.dots([(x, y)], WOOD[2])
    for i, x in enumerate((4, 12, 20, 28)):
        y = 6 + math.sin(x / 31 * math.pi) * 5
        p = [AMBER, TEAL, AMBER, ROSE][i]
        A.ball(x, y + 4, 2.6, 3, p, 0.45, 1.1)
        A.dots([(x, y + 1)], BRONZE[3])
    return A.img((255, 200, 120), 3, 60 + 16 * frame)


def mother_lamp(frame):
    """96 by 128: the great lamp in the middle of the village, still burning"""
    A = Art(BW, BH, 130)
    cx = 48
    # a plinth of three steps
    for i, (r, y) in enumerate(((36, 116), (29, 109), (22, 102))):
        A.ball(cx, y, r, r * 0.27, BONE, 0.15, 0.55)
        m = (np.abs(A.xx - cx) <= r) & (A.yy >= y) & (A.yy <= y + 5 + (r * 0.27) * np.sqrt(np.clip(1 - ((A.xx - cx) / r) ** 2, 0, 1)) * 0.98 - 1)
        A.put(m & ((A.yy - y) > r * 0.27 * np.sqrt(np.clip(1 - ((A.xx - cx) / r) ** 2, 0, 1)) * 0.96), 0.3 - (A.xx - cx) / r * 0.15, BONE)
        A.ball(cx, y, r, r * 0.27, BONE, 0.35, 0.85)
    # bronze legs, the globe, and the crown
    for s in (-1, 1):
        A.tube([(cx + s * 15, 101), (cx + s * 27, 76), (cx + s * 25, 40), (cx + s * 8, 24)], lambda k: 2.4 - 0.8 * k, BRONZE, 0.1, 0.95)
    A.tube([(cx, 103), (cx, 84)], 4, BRONZE, 0.1, 0.95)
    A.ball(cx, 60, 22, 26, AMBER, 0.42, 1.1)
    k = frame * math.pi / 2
    # the culture inside: a small forest of its own
    for i in range(9):
        x = cx - 14 + i * 3.5
        h = 16 + 9 * math.sin(i * 1.3) + 1.6 * math.sin(k + i)
        A.tube([(x, 80 - abs(i - 4) * 1.3), (x + math.sin(k + i) * 1.2, 80 - h)], 0.9, AMBER, 0.75, 1.1, edge=False)
        A.ball(x + math.sin(k + i) * 1.2, 80 - h, 2.6, 2, ramp("#ffd070", "#ffe9a0", "#fffbe6"), 0.2, 1, edge=False)
    A.tube([(cx, 86), (cx, 34)], 1.2, BRONZE, 0.1, 0.9)
    for y in (46, 62, 76):
        r = 22 * math.sqrt(max(0, 1 - ((y - 60) / 26) ** 2))
        m = (np.abs(A.yy - y - 3 * np.sqrt(np.clip(1 - ((A.xx - cx) / r) ** 2, 0, 1))) < 0.8) & (np.abs(A.xx - cx) <= r)
        A.a[m] = (*BRONZE[2], 255)
    A.ball(cx, 32, 13, 5, BRONZE, 0.2, 1)
    A.tube([(cx, 30), (cx, 14)], lambda q: 3 - 2.4 * q, BRONZE)
    A.ball(cx, 12, 3, 3, AMBER, 0.6, 1)
    return A.img((255, 180, 80), 7, [96, 84, 104, 90][frame], sh=(cx, 118, 42, 9))


def kiln(lit=False):
    A = Art(S, S, 140)
    A.ball(16, 17, 13, 13, RUST, 0.1, 0.95)
    m = (np.abs(A.xx - 16) <= 13) & (A.yy >= 17) & (A.yy <= 29)
    A.put(m, 0.5 - (A.xx - 16) / 13 * 0.3 + 0.08 * np.sin(A.yy * 1.6) * np.sign(np.sin(A.xx * 0.8 + (A.yy // 4) * 2)), RUST)
    A.ball(16, 24, 5, 5, ramp("#08060a", "#140c10") if not lit else AMBER, 0.2, 1)
    A.put((np.abs(A.xx - 16) <= 5) & (A.yy >= 24) & (A.yy <= 28), 0.1 if not lit else 0.9, ramp("#08060a", "#140c10") if not lit else AMBER)
    A.tube([(16, 5), (16, 1)], 3, RUST)
    return A.img((255, 150, 60) if lit else None, 3, 90, sh=(16, 29, 14, 3))


def globes():
    """A rack of lamp glasses, blown and never filled"""
    A = Art(S, S, 141)
    for y in (13, 28):
        rect_a(A, 2, y, 29, y + 2, WOOD, 0.7)
    for x in (2, 28):
        rect_a(A, x, 1, x + 2, 30, WOOD, 0.5)
    g = ramp("#1e3a46", "#3a6472", "#6ea4ac", "#b4dcdc", "#f0ffff")
    for x, y, r in ((8, 9, 4), (16, 8, 4.4), (24, 9, 3.6), (9, 24, 4), (22, 23, 4.6)):
        A.ball(x, y, r, r, g, 0.1, 1)
    A.ball(16, 25, 3, 3, AMBER, 0.4, 1.0)
    return A.img(sh=(16, 30, 14, 2))


def rect_a(A, x0, y0, x1, y1, pal, t):
    m = (A.xx >= x0) & (A.xx <= x1) & (A.yy >= y0) & (A.yy <= y1)
    A.put(m, t - (A.yy - y0) / max(1, y1 - y0) * 0.3, pal)


def vat():
    """A culture vat: what they grew the light in"""
    A = Art(S, S, 142)
    rect_a(A, 4, 14, 27, 28, WOOD, 0.8)
    for y in (17, 25):
        rect_a(A, 4, y, 27, y + 1, BRONZE, 0.7)
    A.ball(15.5, 14, 12, 5, WOOD, 0.3, 0.9)
    A.ball(15.5, 14, 10, 3.6, TEAL, 0.35, 1)
    A.dots([(11, 13), (18, 15), (14, 14), (20, 13), (16, 12)], TEAL[5])
    return A.img(TEAL[3], 4, 80, sh=(16, 29, 14, 3))


def bed_moss():
    A = Art(S, S, 143)
    rect_a(A, 3, 5, 28, 29, WOOD, 0.55)
    rect_a(A, 5, 7, 26, 27, CLOTH, 0.7)
    rect_a(A, 6, 8, 25, 13, STEM, 0.85)
    for _ in range(26):
        x, y = A.rnd.randint(6, 25), A.rnd.randint(15, 26)
        A.dots([(x, y), (x, y - 1)], MOSS[3])
    return A.img()


def effigy():
    """A lamp keeper's grave: a hand of bone-coloured stem holding a lamp gone out"""
    A = Art(S, S, 144)
    A.ball(16, 27, 11, 4, LOAM, 0.2, 1)
    A.tube([(16, 27), (15, 16)], 3, BONE, 0.1, 0.95)
    for i, x in enumerate((10, 13, 17, 20)):
        A.tube([(15, 17), (x - 1, 12), (x + 0.5, 7 + abs(i - 1.5))], 1.2, BONE, 0.2, 0.95)
    A.ball(15.5, 9, 3.6, 4, ramp("#1c2026", "#2c343c", "#424c56", "#8ca0ac"), 0, 1)
    return A.img(sh=(16, 29, 12, 3))


def tablet(v=0):
    """32 by 64: a standing stone of the Builders"""
    A = Art(32, 64, 150 + v)
    m = (A.xx >= 6) & (A.xx <= 25) & (A.yy >= 8 + np.abs(A.xx - 15.5) * 0.35) & (A.yy <= 59)
    A.put(m, 0.5 - (A.xx - 15) / 40 + (A.n - 0.5) * 0.08, STONE)
    m2 = (A.xx >= 23) & (A.xx <= 25) & m
    A.put(m2, 0.15, STONE)
    for ox, oy, r in ((0, 0, 2.4), (-5, 0, 1.6), (5, 0, 1.6), (0, -6, 1.6), (0, 6, 1.6)):
        d = np.hypot(A.xx - 15 - ox, A.yy - 21 - oy)
        A.a[np.abs(d - r) < 0.7] = (*BRONZE[4], 255)
    for r in range(8):
        y = 34 + r * 3
        x = 9
        while x < 21:
            w = A.rnd.randint(1, 4)
            for k in range(w):
                A.dots([(x + k, y)], TEAL[3] if r != 5 else TEAL[1])
            x += w + 2
    return A.img(TEAL[3], 2, 40, sh=(16, 59, 13, 4))


def column():
    A = Art(32, 64, 160)
    rect_a(A, 5, 52, 26, 60, STONE, 0.8)
    m = (np.abs(A.xx - 15.5) <= 7) & (A.yy >= 9) & (A.yy <= 52)
    A.put(m, 0.62 - (A.xx - 9) / 14 * 0.5, STONE)
    for y in (14, 47):
        rect_a(A, 8, y, 23, y + 2, BRONZE, 0.8)
    m = (np.abs(A.xx - 13) < 1) & (A.yy > 18) & (A.yy < 46)
    A.a[m] = (*TEAL[3], 255)
    rect_a(A, 5, 3, 26, 9, STONE, 0.9)
    return A.img(TEAL[3], 2, 44, sh=(16, 60, 14, 4))


def globe(kind, frame=0):
    """One world of the orrery, a globe on nothing"""
    A = Art(S, S, 170 + len(kind) + ord(kind[0]))
    P = {
        "saffra": ramp("#6a3a10", "#a86418", "#dc9430", "#f6c868", "#fff0c0"), "cinder": ramp("#200808", "#54140c", "#a03010", "#f06a20", "#ffd070"),
        "verdance": ramp("#0c3020", "#1c5c34", "#3c9048", "#80c868", "#d8f4b0"), "merrow": ramp("#08204a", "#104480", "#2478b8", "#5cb8e4", "#d0f4ff"),
        "carrow": ramp("#241c1a", "#4a3a34", "#786258", "#a8927c", "#dccab0"), "vesper": VIOLET[:5], "gloam": ramp("#04060c", "#0a1018", "#142028", "#1e3a40", "#2c6460"),
        "vane": ramp("#3a4450", "#647484", "#94a8b8", "#c4d6e0", "#ffffff"), "isenmark": ramp("#3c6484", "#6c9cbc", "#a4cce0", "#d8f0f8", "#ffffff"),
    }[kind]
    r = {"saffra": 6, "cinder": 5, "verdance": 7, "merrow": 7.5, "carrow": 5, "vesper": 6.5, "gloam": 6.5, "vane": 7, "isenmark": 6}[kind]
    band = np.sin(A.yy * 0.9 + np.sin(A.xx * 0.5 + frame) * 1.4 + len(kind))
    A.ball(16, 14, r, r, P, 0.08, 1)
    m = np.hypot(A.xx - 16, A.yy - 14) < r - 1
    A.a[m & (band > 0.55), :3] = A.a[m & (band > 0.55), :3] * 0.72
    if kind == "gloam":
        A.dots([(13, 13), (17, 16), (15, 18), (19, 12), (14, 10)], TEAL[5])
    if kind == "vane":
        d = np.hypot((A.xx - 16) / 1.7, (A.yy - 14) * 2.2)
        ring = (np.abs(d - r * 0.95) < 0.9) & ~((A.yy < 14) & (np.hypot(A.xx - 16, A.yy - 14) < r))
        A.a[ring] = (*BRONZE[4], 255)
    A.a[(np.abs(A.yy - 29) < 1) & (np.abs(A.xx - 16) < 3)] = (*BRONZE[3], 255)
    A.a[(np.abs(A.xx - 16) < 0.6) & (A.yy > 14 + r) & (A.yy < 29)] = (*BRONZE[2], 255)
    return A.img(tuple(P[4]), 3, 70, sh=(16, 29, 6, 2))


def sun(frame):
    """96 by 128: the Lantern of the orrery, in its cage"""
    A = Art(BW, BH, 180)
    cx, cy = 48, 64
    A.ball(cx, 116, 24, 7, STONE, 0.2, 0.95)
    A.ball(cx, 111, 17, 5, BRONZE, 0.2, 0.95)
    A.tube([(cx, 112), (cx, 88)], lambda k: 6 - 3 * k, STONE, 0.1, 1)
    # rings that turn: ellipses at angles that move with the frames
    def ring(a, back):
        c, s = math.cos(a), math.sin(a)
        for i in range(260):
            q = i / 260 * 2 * math.pi
            x, y = 33 * math.cos(q), 11 * math.sin(q)
            if (math.sin(q) < 0) != back:
                continue
            X, Y = cx + x * c - y * s, cy + x * s + y * c
            A.dots([(X, Y), (X, Y + 1)], BRONZE[2 if back else 4])
            if not back:
                A.dots([(X, Y + 2)], BRONZE[1])
        q = frame / 8 * 2 * math.pi + a * 2
        if (math.sin(q) < 0) == back:
            x, y = 33 * math.cos(q), 11 * math.sin(q)
            A.ball(cx + x * c - y * s, cy + x * s + y * c, 3.4, 3.4, STEEL, 0.2, 1)
    for a in (0.25, 1.3, 2.35):
        ring(a, True)
    A.ball(cx, cy, 17, 17, ramp("#a83c08", "#e06c14", "#ff9c30", "#ffd070", "#fff4c8"), 0.3, 1.05)
    n = tile_noise(128, 8, 181)[:, :96]
    m = (np.hypot(A.xx - cx, A.yy - cy) < 16) & (np.roll(n, frame * 2, axis=1) > 0.72)
    A.a[m, :3] = A.a[m, :3] * 0.8
    for a in (0.25, 1.3, 2.35):
        ring(a, False)
    return A.img((255, 160, 60), 7, 90 + 10 * math.sin(frame * math.pi / 4), sh=(cx, 117, 30, 8))


def socket():
    """Where the tenth world went"""
    A = Art(S, S, 190)
    A.ball(16, 20, 9, 6, BRONZE, 0.1, 0.9)
    A.ball(16, 20, 6, 3.6, ramp("#020206", "#0a0a14"), 0, 1)
    return A.img(sh=(16, 24, 11, 4))


def tent(torn=False):
    """64 by 64 on the big sheet: a field tent"""
    A = Art(BW, BH, 195 + torn)
    pal = ramp("#1c2c44", "#2c4870", "#4870a0", "#78a0c8", "#b4d0e4")
    pts = [(12, 120), (48, 74), (84, 120)]
    m = (A.yy <= 120) & (A.yy >= 74 + np.abs(A.xx - 48) * 46 / 36)
    A.put(m, 0.62 - (A.xx - 48) / 90 + 0.06 * np.sin(A.xx * 0.7 + A.yy * 0.2), pal)
    m = (A.yy <= 120) & (A.yy >= 90 + np.abs(A.xx - 48) * 30 / 11)
    A.put(m, 0.1, ramp("#06080e", "#10141e"))
    for s in (-1, 1):
        A.tube([(48, 74), (48 + s * 37, 121)], 1, STEEL)
    if torn:
        for x, y, r in ((30, 104, 7), (66, 98, 9), (60, 112, 5)):
            A.a[np.hypot(A.xx - x, (A.yy - y) * 0.8) + (A.n - 0.5) * 4 < r] = 0
        for x, y, r in ((28, 116, 9), (70, 114, 10), (54, 80, 6)):
            A.cap(x, y, r, r * 0.8, 3, DUSK, gillpal=TEAL, spots=2)
    A.dots([(44 + i, 84) for i in range(9)] + [(48, 80 + i) for i in range(8)], STEEL[5])
    return A.img(TEAL[3] if torn else None, 3, 50, sh=(48, 121, 40, 6))


def sample_rack():
    A = Art(S, S, 196)
    rect_a(A, 2, 20, 29, 29, STEEL, 0.7)
    rect_a(A, 2, 16, 29, 19, STEEL, 0.9)
    for i, p in enumerate((TEAL, VIOLET, AMBER, ROSE, TEAL)):
        x = 5 + i * 5
        m = (np.abs(A.xx - x) <= 1.6) & (A.yy >= 5) & (A.yy <= 17)
        A.put(m, 0.6 - (A.xx - x) * 0.12, ramp("#28404c", "#587888", "#94b8c4", "#d8f0f4"))
        m = (np.abs(A.xx - x) <= 1) & (A.yy >= 11) & (A.yy <= 16)
        A.a[m] = (*p[3], 255)
        A.dots([(x, 10)], p[5])
    return A.img(sh=(16, 29, 14, 3))


def recorder():
    """A field recorder with a horn: it was listening to the grove"""
    A = Art(S, S, 197)
    rect_a(A, 5, 17, 22, 28, STEEL, 0.7)
    for x in (10, 17):
        A.ball(x, 21, 3, 3, ramp("#14161c", "#2a2e38", "#4c5464"), 0, 1)
        A.dots([(x, 21)], STEEL[5])
    A.dots([(8, 26)], ROSE[3])
    A.dots([(11, 26), (13, 26)], STEEL[4])
    A.tube([(20, 17), (22, 10), (27, 7)], lambda k: 1.2 + 4 * k * k, BRONZE, 0.1, 0.95)
    return A.img(sh=(15, 29, 12, 2))


def cocoon(v):
    """Something the threads have been over, and over"""
    A = Art(S, S, 198 + v)
    if v == 0:
        A.ball(16, 18, 7, 12, MYC, 0.1, 0.9)
        for y in range(8, 30, 3):
            m = (np.abs(A.yy - y - np.sin(A.xx * 0.5) * 1.2) < 0.6) & (A.a[..., 3] > 0)
            A.a[m, :3] = MYC[4]
        A.dots([(14, 13), (18, 13)], TEAL[5])
    else:
        A.ball(16, 23, 13, 6, MYC, 0.1, 0.9)
        for x in range(4, 30, 3):
            m = (np.abs(A.xx - x - np.sin(A.yy * 0.5) * 1.2) < 0.6) & (A.a[..., 3] > 0)
            A.a[m, :3] = MYC[4]
    return A.img(TEAL[3], 2, 50, sh=(16, 29, 11, 3))


def snuffer_sign():
    """Stencilled in white on black iron: a candle under a cup"""
    A = Art(S, S, 210)
    rect_a(A, 4, 5, 27, 26, ramp("#0c0c10", "#1a1a20", "#2c2c34"), 0.7)
    w = (225, 225, 215)
    for y in range(9, 14):
        for x in range(13 - (y - 9), 19 + (y - 9)):
            A.dots([(x, y)], w)
    A.dots([(15, 7), (16, 7), (15, 8), (16, 8)], w)
    for y in range(17, 24):
        A.dots([(14, y), (15, y), (16, y), (17, y)], w)
    A.dots([(15, 15), (16, 15)], ROSE[2])
    return A.img()


def dead_lamps():
    """A heap of lamps, every one put out"""
    A = Art(S, S, 211)
    p = ramp("#14181e", "#242c34", "#38444e", "#5a6a74", "#8a9ca4")
    for x, y, r in ((8, 24, 5), (22, 25, 5), (15, 25, 5), (11, 17, 5), (19, 18, 4.6), (15, 11, 4.4)):
        A.ball(x, y, r, r, p, 0, 1)
        A.dots([(x - 1, y - r), (x, y - r), (x + 1, y - r)], BRONZE[2])
    return A.img(sh=(16, 29, 13, 3))


def padlight():
    A = Art(S, S, 214)
    A.ball(16, 16, 9, 9, STEEL, 0.15, 0.6)
    A.ball(16, 16, 6.5, 6.5, ramp("#4c8c9c", "#8ce0e4", "#d8ffff", "#ffffff"), 0.2, 1.1)
    for a in range(0, 360, 60):
        A.dots([(16 + math.cos(math.radians(a)) * 8, 16 + math.sin(math.radians(a)) * 8)], STEEL[5])
    return A.img((190, 244, 255), 4, 90)


def ladder_stone():
    """Steps cut between two ledges"""
    A = Art(S, S, 212)
    for i in range(5):
        y = 2 + i * 6
        rect_a(A, 3, y, 28, y + 5, ramp("#1c2030", "#30374c", "#4c566e", "#75829a"), 0.95 - i * 0.1)
        A.a[(A.yy == y + 5) & (A.xx >= 3) & (A.xx <= 28)] = (*ROCKP[0], 255)
    return A.img(ink=False)


def flower_bed():
    A = Art(S, S, 213)
    rect_a(A, 1, 12, 30, 28, WOOD, 0.6)
    rect_a(A, 3, 14, 28, 26, LOAM, 0.4)
    for i in range(9):
        x, y = 5 + (i % 5) * 5.4, 18 + (i // 5) * 6
        A.tube([(x, y + 3), (x, y - 2)], 0.7, STEM)
        A.cap(x, y - 2, 3, 3, 1, DEEP, gillpal=[TEAL, AMBER][i % 2])
    return A.img(TEAL[3], 2, 50)


def item_cap(pal, gl, seed):
    A = Art(S, S, seed)
    A.tube([(15, 27), (17, 19)], 2, STEM)
    A.cap(17, 18, 10, 9, 4, pal, gillpal=gl, spots=4)
    return A.img(gl[3], 2, 50)


def jar(gl):
    A = Art(S, S, 220)
    A.ball(16, 19, 7, 8, ramp("#28404c", "#587888", "#94b8c4", "#d8f0f4"), 0.2, 1)
    m = (np.hypot((A.xx - 16) / 5.4, (A.yy - 21) / 5.2) < 1)
    A.put(m, 0.5 + 0.4 * np.sin(A.xx * 1.1 + A.yy), gl[2:], edge=False)
    rect_a(A, 11, 8, 20, 11, WOOD, 0.8)
    return A.img(gl[3], 2, 60)


def tuning():
    """A Builders' key: a fork of bronze with a lit bead"""
    A = Art(S, S, 221)
    A.tube([(8, 26), (17, 15)], 1.7, BRONZE)
    A.tube([(16, 16), (14, 8), (21, 3)], 1.2, BRONZE)
    A.tube([(16, 16), (24, 15), (28, 9)], 1.2, BRONZE)
    A.ball(16.5, 15.5, 3, 3, TEAL, 0.4, 1.1)
    return A.img(TEAL[3], 2, 70)


# ================= what lives there =================
def moth(d, frame, pal, gl):
    A = Art(S, S, 300)
    up = frame % 2
    cx, cy = 16, 15 + up
    w = 9 if not up else 6
    if d in "sn":
        for s in (-1, 1):
            A.ball(cx + s * (w * 0.62), cy - 2 + up * 2, w * 0.62, 5.6 - up, pal, 0.2, 1)
            A.ball(cx + s * (w * 0.45), cy + 5, w * 0.42, 3.6, pal, 0.1, 0.8)
            A.dots([(cx + s * w * 0.65, cy - 2 + up * 2), (cx + s * w * 0.65 + 1, cy - 2 + up * 2)], gl[5])
        A.tube([(cx, cy - 4), (cx, cy + 6)], lambda k: 1.8 - 0.6 * k, STEM)
        A.dots([(cx - 2, cy - 7), (cx + 2, cy - 7), (cx - 1, cy - 6), (cx + 1, cy - 6)], gl[4])
    else:
        s = 1 if d == "e" else -1
        A.ball(cx - s * 2, cy - 4 + up * 4, 5, 6 - up * 2, pal, 0.2, 1)
        A.dots([(cx - s * 2, cy - 4 + up * 4)], gl[5])
        A.tube([(cx - s * 5, cy + 4), (cx + s * 5, cy + 1)], 1.7, STEM)
        A.dots([(cx + s * 7, cy - 2), (cx + s * 6, cy - 1)], gl[4])
    A.dots([(cx, cy + 7)], gl[5])
    return A.img(gl[3], 3, 70)


def snail(d, dead=False):
    A = Art(S, S, 310)
    body = ramp("#2a3a4c", "#486478", "#7498a4", "#b0ccc8")
    if d in "ew":
        s = 1 if d == "e" else -1
        A.tube([(16 - s * 11, 27), (16, 27), (16 + s * 10, 26), (16 + s * 12, 21)], lambda k: 1.2 + 2 * math.sin(math.pi * min(1, k * 0.9 + 0.1)), body, 0.2, 1)
        for k in (0, 2.4):
            A.dots([(16 + s * (11 + k), 18), (16 + s * (11 + k), 17)], body[3])
            A.dots([(16 + s * (11 + k), 16)], TEAL[5])
        A.ball(16 - s * 2, 18, 9, 8.6, DEEP, 0.1, 1)
        for i in range(60):
            a = i * 0.21
            r = 7.6 - i * 0.12
            A.dots([(16 - s * 2 + math.cos(a) * r * s, 18 + math.sin(a) * r)], TEAL[3 if i % 4 else 5])
    else:
        A.ball(16, 27, 6, 3.4, body, 0.2, 1)
        A.ball(16, 18, 8, 9, DEEP, 0.1, 1)
        for r in (7, 4.4, 2):
            m = np.abs(np.hypot(A.xx - 16, (A.yy - 18) * 0.9) - r) < 0.6
            A.a[m] = (*TEAL[3], 255)
        if d == "s":
            A.ball(16, 27, 4, 3, body, 0.3, 1)
            A.dots([(13, 23), (19, 23)], TEAL[5])
            A.dots([(13, 24), (19, 24)], body[3])
    im = A.img(None if dead else TEAL[3], 2, 60, sh=(16, 29, 12, 2))
    return im.transpose(Image.FLIP_TOP_BOTTOM) if dead else im


def grown(d, dead=False):
    """Somebody the camp lost, with the growth all through them"""
    A = Art(S, S, 320)
    suit = ramp("#1c2c44", "#2c4870", "#4870a0", "#78a0c8")
    skin = ramp("#4a4050", "#6e6072", "#948698", "#c0b4bc")
    s = {"e": 1, "w": -1}.get(d, 0)
    for k in (-1, 1):
        A.tube([(16 + k * (2.6 if not s else 1.2), 21), (16 + k * 3, 30)], 1.9, suit, 0.0, 0.8)
        A.tube([(16 + k * (4.5 if not s else 1), 13), (16 + k * (6.5 if not s else 0) + s * 5, 18), (16 + k * (6 if not s else 1) + s * 8, 21)], 1.5, suit)
        A.ball(16 + k * (6 if not s else 1) + s * 8, 22, 1.6, 1.6, skin)
    A.tube([(16, 13), (16, 21)], 4 if not s else 3.2, suit, 0.1, 0.9)
    A.ball(16 + s, 8, 4, 4.4, skin, 0.1, 0.9)
    # caps through the shoulder and the crown, and one eye gone to light
    A.cap(16 - s * 2 - (2 if not s else 0), 5, 5, 4.4, 2, DUSK, gillpal=TEAL, spots=2)
    A.cap(20 if not s else 16 - s * 3, 12, 3.4, 3, 1.4, DUSK, gillpal=TEAL)
    A.cap(11 if not s else 15, 17, 2.4, 2, 1, DUSK, gillpal=TEAL)
    if d == "s":
        A.dots([(14, 9), (18, 9)], TEAL[5])
        A.dots([(15, 14), (16, 16), (17, 18), (14, 18)], MYC[4])
    elif s:
        A.dots([(16 + s * 4, 9)], TEAL[5])
    im = A.img(TEAL[3], 2, 60, sh=(16, 30, 7, 2))
    return im.rotate(90) if dead else im


def beast_stalker(d, step=0, dead=False):
    """64 by 64: the wickstalker, long-legged, eyeless, with a lure"""
    A = Art(64, 64, 330)
    pal = ramp("#08080e", "#14141e", "#232434", "#383a50", "#585c78", "#8a90ac")
    s = {"e": 1, "w": -1}.get(d, 0)
    cx, cy = 32, 32
    legs = []
    for k in (-1, 1):
        for i, (r, h) in enumerate(((13, 5), (18, 0), (12, -4))):
            st = (1.5 if (i + (k > 0) + step) % 2 else -1.5)
            if s:
                x0 = cx + (i - 1) * 7
                legs.append([(x0, cy + 4), (x0 + k * 3 + (i - 1) * 7, cy - 13 + abs(i - 1) * 3), (x0 + (i - 1) * 9 + k * 3 + st, 58 - (k < 0) * 3)])
            else:
                legs.append([(cx + k * 5, cy + i * 3 - 2), (cx + k * (r + 6), cy - 14 + i * 5), (cx + k * (r + 9) + st, 56 - i * 5 + (4 if d == "s" else 0))])
    for q in legs:
        A.tube(q, lambda k: 2.5 - 1.7 * k, pal, 0.1, 0.95)
    if s:
        A.ball(cx - s * 9, cy + 2, 13, 9, pal, 0.05, 0.9)
        A.ball(cx + s * 7, cy + 3, 9, 7, pal, 0.1, 1)
        A.ball(cx + s * 16, cy + 6, 7, 5.4, pal, 0.1, 1)
        m = (A.yy > cy + 7) & (A.yy < cy + 10) & (np.abs(A.xx - (cx + s * 18)) < 5)
        A.put(m, 0.2, ROSE)
        A.dots([(cx + s * (14 + q * 2), cy + 9 + (q % 2)) for q in range(5)], STEM[5])
        A.tube([(cx + s * 12, cy + 1), (cx + s * 15, cy - 16), (cx + s * 25, cy - 8)], 0.9, pal, 0.3, 1)
        lx, ly = cx + s * 25, cy - 6
        ridge = [(cx - s * (16 - q * 5), cy - 6 + abs(q - 2)) for q in range(5)]
    else:
        A.ball(cx, cy - (3 if d == "s" else -3), 11, 12, pal, 0.05, 0.9)
        A.ball(cx, cy + (9 if d == "s" else -9), 8.5, 7, pal, 0.1, 1)
        if d == "s":
            m = (np.hypot((A.xx - cx) / 6, (A.yy - cy - 13) / 2.4) < 1)
            A.put(m, 0.15, ROSE)
            A.dots([(cx - 5 + q * 2, cy + 12 + (q % 2)) for q in range(6)], STEM[5])
        A.tube([(cx, cy + (4 if d == "s" else -8)), (cx + 2, cy - 16), (cx + 9, cy + (2 if d == "s" else -14))], 0.9, pal, 0.3, 1)
        lx, ly = (cx + 9, cy + 4) if d == "s" else (cx + 9, cy - 13)
        ridge = [(cx, cy - 12 + q * 4) for q in range(4)]
    if not dead:
        A.ball(lx, ly, 3.2, 3.6, AMBER, 0.55, 1.1)
        A.dots(ridge, VIOLET[3])
    im = A.img(sh=(32, 57, 22, 5))
    if dead:
        t = im.rotate(180)
        return shadow(t, 32, 50, 22, 6)
    return halo(im, (255, 180, 80), 5, 110, only=mask_only(im, int(lx) - 4, int(ly) - 4, int(lx) + 5, int(ly) + 6))


def beast_mosshorn(d, step=0, dead=False):
    """64 by 64: the mosshorn, a grazer with a garden on its back"""
    A = Art(64, 64, 340)
    pal = ramp("#1e2430", "#343e50", "#505e72", "#788a98", "#a8bcc0")
    s = {"e": 1, "w": -1}.get(d, 0)
    st = 1.5 if step else -1.5
    if s:
        for x, q in ((-13, 1), (-8, -1), (8, 1), (13, -1)):
            A.tube([(32 + s * x, 44), (32 + s * x + q * st, 58)], 2.8, pal, 0.0, 0.8)
        A.ball(32 - s * 1, 38, 19, 11.5, pal, 0.1, 0.95)
        A.tube([(32 + s * 15, 36), (32 + s * 22, 34)], 5, pal)
        A.ball(32 + s * 24, 37, 7, 6, pal, 0.15, 1)
        A.tube([(32 + s * 22, 32), (32 + s * 18, 20), (32 + s * 27, 14)], lambda k: 2 - 1.3 * k, BONE)
        A.tube([(32 + s * 25, 32), (32 + s * 28, 22), (32 + s * 31, 20)], lambda k: 1.6 - 1.0 * k, BONE)
        A.dots([(32 + s * 27, 36), (32 + s * 27, 37)], AMBER[5])
        gx = [32 - s * 14, 32 - s * 7, 32 + s * 0, 32 + s * 7]
        gy = [29, 27, 27, 28]
    else:
        f = 1 if d == "s" else -1
        for x in (-9, 9):
            A.tube([(32 + x, 44), (32 + x + (st if x > 0 else -st) * 0.4, 58)], 3, pal, 0.0, 0.8)
        A.ball(32, 37, 14, 14, pal, 0.1, 0.95)
        if f > 0:
            A.ball(32, 44, 7, 7.5, pal, 0.2, 1)
            A.dots([(29, 42), (35, 42)], AMBER[5])
            A.dots([(30, 49), (34, 49)], pal[0])
        for k in (-1, 1):
            A.tube([(32 + k * 5, 38), (32 + k * 13, 30), (32 + k * 12, 18)], lambda q: 2 - 1.3 * q, BONE)
        gx, gy = [25, 32, 39], [27, 25, 27]
    for i, (x, y) in enumerate(zip(gx, gy)):
        A.ball(x, y + 2, 5, 3, MOSS, 0.1, 0.8)
        h = [7, 11, 8, 5][i % 4]
        A.tube([(x, y + 1), (x + 1, y - h)], 1.2, STEM)
        A.cap(x + 1, y - h, [4.4, 6, 5, 3.6][i % 4], [4, 5, 4, 3][i % 4], 2, [DEEP, PLUM][i % 2], gillpal=[TEAL, VIOLET][i % 2], spots=1)
    im = A.img(None if dead else TEAL[3], 3, 50, sh=(32, 58, 20, 4))
    return im.transpose(Image.FLIP_TOP_BOTTOM) if dead else im


# ================= the sheets =================
def halves(name, frames, delay=None):
    """A thing two tiles high: its lower half under its own name, its upper as name_top"""
    return [(name, 1, [f.crop((0, 32, 32, 64)) for f in frames], delay), (name + "_top", 1, [f.crop((0, 0, 32, 32)) for f in frames], delay)]


def sheet_ground():
    loam, moss, web, way = loam_tex(), moss_tex(), web_tex(), way_tex()
    waters = [water_tex(f) for f in range(4)]
    st = cut_tiles(loam, "loam_") + cut_tiles(moss, "moss_") + cut_tiles(web, "web_") + cut_tiles(way, "way_") + cut_tiles(flag_tex(), "flag_") + cut_tiles(plank_tex(), "plank_")
    for i, (p, dk) in enumerate((("sinka", 0.75), ("sinkb", 0.55), ("sinkc", 0.4))):
        st += cut_tiles(loam_tex(seed=2 + i) * np.array([0.8, 0.95, 1.12]) * (dk + 0.18), p + "_")
    w = [cut_tiles(t, "pool_") for t in waters]
    st += [(w[0][i][0], 1, [w[f][i][2][0] for f in range(4)], 7) for i in range(16)]
    st += blend(loam, moss, "mossy", 41) + blend(loam, web, "webby", 43) + blend(loam, way, "wayside", 45, rim=BONE[1])
    b = [blend(loam, t, "shore", 47, depth=TEAL[4]) for t in waters]
    st += [(b[0][i][0], 1, [b[f][i][2][0] for f in range(4)], 7) for i in range(len(b[0]))]
    st += cut_tiles(table_tex(), "table_")
    write("gloam_ground", S, st, 32)


def sheet_objects():
    st = []
    kinds = {"teal": (DEEP, TEAL), "violet": (PLUM, VIOLET), "amber": (EMBER, AMBER)}
    for n, (p, g) in kinds.items():
        for k in range(4):
            st.append((f"caps_{n}{k + 1}", 1, [glowcaps(k, p, g, 10 + k * 3)], None))
            st.append((f"caps_{n}{k + 1}p", 1, [glowcaps(3, p * 0.7, g * 0.6, 30 + k)], None))
    st += [("puffs", 1, [puffs()], None), ("puffs_burst", 1, [puffs(True)], None), ("fern1", 1, [fern(0)], None), ("fern2", 1, [fern(1)], None), ("fern3", 1, [fern(0, VIOLET)], None), ("fern4", 1, [fern(1, AMBER)], None),
           ("reeds", 1, [reeds()], None), ("coral1", 1, [coral(0)], None), ("coral2", 1, [coral(1)], None), ("root1", 1, [rootsprite(0)], None), ("root2", 1, [rootsprite(1)], None), ("root3", 1, [rootsprite(2)], None),
           ("lichen1", 1, [lichen(0)], None), ("lichen2", 1, [lichen(1)], None), ("lichen3", 1, [lichen(2)], None), ("shelf1", 1, [shelf(0)], None), ("shelf2", 1, [shelf(1)], None), ("threads", 1, [threads()], None),
           ("snare", 1, [snare()], None), ("snare1", 1, [snare()], None), ("snare0", 1, [snare(False)], None), ("drift", 1, [driftlight(f) for f in range(4)], 5)]
    st += halves("lamppost", [lamp_post(0), lamp_post(1)], 8) + halves("lamppost_out", [lamp_post(0, False)]) + halves("lamppost_broken", [lamp_post(broken=True)])
    st += [("lamp", 1, [hand_lamp(AMBER, False)], None), ("lamp-on", 1, [hand_lamp(AMBER)], None), ("lamp_teal", 1, [hand_lamp(TEAL, False)], None), ("lamp_teal-on", 1, [hand_lamp(TEAL)], None), ("lampstring", 1, [lamp_string(0), lamp_string(1)], 9),
           ("kiln", 1, [kiln()], None), ("kiln_lit", 1, [kiln(True)], None), ("globes", 1, [globes()], None), ("vat", 1, [vat()], None), ("mossbed", 1, [bed_moss()], None), ("effigy", 1, [effigy()], None), ("bed_lamps", 1, [flower_bed()], None)]
    st += halves("tablet", [tablet()]) + halves("tablet2", [tablet(1)]) + halves("column", [column()])
    for k in ("saffra", "cinder", "verdance", "merrow", "carrow", "vesper", "gloam", "vane", "isenmark"):
        st.append((f"globe_{k}", 1, [globe(k, f) for f in range(4)], 6))
    st += [("socket", 1, [socket()], None), ("samples", 1, [sample_rack()], None), ("recorder", 1, [recorder()], None), ("cocoon1", 1, [cocoon(0)], None), ("cocoon2", 1, [cocoon(1)], None), ("snuffer_sign", 1, [snuffer_sign()], None), ("dead_lamps", 1, [dead_lamps()], None), ("padlight", 1, [padlight()], None), ("steps", 1, [ladder_stone()], None),
           ("item_teal", 1, [item_cap(DEEP, TEAL, 230)], None), ("item_violet", 1, [item_cap(PLUM, VIOLET, 231)], None), ("item_amber", 1, [item_cap(EMBER, AMBER, 232)], None), ("jar_teal", 1, [jar(TEAL)], None), ("jar_amber", 1, [jar(AMBER)], None), ("key", 1, [tuning()], None)]
    write("gloam", S, st)


def sheet_big():
    st = [(f"skylight{v + 1}", 1, [skylight(v)], None) for v in range(3)] + [(f"parasol{v + 1}", 1, [parasol(v)], None) for v in range(3)] + [(f"shelftrunk{v + 1}", 1, [shelftrunk(v)], None) for v in range(2)]
    st += [(f"choir{v + 1}", 1, [choir(v, f) for f in range(4)], 6) for v in range(2)] + [(f"hearthcap{v + 1}", 1, [hearthcap(v)], None) for v in range(2)]
    st += [("mother", 1, [mother_lamp(f) for f in range(4)], 5), ("sun", 1, [sun(f) for f in range(8)], 4), ("tent", 1, [tent()], None), ("tent_torn", 1, [tent(True)], None)]
    write("gloam_big", (BW, BH), st, 8)


def sheet_mobs():
    st = []
    for n, p, g in (("moth", DEEP, TEAL), ("moth_violet", PLUM, VIOLET), ("moth_amber", EMBER, AMBER)):
        st.append((n, 4, [moth(d, f, p, g) for f in range(2) for d in "snew"], 2))
        st.append((n + "_dead", 1, [moth("s", 1, p * 0.6, g * 0.6)], None))
    st += [("snail", 4, [snail(d) for d in "snew"], None), ("snail_dead", 1, [snail("e", True)], None), ("grown", 4, [grown(d) for d in "snew"], None), ("grown_dead", 1, [grown("s", True)], None)]
    write("gloam_mob", S, st)
    st = [("stalker", 4, [beast_stalker(d, f) for f in range(2) for d in "snew"], 4), ("stalker_dead", 1, [beast_stalker("e", 0, True)], None),
          ("mosshorn", 4, [beast_mosshorn(d, f) for f in range(2) for d in "snew"], 6), ("mosshorn_dead", 1, [beast_mosshorn("e", 0, True)], None)]
    write("gloam_beast", 64, st, 8)


SHEETS = {
    "ground": sheet_ground,
    "orrery": lambda: write("gloam_orrery", S, cut_tiles(orrery_tex(), "o"), 21),
    "rock": lambda: write("gloam_rock", 40, rock_piece(ROCKP, 401, crest=TEAL[3]), 6),
    "ledge": lambda: write("gloam_ledge", 40, rock_piece(ramp("#12131c", "#1e2232", "#30364c", "#48506a", "#6a748e", "#98a4bc"), 411, face=9, crest=TEAL[2]), 6),
    "stem": lambda: write("gloam_stem", S, stem_piece(), 6),
    "stone": lambda: write("gloam_stone", S, stone_piece(), 6),
    "objects": sheet_objects,
    "big": sheet_big,
    "mobs": sheet_mobs,
}


def main():
    for k in sys.argv[1:] or SHEETS:
        SHEETS[k]()


if __name__ == "__main__":
    main()
