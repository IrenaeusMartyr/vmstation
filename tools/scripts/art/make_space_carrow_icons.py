#!/usr/bin/env python3
"""Draws Carrow, the dead world with the Builders' city on it (docs/2026-12-21-frontier.md), into
client/public/assets/icons/vm/space/carrow*.png.

  carrow_ground  32 by 32: regolith in three shades, each with thirteen variants; the marks people leave in it
  carrow_floor   32 by 32: the city's paving, whole, cracked and drifted over; the inlay that is let into it, a piece
                 for each way a line can run; the ward's border; frozen air; foundry grating
  carrow_court   the Lamp Court's floor, one state a tile (court_<col>_<row>, 27 across), the amphitheatre's
                 tiers (tier_<col>_<row>, 25 across) and the Gate's threshold (gate_<col>_<row>, 15 by 9)
  carrow_wall    32 by 32: the masonry, in the corner states walls are joined from
  carrow_rock    40 by 40: the hills, in the same corner states, a little larger than their tile
  carrow_crater  224 by 224: craters, and the shadows long things throw
  carrow_big     64 by 128: colossi, columns, racks and whatever else stands taller than a person
  carrow_huge    192 by 32: the Great Lamp, the star-engine, the Gate and the unfinished colossus, cut into rows a tile
                 high (lamp_0 at the foot), so that the top of one is still seen when its foot is out of view
  carrow         32 by 32: furniture, relics, levers, plates, what the expedition left, things to carry off
  carrow_mobs    64 by 64, four directions: the sentinels

Solid things are modelled, not painted: each is built of balls, turned shapes, blocks and rings with a depth and a
slope at every pixel, lit from the upper left, and brought down to a short run of colours.

Run it from anywhere: python3 tools/scripts/art/make_space_carrow_icons.py [the sheets to write, or all of them]
"""
import json
import math
import os
import sys

import numpy as np
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..")
OUT = os.path.join(ROOT, "client", "public", "assets", "icons", "vm", "space")


def H(s):
    s = s.lstrip("#")
    return np.array([int(s[i : i + 2], 16) for i in (0, 2, 4)], float)


def ramp(*cs):
    return np.array([H(c) for c in cs])


STONE = ramp("#23252f", "#3a3c48", "#575862", "#7a7879", "#9d988f", "#bfb8a8", "#dcd5c2", "#f4eedc")
GREYSTONE = ramp("#1c1e27", "#2c2f3a", "#40444f", "#575b66", "#71757e", "#8d9096", "#a9abae", "#c4c5c4")
BRONZE = ramp("#22160e", "#3d2814", "#5e3f1b", "#855d26", "#ab7e35", "#cda04c", "#e8c774", "#fbeab0")
VERDI = ramp("#13211f", "#1f3a34", "#2e564b", "#437565", "#5f9682", "#82b69f", "#abd3bd", "#d4ecdb")
IRON = ramp("#12141b", "#1f232d", "#303641", "#464d5a", "#626a77", "#838b96", "#a8afb6", "#d0d5d8")
LAMP = ramp("#07302a", "#0b5746", "#129068", "#25c98a", "#5ff0ae", "#a8ffd4", "#dcfff0", "#ffffff")
FLAME = ramp("#7a2d08", "#b54a0c", "#e67512", "#ffa227", "#ffc84c", "#ffe58a", "#fff6cc", "#ffffff")
GLASS = ramp("#0d2b33", "#15454d", "#21656a", "#358987", "#58aea4", "#8acfc0", "#bfeadc", "#ecfff6")
ICE = ramp("#25405e", "#3a6186", "#5785aa", "#7ea9c8", "#a6cadf", "#c8e2ee", "#e3f3f8", "#ffffff")
WHITE = ramp("#30343c", "#4d535d", "#707783", "#969daa", "#b8bfc9", "#d5dae0", "#ebeef1", "#ffffff")
ORANGE = ramp("#3a1606", "#66280a", "#97400f", "#c75c18", "#ea7d2b", "#ffa352", "#ffc88c", "#ffe9cd")
RED = ramp("#2a0a0c", "#4a1114", "#74191d", "#a22a2b", "#cb443d", "#e76b5c", "#f59b8a", "#ffd0c4")
BLACK = ramp("#07080c", "#0d0f15", "#151821", "#1f232e", "#2b303d", "#3b4150", "#50576a", "#6d7589")
LIGHT = np.array([-0.46, -0.62, 0.635])


def noise(w, h, scale, seed):
    """Smooth value noise, 0 to 1"""
    r = np.random.RandomState(seed)
    gw, gh = int(w / scale) + 3, int(h / scale) + 3
    g = r.rand(gh, gw)
    y, x = np.mgrid[0:h, 0:w] / scale
    xi, yi = x.astype(int), y.astype(int)
    fx, fy = x - xi, y - yi
    fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    return (g[yi, xi] * (1 - fx) + g[yi, xi + 1] * fx) * (1 - fy) + (g[yi + 1, xi] * (1 - fx) + g[yi + 1, xi + 1] * fx) * fy


class Solid:
    """A picture with a depth and a slope at every pixel"""

    def __init__(self, w, h, seed=1):
        self.w, self.h = w, h
        self.z = np.full((h, w), -1e9)
        self.n = np.zeros((h, w, 3))
        self.n[..., 2] = 1
        self.pal = np.zeros((h, w), int)
        self.bias = np.zeros((h, w))
        self.flat = np.zeros((h, w))  # 1 where it gives its own light
        self.pals = []
        self.seed = seed
        self.y, self.x = np.mgrid[0:h, 0:w] + 0.5

    def _pal(self, p):
        for i, q in enumerate(self.pals):
            if q is p:
                return i
        self.pals.append(p)
        return len(self.pals) - 1

    def put(self, mask, z, nx, ny, nz, pal, bias=0.0, glow=None):
        z = np.broadcast_to(z, mask.shape)
        m = mask & (z > self.z)
        self.z[m] = z[m]
        for i, c in enumerate((nx, ny, nz)):
            self.n[..., i][m] = np.broadcast_to(c, mask.shape)[m]
        self.pal[m] = self._pal(pal)
        self.bias[m] = np.broadcast_to(bias, mask.shape)[m]
        self.flat[m] = 0 if glow is None else np.broadcast_to(glow, mask.shape)[m]
        return m

    def ball(self, cx, cy, rx, ry, z=0, pal=STONE, rz=None, bias=0.0, glow=None, keep=None):
        rz = rz or min(rx, ry)
        dx, dy = (self.x - cx) / rx, (self.y - cy) / ry
        d = dx * dx + dy * dy
        m = d <= 1
        if keep is not None:
            m &= keep
        s = np.sqrt(np.clip(1 - d, 0, 1))
        nx, ny, nz = dx / rx, dy / ry, s / rz + 1e-6
        k = np.sqrt(nx * nx + ny * ny + nz * nz)
        return self.put(m, z + rz * s, nx / k, ny / k, nz / k, pal, bias, glow)

    def lathe(self, cx, prof, z=0, pal=STONE, bias=0.0, squash=1.0, keep=None, glow=None):
        """Something turned on a wheel: (y, radius) from the top down"""
        ys = [p[0] for p in prof]
        rs = [p[1] for p in prof]
        r = np.interp(self.y, ys, rs)
        slope = np.interp(self.y + 0.5, ys, rs) - np.interp(self.y - 0.5, ys, rs)
        dx = (self.x - cx) / np.maximum(r, 0.01)
        m = (np.abs(dx) <= 1) & (self.y >= ys[0]) & (self.y <= ys[-1])
        if keep is not None:
            m &= keep
        c = np.sqrt(np.clip(1 - dx * dx, 0, 1))
        ny = -slope
        k = np.sqrt(1 + ny * ny)
        return self.put(m, z + c * r * squash, dx / k, ny / k, c / k + 1e-6, pal, bias, glow)

    def limb(self, x0, y0, x1, y1, r0, r1, z0=0, z1=None, pal=STONE, bias=0.0, glow=None):
        z1 = z0 if z1 is None else z1
        vx, vy = x1 - x0, y1 - y0
        L = vx * vx + vy * vy + 1e-6
        t = np.clip(((self.x - x0) * vx + (self.y - y0) * vy) / L, 0, 1)
        r = r0 + (r1 - r0) * t
        dx, dy = (self.x - x0 - vx * t) / r, (self.y - y0 - vy * t) / r
        d = dx * dx + dy * dy
        s = np.sqrt(np.clip(1 - d, 0, 1))
        return self.put(d <= 1, z0 + (z1 - z0) * t + r * s, dx, dy, s + 1e-6, pal, bias, glow)

    def ring(self, cx, cy, R, r, z=0, pal=BRONZE, sy=1.0, a0=None, a1=None, bias=0.0, glow=None):
        """A ring facing us; a0 to a1 in degrees, clockwise from east, for only part of it"""
        dx, dy = self.x - cx, (self.y - cy) / sy
        d = np.hypot(dx, dy) + 1e-6
        t = (d - R) / r
        m = np.abs(t) <= 1
        if a0 is not None:
            a = np.degrees(np.arctan2(dy, dx)) % 360
            m &= ((a - a0) % 360) <= (a1 - a0) % 360
        s = np.sqrt(np.clip(1 - t * t, 0, 1))
        return self.put(m, z + r * s, dx / d * t, dy / d * t, s + 1e-6, pal, bias, glow)

    def block(self, x0, y0, x1, y1, z=0, top=0, pal=STONE, bias=0.0, bevel=1):
        """A box seen from in front and a little above: its face, and `top` rows of its top"""
        x, y = self.x, self.y
        face = (x >= x0) & (x < x1) & (y >= y0 + top) & (y < y1)
        self.put(face, z, 0, 0.28, 0.96, pal, bias)
        if top:
            self.put((x >= x0) & (x < x1) & (y >= y0) & (y < y0 + top), z, -0.12, -0.75, 0.65, pal, bias)
        if bevel:
            self.put(face & (x < x0 + bevel), z + 0.01, -0.7, 0, 0.7, pal, bias)
            self.put(face & (x >= x1 - bevel), z + 0.01, 0.8, 0.1, 0.6, pal, bias)
            self.put(face & (y >= y1 - bevel), z + 0.02, 0, 0.8, 0.6, pal, bias)

    def poly(self, pts, z=0, normal=(0, 0.2, 0.98), pal=STONE, bias=0.0, glow=None):
        return self.put(self.inside(pts), z, *normal, pal, bias, glow)

    def inside(self, pts):
        m = np.zeros((self.h, self.w), bool)
        n = len(pts)
        for i in range(n):
            (ax, ay), (bx, by) = pts[i], pts[(i + 1) % n]
            if ay == by:
                continue
            c = ((ay > self.y) != (by > self.y)) & (self.x < (bx - ax) * (self.y - ay) / (by - ay) + ax)
            m ^= c
        return m

    def etch(self, mask, by=-0.25):
        self.bias[mask & (self.z > -1e8)] += by

    def inlay(self, mask, pal, tone=None):
        """What is let into a surface keeps its shape and changes its colour"""
        m = mask & (self.z > -1e8)
        self.pal[m] = self._pal(pal)
        if tone is not None:
            self.flat[m] = tone

    def seg(self, x0, y0, x1, y1, r=0.6):
        vx, vy = x1 - x0, y1 - y0
        t = np.clip(((self.x - x0) * vx + (self.y - y0) * vy) / (vx * vx + vy * vy + 1e-6), 0, 1)
        return np.hypot(self.x - x0 - vx * t, self.y - y0 - vy * t) <= r

    def cut(self, mask):
        self.z[mask] = -1e9

    def snap(self, y, amp, seed, above=True, tilt=0.0):
        """Broken across at a height, on a jagged line, with the raw stone showing pale along the break"""
        edge = y + (noise(self.w, 1, 5, seed)[0] - 0.5) * amp * 2 + (noise(self.w, 1, 2, seed + 1)[0] - 0.5) * amp * 0.7 + (np.arange(self.w) - self.w / 2) * tilt
        gone = self.y < edge if above else self.y > edge
        raw = np.abs(self.y - edge) < 3.2
        self.cut(gone)
        self.bias[raw] += 0.16 * (noise(self.w, self.h, 2, seed + 2)[raw] - 0.1)

    def image(self, outline=True, grain=0.05, ink=None):
        solid = self.z > -1e8
        tone = 0.2 + 0.8 * np.clip((self.n * LIGHT).sum(-1), 0, 1) + self.bias
        # where something nearer stands beside it there is a dark line, and a soft one further off
        for d, k in ((1, 0.2), (2, 0.09), (3, 0.05)):
            for dx, dy in ((d, 0), (-d, 0), (0, d), (0, -d)):
                o = np.roll(self.z, (dy, dx), (0, 1))
                tone -= np.where((o - self.z > 1.2 * d) & solid & (o > -1e8), k * np.clip((o - self.z) / 8, 0.35, 1), 0)
        tone += (noise(self.w, self.h, 2.2, self.seed) - 0.5) * grain * 2 + (noise(self.w, self.h, 7, self.seed + 9) - 0.5) * grain * 1.6
        tone = np.where(self.flat > 0, self.flat, tone)
        out = np.zeros((self.h, self.w, 4))
        for i, p in enumerate(self.pals):
            m = solid & (self.pal == i)
            k = np.clip(np.round(tone * (len(p) - 1)), 0, len(p) - 1).astype(int)
            out[m, :3] = p[k][m]
        out[solid, 3] = 255
        if outline:
            near = np.zeros_like(solid)
            near[1:] |= solid[:-1]
            near[:-1] |= solid[1:]
            near[:, 1:] |= solid[:, :-1]
            near[:, :-1] |= solid[:, 1:]
            e = near & ~solid
            out[e] = (*(ink if ink is not None else H("#14151d")), 255)
        return Image.fromarray(out.clip(0, 255).astype("uint8"), "RGBA")


def glow_over(im, cx, cy, r, col, a=110, sy=1.0):
    """A soft light laid over (and round) a picture"""
    w, h = im.size
    y, x = np.mgrid[0:h, 0:w] + 0.5
    d = np.hypot(x - cx, (y - cy) / sy) / r
    k = np.clip(1 - d, 0, 1) ** 2 * a / 255
    A = np.asarray(im).astype(float)
    base = A[..., 3:] / 255
    c = np.array(col, float)
    rgb = A[..., :3] * (1 - k[..., None]) + c * k[..., None]
    rgb = np.where(base > 0, rgb, c)
    al = np.maximum(A[..., 3], k * 255)
    return Image.fromarray(np.dstack([rgb, al]).clip(0, 255).astype("uint8"), "RGBA")


def laid_shadow(im, foot, length=0.8, a=150):
    """The shadow a standing thing throws down and to the right, for the floor under it. `foot` is the row it stands on"""
    w, h = im.size
    A = np.asarray(im)[..., 3] > 100
    out = np.zeros((h * 2, w * 3, 4), "uint8")
    ys, xs = np.nonzero(A)
    for y, x in zip(ys, xs):
        up = max(0, foot - y) * length
        for k in (0, 1):
            X, Y = int(x + up) + k, int(foot + up * 0.55)
            if 0 <= X < w * 3 and 0 <= Y < h * 2:
                out[Y, X] = (6, 7, 14, a)
                if Y + 1 < h * 2:
                    out[Y + 1, X] = (6, 7, 14, a)
    return Image.fromarray(out, "RGBA")


# ================= the ground =================
def ground(seed, base, var, pal_shift=(0, 0, 0), variant=None):
    """Powdered rock, and on a variant something in it: pits, pebbles, ripples"""
    n = noise(32, 32, 6, seed) * 0.5 + noise(32, 32, 3, seed + 1) * 0.3 + np.random.RandomState(seed + 2).rand(32, 32) * 0.35
    t = base + (n - 0.55) * var
    # only gentle steps of tone, so that one tile runs into the next
    e = np.minimum.reduce([*np.mgrid[0:32, 0:32], *(31 - np.mgrid[0:32, 0:32])])
    t = base + (t - base) * np.clip((e + 2) / 6, 0.35, 1)
    r = np.random.RandomState(seed + 5)
    y, x = np.mgrid[0:32, 0:32] + 0.5
    if variant is not None:
        for _ in range([1, 2, 3, 1, 4, 2, 1, 2, 3, 5, 2, 1, 3][variant % 13]):
            kind = (variant + r.randint(0, 2)) % 3
            cx, cy = r.uniform(7, 25, 2)
            if kind == 0:  # a pit: dark on the side of the light, bright on the far lip
                R = r.uniform(1.8, 5.2 if variant % 4 == 0 else 3.4)
                d = np.hypot(x - cx, y - cy)
                side = ((x - cx) + (y - cy)) / (R * 1.42)
                t = np.where(d < R, t + side * 34 - 12, t)
                rim = (d >= R) & (d < R + 1.2)
                t = np.where(rim, t - side * 20 + 9, t)
            elif kind == 1:  # a pebble and its shadow
                R = r.uniform(0.9, 2.3)
                d = np.hypot(x - cx, (y - cy) * 1.2)
                sh = np.hypot(x - cx - R * 1.1, (y - cy - R * 0.8) * 1.3)
                t = np.where(sh < R * 1.1, t - 46, t)
                t = np.where(d < R, base + 26 - ((x - cx) + (y - cy)) / R * 24, t)
            else:  # a low ripple
                a = r.uniform(-0.5, 0.5)
                d = (y - cy) - a * (x - cx) - np.sin((x + seed) / 5) * 1.2
                k = np.clip(1 - np.abs(x - cx) / 9, 0, 1)
                t += np.where(np.abs(d) < 1, 12 * k, 0) - np.where(np.abs(d - 1.8) < 1, 14 * k, 0)
    t = np.round(t / 6) * 6
    rgb = np.dstack([t + pal_shift[0], t + pal_shift[1], t + pal_shift[2]])
    return arr(rgb)


def arr(rgb, a=None):
    h, w = rgb.shape[:2]
    al = np.full((h, w), 255.0) if a is None else a
    return Image.fromarray(np.dstack([rgb, al]).clip(0, 255).astype("uint8"), "RGBA")


def boots(turned):
    """A line of boot prints"""
    im = np.zeros((32, 32, 4), "uint8")
    y, x = np.mgrid[0:32, 0:32] + 0.5
    for i, (cx, cy) in enumerate([(12, 4), (19, 12), (12, 20), (19, 28)]):
        m = (np.abs(x - cx) < 2.1) & (np.abs(y - cy) < 3.6)
        im[m] = (34, 36, 46, 165)
        im[m & ((y - cy).astype(int) % 2 == 0)] = (60, 62, 72, 165)
        lip = (np.abs(x - cx - 2.6) < 0.6) & (np.abs(y - cy) < 3.6)
        im[lip] = (190, 192, 200, 120)
    I = Image.fromarray(im, "RGBA")
    return I.rotate(90) if turned else I


def wheels(turned):
    im = np.zeros((32, 32, 4), "uint8")
    y, x = np.mgrid[0:32, 0:32]
    for c in (5, 24):
        m = (x >= c) & (x < c + 4)
        im[m] = (38, 40, 50, 150)
        im[m & ((y + (x - c)) % 4 < 2)] = (74, 76, 86, 150)
        im[x == c + 4] = (186, 188, 196, 110)
    I = Image.fromarray(im, "RGBA")
    return I.rotate(90) if turned else I


# ================= craters =================
def crater(size, seed):
    """A bowl with a raised rim: the light comes low from the upper left, so half of it is ink"""
    y, x = np.mgrid[0:size, 0:size] + 0.5
    c = size / 2
    a = np.arctan2(y - c, x - c)
    wob = sum(math.sin(seed * 7 + k) * np.sin(a * k + seed * k) * 0.016 for k in range(2, 9))
    R = size * 0.37
    d = np.hypot(x - c, y - c) / (R * (1 + wob))
    # height: bowl, rim, and an apron that runs out
    h = np.where(d < 1, (d ** 2.6) * 1.0 - 0.62, 0.38 * np.exp(-(np.maximum(d - 1, 0)) * 7))
    if size > 100:
        h += 0.3 * np.exp(-((d * 4.2) ** 2))  # the peak in the middle
    h += (noise(size, size, 5, seed) - 0.5) * 0.05 + (noise(size, size, 12, seed + 1) - 0.5) * 0.07
    gy, gx = np.gradient(h * R * 0.55)
    nz = 1 / np.sqrt(1 + gx * gx + gy * gy)
    lit = (-gx * -0.6 + -gy * -0.62) * nz + 0.5 * nz
    t = 104 + (lit - 0.5) * 128
    # its own shadow, thrown across the bowl
    sh = np.zeros_like(h, bool)
    for k in range(1, int(R * 1.1)):
        s = int(round(k * 0.7))
        o = np.full_like(h, -9)
        if s < size:
            o[s:, s:] = h[: size - s, : size - s]
        sh |= o - k * 0.021 * (90 / R) * 0.55 > h + 0.02
    t = np.where(sh & (d < 1.02), 26 + noise(size, size, 4, seed + 3) * 8, t)
    # rays of paler stuff thrown out of it
    ray = np.clip(np.sin(a * 11 + seed) * np.sin(a * 5 + seed * 2), 0, 1) * np.clip(1.34 - d, 0, 0.34) * 60
    t = t + np.where(d > 1.04, ray, 0)
    t = np.round(t / 7) * 7
    al = np.where(d < 1.08, 255, np.clip((1.35 - d) / 0.27, 0, 1) * 235) * np.where((d > 1.08) & (np.random.RandomState(seed).rand(size, size) > 1.42 - d + 0.15), 0, 1)
    out = arr(np.dstack([t, t + 1, t + 8]), al)
    return out


# ================= paving =================
def paving(seed, tone=0, crack=0, drift=0, pal=(1.0, 0.985, 0.94), joints=1):
    r = np.random.RandomState(seed)
    y, x = np.mgrid[0:32, 0:32]
    t = 158 + tone + (noise(32, 32, 9, seed) - 0.5) * 14 + (r.rand(32, 32) - 0.5) * 9
    # the slab's edges: light where they catch the sun, dark in the joint
    t = np.where((x == 0) | (y == 0), t + 15, t)
    t = np.where((x == 31) | (y == 31), t - 52, t)
    t = np.where((x == 30) | (y == 30), t - 12, t)
    if joints == 2:
        t = np.where((x == 15) & (y < 31), t - 40, t)
        t = np.where((x == 16) & (y < 31), t + 12, t)
    for _ in range(r.randint(0, 4)):
        a, b = r.randint(2, 29, 2)
        t[b, a] -= 30
        t[b + 1, a + 1] += 12
    for k in range(crack):
        cx, cy = (r.randint(4, 28), 0) if r.rand() < 0.5 else (0, r.randint(4, 28))
        dx, dy = (0.25, 1) if cy == 0 else (1, 0.25)
        for _ in range(r.randint(18, 34)):
            if 0 <= int(cx) < 32 and 0 <= int(cy) < 32:
                t[int(cy), int(cx)] = 74
                if int(cy) + 1 < 32 and int(cx) + 1 < 32:
                    t[int(cy) + 1, int(cx) + 1] += 14
            cx += dx + r.uniform(-1.1, 1.1)
            cy += dy + r.uniform(-0.9, 0.9)
    t = np.round(t / 6) * 6
    rgb = np.dstack([t * pal[0], t * pal[1], t * pal[2]])
    if drift:
        n = noise(32, 32, 8, seed + 70) * 0.6 + noise(32, 32, 3, seed + 71) * 0.25
        e = np.minimum(np.abs(x - 0), np.abs(31 - y)) / 32
        m = n + (0.5 - e) * 0.5 > 0.78 - drift * 0.18
        g = np.round((112 + (r.rand(32, 32) - 0.5) * 16) / 6) * 6
        rgb = np.where(m[..., None], np.dstack([g, g + 1, g + 7]), rgb)
        lip = m & ~np.roll(m, -1, 0)
        rgb = np.where(lip[..., None], rgb * 0.72, rgb)
    return arr(rgb)


SIDES = ["ns", "ew", "ne", "nw", "se", "sw", "nse", "nsw", "new", "sew", "nsew", "n", "s", "e", "w"]


def line_piece(sides, pal, w, lit=False, dash=False):
    """A strip let into the floor, running to these edges of the tile"""
    im = np.zeros((32, 32, 4))
    y, x = np.mgrid[0:32, 0:32] + 0.5

    def arms(half):
        m = (np.abs(x - 16) < half) & (np.abs(y - 16) < half)
        for s in sides:
            m |= {"n": (np.abs(x - 16) < half) & (y < 16), "s": (np.abs(x - 16) < half) & (y > 16), "e": (np.abs(y - 16) < half) & (x > 16), "w": (np.abs(y - 16) < half) & (x < 16)}[s]
        return m

    edge, body, core = arms(w + 1), arms(w), arms(max(0.6, w - 2))
    im[edge] = (*pal[1], 255)
    im[body] = (*pal[4], 255)
    im[body & ~np.roll(body, 1, 0)] = (*pal[6], 255)
    im[body & ~np.roll(body, 1, 1)] = (*pal[6], 255)
    if lit:
        im[core] = (*pal[5], 255)
        if dash:
            im[core & (((x + y).astype(int) // 4) % 2 == 0)] = (*pal[6], 255)
        halo = arms(w + 4) & ~edge
        im[halo] = (*pal[3], 46)
    else:
        im[core] = (*pal[5], 255)
    if len(sides) != 2 or "n" in sides and "s" not in sides:
        d = np.hypot(x - 16, y - 16)
        im[d < w + 2.4] = (*pal[1], 255)
        im[d < w + 1.4] = (*pal[5 if lit else 4], 255)
        im[d < w - 0.4] = (*pal[7 if lit else 6], 255)
    return Image.fromarray(im.clip(0, 255).astype("uint8"), "RGBA")


def ward_tile(seed):
    """The ward: dark glassy stone with lamp-green let into it in squares. Nobody could say they weren't told"""
    r = np.random.RandomState(seed)
    y, x = np.mgrid[0:32, 0:32]
    t = 52 + (noise(32, 32, 6, seed) - 0.5) * 14 + (r.rand(32, 32) - 0.5) * 5
    t = np.where((x == 0) | (y == 0), t + 16, t)
    t = np.where((x == 31) | (y == 31), t - 26, t)
    rgb = np.dstack([t * 0.82, t * 1.02, t * 1.05])
    d = np.maximum(np.abs(x - 15.5), np.abs(y - 15.5))
    q = np.abs(x - 15.5) + np.abs(y - 15.5)
    for m, c in ((np.abs(d - 11.5) < 1.1, 2), (np.abs(d - 11.5) < 0.6, 3), (np.abs(q - 7) < 1.0, 2), (q < 2.2, 5)):
        rgb[m] = LAMP[c]
    return arr(rgb)


def grate():
    y, x = np.mgrid[0:32, 0:32]
    bar = (x % 8 < 2) | (y % 8 < 2)
    t = np.where(bar, 96, 22)
    t = np.where(bar & ((x % 8 == 0) | (y % 8 == 0)), 128, t)
    t = np.where((x < 2) | (y < 2) | (x > 29) | (y > 29), 74, t)
    return arr(np.dstack([t * 1.0, t * 0.82, t * 0.56]))


def bronze_plate(seed):
    y, x = np.mgrid[0:32, 0:32]
    t = 96 + (noise(32, 32, 8, seed) - 0.5) * 34 + (np.random.RandomState(seed).rand(32, 32) - 0.5) * 8
    t = np.where((x == 0) | (y == 0), t + 30, t)
    t = np.where((x == 31) | (y == 31), t - 46, t)
    for a in (4, 27):
        for b in (4, 27):
            t[b, a] += 50
            t[b + 1, a + 1] -= 40
    v = noise(32, 32, 7, seed + 4) > 0.72
    rgb = np.dstack([t * 1.06, t * 0.82, t * 0.5])
    rgb = np.where(v[..., None], np.dstack([t * 0.62, t * 0.95, t * 0.8]), rgb)
    return arr(np.round(rgb / 6) * 6)


def frozen(seed, kind=0):
    """Air, lying on the floor: blue where it is deep, white where it has cracked"""
    y, x = np.mgrid[0:32, 0:32]
    n = noise(32, 32, 10, seed) * 0.6 + noise(32, 32, 4, seed + 1) * 0.4
    rgb = ICE[3] + (ICE[5] - ICE[3]) * n[..., None] * 0.9
    r = np.random.RandomState(seed)
    for _ in range([1, 2, 4][kind]):
        cx, cy, a = r.uniform(0, 32), r.uniform(0, 32), r.uniform(0, 6.3)
        for _ in range(26):
            X, Y = int(cx), int(cy)
            if 0 <= X < 32 and 0 <= Y < 32:
                rgb[Y, X] = ICE[7]
                if Y + 1 < 32:
                    rgb[Y + 1, X] = ICE[2]
            a += r.uniform(-0.5, 0.5)
            cx += math.cos(a)
            cy += math.sin(a)
    for _ in range(3):
        a, b = r.randint(2, 30, 2)
        rgb[b, a] = ICE[7]
    return arr(rgb)


# ================= the big floors =================
def smooth(t, a, b):
    return np.clip((t - a) / (b - a), 0, 1)


def slabs(size, seed, cx, cy, rings, step):
    """Paving laid in rings: joints along the circles and across them"""
    y, x = np.mgrid[0:size[1], 0:size[0]] + 0.5
    d = np.hypot(x - cx, y - cy)
    a = np.arctan2(y - cy, x - cx)
    t = 158 + (noise(*size, 11, seed) - 0.5) * 16 + (np.random.RandomState(seed).rand(size[1], size[0]) - 0.5) * 9
    k = (d / step).astype(int)
    per = np.maximum(6, np.round(2 * math.pi * (k + 0.5) * step / (step * 1.35))).astype(int)
    seat = (a / (2 * math.pi) + 0.5) * per + (k % 2) * 0.5
    tone = np.sin(np.floor(seat) * 12.9 + k * 78.2) * 7
    t += tone
    width = 2 * math.pi * np.maximum(d, 1) / per
    fr = seat % 1
    joint = ((d % step) < 1.3) | (fr * width < 1.3)
    lip = ((d % step) >= 1.3) & ((d % step) < 2.6) | ((fr * width >= 1.3) & (fr * width < 2.4))
    t = np.where(lip, t + 12, t)
    t = np.where(joint, t - 48, t)
    return x, y, d, a, np.dstack([t, t * 0.985, t * 0.94])


def sign_mask(kind, x, y, cx, cy, r):
    """Bread, rest, breath, sight and the lamp, the Builders' five signs, as masks"""
    dx, dy = (x - cx) / r, (y - cy) / r
    d = np.hypot(dx, dy)
    if kind == "bread":
        m = (np.abs(dx) < 0.07) & (dy > -0.7) & (dy < 0.8)
        for s in (-1, 1):
            for k in range(4):
                ox, oy = s * 0.24, -0.5 + k * 0.28
                u = (dx - ox) * 0.75 + s * (dy - oy) * 0.66
                v = -(dx - ox) * 0.66 * s + (dy - oy) * 0.75
                m |= (u / 0.24) ** 2 + (v / 0.1) ** 2 < 1
        return m
    if kind == "rest":
        m = np.zeros_like(d, bool)
        for k in range(3):
            c, s = math.cos(k * math.pi / 3 + math.pi / 2), math.sin(k * math.pi / 3 + math.pi / 2)
            u, v = dx * c + dy * s, -dx * s + dy * c
            m |= (np.abs(v) < 0.075) & (np.abs(u) < 0.8)
            m |= (np.abs(np.abs(v) - (0.8 - np.abs(u)) * 0.8 * (np.abs(u) > 0.48) - 0.02) < 0.07) & (np.abs(u) > 0.46) & (np.abs(u) < 0.8)
        return m
    if kind == "breath":
        w = 0.5 * np.sqrt(np.clip((dy + 0.85) / 1.2, 0, 1)) * np.clip((0.8 - dy) / 0.55, 0, 1) ** 0.5
        m = np.abs(dx - 0.13 * np.sin(dy * 4)) < w
        w2 = 0.2 * np.sqrt(np.clip((dy + 0.1) / 0.5, 0, 1)) * np.clip((0.7 - dy) / 0.4, 0, 1) ** 0.5
        return m & ~(np.abs(dx) < w2)
    if kind == "sight":
        lid = np.abs(dy) < 0.46 * np.clip(1 - dx * dx / 0.72, 0, 1)
        lid2 = np.abs(dy) < 0.34 * np.clip(1 - dx * dx / 0.5, 0, 1)
        return (lid & ~lid2) | (d < 0.2)
    m = (np.abs(d - 0.34) < 0.09) | (d < 0.13)
    a = np.arctan2(dy, dx)
    return m | ((np.abs(((a / (math.pi / 4)) + 0.5) % 1 - 0.5) < 0.13) & (d > 0.52) & (d < 0.88))


SIGNS = ["bread", "rest", "breath", "sight"]


def court():
    """The Lamp Court: nine worlds on their rings about the Lamp, and the four signs set round them"""
    N = 27 * 32
    c = N / 2
    x, y, d, a, rgb = slabs((N, N), 11, c, c, 13, 32)

    def lay(m, pal, k):
        rgb[m] = pal[k]

    def band(R, w, pal, lo=2, mid=4, hi=6):
        lay(np.abs(d - R) < w + 1.4, pal, lo)
        lay(np.abs(d - R) < w, pal, mid)
        lay((np.abs(d - R + w * 0.6) < 0.9), pal, hi)

    # a dark field round the middle, for the worlds to be seen on
    dark = (d > 82) & (d < 330)
    n = noise(N, N, 9, 31)
    rgb[dark] = (np.array([44, 52, 62]) + (n[..., None] - 0.5) * 16)[dark] + (rgb[dark] - 150) * 0.16
    r = np.random.RandomState(8)
    for _ in range(190):  # stars, in no pattern any chart has
        R, A = math.sqrt(r.uniform(96 ** 2, 322 ** 2)), r.uniform(0, 6.283)
        sx, sy = c + R * math.cos(A), c + R * math.sin(A)
        q = np.abs(x - sx) + np.abs(y - sy)
        lay(q < r.choice([1.1, 1.6, 2.4]), STONE, 7)
    band(84, 5, BRONZE)
    band(330, 7, BRONZE)
    band(346, 2, LAMP, 1, 4, 5)
    # the rings the worlds go on, and the worlds
    worlds = [("#ffb347", 0.4), ("#d8432b", 2.9), ("#5ed36a", 5.2), ("#4aa3ff", 1.2), ("#e9e4d2", 3.9), ("#c069ff", 0.9), ("#6d7f8f", 5.8), ("#ffd9a0", 2.2), ("#bfe9ff", 4.5)]
    for i, (col, A) in enumerate(worlds):
        R = 108 + i * 25
        m = np.abs(d - R) < 1.0
        lay(m, BRONZE, 4)
        wx, wy = c + R * math.cos(A), c + R * math.sin(A)
        q = np.hypot(x - wx, y - wy)
        size = [7, 8, 10, 10, 8, 12, 11, 9, 11][i]
        lay(q < size + 3.4, BRONZE, 1)
        lay(q < size + 2.4, BRONZE, 5)
        lit = 1 - np.clip(((x - wx) + (y - wy)) / size * 0.4 + 0.25, 0, 0.75)
        rgb[q < size] = (H(col) * lit[..., None] + 10)[q < size]
        lay(np.hypot(x - wx + size * 0.35, y - wy + size * 0.35) < 1.8, STONE, 7)
        if i == 7:
            lay(np.abs(np.hypot(x - wx, (y - wy) * 2.6) - size - 5) < 1.5, BRONZE, 7)
        if i == 4:  # this one: the green line runs from it to the Lamp
            pass
    # rays of lamp-green from the middle, through the ring, out to the doors
    for k in range(4):
        A = k * math.pi / 2
        u = (x - c) * math.cos(A) + (y - c) * math.sin(A)
        v = -(x - c) * math.sin(A) + (y - c) * math.cos(A)
        lay((np.abs(v) < 6) & (u > 84), BRONZE, 2)
        lay((np.abs(v) < 4.6) & (u > 84), BRONZE, 5)
        lay((np.abs(v) < 2.6) & (u > 60), LAMP, 2)
        lay((np.abs(v) < 1.4) & (u > 60), LAMP, 5)
    # the four signs, in the corners of the ring
    for k in range(4):
        A = math.pi / 4 + k * math.pi / 2
        sx, sy = c + 407.3 * math.cos(A), c + 407.3 * math.sin(A)
        q = np.hypot(x - sx, y - sy)
        lay(q < 40, BRONZE, 2)
        lay(q < 38, BRONZE, 5)
        lay(q < 34, BLACK, 4)
        lay(np.abs(q - 30) < 0.9, LAMP, 3)
        lay(np.abs(q - 22) < 0.9, BRONZE, 5)  # the stone with the sign on it is a thing of its own, and gives underfoot
    # wear, cracks and dust: three thousand years of nobody, and one line of feet
    for _ in range(16):
        A, R = r.uniform(0, 6.283), r.uniform(120, 400)
        px, py = c + R * math.cos(A), c + R * math.sin(A)
        b = r.uniform(0, 6.283)
        for _ in range(r.randint(40, 170)):
            X, Y = int(px), int(py)
            if 0 <= X < N - 1 and 0 <= Y < N - 1:
                rgb[Y, X] = rgb[Y, X] * 0.4
                rgb[Y + 1, X + 1] = np.minimum(255, rgb[Y + 1, X + 1] * 1.12)
            b += r.uniform(-0.45, 0.45)
            px += math.cos(b)
            py += math.sin(b)
    dust = noise(N, N, 70, 3) * 0.6 + noise(N, N, 18, 4) * 0.3 + noise(N, N, 5, 5) * 0.14 + smooth(d, 330, 470) * 0.16
    for k in range(4):  # somebody keeps the signs swept
        A = math.pi / 4 + k * math.pi / 2
        q = np.hypot(x - c - 407.3 * math.cos(A), y - c - 407.3 * math.sin(A))
        dust -= np.clip(1.3 - q / 60, 0, 0.5)
    m = dust > 0.72
    g = 112 + (np.random.RandomState(6).rand(N, N) - 0.5) * 16
    rgb = np.where(m[..., None], np.dstack([g, g + 1, g + 7]), rgb)
    rgb = np.where((m & ~np.roll(m, -1, 0))[..., None], rgb * 0.7, rgb)
    return arr(np.round(rgb / 7) * 7), 27, 27, 14.2


def tiers():
    """The amphitheatre: six steps of seats down to the floor the engine stands on"""
    N = 25 * 32
    c = N / 2
    x, y, d, a, rgb = slabs((N, N), 23, c, c, 12, 32)
    k = np.floor(d / 32)
    nx, ny = (x - c) / np.maximum(d, 1), (y - c) / np.maximum(d, 1)
    seats = d > 6.5 * 32
    # each tier stands lower than the last: the risers face in, so those to the south and east catch the light
    facing = nx * 0.6 + ny * 0.8
    f = (d - 6.5 * 32) % 32
    rgb = np.where(seats[..., None], rgb * (0.66 + (d / 32 - 6)[..., None] * 0.062), rgb * 0.62)
    riser = seats & (f < 9)
    rgb = np.where(riser[..., None], rgb * (0.62 + facing[..., None] * 0.42), rgb)
    edge = seats & (f >= 9) & (f < 11)
    rgb = np.where(edge[..., None], np.minimum(255, rgb * 1.24), rgb)
    rgb = np.where((seats & (f >= 24))[..., None], rgb * (0.88 - facing[..., None] * -0.06), rgb)
    # four stairs
    for q in range(4):
        A = q * math.pi / 2
        u = (x - c) * math.cos(A) + (y - c) * math.sin(A)
        v = -(x - c) * math.sin(A) + (y - c) * math.cos(A)
        m = (np.abs(v) < 40) & (u > 6.3 * 32)
        st = (u % 8) < 2
        base = np.array([150, 147, 138]) * (0.8 + (u[..., None] / 32 - 6) * 0.04)
        rgb = np.where(m[..., None], np.where(st[..., None], base * 0.66, base), rgb)
        rgb = np.where((m & (np.abs(np.abs(v) - 38) < 2.2))[..., None], BRONZE[4], rgb)
    # the floor: scorched, with the engine's own circle let into it
    for R, w, p, lo, hi in ((6.45 * 32, 4, BRONZE, 2, 4), (5.2 * 32, 1.6, LAMP, 1, 2), (3.6 * 32, 5, BRONZE, 1, 3), (3.3 * 32, 1.4, LAMP, 1, 2)):
        rgb[np.abs(d - R) < w + 1.3] = p[lo]
        rgb[np.abs(d - R) < w] = p[hi]
    for q in range(12):
        A = q * math.pi / 6
        u = (x - c) * math.cos(A) + (y - c) * math.sin(A)
        v = -(x - c) * math.sin(A) + (y - c) * math.cos(A)
        rgb[(np.abs(v) < 2) & (u > 3.7 * 32) & (u < 6.4 * 32)] = BRONZE[3]
    burn = np.clip(1.15 - d / 220 + (noise(N, N, 26, 9) - 0.5) * 0.9, 0, 0.72) * (0.55 + 0.45 * np.cos(a * 3 + 1) ** 2)
    rgb = rgb * (1 - burn[..., None])
    r = np.random.RandomState(12)
    for _ in range(26):
        A = r.uniform(0, 6.283)
        px, py = c + 100 * math.cos(A), c + 100 * math.sin(A)
        b = A
        for _ in range(r.randint(50, 260)):
            X, Y = int(px), int(py)
            if 0 <= X < N - 1 and 0 <= Y < N - 1:
                rgb[Y, X] *= 0.35
                rgb[Y + 1, X + 1] = np.minimum(255, rgb[Y + 1, X + 1] * 1.18)
            b += r.uniform(-0.3, 0.3)
            px += math.cos(b)
            py += math.sin(b)
    dust = noise(N, N, 60, 43) * 0.6 + noise(N, N, 16, 44) * 0.32 + noise(N, N, 5, 45) * 0.14
    m = (dust > 0.76) & (d > 7 * 32)
    g = 108 + (np.random.RandomState(6).rand(N, N) - 0.5) * 16
    rgb = np.where(m[..., None], np.dstack([g, g + 1, g + 7]), rgb)
    return arr(np.round(rgb / 7) * 7), 25, 25, 12.95


def threshold():
    """The floor before the Gate: worn in a track that goes in and doesn't come out"""
    W, Hh = 15 * 32, 9 * 32
    y, x = np.mgrid[0:Hh, 0:W] + 0.5
    t = 158 + (noise(W, Hh, 11, 51) - 0.5) * 16 + (np.random.RandomState(51).rand(Hh, W) - 0.5) * 9
    row = (y // 32).astype(int)
    ox = x + (row % 2) * 24
    joint = (y % 32 < 1.3) | (ox % 48 < 1.3)
    t = np.where((y % 32 >= 1.3) & (y % 32 < 2.6) | (ox % 48 >= 1.3) & (ox % 48 < 2.4), t + 12, t)
    t = np.where(joint, t - 48, t)
    rgb = np.dstack([t, t * 0.985, t * 0.94])
    cx = W / 2
    # the track, worn deep and smooth: it narrows towards the gate (north)
    w = 30 + (y / Hh) * 120 + np.sin(y / 17) * 5
    k = np.clip(1 - np.abs(x - cx) / w, 0, 1)
    rgb = rgb * (1 - 0.26 * np.sqrt(k)[..., None])
    lip = np.abs(np.abs(x - cx) - w) < 1.6
    rgb = np.where((lip & (x > cx))[..., None], np.minimum(255, rgb * 1.2), np.where((lip & (x < cx))[..., None], rgb * 0.75, rgb))
    for i, R in enumerate((60, 100, 140, 180, 220, 260)):
        d = np.hypot(x - cx, y + 6)
        m = np.abs(d - R) < 2.4
        rgb[np.abs(d - R) < 3.6] = LAMP[1] if i % 2 else BRONZE[2]
        rgb[m] = LAMP[4] if i % 2 else BRONZE[5]
    f = np.random.RandomState(4)
    for _ in range(120):  # prints of long bare feet, all pointing one way
        py = f.uniform(16, Hh - 10)
        px = cx + f.uniform(-1, 1) * (20 + py / Hh * 95)
        m = ((x - px) / 2.4) ** 2 + ((y - py) / 6) ** 2 < 1
        rgb[m] *= 0.8
        for q in range(-2, 4):
            rgb[((x - px - q * 1.5 + 0.7) ** 2 + (y - py + 7.6 - abs(q - 0.5) * 0.7) ** 2) < 1.0] *= 0.8
    return arr(np.round(rgb / 7) * 7), 15, 9, 99


def tiles(name, made):
    im, cols, rows, rad = made
    out = []
    for r in range(rows):
        for c in range(cols):
            if math.hypot(c - (cols - 1) / 2, r - (rows - 1) / 2) > rad:
                continue
            out.append((f"{name}_{c}_{r}", 1, [im.crop((c * 32, r * 32, c * 32 + 32, r * 32 + 32))], None))
    return out


# ================= the masonry =================
FACE = 10  # rows of a wall's south side that show


def wall_piece(n, s, e, w, diag, seed=0):
    """A whole tile of wall, open on the sides that aren't joined. `diag` is the corner missing between two joined
    sides, or None"""
    y, x = np.mgrid[0:32, 0:32]
    up = 31 - y
    k = np.full((32, 32), 99)
    if not n:
        k = np.minimum(k, y)
    if not w:
        k = np.minimum(k, x)
    if not e:
        k = np.minimum(k, 31 - x)
    face = np.zeros((32, 32), bool)
    if not s:
        face = up < FACE
        k = np.where(face, k, np.minimum(k, up - FACE))
    if diag == "nw":
        k = np.minimum(k, np.maximum(x, y))
    if diag == "ne":
        k = np.minimum(k, np.maximum(31 - x, y))
    if diag == "sw":
        k = np.minimum(k, np.where(up >= FACE, np.maximum(x, up - FACE), x))
    if diag == "se":
        k = np.minimum(k, np.where(up >= FACE, np.maximum(31 - x, up - FACE), 31 - x))
    g = (np.random.RandomState(5).rand(32, 32) - 0.5) * 7 + (noise(32, 32, 7, 3) - 0.5) * 9
    t = 196 + g
    t = np.where((x % 16 == 0) & ((y // 16) % 2 == 0) & (k > 9), t - 34, t)
    t = np.where((y % 16 == 0) & (k > 9), t - 34, t)
    t = np.where(k == 0, 70, t)
    t = np.where((k == 1) | (k == 2), 232 + g, t)
    t = np.where((k == 5), t - 40, t)
    rgb = np.dstack([t, t * 0.975, t * 0.905])
    rgb[(k == 6)] = BRONZE[5]
    rgb[(k == 7)] = BRONZE[3]
    rgb[(k == 8)] = BRONZE[1]
    rgb[(k == 10) | (k == 11)] = LAMP[2]
    rgb[(k == 11) & ((x + y) % 8 < 5)] = LAMP[4]
    if face.any():
        f = 118 + g - (FACE - 1 - up) * 3.4
        f = np.where((x % 16 == 8), f - 34, f)
        f = np.where((x % 16 == 9), f + 14, f)
        f = np.where(up == FACE - 1, 58, f)
        f = np.where(up == 0, 34, f)
        f = np.where(up == 1, f - 22, f)
        if not w:
            f = np.where(x == 0, 40, f)
        if not e:
            f = np.where(x == 31, 40, f)
        rgb = np.where(face[..., None], np.dstack([f, f * 0.97, f * 0.95]), rgb)
        rgb[face & (up == 5) & (x % 16 > 10)] = LAMP[2]
    return arr(rgb)


def walls():
    out = []
    q = {1: (0, 0), 2: (16, 0), 3: (0, 16), 4: (16, 16)}
    sides = {1: ("n", "w"), 2: ("n", "e"), 3: ("s", "w"), 4: ("s", "e")}

    def quarter(i, joined, diag):
        J = {c: c in joined for c in "nsew"}
        # the far sides of the tile belong to the other corners: take them as joined
        for c in "nsew":
            if c not in sides[i]:
                J[c] = True
        im = wall_piece(J["n"], J["s"], J["e"], J["w"], diag)
        o = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
        X, Y = q[i]
        o.paste(im.crop((X, Y, X + 16, Y + 16)), (X, Y))
        return o

    for i, (v, h) in sides.items():
        out += [(f"{i}-i", 1, [quarter(i, "", None)], None), (f"{i}-{v}", 1, [quarter(i, v, None)], None), (f"{i}-{h}", 1, [quarter(i, h, None)], None), (f"{i}-{v}{h}", 1, [quarter(i, v + h, v + h)], None), (f"{i}-f", 1, [quarter(i, v + h, None)], None)]
    out.append(("masonry", 1, [wall_piece(False, False, False, False, None)], None))
    return out


def rock_piece(n, s, e, w, diag):
    """A whole tile of hill with four pixels of overhang: broken at the edges, lit along the top and the west, and
    falling away in a dark scarp to the south and east"""
    N = 40
    y, x = np.mgrid[0:N, 0:N].astype(float)
    # the same ragged line along every edge, so that one tile's runs into the next's
    a = lambda t: 2.4 + 1.9 * np.sin(t * 2 * math.pi / 16 + 0.6) * 0.6 + 1.5 * np.sin(t * 2 * math.pi / 8 + 2.1) + 0.8 * np.sin(t * 2 * math.pi / 5.333)
    big = 99.0
    dn = np.where(n, big, y - a(x - 4))
    dw = np.where(w, big, x - a(y - 4))
    de = np.where(e, big, N - 1 - x - a(y - 4 + 5))
    ds = np.where(s, big, N - 1 - y - a(x - 4 + 3))
    if diag:
        px = (x - a(y - 4)) if "w" in diag else (N - 1 - x - a(y - 4 + 5))
        py = (y - a(x - 4)) if "n" in diag else (N - 1 - y - a(x - 4 + 3))
        c = np.maximum(px, py)
        if "n" in diag:
            dn = np.minimum(dn, c)
        else:
            ds = np.minimum(ds, c)
    k = np.minimum.reduce([dn, dw, de, ds])
    r = np.random.RandomState(61)
    # its grain repeats every tile, so that there is no seam
    base = np.tile(r.rand(32, 32), (2, 2))
    soft = sum(np.roll(np.roll(base, i, 0), j, 1) for i in range(-3, 4) for j in range(-3, 4)) / 49
    soft = np.roll(np.roll(soft, 4, 0), 4, 1)[:N, :N]
    grain = np.roll(np.roll(base, 4, 0), 4, 1)[:N, :N]
    t = 74 + (soft - 0.5) * 95 + (grain - 0.5) * 9
    gy, gx = np.gradient(soft)
    t += (-gx - gy) * 150
    lit = np.clip(1 - np.minimum(dn, dw) / 7, 0, 1)
    dark = np.clip(1 - np.minimum(ds, de) / 9, 0, 1)
    t = t + lit * 74 - dark * 46
    t = np.where((np.minimum(ds, de) < 9) & (np.minimum(ds, de) > 7.6), t + 26, t)
    t = np.where(k < 1, 22, t)
    t = np.round(t / 6) * 6
    return arr(np.dstack([t, t + 1, t + 8]), np.where(k < 0, 0, 255))


def rocks():
    out = []
    q = {1: (0, 0), 2: (20, 0), 3: (0, 20), 4: (20, 20)}
    sides = {1: "nw", 2: "ne", 3: "sw", 4: "se"}
    for i, (v, h) in sides.items():
        for state, joined, diag in ((f"{i}-i", "", None), (f"{i}-{v}", v, None), (f"{i}-{h}", h, None), (f"{i}-{v}{h}", v + h, v + h), (f"{i}-f", v + h, None)):
            J = {c: c in joined or c not in (v, h) for c in "nsew"}
            im = rock_piece(J["n"], J["s"], J["e"], J["w"], diag)
            o = Image.new("RGBA", (40, 40), (0, 0, 0, 0))
            X, Y = q[i]
            o.paste(im.crop((X, Y, X + 20, Y + 20)), (X, Y))
            out.append((state, 1, [o], None))
    out.append(("rock", 1, [rock_piece(False, False, False, False, None)], None))
    return out


# ================= what stands taller than a person: 64 by 128, foot at row 124 =================
def plinth(s, sign, broken=False):
    s.block(12, 100, 52, 126, 30, 8, STONE)
    s.block(9, 116, 55, 126, 34, 4, STONE)
    s.inlay((s.y > 110.5) & (s.y < 112.5) & (s.x > 13) & (s.x < 51), BRONZE)
    if sign:
        m = sign_mask(sign, s.x, s.y, 32, 113.5, 5.2)
        s.inlay((np.abs(s.x - 32) < 7) & (s.y > 108) & (s.y < 116), BLACK, 0.3)
        s.inlay(m, LAMP, 0.72)


def colossus(sign, state="whole", seed=1):
    """One of the keepers, three times a person's height: a long robe, a longer face, and what they were for held in
    both hands"""
    s = Solid(64, 128, seed)
    head = 24
    s.ring(32, head, 13, 1.7, -6, BRONZE)
    for k in range(12):
        A = k * math.pi / 6
        s.limb(32 + 14 * math.cos(A), head + 14 * math.sin(A), 32 + 18 * math.cos(A), head + 18 * math.sin(A), 1.0, 0.6, -6, pal=BRONZE)
    # the robe, with its folds
    s.lathe(32, [(40, 9), (46, 13), (58, 12.5), (74, 14), (94, 17), (106, 19)], 0, STONE, squash=0.6)
    for k, fx in enumerate((-11, -6.5, -2.4, 2.2, 6.6, 11)):
        top = 72 + (k % 2) * 5
        s.etch(s.seg(32 + fx * 0.72, top, 32 + fx * 1.25, 106, 0.8), -0.2)
        s.etch(s.seg(33.6 + fx * 0.72, top, 33.6 + fx * 1.25, 106, 0.6), 0.1)
    # shoulders, a mantle, a collar let with bronze
    s.ball(32, 47, 17, 9, 2, STONE, 9)
    s.lathe(32, [(38, 5), (42, 7), (45, 10)], 6, STONE)
    s.inlay((np.abs(np.hypot(s.x - 32, (s.y - 38) * 1.5) - 15) < 1.1) & (s.y > 42), BRONZE)
    # the arms come down and in: hands under what they carry
    for d in (-1, 1):
        s.limb(32 + d * 15, 49, 32 + d * 16, 63, 5, 4.4, 4, 9, STONE)
        s.limb(32 + d * 16, 63, 32 + d * 6, 70, 4.4, 3, 9, 15, STONE)
        for q in range(3):
            s.limb(32 + d * 5, 69 + q * 1.6, 32 + d * 1.5, 68 + q * 1.8, 1.3, 1, 17, 18, STONE)
        s.limb(32 + d * 17, 64, 32 + d * 15, 84, 4.6, 2.4, 6, 3, STONE)  # the hanging sleeve
    # what they hold: a disc with the sign on it
    s.ball(32, 62, 8.4, 8.4, 14, BRONZE, 3)
    s.ring(32, 62, 7.6, 1.4, 17, BRONZE)
    s.inlay(np.hypot(s.x - 32, s.y - 62) < 6, BLACK, 0.35)
    s.inlay(sign_mask(sign, s.x, s.y, 32, 62, 6.4), LAMP, 0.78)
    # the head: long, hooded, with a smooth face and a mouth nobody carved
    s.ball(32, 26, 8.6, 13, 4, STONE, 8)
    s.ball(32, 28, 5.8, 10.5, 10, STONE, 5, bias=0.06)
    s.etch((np.abs(s.y - 26.5) < 1) & (np.abs(np.abs(s.x - 32) - 2.7) < 1.7), -0.45)
    s.etch((np.abs(s.x - 32) < 0.7) & (s.y > 28) & (s.y < 32), 0.12)
    s.etch((np.abs(s.y - 35) < 0.6) & (np.abs(s.x - 32) < 1.6), -0.2)
    if state == "headless":
        s.snap(43, 4, seed + 3, tilt=0.12)
    elif state == "half":
        s.snap(66, 6, seed + 3, tilt=-0.22)
    elif state == "feet":
        s.snap(93, 5, seed + 3, tilt=0.15)
    if state == "cracked":
        x0 = 24
        for y0 in range(44, 104, 5):
            x1 = x0 + (3 if (y0 // 5) % 2 else -1.6)
            s.etch(s.seg(x0, y0, x1, y0 + 5, 0.7), -0.45)
            x0 = x1
        s.cut((s.x > 44) & (s.y > 50) & (s.y < 82) & (s.x + noise(64, 128, 3, 9) * 5 > 47))
    plinth(s, sign)
    return s.image()


def column(state="whole", seed=2):
    s = Solid(64, 128, seed)
    s.block(19, 112, 45, 126, 14, 5, STONE)
    s.lathe(32, [(100, 9.5), (106, 11), (110, 12), (113, 12)], 2, STONE)
    s.lathe(32, [(30, 8), (66, 8.8), (102, 9.5)], 0, STONE)
    for k in range(-3, 4):
        fx = math.sin(k * 0.42) * 9
        s.etch((np.abs(s.x - 32 - fx) < 0.6) & (s.y > 32) & (s.y < 102), -0.17)
    for yy in (44, 92):
        s.inlay((np.abs(s.y - yy) < 2) & (np.abs(s.x - 32) < 10), BRONZE)
    s.inlay((np.abs(s.y - 48) < 0.7) & (np.abs(s.x - 32) < 10), LAMP, 0.62)
    s.lathe(32, [(18, 13), (22, 13.5), (26, 10), (31, 8)], 4, STONE)
    s.block(17, 10, 47, 20, 18, 4, STONE)
    if state != "whole":
        s.snap({"tall": 40, "mid": 66, "stub": 92}[state], 5, seed, tilt={"tall": 0.2, "mid": -0.25, "stub": 0.18}[state])
    return s.image()


def lamppost(lit, f=0):
    s = Solid(64, 128, 3)
    s.block(22, 114, 42, 126, 12, 5, STONE)
    s.lathe(32, [(66, 1.8), (90, 2.2), (108, 3), (112, 5), (116, 6)], 6, BRONZE)
    for yy in (80, 98):
        s.ball(32, yy, 3.6, 2, 7, BRONZE)
    s.lathe(32, [(62, 7), (65, 5), (68, 2)], 8, BRONZE)
    s.ball(32, 50, 7, 10, 2, GLASS if lit else IRON, 6, glow=None)
    if lit:
        s.ball(32, 52 + (f % 2) * 0.6, 3.6, 6 + (f % 3) * 0.6, 12, LAMP, 3, glow=0.86)
        s.ball(32, 54, 2, 3.4, 16, LAMP, 2, glow=1)
    for k in (-7, -2.6, 2.6, 7):
        s.limb(32 + k, 62, 32 + k * 0.7, 40, 0.8, 0.8, 18, pal=BRONZE)
    s.lathe(32, [(30, 1), (36, 4), (40, 8), (42, 8)], 12, BRONZE)
    im = s.image()
    return glow_over(im, 32, 51, 22, (95, 240, 174), 90 + (f % 2) * 14) if lit else im


def rack(stage):
    """A sentinel on its rack in the foundry: none of them got further than this"""
    s = Solid(64, 128, 30 + stage)
    s.block(8, 116, 56, 126, 16, 5, IRON)
    for x0 in (12, 48):
        s.block(x0, 34, x0 + 4, 118, 4, 2, IRON)
    s.block(10, 32, 54, 38, 6, 3, BRONZE)
    s.limb(32, 38, 32, 50, 1.2, 1.2, 2, pal=IRON)
    body(s, 32, 118, stage)
    for yy in (62, 88):
        s.block(12, yy, 52, yy + 2, 1, 1, IRON)
    return s.image()


def body(s, cx, foot, stage):
    """The warden, as far as it was built: 1 the legs, 2 the trunk, 3 the arms, 4 the hood, with nothing in it"""
    y = foot
    if stage >= 1:
        for d in (-1, 1):
            s.limb(cx + d * 6, y - 26, cx + d * 7, y - 12, 4, 3.2, 8, 9, BRONZE)
            s.ball(cx + d * 7, y - 13, 4, 4, 10, STONE)
            s.limb(cx + d * 7, y - 12, cx + d * 7.5, y - 3, 3.4, 4.4, 8, 9, STONE)
            s.block(cx + d * 7.5 - 5, y - 5, cx + d * 7.5 + 5, y, 14, 2, STONE)
        s.ball(cx, y - 28, 9, 5, 8, BRONZE)
    if stage >= 2:
        s.lathe(cx, [(y - 58, 9), (y - 52, 13), (y - 42, 12), (y - 32, 8.5), (y - 28, 8)], 8, STONE, squash=0.7)
        s.ring(cx, y - 47, 5, 1.2, 17, BRONZE)
        s.inlay(np.hypot(s.x - cx, s.y - y + 47) < 3.8, BLACK, 0.2)
        s.etch(np.abs(s.y - y + 37) < 0.7, -0.25)
    if stage >= 3:
        for d in (-1, 1):
            s.ball(cx + d * 14, y - 53, 6, 5.4, 12, STONE)
            s.limb(cx + d * 15, y - 50, cx + d * 17, y - 36, 3.4, 3, 9, 10, BRONZE)
            s.limb(cx + d * 17, y - 36, cx + d * 16, y - 23, 3.6, 3, 11, 12, STONE)
    if stage >= 4:
        s.lathe(cx, [(y - 76, 2), (y - 72, 5.4), (y - 64, 6.8), (y - 58, 8)], 11, STONE)
        s.inlay((np.abs(s.x - cx) < 3) & (s.y > y - 69) & (s.y < y - 60), BLACK, 0.12)


def tablet_case(kind, seed=1):
    """A tall case of glass tablets, on edge, like plates in a rack"""
    s = Solid(64, 128, seed)
    s.block(17, 62, 47, 126, 6, 7, STONE)
    s.put((s.x > 20) & (s.x < 44) & (s.y > 73) & (s.y < 122), 7, 0, 0, 1, BLACK, -0.75)
    r = np.random.RandomState(seed)
    for row in range(3):
        y1 = 87 + row * 16
        s.block(20, y1, 44, y1 + 2, 12, 1, BRONZE)
        x = 21
        while x < 42:
            gone = r.rand() < {"full": 0.06, "half": 0.45, "bare": 0.93}[kind]
            w = r.choice([2, 3])
            h = r.randint(9, 13)
            if not gone:
                lean = r.choice([0, 0, 0, 1.5])
                s.poly([(x, y1), (x + lean, y1 - h), (x + w + lean, y1 - h), (x + w, y1)], 9, (0, 0, 1), GLASS, 0, 0.3 + r.rand() * 0.5)
                s.inlay(s.seg(x + 0.5, y1 - 1, x + 0.5 + lean, y1 - h + 1, 0.55), GLASS, 0.95)
            x += w + 1
    s.inlay((np.abs(s.y - 70.5) < 1.1) & (s.x > 18) & (s.x < 46), BRONZE)
    return s.image()


def niche_block(kind, seed=1):
    """Two rows of niches in a block of stone: no more than a lamp and a name to each"""
    s = Solid(64, 128, seed)
    s.block(16, 70, 48, 126, 6, 7, STONE)
    for r in range(2):
        for c in range(2):
            cx, cy = 24 + c * 16, 95 + r * 23
            hole = (np.abs(s.x - cx) < 5.6) & (s.y < cy + 6) & ((s.y > cy - 6) | (np.hypot(s.x - cx, s.y - cy + 6) < 5.6))
            rim = (np.abs(s.x - cx) < 6.8) & (s.y < cy + 7) & ((s.y > cy - 6) | (np.hypot(s.x - cx, s.y - cy + 6) < 6.8))
            s.inlay(rim & ~hole, BRONZE)
            s.put(hole, 8, 0, 0, 1, BLACK, -0.8)
            s.put(hole & (s.x > cx + 1) & (s.y > cy - 6), 8.1, 0, 0, 1, BLACK, -0.55)
            s.put((np.abs(s.x - cx) < 5.6) & (np.abs(s.y - cy - 4.6) < 1.4), 9, 0, -0.6, 0.8, STONE, -0.05)
            lit = kind == "lit" and r == 1 and c == 0
            s.ball(cx, cy + 2.4, 2, 1.6, 12, LAMP if lit else BRONZE, glow=0.95 if lit else None)
            if kind == "kit" and r == 0 and c == 1:
                s.ball(cx, cy + 0.6, 4, 3.6, 14, WHITE)
                s.ball(cx, cy + 0.8, 2.6, 2, 18, ORANGE)
    s.inlay((np.abs(s.y - 78.6) < 0.9) & (s.x > 17) & (s.x < 47), BRONZE)
    im = s.image()
    if kind == "lit":
        im = glow_over(im, 24, 120, 13, (95, 240, 174), 150)
    return im


def ladle():
    s = Solid(64, 128, 5)
    for x0 in (8, 51):
        s.block(x0, 52, x0 + 5, 126, 4, 2, IRON)
    s.block(6, 48, 58, 54, 8, 3, BRONZE)
    for d in (-1, 1):
        s.limb(32 + d * 4, 54, 32 + d * 14, 76, 0.9, 0.9, 6, pal=IRON)
    s.lathe(32, [(74, 17), (78, 17), (98, 14), (106, 7), (108, 2)], 2, BRONZE)
    s.ball(32, 75, 17, 4.5, 14, BRONZE, 2)
    s.ball(32, 75.5, 14, 3, 17, IRON, 1, bias=-0.35)
    for q in range(6):
        s.ball(20 + q * 5, 87, 1, 1, 18, BRONZE)
    return s.image()


def shelter_mast(f):
    s = Solid(64, 128, 6)
    for d in (-1, 1):
        s.limb(32, 100, 32 + d * 12, 124, 1.2, 1.2, 2, pal=WHITE)
    s.limb(32, 100, 32, 124, 1.2, 1.2, 5, pal=WHITE)
    s.limb(32, 18, 32, 102, 1.1, 1.6, 4, pal=WHITE)
    for k in range(6):
        s.limb(28, 34 + k * 10, 36, 40 + k * 10, 0.5, 0.5, 3, pal=WHITE)
    s.ball(40, 40, 9, 11, 0, WHITE, 3)
    s.ball(41, 40, 6.4, 8.4, 2, WHITE, 1, bias=-0.25)
    s.limb(41, 40, 48, 36, 0.7, 0.7, 6, pal=ORANGE)
    s.ball(32, 16, 1.8, 1.8, 6, RED if f else IRON, glow=0.75 if f else None)
    im = s.image()
    return glow_over(im, 32, 16, 9, (255, 90, 70), 130) if f else im


def crane():
    """The hoist over the quarry: Builders' work, and too big"""
    s = Solid(64, 128, 7)
    s.block(20, 112, 44, 126, 14, 6, STONE)
    s.limb(32, 114, 26, 26, 3.4, 2.6, 4, pal=BRONZE)
    s.limb(26, 26, 56, 14, 2.6, 1.6, 6, pal=BRONZE)
    s.limb(38, 112, 50, 18, 1.4, 1, 1, pal=BRONZE)
    s.ball(26, 26, 4.4, 4.4, 8, BRONZE)
    s.limb(55, 15, 55, 62, 0.6, 0.6, 3, pal=IRON)
    s.ring(55, 66, 3, 1, 3, IRON)
    s.block(46, 72, 63, 86, 4, 4, STONE)
    s.limb(55, 69, 48, 74, 0.6, 0.6, 5, pal=IRON)
    s.limb(55, 69, 61, 74, 0.6, 0.6, 5, pal=IRON)
    return s.image()


def big_door(f):
    """The bronze leaves of a gate, a tile wide: shut, and sinking into the floor"""
    s = Solid(32, 32, 8)
    top = [0, 6, 13, 20, 27][f]
    s.block(0, top, 32, 32, 4, 3, BRONZE)
    s.etch((np.abs(s.x - 16) < 0.8) & (s.y > top + 3), -0.4)
    for cx in (8, 24):
        s.ring(cx, top + 16, 5, 1.1, 6, BRONZE)
        s.inlay(np.hypot(s.x - cx, s.y - top - 16) < 2, LAMP, 0.6)
    for yy in (6, 27):
        s.etch((np.abs(s.y - top - yy) < 0.7), -0.3)
    return s.image(outline=False)


def low_gate():
    """And down: a bronze sill"""
    s = Solid(32, 32, 8)
    s.block(0, 27, 32, 31, 1, 2, BRONZE)
    return s.image(outline=False)


def leaf_door(open_):
    """The door between rooms: one slab on a pivot"""
    s = Solid(32, 32, 9)
    if open_ >= 1:
        s.block(0, 0, 7, 32, 4, 4, STONE)
        s.inlay((np.abs(s.x - 5) < 0.9), BRONZE)
        return s.image(outline=False)
    w = 32 - open_ * 22
    s.block(0, 0, w, 32, 4, 5, STONE)
    s.inlay((s.x > 2) & (s.x < w - 2) & ((np.abs(s.y - 8.5) < 1) | (np.abs(s.y - 28) < 1)), BRONZE)
    s.ring(w / 2, 18, 5.5, 1.2, 5, BRONZE)
    s.inlay(sign_mask("lamp", s.x, s.y, w / 2, 18, 4.6), LAMP, 0.7)
    return s.image(outline=False)


# ================= the huge =================
def great_lamp(f):
    """It stands on nine tiles and leans on none: a bronze foot, four ribs, glass, and what is in the glass"""
    s = Solid(192, 240, 1)
    cx = 96
    t = f / 8 * 2 * math.pi
    s.block(28, 212, 164, 236, 40, 8, STONE)
    s.block(40, 198, 152, 216, 34, 8, STONE)
    s.block(52, 186, 140, 202, 28, 7, STONE)
    s.inlay((np.abs(s.y - 229) < 1.4) & (s.x > 30) & (s.x < 162), LAMP, 0.6)
    for i, g in enumerate(SIGNS):
        px = 46 + i * 33.3
        s.inlay(np.hypot(s.x - px, s.y - 226) < 7.6, BRONZE, 0.68)
        s.inlay(np.hypot(s.x - px, s.y - 226) < 6.4, BLACK, 0.3)
        s.inlay(sign_mask(g, s.x, s.y, px, 226, 6), LAMP, 0.82)
    s.lathe(cx, [(168, 24), (174, 27), (178, 22), (184, 30), (192, 36)], 10, BRONZE)
    s.inlay((np.abs(s.y - 181) < 1.2) & (np.abs(s.x - cx) < 26), LAMP, 0.7)
    # the glass
    prof = [(44, 20), (56, 31), (78, 40), (104, 43), (130, 39), (152, 30), (168, 22)]
    s.lathe(cx, prof, -30, GLASS, bias=-0.32, squash=0.6)
    # the fire: slow, layered, leaning
    for k, (r, top, bot, col) in enumerate([(25, 62, 164, 0.42), (19, 76, 163, 0.56), (13.5, 92, 162, 0.72), (8, 110, 161, 0.88), (4, 126, 160, 1.0)]):
        u = np.clip((s.y - top) / (bot - top), 0, 1)
        w = r * np.sqrt(u) * np.clip((1.03 - u) * 3.2, 0, 1) ** 0.5
        lean = np.sin(s.y / 13 + t + k * 0.5) * 4.2 * (1 - u) + np.sin(s.y / 6 - t * 2) * 1.3 * (1 - u)
        s.put((np.abs(s.x - cx - lean) < w) & (s.y < 168), 8 + k, 0, 0, 1, FLAME, 0, col)
    # motes, going round: one for each that is said to have gone in
    r = np.random.RandomState(4)
    for _ in range(46):
        a0, yy, sp, rr = r.uniform(0, 6.283), r.uniform(56, 160), r.choice([1, 1, 2]), r.uniform(0.6, 1.0)
        R = np.interp(yy, [p[0] for p in prof], [p[1] for p in prof]) * 0.86 * rr
        A = a0 + t * sp
        X, Y = cx + R * math.cos(A), yy + math.sin(A * 2) * 2
        near = math.sin(A) > 0
        s.put(np.abs(s.x - X) + np.abs(s.y - Y) < (1.7 if near else 1.1), 15 if near else 5, 0, 0, 1, FLAME, 0, 1.0 if near else 0.6)
    # ribs, a waist and a crown
    for d in (-1, -0.42, 0.42, 1):
        pts = [(cx + d * (R + 1.6), yy) for yy, R in prof]
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            s.limb(ax, ay, bx, by, 2.6, 2.6, 22 - abs(d) * 14, pal=BRONZE)
    s.lathe(cx, [(101, 44.5), (107, 44.5)], -14, BRONZE)
    s.inlay((np.abs(s.y - 104) < 0.9) & (np.abs(s.x - cx) < 44), LAMP, 0.7)
    s.lathe(cx, [(14, 1.5), (18, 5), (24, 7), (28, 14), (36, 22), (42, 26), (48, 23)], 10, BRONZE)
    s.inlay((np.abs(s.y - 38) < 1.1) & (np.abs(s.x - cx) < 26), LAMP, 0.7)
    s.ring(cx, 11, 7, 1.8, 12, BRONZE)
    for k in range(-2, 3):
        s.limb(cx + k * 8, 30 + abs(k) * 3, cx + k * 11, 22 + abs(k) * 5, 1.6, 0.8, 26, pal=BRONZE)
    im = s.image()
    im = glow_over(im, cx, 116, 92 + 3 * math.sin(t), (255, 176, 74), 128)
    return im


def star_engine():
    """What the city was for: rings within rings about a place where something was held. One has come down"""
    s = Solid(192, 240, 2)
    cx, cy = 96, 120
    s.lathe(cx, [(184, 26), (192, 34), (200, 40), (214, 46), (222, 58), (234, 62)], 0, STONE)
    s.inlay((np.abs(s.y - 207) < 1.6) & (np.abs(s.x - cx) < 44), BRONZE)
    s.inlay((np.abs(s.y - 227) < 1.2) & (np.abs(s.x - cx) < 60), LAMP, 0.35)
    for d in (-1, 1):
        s.limb(cx + d * 40, 216, cx + d * 82, 140, 6, 5, 4, pal=BRONZE)
        s.limb(cx + d * 82, 140, cx + d * 78, 112, 5, 7, 4, pal=BRONZE)
        s.ball(cx + d * 78, 112, 9, 9, 10, STONE)
    s.ring(cx, cy, 74, 5.4, 0, BRONZE, a0=20, a1=305)
    s.ring(cx, cy, 66, 1.6, 1, VERDI, a0=24, a1=300)
    for k in range(3, 26):
        A = math.radians(k * 12)
        if 24 < k * 12 < 300:
            s.block(cx + 74 * math.cos(A) - 3, cy + 74 * math.sin(A) - 3, cx + 74 * math.cos(A) + 3, cy + 74 * math.sin(A) + 3, 7, 1, STONE)
    s.ring(cx, cy, 55, 4, 6, STONE, sy=0.42)
    s.ring(cx - 2, cy + 2, 47, 3.4, 4, BRONZE, sy=1.0, a0=200, a1=130)
    # the cage in the middle, burst from inside, with a cinder in it
    s.ball(cx, cy, 25, 25, -20, IRON, 20, bias=-0.3)
    s.ball(cx + 1, cy + 1, 16, 16, 4, BLACK, 10, bias=-0.1)
    r = np.random.RandomState(7)
    for _ in range(9):
        a = r.uniform(0, 6.283)
        x0, y0 = cx + 1, cy + 1
        for _ in range(4):
            x1, y1 = x0 + math.cos(a) * 4, y0 + math.sin(a) * 4
            s.inlay(s.seg(x0, y0, x1, y1, 0.7) & (np.hypot(s.x - cx - 1, s.y - cy - 1) < 15), FLAME, 0.34)
            a += r.uniform(-0.7, 0.7)
            x0, y0 = x1, y1
    for k in range(8):
        A = k * math.pi / 4 + 0.2
        if k in (6, 7):
            s.limb(cx + 27 * math.cos(A), cy + 27 * math.sin(A), cx + 38 * math.cos(A + 0.3), cy + 38 * math.sin(A + 0.3), 2.4, 1, 14, pal=BRONZE)
        else:
            s.limb(cx + 14 * math.cos(A), cy + 14 * math.sin(A), cx + 28 * math.cos(A), cy + 28 * math.sin(A), 2, 2.6, 16, pal=BRONZE)
    s.limb(cx, cy + 24, cx, 186, 5, 8, 0, pal=BRONZE)
    for yy in (152, 160, 168, 176):
        s.ring(cx, yy, 7.5, 1.6, 6, STONE, sy=0.3)
    # the piece that fell, leaning on the base
    s.ring(150, 176, 34, 5, 24, BRONZE, a0=95, a1=165)
    return s.image()


def the_gate(f):
    """It opens nowhere: a ring of stone you could fly a cutter through, and nothing in it but the far side"""
    s = Solid(192, 240, 3)
    cx, cy = 96, 118
    s.block(16, 206, 176, 236, 20, 8, STONE)
    s.block(30, 194, 162, 212, 14, 7, STONE)
    s.ring(cx, cy, 80, 13, 0, STONE)
    s.ring(cx, cy, 68, 2.6, 8, BRONZE)
    s.ring(cx, cy, 92, 2.6, 4, BRONZE)
    for k in range(24):
        A = k * math.pi / 12 + math.pi / 24
        s.etch(s.seg(cx + 70 * math.cos(A), cy + 70 * math.sin(A), cx + 91 * math.cos(A), cy + 91 * math.sin(A), 0.8), -0.3)
    for k in range(9):
        A = math.radians(-90 + (k - 4) * 34)
        X, Y = cx + 80 * math.cos(A), cy + 80 * math.sin(A)
        s.ring(X, Y, 6.5, 1.5, 14, BRONZE)
        s.inlay(np.hypot(s.x - X, s.y - Y) < 5, BLACK, 0.25)
        on = k == (f % 9) or k == ((f + 1) % 9)
        s.inlay(np.hypot(s.x - X, s.y - Y) < 3.2, LAMP, 0.9 if on else 0.38)
    for d in (-1, 1):
        s.lathe(cx + d * 78, [(168, 12), (190, 15), (208, 17)], 14, STONE)
        s.inlay((np.abs(s.y - 194) < 1.4) & (np.abs(s.x - cx - d * 78) < 16), LAMP, 0.6)
    im = s.image()
    # what is in it is what is behind it, a little out of true, and a shiver of light
    A = np.asarray(im).copy()
    y, x = np.mgrid[0:240, 0:192] + 0.5
    d = np.hypot(x - cx, y - cy)
    hole = (d < 66) & (A[..., 3] == 0)
    rip = np.sin(d / 4.2 - f * 2 * math.pi / 9) * 0.5 + 0.5
    a = 26 + 40 * rip * np.clip(d / 66, 0, 1) ** 2 + 26 * (noise(192, 240, 9, 40) - 0.4)
    A[hole] = np.dstack([np.full_like(d, 120), np.full_like(d, 235), np.full_like(d, 190), a.clip(0, 255)]).astype("uint8")[hole]
    star = (np.random.RandomState(3).rand(240, 192) > 0.9965) & hole
    A[star] = (235, 255, 245, 210)
    return Image.fromarray(A, "RGBA")


def sleeper():
    """The colossus they never stood up, lying in the rock it was being cut from (192 by 80 of the sheet's tile)"""
    s = Solid(192, 240, 4)
    y0 = 196
    s.poly([(4, 238), (2, 206), (20, 184), (60, 172), (120, 168), (170, 176), (190, 204), (188, 238)], -30, (0, -0.35, 0.9), GREYSTONE, -0.16)
    n = noise(192, 240, 9, 6)
    s.etch((n > 0.62), -0.12)
    s.etch((n < 0.3), 0.08)
    s.limb(150, y0 + 4, 54, y0 + 6, 21, 17, -14, -12, STONE)
    for k in range(6):
        s.etch(s.seg(150 - k * 2, y0 - 12 + k * 6, 92, y0 - 9 + k * 6, 0.7), -0.22)
    s.ball(56, y0 + 2, 17, 21, -6, STONE)
    s.limb(60, y0 - 10, 92, y0 - 2, 6, 5, 8, 14, STONE)
    s.limb(60, y0 + 16, 92, y0 + 8, 6, 5, 10, 16, STONE)
    s.ball(94, y0 + 3, 9, 9, 16, STONE, 3)
    s.ring(94, y0 + 3, 8, 1.4, 18, STONE)
    s.ball(26, y0 + 2, 17, 11, -2, STONE)
    s.ball(24, y0 + 3, 13, 7.6, 8, STONE, 5, bias=0.06)
    s.etch((np.abs(s.x - 25) < 1) & (np.abs(np.abs(s.y - y0 - 3) - 3.4) < 2), -0.4)
    # rough at the feet: the tools stopped here
    rough = (s.x > 138) & (s.z > -29)
    s.etch(rough & (noise(192, 240, 3, 12) > 0.5), -0.22)
    s.etch(rough & (noise(192, 240, 3, 13) > 0.6), 0.14)
    for k in range(5):
        s.limb(120 + k * 9, 224, 121 + k * 9, 232, 1.2, 0.7, 24, pal=BRONZE)
    return s.image()


# ================= things a tile wide =================
def small(fn, seed=1, size=32, **k):
    s = Solid(size, size, seed)
    fn(s)
    return s.image(**k)


def rubble(seed, big):
    def f(s):
        r = np.random.RandomState(seed)
        for _ in range(9 if big else 6):
            x, y = r.uniform(5, 23), r.uniform(9 if big else 16, 23)
            w, h = r.uniform(5, 11 if big else 7), r.uniform(5, 9 if big else 6)
            if r.rand() < 0.3:
                s.ball(x + 3, y + 4, w / 2, h / 2, y, STONE)
            else:
                k = r.uniform(-1.6, 1.6)
                s.poly([(x, y + 2 + k), (x + w, y + 2 - k), (x + w, y + h), (x, y + h)], y + 1, (0.1, 0.35, 0.93), STONE)
                s.poly([(x, y + 2 + k), (x + 2, y - 1 + k), (x + w + 1, y - 1 - k), (x + w, y + 2 - k)], y + 1, (-0.2, -0.7, 0.68), STONE)
            if r.rand() < 0.35:
                s.inlay(s.seg(x + 1, y + h * 0.6, x + w - 1, y + h * 0.6, 0.6), BRONZE)
    return small(f, seed)


def boulder(seed, w):
    def f(s):
        r = np.random.RandomState(seed)
        for k in range(4):
            s.ball(16 + r.uniform(-4, 4) * w / 12, 22 + r.uniform(-4, 3), w * r.uniform(0.55, 0.95), w * r.uniform(0.45, 0.75), k * 1.5, GREYSTONE)
        s.etch(noise(32, 32, 4, seed) > 0.66, -0.2)
        s.etch(noise(32, 32, 3, seed + 1) > 0.76, 0.12)
    return small(f, seed)


def fallen_head(seed=3):
    """64 by 64"""
    def f(s):
        s.ring(37, 34, 24, 2, -14, BRONZE, a0=150, a1=330)
        s.ball(32, 38, 25, 18, 0, STONE, 16)
        s.ball(27, 41, 19, 12.5, 12, STONE, 9, bias=0.05)
        for yy in (36, 46):
            s.etch(((s.x - 25) / 3.2) ** 2 + ((s.y - yy) / 1.6) ** 2 < 1, -0.5)
        s.etch(s.seg(34, 41, 41, 41, 0.8), 0.14)
        s.etch(s.seg(13, 32, 20, 41, 0.8) | s.seg(20, 41, 17, 50, 0.7) | s.seg(46, 26, 42, 36, 0.7), -0.4)
        s.cut((s.x > 53) & (noise(64, 64, 4, 8) > 0.4))
        for x, y, r in ((52, 54, 4), (12, 56, 3), (58, 47, 3), (46, 58, 2.4)):
            s.ball(x, y, r, r * 0.8, 20, STONE)
    return small(f, seed, 64)


def fallen_hand():
    def f(s):
        s.ball(36, 42, 13, 10, 0, STONE)
        for k in range(6):
            a = math.radians(196 + k * 17)
            x0, y0 = 36 + 10 * math.cos(a), 42 + 7 * math.sin(a)
            s.limb(x0, y0, x0 + 14 * math.cos(a), y0 + 13 * math.sin(a), 3, 2.6, 6, 10, STONE)
            s.limb(x0 + 14 * math.cos(a), y0 + 13 * math.sin(a), x0 + 19 * math.cos(a) + 1, y0 + 13 * math.sin(a) + 5, 2.6, 1.8, 10, 9, STONE)
        s.limb(48, 44, 58, 52, 6, 7, -2, -4, STONE)
        s.inlay(np.abs(np.hypot(s.x - 36, s.y - 42) - 15) < 1.3, BRONZE)
        s.cut((s.x + noise(64, 64, 4, 8) * 8 > 62))
    return small(f, 5, 64)


def fallen_drum(seed):
    """A length of column on its side"""
    def f(s):
        s.limb(12, 40, 50, 34, 9.5, 9.5, 0, pal=STONE)
        s.ball(52, 34, 6, 9.8, 9, STONE, 2, bias=-0.1)
        s.ring(52, 34, 5, 1, 11, STONE, sy=1.6, bias=-0.1)
        for k in range(-2, 3):
            s.etch(s.seg(10, 40 + k * 3.6, 47, 34 + k * 3.6, 0.6), -0.18)
        s.inlay(s.seg(22, 29, 25, 47.5, 1.4), BRONZE)
        s.cut((s.x < 9 + noise(64, 64, 4, seed) * 8))
        for x, y in ((10, 52), (30, 53), (57, 47)):
            s.ball(x, y, 2.6, 2.2, 14, STONE)
    return small(f, seed, 64)


def fallen_torso():
    def f(s):
        s.limb(18, 36, 50, 40, 15, 12, 0, pal=STONE)
        for k in range(4):
            s.etch(s.seg(30, 26 + k * 6, 56, 32 + k * 6, 0.7), -0.2)
        s.limb(14, 26, 34, 46, 5, 3.6, 10, 15, STONE)
        s.ball(30, 40, 8, 8, 16, BRONZE, 3)
        s.inlay(np.hypot(s.x - 30, s.y - 40) < 5.6, BLACK, 0.3)
        s.inlay(sign_mask("breath", s.x, s.y, 30, 40, 6), VERDI, 0.5)
        s.cut((s.x < 7 + noise(64, 64, 4, 3) * 6) | (s.x > 60 - noise(64, 64, 4, 5) * 8))
    return small(f, 8, 64)


def lever(state):
    def f(s):
        s.block(6, 8, 26, 30, 2, 4, STONE)
        s.put((s.x > 10) & (s.x < 22) & (s.y > 14) & (s.y < 28), 3, 0, 0, 1, BLACK, -0.7)
        end = 26 if state == "down" else 9
        s.limb(16, 20, 16, end, 1.6, 1.6, 6, 12, BRONZE)
        s.ball(16, end, 3.2, 3.2, 12, BRONZE)
        c = {"up": 0.45, "down": 0.9, "no": None}[state]
        s.ball(16, 11, 1.4, 1.4, 20, LAMP if c else RED, glow=c or 0.6)
    return small(f, 2)


def plate(sign, down):
    y, x = np.mgrid[0:32, 0:32] + 0.5
    rgb = np.zeros((32, 32, 3))
    al = np.zeros((32, 32))
    d = np.hypot(x - 16, y - 16)
    m = d < 14
    al[m] = 255
    t = 1 - np.clip(((x - 16) + (y - 16)) / 40 + 0.3, 0, 0.8) * (0.2 if not down else -0.3)
    rgb[m] = (np.array([190, 184, 168]) * t[..., None] * (0.72 if down else 1))[m]
    rgb[(d < 14) & (d > 12.6)] = BRONZE[2 if down else 5]
    rgb[(d <= 12.6) & (d > 11.6)] = BRONZE[1]
    rgb[d < 9.6] = BLACK[2]
    rgb[sign_mask(sign, x, y, 16, 16, 9)] = LAMP[6 if down else 3]
    im = arr(rgb, al)
    return glow_over(im, 16, 16, 15, (95, 240, 174), 90) if down else im


def lamp_bowl(f, lit=True):
    def g(s):
        s.lathe(16, [(20, 9), (23, 8), (26, 4), (28, 3), (30, 6)], 0, BRONZE)
        s.ball(16, 20, 9, 2.6, 8, BRONZE, 2)
        s.ball(16, 20.3, 7, 1.7, 9, IRON, 1, bias=-0.3)
        if lit:
            s.ball(16 + (f % 2) * 0.7, 14 - (f % 3) * 0.6, 3.6, 6.6, 12, LAMP, 3, glow=0.66)
            s.ball(16, 16, 2, 4, 16, LAMP, 2, glow=0.95)
    im = small(g, 4)
    return glow_over(im, 16, 14, 15, (95, 240, 174), 110 + (f % 2) * 18) if lit else im


def ice_spire(seed, f=0):
    def g(s):
        r = np.random.RandomState(seed)
        for k in range(5):
            x = 16 + r.uniform(-8, 8)
            h = r.uniform(10, 24) if k else 26
            w = 2.4 + h * 0.13
            y = 27 + r.uniform(-2, 2)
            lean = r.uniform(-3, 3)
            s.poly([(x - w, y), (x + lean, y - h), (x, y)], y, (-0.6, -0.2, 0.75), ICE, 0.02)
            s.poly([(x, y), (x + lean, y - h), (x + w, y)], y, (0.7, 0.1, 0.6), ICE, 0.1)
    im = small(g, seed, ink=H("#1c3550"))
    if f:
        A = np.asarray(im).copy()
        A[8 + seed % 5, 15:18] = (255, 255, 255, 255)
        A[7 + seed % 5 : 10 + seed % 5, 16] = (255, 255, 255, 255)
        im = Image.fromarray(A, "RGBA")
    return im


def lectern():
    def f(s):
        s.block(11, 16, 21, 30, 0, 2, STONE)
        s.block(8, 27, 24, 31, 3, 2, STONE)
        s.poly([(5, 17), (9, 6), (27, 6), (25, 17)], 6, (-0.1, -0.5, 0.85), STONE)
        s.poly([(8, 15), (11, 7.5), (24.5, 7.5), (23, 15)], 7, (0, -0.3, 0.95), GLASS, 0, 0.62)
        for k in range(3):
            s.inlay(s.seg(11 + k * 0.3, 9 + k * 2, 22, 9 + k * 2, 0.5), GLASS, 0.95)
    return small(f, 6)


def giant(kind):
    """Furniture for somebody half as tall again: 64 by 64"""
    def f(s):
        if kind == "bed":
            s.block(6, 22, 58, 52, 0, 20, STONE)
            s.block(8, 24, 56, 42, 2, 17, VERDI, bias=-0.12)
            s.block(8, 25, 20, 40, 4, 12, STONE, bias=0.02)
            s.inlay((np.abs(s.y - 47) < 0.9) & (s.x > 7) & (s.x < 57), BRONZE)
        elif kind == "table":
            for x in (10, 49):
                s.block(x, 34, x + 5, 56, 0, 2, STONE)
            s.block(5, 20, 59, 41, 4, 16, STONE)
            s.inlay((np.abs(s.y - 38.5) < 0.9) & (s.x > 6) & (s.x < 58), BRONZE)
            for x in (18, 44):
                s.ball(x, 27, 5, 3, 8, BRONZE, 2)
                s.ball(x, 27, 3.4, 1.7, 10, IRON, 1, bias=-0.2)
        elif kind == "chair":
            s.block(20, 6, 44, 42, 0, 3, STONE)
            s.ring(32, 18, 6, 1.4, 2, BRONZE)
            s.block(18, 34, 46, 56, 6, 10, STONE)
        elif kind == "loom":
            for x in (8, 52):
                s.block(x, 8, x + 4, 58, 4, 2, BRONZE)
            s.block(6, 6, 58, 11, 6, 2, BRONZE)
            s.block(6, 48, 58, 53, 6, 2, BRONZE)
            for k in range(20):
                s.limb(13 + k * 2, 11, 13 + k * 2, 48, 0.5, 0.5, 0, pal=VERDI if k % 5 else LAMP)
            s.put((s.x > 12) & (s.x < 52) & (s.y > 32) & (s.y < 48), 1, 0, 0, 1, VERDI, -0.3 + 0.12 * np.sin(s.x / 2) * np.sin(s.y))
    return small(f, 7, 64)


def mould(filled):
    def f(s):
        s.block(3, 8, 29, 29, 0, 14, GREYSTONE)
        m = ((np.hypot(s.x - 16, s.y - 11.5) < 2.4) | ((np.abs(s.x - 16) < 3.6) & (s.y > 13) & (s.y < 18)) | ((np.abs(np.abs(s.x - 16) - 2) < 1) & (s.y > 17) & (s.y < 21)))
        s.inlay(m, BRONZE if filled else BLACK, None if filled else 0.15)
    return small(f, 8)


def parts(kind):
    def f(s):
        if kind == "heads":
            for x, y in ((9, 22), (20, 24), (15, 14)):
                s.lathe(x, [(y - 8, 1.4), (y - 5, 4), (y + 3, 5)], y, STONE)
                s.inlay((np.abs(s.x - x) < 2.2) & (s.y > y - 3) & (s.y < y + 2), BLACK, 0.1)
        elif kind == "arms":
            for k in range(4):
                s.limb(5 + k * 2, 24 - k * 4, 17 + k * 3, 27 - k * 5, 2.6, 2.2, k * 3, pal=BRONZE if k % 2 else STONE)
                s.ball(18 + k * 3, 27 - k * 5, 2.8, 2.6, k * 3 + 1, STONE)
        else:
            s.block(5, 12, 27, 29, 0, 7, BRONZE)
            s.put((s.x > 7) & (s.x < 25) & (s.y > 13) & (s.y < 18), 1, 0, 0, 1, BLACK, -0.5)
            for x in (10, 16, 22):
                s.ball(x, 15.6, 2.6, 2.4, 6, LAMP, 2, glow=0.45)
    return small(f, 9)


def bench():
    def f(s):
        s.block(5, 20, 9, 29, 0, 1, STONE)
        s.block(23, 20, 27, 29, 0, 1, STONE)
        s.block(2, 13, 30, 23, 3, 6, STONE)
        s.inlay((np.abs(s.y - 21) < 0.7) & (s.x > 3) & (s.x < 29), BRONZE)
    return small(f, 10)


def shards():
    def f(s):
        r = np.random.RandomState(5)
        for _ in range(9):
            x, y, a = r.uniform(5, 27), r.uniform(10, 27), r.uniform(0, 6.3)
            p = [(x + math.cos(a + k * 2.1) * r.uniform(1.6, 4.4), y + math.sin(a + k * 2.1) * r.uniform(1.2, 3)) for k in range(3)]
            s.poly(p, r.rand(), (0, 0, 1), GLASS, 0, r.uniform(0.4, 0.9))
    return small(f, 11, ink=H("#0d2b33"))


# ---- what the expedition brought ----
def rover():
    """64 by 64: six wheels, two seats and a dish"""
    def f(s):
        for x in (12, 32, 52):
            s.ball(x, 50, 7, 7, 6, BLACK, 4)
            s.ball(x, 50, 3, 3, 10, WHITE, 1)
        s.block(5, 28, 59, 48, 4, 8, WHITE)
        s.block(5, 42, 59, 45, 5, 0, ORANGE)
        s.block(8, 14, 32, 34, 2, 5, WHITE)
        s.put((s.x > 11) & (s.x < 29) & (s.y > 21) & (s.y < 31), 3, 0, 0, 1, GLASS, 0, 0.35)
        s.inlay(s.seg(13, 29, 20, 22, 1), GLASS, 0.8)
        for x in (36, 46):
            s.block(x, 22, x + 8, 36, 5, 4, ORANGE)
            s.block(x, 28, x + 8, 30, 6, 0, WHITE)
        s.limb(55, 32, 55, 14, 0.8, 0.8, 8, pal=WHITE)
        s.ball(54, 11, 7, 5, 8, WHITE, 2)
        s.ball(54, 11.6, 4.6, 3, 10, WHITE, 1, bias=-0.3)
        s.ball(6.5, 39, 2, 2, 9, FLAME, 1, glow=0.7)
        n = noise(64, 64, 6, 4)
        s.etch((n > 0.6) & (s.y > 40), -0.14)
    return small(f, 12, 64)


def solar(broken):
    def f(s):
        s.limb(16, 30, 16, 18, 1, 1, 0, pal=WHITE)
        s.block(10, 28, 22, 31, 1, 1, WHITE)
        s.poly([(2, 20), (6, 4), (30, 4), (28, 20)], 4, (-0.1, -0.5, 0.85), ICE, -0.3, 0.16)
        for k in range(1, 4):
            s.inlay(s.seg(2 + k * 6.5, 20, 6 + k * 6, 4, 0.5), WHITE, 0.6)
        s.inlay(s.seg(4, 12, 29, 12, 0.5), WHITE, 0.6)
        s.inlay(s.seg(8, 9, 12, 5, 0.6), ICE, 0.9)
        if broken:
            s.cut((s.x > 18) & (s.y < 13) & (noise(32, 32, 3, 3) > 0.35))
    return small(f, 13)


def stake(flag):
    def f(s):
        s.limb(16, 29, 16, 8, 0.8, 0.8, 0, pal=WHITE)
        s.poly([(17, 8), (26, 11), (17, 14.5)] if flag else [(17, 8), (22, 12), (17, 14)], 1, (0.1, 0.1, 0.98), ORANGE)
        s.ball(16, 29, 2.6, 1.2, 1, GREYSTONE)
    return small(f, 14)


def grave():
    def f(s):
        r = np.random.RandomState(9)
        for _ in range(16):
            x = r.uniform(5, 27)
            s.ball(x, r.uniform(18, 28), r.uniform(2, 3.6), r.uniform(1.6, 2.8), r.uniform(0, 3), GREYSTONE)
        s.ball(16, 14, 5.4, 5, 8, WHITE)
        s.ball(15.6, 14.6, 3.6, 2.9, 12, ORANGE, 1, bias=-0.05)
        s.inlay(s.seg(13.5, 13, 15.5, 12.6, 0.6), ORANGE, 0.95)
    return small(f, 15)


def crate(open_):
    def f(s):
        s.block(3, 10, 29, 29, 0, 8, WHITE)
        s.block(3, 21, 29, 24, 1, 0, ORANGE)
        for x in (6, 23):
            s.block(x, 17, x + 3, 21, 3, 0, IRON)
        if open_:
            s.put((s.x > 5) & (s.x < 27) & (s.y > 11) & (s.y < 17), 1, 0, 0, 1, BLACK, -0.5)
            s.poly([(8, 16), (9, 9), (15, 9), (15, 16)], 2, (0, 0, 1), GLASS, 0, 0.6)
            s.poly([(17, 16), (18, 10), (23, 10), (23, 16)], 2, (0, 0, 1), GLASS, 0, 0.45)
    return small(f, 16)


def tripod():
    def f(s):
        for x in (6, 26):
            s.limb(16, 12, x, 29, 0.9, 0.9, 0, pal=WHITE)
        s.limb(16, 12, 16, 31, 0.9, 0.9, 3, pal=WHITE)
        s.block(11, 5, 21, 13, 6, 3, ORANGE)
        s.ball(10, 9, 2.6, 2.6, 8, GLASS, 1, glow=0.7)
    return small(f, 17)


# ---- things to carry off ----
def item(kind):
    def f(s):
        if kind == "tablet":
            s.poly([(8, 24), (11, 6), (25, 8), (22, 27)], 0, (-0.1, -0.2, 0.95), GLASS, 0, 0.5)
            s.poly([(8, 24), (22, 27), (21.6, 28.6), (7.6, 25.6)], 1, (0, 0.8, 0.5), GLASS, 0, 0.24)
            for k in range(5):
                s.inlay(s.seg(12 - k * 0.45, 9.5 + k * 3, 22 - k * 0.6 - (k % 2) * 4, 11 + k * 3, 0.55), GLASS, 0.95)
        elif kind == "core":
            s.ball(16, 17, 8, 8, 0, BRONZE)
            s.ring(16, 17, 6.4, 1.2, 6, BRONZE)
            s.ball(16, 17, 4.6, 4.6, 6, LAMP, 2, glow=0.8)
            s.ball(14.6, 15.4, 1.4, 1.4, 12, LAMP, 1, glow=1)
            for d in (-1, 1):
                s.block(16 + d * 9 - 2, 14, 16 + d * 9 + 2, 20, 2, 1, STONE)
        elif kind == "trimmer":
            s.limb(6, 27, 21, 11, 1.4, 1.2, 0, pal=BRONZE)
            s.limb(9, 28, 23, 13, 1.4, 1.2, 2, pal=BRONZE)
            s.ring(5.4, 27.4, 2.4, 1, 2, BRONZE)
            s.ring(9, 29, 2, 0.9, 3, BRONZE)
            s.lathe(24, [(4, 2), (8, 4.6), (12, 5)], 4, BRONZE)
            s.inlay(np.abs(s.y - 10) < 0.7, LAMP, 0.7)
        elif kind.startswith("handlamp"):
            s.ring(16, 8, 4.4, 1, 0, BRONZE)
            s.lathe(16, [(11, 3), (13, 6), (14, 6)], 2, BRONZE)
            s.ball(16, 19, 5.4, 6.4, 0, GLASS, 4)
            s.ball(16, 20, 2.6, 4, 8, FLAME, 2, glow=0.85 if kind.endswith("on") else 0.2)
            s.lathe(16, [(25, 5), (27, 6.6), (29, 6.6)], 2, BRONZE)
        elif kind == "halberd":
            s.limb(5, 29, 23, 9, 1.2, 1.2, 0, pal=BRONZE)
            s.poly([(17, 9), (22, 2), (30, 3), (29, 11), (23, 15)], 2, (-0.3, -0.4, 0.85), STONE)
            s.inlay(s.seg(21, 5, 26, 11, 0.8), LAMP, 0.8)
        elif kind == "eye":
            s.ball(16, 17, 7.4, 7.4, 0, STONE)
            s.ball(16, 17, 4.4, 4.4, 8, FLAME, 2, glow=0.62)
            s.ball(16, 17, 1.8, 1.8, 11, BLACK, 1)
        elif kind == "ice":
            s.poly([(6, 24), (10, 11), (20, 8), (27, 16), (24, 26), (13, 28)], 0, (-0.2, -0.4, 0.9), ICE)
            s.poly([(10, 11), (20, 8), (17, 17)], 1, (-0.5, -0.6, 0.6), ICE, 0.1)
            s.poly([(17, 17), (27, 16), (24, 26)], 1, (0.6, 0.3, 0.7), ICE, 0.05)
    return small(f, 21)


# ================= the sentinels: 64 by 64, south north east west =================
def warden(view, f, mode="live"):
    """Stone plates over a bronze frame, a hood with a light in it, and a blade on a pole. Its foot is at row 60"""
    s = Solid(64, 64, 40)
    cx, y = 32, 61
    bob = [0, 0.5, 1, 0.5][f % 4]
    angry = mode == "angry"
    eye = FLAME if angry else LAMP
    if mode == "dead":
        r = np.random.RandomState(3)
        for _ in range(9):
            s.ball(r.uniform(14, 50), r.uniform(48, 59), r.uniform(3, 6), r.uniform(2.5, 4), r.uniform(0, 5), STONE)
        s.limb(12, 57, 46, 46, 1.2, 1.2, 8, pal=BRONZE)
        s.lathe(24, [(42, 1.6), (45, 5), (53, 7)], 9, STONE)
        s.inlay((np.abs(s.x - 25) < 2.6) & (s.y > 47) & (s.y < 52), BLACK, 0.1)
        s.ring(40, 52, 4, 1.2, 10, BRONZE)
        return s.image()
    side = view in ("e", "w")
    # legs
    for d in (-1, 1):
        ox = d * (2.4 if side else 6.4)
        s.limb(cx + ox, y - 20, cx + ox * 1.1, y - 9, 3.4, 2.8, 0 + d, pal=BRONZE)
        s.limb(cx + ox * 1.1, y - 10, cx + ox * 1.2, y - 3, 3.2, 4, 1 + d, pal=STONE)
        s.block(cx + ox * 1.2 - 4.4 + (1.6 if side else 0), y - 4, cx + ox * 1.2 + 4.4 + (1.6 if side else 0), y, 6 + d, 1.5, STONE)
    top = y - 47 + bob
    w = 0.72 if side else 1
    s.lathe(cx, [(top + 6, 7 * w), (top + 11, 12 * w), (top + 19, 11 * w), (top + 27, 7.6 * w), (top + 31, 8.6 * w)], 4, STONE, squash=0.7)
    s.inlay((np.abs(s.y - top - 26.5) < 1) & (np.abs(s.x - cx) < 12), BRONZE)
    if view == "s":
        s.ring(cx, top + 16, 4.2, 1.1, 13, BRONZE)
        s.inlay(np.hypot(s.x - cx, s.y - top - 16) < 3, eye, 0.62 + 0.1 * (f % 2))
    # skirt plates
    for d in (-1, 0, 1):
        s.limb(cx + d * 5 * w, top + 30, cx + d * 6.4 * w, top + 37, 3.4, 2.6, 6 - abs(d), pal=STONE)
    # arms; the right one has the pole
    for d in (-1, 1):
        if side:
            if d == 1:
                s.ball(cx, top + 11, 5.4, 5, 14, STONE)
                s.limb(cx, top + 13, cx + 2, top + 23, 2.8, 2.4, 14, pal=BRONZE)
                s.limb(cx + 2, top + 23, cx + 8, top + 26, 3, 2.4, 15, pal=STONE)
        else:
            s.ball(cx + d * 13, top + 11, 5.6, 5, 8, STONE)
            s.limb(cx + d * 14, top + 13, cx + d * 16, top + 24, 2.8, 2.4, 7, pal=BRONZE)
            s.limb(cx + d * 16, top + 24, cx + d * 16, top + 33, 3.2, 2.6, 8, pal=STONE)
    px = cx + (9 if side else (-17 if view == "s" else 17))
    s.limb(px, 7 + bob, px, 58, 1.1, 1.1, 16 if view != "n" else 2, pal=BRONZE)
    q = 1 if (side or view == "n") else -1
    s.poly([(px, 4 + bob), (px + q * 6, 1 + bob), (px + q * 9, 8 + bob), (px + q * 5, 16 + bob), (px, 14 + bob)], 18, (-0.3, -0.3, 0.9), STONE, 0.06)
    s.inlay(s.seg(px + q * 1.5, 6 + bob, px + q * 5, 12 + bob, 0.7), eye, 0.8)
    # the hood
    s.lathe(cx + (1.5 if side else 0), [(top - 9, 1.2), (top - 6, 4.4), (top + 1, 6.2), (top + 8, 7.4)], 13, STONE)
    if view != "n":
        hx = cx + (4.4 if side else 0)
        s.put((np.abs(s.x - hx) < (2 if side else 3.6)) & (s.y > top - 3) & (s.y < top + 6), 24, 0, 0, 1, BLACK, -0.8)
        s.ball(hx + (0.6 if side else 0), top + 1.4, 1.5 if side else 2, 1.7, 25, eye, 1, glow=0.92)
    else:
        s.etch((np.abs(s.x - cx) < 0.7) & (s.y < top + 8), -0.3)
    im = s.image()
    if view == "w":
        im = im.transpose(Image.FLIP_LEFT_RIGHT)
    if view != "n":
        gx = {"s": 32, "e": 37, "w": 27}[view]
        im = glow_over(im, gx, top + 1.4, 11, (255, 170, 60) if angry else (95, 240, 174), 120)
    return im


def tender(view, f, dead=False):
    """A lamp-trimmer: a bronze pot on four thin legs with a brush, a can and one mild green eye"""
    s = Solid(64, 64, 41)
    cx = 32
    lift = [0, 0.8, 0, -0.8][f % 4]
    base = 60
    if dead:
        s.ball(32, 54, 9, 6.6, 4, BRONZE)
        s.ball(27, 53, 2.6, 2.4, 11, IRON, 1)
        for d in (-1, 1):
            s.limb(32 + d * 7, 55, 32 + d * 15, 59, 1.2, 1, 2, pal=IRON)
            s.limb(32 + d * 5, 50, 32 + d * 12, 43, 1.2, 1, 1, pal=IRON)
        return s.image()
    side = view in ("e", "w")
    for k, d in enumerate((-1.5, -0.6, 0.6, 1.5)):
        up = lift if k % 2 else -lift
        kx = cx + d * 8
        s.limb(cx + d * 4, base - 14, kx, base - 11 + up * 0.5, 1.2, 1.1, 2, pal=IRON)
        s.limb(kx, base - 11 + up * 0.5, kx + d, base - max(up, 0), 1.1, 0.9, 3, pal=BRONZE)
    yb = base - 18 + lift * 0.3
    s.ball(cx, yb, 9, 7.6, 4, BRONZE)
    s.inlay((np.abs(s.y - yb - 1.5) < 0.9) & (np.abs(s.x - cx) < 9), STONE)
    s.lathe(cx, [(yb - 12, 1), (yb - 10, 3.4), (yb - 6, 5.4)], 6, STONE)
    ex = cx + (6 if side else 0)
    if view != "n":
        s.ring(ex, yb - 1.8, 3.2, 1, 12, BRONZE)
        s.ball(ex, yb - 1.8, 2.5, 2.5, 13, LAMP, 1, glow=0.86 if f != 3 else 0.6)
    # the brush, held up like a flower, and the can
    bx = cx + (13 if side else 11)
    s.limb(cx + 6, yb, bx, yb - 6, 1.1, 1, 8, pal=BRONZE)
    s.limb(bx, yb - 6, bx + 1, yb - 14, 0.8, 0.8, 9, pal=BRONZE)
    s.ball(bx + 1, yb - 16, 2.4, 3, 10, WHITE)
    if not side:
        s.limb(cx - 6, yb, cx - 12, yb + 3, 1.1, 1, 8, pal=BRONZE)
        s.block(cx - 16, yb + 3, cx - 9, yb + 10, 9, 2, VERDI)
    im = s.image()
    if view == "w":
        im = im.transpose(Image.FLIP_LEFT_RIGHT)
    if view != "n":
        im = glow_over(im, {"s": 32, "e": 38, "w": 26}[view], yb - 1.8, 9, (95, 240, 174), 110)
    return im


def four(fn, frames, *a):
    return [fn(v, f, *a) for f in range(frames) for v in "snew"]


# ================= writing it down =================
def write(name, w, h, states, columns=16):
    total = sum(len(f) for _, _, f, _ in states)
    cols = min(total, columns)
    rows = (total + cols - 1) // cols
    sheet = Image.new("RGBA", (cols * w, rows * h), (0, 0, 0, 0))
    meta = {"width": w, "height": h, "columns": cols, "states": {}}
    i = 0
    for state, dirs, frames, delay in states:
        entry = {"offset": i, "dirs": dirs, "frames": len(frames) // dirs}
        if delay:
            entry["delay"] = [float(delay)] * (len(frames) // dirs)
        meta["states"][state] = entry
        for f in frames:
            sheet.paste(f, ((i % cols) * w, (i // cols) * h))
            i += 1
    os.makedirs(OUT, exist_ok=True)
    sheet.save(os.path.join(OUT, name + ".png"), optimize=True)
    json.dump(meta, open(os.path.join(OUT, name + ".json"), "w"), indent=1)
    print("wrote", name, len(meta["states"]), "states", sheet.size)


def one(name, im, delay=None):
    return (name, 1, im if isinstance(im, list) else [im], delay)


def ground_sheet():
    st = []
    for name, base, var, tint, seed in (("dust", 112, 26, (0, 1, 7), 100), ("mare", 92, 22, (0, 2, 9), 200), ("pale", 130, 26, (2, 1, 3), 300)):
        st.append(one(name, ground(seed, base, var, tint)))
        for v in range(13):
            st.append(one(f"{name}{v}", ground(seed + 10 * v + 10, base, var, tint, v)))
        st.append(one(f"{name}_dug", ground(seed + 7, base - 34, var, tint, 0)))
    st += [one("boots_ns", boots(False)), one("boots_ew", boots(True)), one("wheels_ns", wheels(False)), one("wheels_ew", wheels(True))]
    # shade: the three ways a slanting shadow covers a tile
    y, x = np.mgrid[0:32, 0:32]
    for n, m in (("full", np.ones((32, 32), bool)), ("low", y >= x), ("high", y < x)):
        im = np.zeros((32, 32, 4), "uint8")
        im[m] = (6, 7, 16, 158)
        st.append(one(f"shade_{n}", Image.fromarray(im, "RGBA")))
    write("carrow_ground", 32, 32, st)


def floor_sheet():
    st = []
    for i in range(8):
        st.append(one(f"slab{i}", paving(400 + i, [0, 4, -5, 2, -8, 6, -2, 0][i])))
    for i in range(6):
        st.append(one(f"slab_cracked{i}", paving(420 + i, -4, 1 + i % 3)))
    for i in range(6):
        st.append(one(f"slab_drift{i}", paving(440 + i, 0, i % 2, 0.7 + (i % 3) * 0.5)))
    for i in range(6):
        st.append(one(f"dark{i}", paving(460 + i, -76, 1 if i == 5 else 0, 0, (0.94, 1.0, 1.1))))
    for i in range(6):
        st.append(one(f"board{i}", paving(480 + i, -30, 0, 0, (0.98, 1.0, 0.93), 2)))
    for i in range(4):
        st.append(one(f"plate{i}", bronze_plate(500 + i)))
        st.append(one(f"frozen{i}", frozen(520 + i, i % 3)))
        st.append(one(f"ward{i}", ward_tile(540 + i)))
    st.append(one("grate", grate()))
    for s in SIDES:
        st.append(one(f"inlay_{s}", line_piece(s, BRONZE, 3)))
        st.append(one(f"vein_{s}", line_piece(s, LAMP, 2.4, True, True)))
    write("carrow_floor", 32, 32, st)


SMALL_STATES = lambda: [
    *[one(f"rubble{i}", rubble(600 + i, i < 3)) for i in range(5)],
    *[one(f"boulder{i}", boulder(620 + i, [13, 11, 8, 12, 6][i])) for i in range(5)],
    one("lever", lever("up")), one("lever1", lever("down")), one("lever-denied", lever("no")), one("lever-p", lever("no")),
    *[one(f"plate_{s}", plate(s, False)) for s in SIGNS], *[one(f"plate_{s}_down", plate(s, True)) for s in SIGNS],
    one("bowl", [lamp_bowl(f) for f in range(4)], 3), one("bowl_out", lamp_bowl(0, False)),
    one("spire0", [ice_spire(1), ice_spire(1, 1)], 9), one("spire1", [ice_spire(4), ice_spire(4, 1)], 12), one("spire2", ice_spire(9)),
    one("lectern", lectern()), one("mould", mould(False)), one("mould_full", mould(True)),
    one("heads", parts("heads")), one("arms", parts("arms")), one("cores", parts("cores")), one("bench", bench()), one("shards", shards()),
    one("solar", solar(False)), one("solar_broken", solar(True)), one("stake", stake(True)), one("stake_torn", stake(False)), one("grave", grave()),
    one("crate", crate(False)), one("crate_open", crate(True)), one("tripod", tripod()),
    one("cell-o1", Image.new("RGBA", (32, 32))), one("cell-o2", Image.new("RGBA", (32, 32))),
    *[one(f"item_{k}", item(k)) for k in ("tablet", "handlamp-on", "core", "trimmer", "handlamp", "halberd", "eye", "ice")],
    one("closed", big_door(0)), one("open", low_gate()), one("opening", [big_door(i) for i in range(5)], 2), one("closing", [big_door(4 - i) for i in range(5)], 2),
    one("leaf", leaf_door(0)), one("leafopen", leaf_door(1)), one("leafopening", [leaf_door(0), leaf_door(0.4), leaf_door(0.8), leaf_door(1)], 2), one("leafclosing", [leaf_door(1), leaf_door(0.8), leaf_door(0.4), leaf_door(0)], 2),
]


def big_states():
    st = []
    for i, g in enumerate(SIGNS):
        for q in ("whole", "cracked", "headless", "half", "feet"):
            st.append(one(f"colossus_{g}_{q}", colossus(g, q, 50 + i)))
    for q in ("whole", "tall", "mid", "stub"):
        st.append(one(f"column_{q}", column(q)))
    st += [one("lamp_lit", [lamppost(True, f) for f in range(4)], 4), one("lamp_out", lamppost(False))]
    st += [one(f"rack{i}", rack(i)) for i in range(5)]
    st += [one(f"case_{k}{i}", tablet_case(k, 70 + i)) for k in ("full", "half", "bare") for i in range(2)]
    st += [one(f"niche_{k}", niche_block(k)) for k in ("empty", "lit", "kit")]
    st += [one("ladle", ladle()), one("mast", [shelter_mast(0), shelter_mast(1)], 10), one("crane", crane())]
    return st


def wide_states():
    return [one("head", fallen_head()), one("hand", fallen_hand()), one("drum0", fallen_drum(3)), one("drum1", fallen_drum(8).transpose(Image.FLIP_LEFT_RIGHT)), one("torso", fallen_torso()),
            *[one(f"giant_{k}", giant(k)) for k in ("bed", "table", "chair", "loom")], one("rover", rover())]


def shadow_states(big, huge):
    st = []
    for size, n in ((32, 2), (64, 3), (96, 3), (160, 2), (224, 2)):
        for i in range(n):
            im = Image.new("RGBA", (224, 224), (0, 0, 0, 0))
            c = crater(size, size + i * 3)
            im.paste(c, ((224 - size) // 2, (224 - size) // 2))
            st.append(one(f"crater{size}_{i}", im))

    def thrown(im, foot, width):
        s = laid_shadow(im, foot, 0.62, 150)
        w, h = im.size
        o = Image.new("RGBA", (224, 224), (0, 0, 0, 0))
        # the foot of the thing is at (48, 24) of the sprite
        o.paste(s.crop((w // 2 - 48, foot - 24, w // 2 - 48 + 224, foot - 24 + 224)), (0, 0))
        return o

    for name, _, fr, _ in big:
        if name.startswith("colossus_bread") or name.startswith("column") or name in ("lamp_out", "mast", "crane"):
            st.append(one("cast_" + name.replace("_bread", ""), thrown(fr[0], 122, 64)))
    for name, _, fr, _ in huge:
        if name in ("engine", "gate", "lamp"):
            st.append(one("cast_" + name, thrown(fr[0], 226, 192)))
    return st


def main():
    global write
    only = set(sys.argv[1:])
    if only:
        real = write
        write = lambda name, *a: real(name, *a) if name in only else None
    ground_sheet()
    floor_sheet()
    write("carrow_court", 32, 32, tiles("court", court()) + tiles("tier", tiers()) + tiles("gate", threshold()), 48)
    write("carrow_wall", 32, 32, walls())
    write("carrow_rock", 40, 40, rocks())
    big = big_states()
    huge = [one("lamp", [great_lamp(f) for f in range(8)], 2), one("engine", star_engine()), one("gate", [the_gate(f) for f in range(9)], 3), one("sleeper", sleeper())]
    write("carrow_big", 64, 128, big)
    rows = []
    for name, _, fr, delay in huge:
        for r in range(8 if name != "sleeper" else 3):
            y1 = 240 - r * 32
            cut = [f.crop((0, y1 - 32, 192, y1)) for f in fr]
            if any(c.getextrema()[3][1] for c in cut):
                rows.append((f"{name}_{r}", 1, cut, delay))
    write("carrow_huge", 192, 32, rows, 9)
    write("carrow_wide", 64, 64, wide_states())
    write("carrow_crater", 224, 224, shadow_states(big, huge), 8)
    write("carrow", 32, 32, SMALL_STATES())
    W = lambda mode, n: [warden(v, f, mode) for f in range(n) for v in "snew"]
    write("carrow_mobs", 64, 64, [
        ("warden", 4, W("live", 4), 5), ("warden_angry", 4, W("angry", 4), 2), one("warden_dead", warden("s", 0, "dead")),
        ("tender", 4, [tender(v, f) for f in range(4) for v in "snew"], 3), one("tender_dead", tender("s", 0, True)),
    ])


if __name__ == "__main__":
    main()
