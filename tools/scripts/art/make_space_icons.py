#!/usr/bin/env python3
"""Draws the sprites of the space branch (docs/2026-12-20-space.md, row 20) into client/public/assets/icons/vm/space/.

Everything here is drawn by this script, pixel by pixel, except: the snow fox (the original's fox, turned white); the
side and back views of the console screens (the original's generic screen, tinted to match the new front view); and
the clothes, which are cut to the shape of the original's white jumpsuit and sundress so that they fit the body, with
every colour and pattern on them ours.

  objects.png  32x32  claim flags planted and rolled, spice and its blooms, plasma crystals, the fishing hole, the
                      ice-lake char, the worm-tooth dagger, the fuel port, the seed ship's cryogenic sleepers
  screens.png  32x32  the helm's, the exploration console's and the ship's registry's screens, four directions each
  mobs.png     32x32  the snow fox
  big.png      64x64  the sandworm (risen, angry, dead, rising, diving, its furrow and its mouth in the sand), the
                      Heart of Vesper and the Builders' pillars
  clothes.png, clothes_worn.png  32x32  the colonies' uniforms and dress, homespun clothes and dress, the Holdfast
                      furs and the imperial scout's tabard: folded, and worn in four directions

Run it from anywhere: python3 tools/scripts/art/make_space_icons.py
It rewrites the four sheets and adds them to the icon index.
"""
import colorsys
import json
import math
import os
import random

from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..")
ICONS = os.path.join(ROOT, "client", "public", "assets", "icons")
OUT = os.path.join(ICONS, "vm", "space")


def H(s, a=255):
    s = s.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), a)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3)) + (a[3],)


def lighten(c, t):
    return mix(c, (255, 255, 255, c[3]), t)


def darken(c, t):
    return mix(c, (0, 0, 0, c[3]), t)


class C:
    """A canvas of pixels, with the few shapes pixel art needs"""

    def __init__(self, w=32, h=32):
        self.w, self.h = w, h
        self.im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        self.d = ImageDraw.Draw(self.im)

    def p(self, x, y, c):
        x, y = int(round(x)), int(round(y))
        if 0 <= x < self.w and 0 <= y < self.h:
            self.im.putpixel((x, y), c)

    def blend(self, x, y, c, t):
        x, y = int(round(x)), int(round(y))
        if 0 <= x < self.w and 0 <= y < self.h:
            o = self.im.getpixel((x, y))
            if o[3]:
                self.im.putpixel((x, y), mix(o, c, t))

    def get(self, x, y):
        if 0 <= x < self.w and 0 <= y < self.h:
            return self.im.getpixel((x, y))
        return (0, 0, 0, 0)

    def solid(self, x, y):
        return self.get(x, y)[3] > 0

    def rect(self, x0, y0, x1, y1, c):
        self.d.rectangle([x0, y0, x1, y1], fill=c)

    def ellipse(self, cx, cy, rx, ry, c):
        for y in range(int(cy - ry) - 1, int(cy + ry) + 2):
            for x in range(int(cx - rx) - 1, int(cx + rx) + 2):
                if ((x - cx) / (rx + 0.35)) ** 2 + ((y - cy) / (ry + 0.35)) ** 2 <= 1:
                    self.p(x, y, c)

    def poly(self, pts, c):
        self.d.polygon(pts, fill=c)

    def line(self, x0, y0, x1, y1, c):
        self.d.line([x0, y0, x1, y1], fill=c)

    def stroke(self, pts, r, c):
        """A thick line through points: a disc stamped along it"""
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            n = int(max(abs(bx - ax), abs(by - ay)) * 2) + 1
            for i in range(n + 1):
                t = i / n
                self.ellipse(ax + (bx - ax) * t, ay + (by - ay) * t, r, r, c)

    def bevel(self, light=0.35, dark=0.35):
        """Light from the upper left: edges that face it brighten, edges that face away darken"""
        src = self.im.copy()
        for y in range(self.h):
            for x in range(self.w):
                c = src.getpixel((x, y))
                if not c[3]:
                    continue
                up = x == 0 or y == 0 or not src.getpixel((x - 1, y))[3] or not src.getpixel((x, y - 1))[3]
                down = x == self.w - 1 or y == self.h - 1 or not src.getpixel((x + 1, y))[3] or not src.getpixel((x, y + 1))[3]
                if up and not down:
                    self.im.putpixel((x, y), lighten(c, light))
                elif down and not up:
                    self.im.putpixel((x, y), darken(c, dark))

    def outline(self, c=H("#15131a")):
        src = self.im.copy()
        for y in range(self.h):
            for x in range(self.w):
                if src.getpixel((x, y))[3]:
                    continue
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < self.w and 0 <= ny < self.h and src.getpixel((nx, ny))[3] > 200:
                        self.im.putpixel((x, y), c)
                        break

    def over(self, other):
        self.im.alpha_composite(other.im if isinstance(other, C) else other)
        self.d = ImageDraw.Draw(self.im)


# ================= claim flags =================
EMBLEMS = {
    "nanotrasen": ("#1f3f8f", {"W": "#ffffff"}, [
        "................",
        "................",
        "....WW...WW.....",
        "....WWW..WW.....",
        "....WWWW.WW.....",
        "....WW.WWWW.....",
        "....WW..WWW.....",
        "....WW...WW.....",
        "....WW...WW.....",
        "................",
        "................",
    ]),
    "lizard": ("#1d6b3a", {"G": "#f2c230", "D": "#7a4a08"}, [
        "................",
        "......G..G......",
        "....G.GGGG.G....",
        ".....GGGGGG.....",
        "...GGGGDDGGGG...",
        ".....GGDGGG.....",
        "...GGGGDDGGGG...",
        ".....GGGGGG.....",
        "....G.GGGG.G....",
        "......G..G......",
        "................",
    ]),
    "syndicate": ("#a11212", {"K": "#120808"}, [
        "................",
        "................",
        ".....KKKKKK.....",
        "....KK....K.....",
        "....KK..........",
        ".....KKKKK......",
        ".........KK.....",
        "....K....KK.....",
        "....KKKKKK......",
        "................",
        "................",
    ]),
    # Hand-sewn: a dandelion gone to seed, a patch where the cloth ran out, and thread that shows
    "settlers": ("#2f6fd0", {"W": "#ffffff", "S": "#bfe6a0", "P": "#5f97e8", "T": "#9cc3f5"}, [
        "T.T.T.T.T.T.T.T.",
        ".....W.W.W......",
        "....W.WWW.W.....",
        ".....WWWWW......",
        "....W.WWW.W.....",
        ".....W.S.W..PPP.",
        ".......S....PPP.",
        "......S.....PPP.",
        ".....SS.........",
        "................",
        ".T.T.T.T.T.T.T.T",
    ]),
}
POLE, POLE_D, GOLD, GOLD_D = H("#c9ced6"), H("#7c8590"), H("#f2c230"), H("#a87a10")


def flag_planted(side, t):
    field, pal, rows = EMBLEMS[side]
    field = H(field)
    c = C()
    for i in range(16):
        x = 11 + i
        phase = i / 15 * 2 * math.pi * 1.1 - t * 2 * math.pi / 3
        top = 4 + round(1.6 * math.sin(phase) * (i / 15))
        s = math.cos(phase)
        for j in range(11):
            ch = rows[j][i]
            col = H(pal[ch]) if ch in pal else field
            if s > 0.45:
                col = lighten(col, 0.22)
            elif s < -0.45:
                col = darken(col, 0.25)
            if j == 10 or i == 15:
                col = darken(col, 0.3)
            c.p(x, top + j, col)
    for y in range(3, 29):
        c.p(9, y, POLE)
        c.p(10, y, POLE_D)
    c.p(9, 2, GOLD), c.p(10, 2, GOLD_D), c.p(9, 1, GOLD), c.p(10, 1, GOLD_D), c.p(8, 2, GOLD), c.p(11, 2, GOLD_D)
    if side == "syndicate":
        # The transponder in its base
        c.rect(8, 24, 11, 26, H("#2a2d33"))
        c.p(9, 25, H("#ff3030") if t == 1 else H("#6a1010"))
    c.outline()
    # The earth it stands in, heaped where the pole went down
    c.ellipse(10, 29.5, 5, 1.6, H("#5a4326"))
    c.ellipse(9.5, 29, 3, 1, H("#806238"))
    return c


def flag_rolled(side):
    field, pal, _ = EMBLEMS[side]
    field = H(field)
    accent = H(list(pal.values())[0])
    c = C()
    c.stroke([(6, 26), (25, 7)], 0.6, POLE_D)
    c.stroke([(6, 25), (24, 7)], 0.1, POLE)
    c.stroke([(11, 21), (20, 12)], 2.3, field)
    c.bevel(0.3, 0.35)
    # The roll's turns, the ties that hold it, and a corner of the emblem showing
    for k in range(4):
        x, y = 11 + k * 3, 21 - k * 3
        c.blend(x + 1, y + 1, (0, 0, 0, 255), 0.3)
    for x, y in ((12, 20), (19, 13)):
        c.line(x - 2, y - 2, x + 2, y + 2, H("#efe6d0"))
    c.p(16, 15, accent), c.p(15, 16, accent), c.p(16, 16, accent)
    c.ellipse(25.5, 6.5, 1, 1, GOLD)
    c.p(5, 27, H("#4a4f57"))
    c.outline()
    return c


# ================= spice =================
SPICE = [H("#8a4513"), H("#c96a1e"), H("#e88a2a"), H("#ffb347"), H("#fff1b0")]
MELANGE_BLUE = H("#7fd6ff")


def spice_handful():
    rng = random.Random(7)
    c = C()
    for x in range(6, 27):
        h = 9 * math.exp(-(((x - 16) / 5.5) ** 2)) + rng.choice((0, 0, 1))
        for k in range(int(h) + 2):
            y = 25 - k
            t = k / max(1, h)
            col = SPICE[1] if t < 0.35 else SPICE[2] if t < 0.75 else SPICE[3]
            if x > 18 and t < 0.6:
                col = darken(col, 0.18)
            c.p(x, y, col)
    for _ in range(16):
        x, y = rng.randint(8, 24), rng.randint(15, 25)
        if c.solid(x, y):
            c.p(x, y, rng.choice((SPICE[0], SPICE[3], SPICE[3])))
    for x, y, col in ((13, 18, SPICE[4]), (17, 16, SPICE[4]), (20, 21, SPICE[4]), (11, 23, MELANGE_BLUE), (18, 22, MELANGE_BLUE), (15, 20, SPICE[4])):
        if c.solid(x, y):
            c.p(x, y, col)
    c.outline(H("#4a230a"))
    return c


def spice_bloom(t):
    """A bloom on the sand: no outline, it lies on the ground"""
    rng = random.Random(21)
    c = C()
    for cx, cy, rx, ry in ((16, 20, 12, 6), (10, 17, 6, 4), (22, 16, 7, 4), (15, 13, 5, 3)):
        c.ellipse(cx, cy, rx, ry, SPICE[2])
    src = c.im.copy()
    for y in range(32):
        for x in range(32):
            if not src.getpixel((x, y))[3]:
                continue
            edge = any(not (0 <= x + dx < 32 and 0 <= y + dy < 32 and src.getpixel((x + dx, y + dy))[3]) for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
            r = rng.random()
            if edge:
                c.p(x, y, SPICE[0] if r < 0.7 else SPICE[1])
            elif r < 0.22:
                c.p(x, y, SPICE[1])
            elif r < 0.42:
                c.p(x, y, SPICE[3])
    # Crusted lumps, and veins where it has pushed up through the sand
    for x, y in ((9, 16), (21, 15), (15, 21), (24, 21), (12, 22)):
        c.p(x, y, SPICE[3]), c.p(x + 1, y, SPICE[3]), c.p(x, y + 1, SPICE[1]), c.p(x + 1, y + 1, SPICE[0])
    c.line(6, 19, 13, 14, SPICE[0]), c.line(18, 24, 26, 18, SPICE[0])
    sparks = [((8, 18), (17, 13), (23, 20), (14, 23)), ((12, 15), (20, 17), (26, 16), (9, 22))][t]
    for i, (x, y) in enumerate(sparks):
        c.p(x, y, MELANGE_BLUE if i == 3 else SPICE[4])
    return c


# ================= Vesper IX =================
PLASMA = [H("#24083f"), H("#3b1466"), H("#6a2bb8"), H("#9a4dff"), H("#c58bff"), H("#f0d9ff")]


def spar(c, base_l, base_r, shoulder_l, tip, shoulder_r, glow):
    """One crystal: a dark face, a lit face, and the cap between them"""
    (xl, yb), (xr, _) = base_l, base_r
    mid = (tip[0], yb)
    c.poly([base_l, shoulder_l, tip, mid], PLASMA[2])
    c.poly([mid, tip, shoulder_r, base_r], PLASMA[3])
    c.poly([shoulder_l, tip, shoulder_r, (tip[0], shoulder_l[1] + 2)], mix(PLASMA[4], PLASMA[5], glow * 0.6))
    c.line(tip[0], tip[1] + 1, tip[0], yb, mix(PLASMA[4], PLASMA[5], glow))
    c.line(xl + 1, yb, shoulder_l[0] + 1, shoulder_l[1] + 2, PLASMA[1])
    del xr


def plasma_crystal(t):
    glow = (0.0, 0.5, 1.0)[t]
    c = C()
    spar(c, (5, 28), (12, 28), (5, 18), (8, 13), (11, 18), glow)
    spar(c, (20, 28), (27, 28), (21, 16), (24, 10), (27, 17), glow)
    spar(c, (11, 28), (21, 28), (11, 10), (15, 2), (19, 9), glow)
    spar(c, (14, 29), (21, 29), (15, 23), (18, 19), (20, 23), glow)
    c.outline(PLASMA[0])
    # The dust it grew out of
    c.ellipse(16, 29.5, 12, 1.6, H("#5a4a6b"))
    for x in (6, 11, 17, 23, 26):
        c.p(x, 29, H("#8a78a0"))
    if t == 2:
        for x, y in ((15, 4), (24, 12), (8, 15)):
            c.p(x, y, H("#ffffff")), c.p(x - 1, y, PLASMA[5]), c.p(x + 1, y, PLASMA[5]), c.p(x, y - 1, PLASMA[5]), c.p(x, y + 1, PLASMA[5])
    return c


HEART_SHAPE = [(32, 55), (17, 37), (12, 23), (18, 11), (26, 8), (32, 14), (38, 8), (46, 11), (52, 23), (47, 37)]
HEART_CORE = (32, 27)


def vesper_heart(t):
    glow = (0.2, 0.45, 0.7, 1.0)[t]
    c = C(64, 64)
    # The facets, from the core out: the ones turned to the upper left catch the hall's light
    tones = [2, 1, 2, 3, 4, 4, 3, 3, 2, 1]
    n = len(HEART_SHAPE)
    for i in range(n):
        a, b = HEART_SHAPE[i], HEART_SHAPE[(i + 1) % n]
        c.poly([HEART_CORE, a, b], PLASMA[tones[i]])
    for i in range(n):
        a = HEART_SHAPE[i]
        c.line(HEART_CORE[0], HEART_CORE[1], a[0], a[1], mix(PLASMA[3], PLASMA[5], 0.3 + 0.5 * glow))
    # The light inside: brightest at the core, and it beats
    for y in range(64):
        for x in range(64):
            if c.solid(x, y):
                d = math.hypot(x - HEART_CORE[0], (y - HEART_CORE[1]) * 0.85)
                c.blend(x, y, H("#fff0ff"), glow * max(0.0, 1 - d / 19) ** 1.6)
    shape = c.im.copy()
    c.outline(PLASMA[0])
    out = C(64, 64)
    # The halo it throws, and the bronze socket the keepers set it in
    for y in range(64):
        for x in range(64):
            if shape.getpixel((x, y))[3]:
                continue
            near = min((math.hypot(x - sx, y - sy) for sx in range(max(0, x - 4), min(64, x + 5)) for sy in range(max(0, y - 4), min(64, y + 5)) if shape.getpixel((sx, sy))[3]), default=99)
            if near <= 4:
                out.p(x, y, H("#b05cff", int(110 * glow * (1 - near / 5))))
    out.ellipse(32, 57, 21, 5, H("#4a3a1e"))
    out.ellipse(32, 56, 20, 4, H("#8a6a2a"))
    out.ellipse(32, 55.5, 16, 3, H("#3a2a16"))
    for x in (13, 20, 44, 51):
        out.p(x, 57, H("#e0b850"))
    out.over(c)
    if t == 3:
        for x, y in ((22, 16), (43, 18), (32, 40)):
            out.p(x, y, H("#ffffff")), out.p(x - 1, y, PLASMA[5]), out.p(x + 1, y, PLASMA[5]), out.p(x, y - 1, PLASMA[5]), out.p(x, y + 1, PLASMA[5])
    return out


# ================= Isenmark =================
def ice_hole(t):
    rng = random.Random(3)
    c = C()
    c.ellipse(16, 18, 12, 8, H("#dff1ff"))
    src = c.im.copy()
    for y in range(32):
        for x in range(32):
            if src.getpixel((x, y))[3]:
                edge = any(not src.getpixel((min(31, max(0, x + dx)), min(31, max(0, y + dy))))[3] for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
                if edge:
                    c.p(x, y, H("#a9cfe8") if rng.random() < 0.75 else (0, 0, 0, 0))
                elif rng.random() < 0.18:
                    c.p(x, y, H("#ffffff"))
    # The cut ice at the far lip, and the black water under it
    c.ellipse(16, 17.5, 9, 5.5, H("#6fa4c9"))
    c.ellipse(16, 19, 8.5, 4.5, H("#0b1626"))
    c.ellipse(15, 20, 5, 2, H("#12233b"))
    ripples = [((11, 19, 15, 19), (18, 21, 21, 21)), ((12, 20, 16, 20), (17, 18, 21, 18))][t]
    for x0, y0, x1, y1 in ripples:
        c.line(x0, y0, x1, y1, H("#3a5f8a"))
    c.p(20 - t, 19 + t, H("#8fc0e8"))
    # Chips thrown out by the hatchet
    for x, y in ((3, 14), (28, 22), (6, 26), (25, 10), (29, 16)):
        c.p(x, y, H("#ffffff")), c.p(x + 1, y, H("#a9cfe8"))
    return c


def icefish():
    c = C()
    back, mid, belly = H("#4f6f8c"), H("#8fb0c8"), H("#f3a58a")
    c.poly([(22, 16), (28, 11), (27, 16), (28, 21)], back)
    c.poly([(12, 12), (17, 9), (19, 12)], back)
    c.ellipse(15, 16, 9, 4, mid)
    for y in range(11, 22):
        for x in range(5, 26):
            if c.get(x, y) == mid:
                if y <= 14:
                    c.p(x, y, back)
                elif y >= 18:
                    c.p(x, y, belly)
    c.poly([(13, 20), (15, 23), (17, 20)], H("#e0703f"))
    c.p(13, 20, H("#ffffff")), c.p(14, 21, H("#ffffff"))
    for x, y in ((11, 13), (14, 14), (17, 13), (20, 14), (15, 12)):
        c.p(x, y, H("#cfe3f0"))
    c.line(8, 15, 22, 15, lighten(mid, 0.35))
    c.p(8, 15, H("#0a0f14")), c.p(8, 14, H("#ffffff"))
    c.line(6, 17, 8, 17, H("#2a3a4a"))
    c.p(11, 16, H("#3a5670")), c.p(11, 17, H("#3a5670"))
    c.outline(H("#1a2a3a"))
    return c


# ================= Saffra =================
def wormtooth():
    c = C()
    ivory = H("#f3ead2")
    # The tooth: a curve that thins to a point
    p0, p1, p2 = (11, 21), (14, 9), (26, 5)
    for i in range(61):
        t = i / 60
        x = (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0]
        y = (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]
        r = 2.4 * (1 - t) ** 0.8 + 0.1
        c.ellipse(x, y, r, r, ivory)
    c.bevel(0.5, 0.3)
    for x, y in ((13, 16), (15, 12), (18, 9)):
        c.blend(x, y, H("#8f8263"), 0.5)
    grip = C()
    grip.stroke([(5, 27), (11, 21)], 1.2, H("#6b4526"))
    grip.bevel(0.25, 0.35)
    for k in range(3):
        grip.line(6 + k * 2, 24 - k * 2, 8 + k * 2, 26 - k * 2, H("#c79a5a"))
    grip.ellipse(4.5, 27.5, 1.2, 1.2, H("#cdbf99"))
    grip.over(c)
    grip.outline(H("#2a2014"))
    return grip


SAND = [H("#a8853f"), H("#d9b36a"), H("#f0d79a")]
HIDE = [H("#4a2f18"), H("#7a5230"), H("#a8763f"), H("#d2a063"), H("#f0cf9a")]


def worm_head(c, cx, cy, r, open_, twist, anger):
    for y in range(int(cy - r) - 1, int(cy + r) + 2):
        for x in range(int(cx - r) - 1, int(cx + r) + 2):
            d = math.hypot(x - cx, y - cy)
            if d > r + 0.3:
                continue
            a = math.atan2(y - cy, x - cx)
            lit = math.cos(a + math.pi * 0.75)
            if d > r - 4.2:
                # The lip: ringed hide, lit from the upper left, and puckered into lobes
                tone = 3 if lit > 0.4 else 2 if lit > -0.3 else 1
                if math.sin(a * 6 + twist) > 0.82:
                    tone = max(0, tone - 1)
                if d > r - 1.2:
                    tone = max(0, tone - 1)
                c.p(x, y, HIDE[tone])
            elif d > r - 5.4:
                c.p(x, y, mix(H("#5a1420"), H("#b02a3a"), anger))
            else:
                c.p(x, y, mix(H("#2a0a10"), H("#000000"), 1 - d / r))
    # Two rings of teeth, pointing down the throat
    for count, r0, r1, off in ((14, r - 5.2, r - 5.2 - 4 * open_, 0.0), (9, r - 9.5, r - 9.5 - 2.5 * open_, 0.35)):
        for k in range(count):
            a = twist * (1 if off == 0 else -1) + off + k * 2 * math.pi / count
            for i in range(9):
                t = i / 8
                rr = r0 + (r1 - r0) * t
                x, y = cx + rr * math.cos(a), cy + rr * math.sin(a)
                c.p(x, y, H("#fff3d0") if t < 0.7 else H("#cdbb8a"))
                if t < 0.3:
                    c.p(x + math.cos(a + math.pi / 2) * 0.8, y + math.sin(a + math.pi / 2) * 0.8, H("#e6d6a8"))
    c.ellipse(cx, cy, 2.2, 2.2, mix(H("#3a0a12"), H("#ff4a3a"), anger * 0.7))
    c.ellipse(cx, cy, 1, 1, H("#0a0204"))


def worm_body(frame, anger=0.0):
    c = C(64, 64)
    sway = (0, 1, 0, -1)[frame % 4] if anger else 0
    for y in range(58, 22, -1):
        k = (58 - y) / 36
        cx = 32 + round(2 * math.sin(k * 2.4)) + round(sway * k)
        w = 11 + round(2 * k) + (1 if y % 5 in (0, 1) else 0)
        for dx in range(-w, w + 1):
            s = (dx + 0.35 * w) / w
            tone = 4 if abs(s) < 0.18 else 3 if abs(s) < 0.5 else 2 if abs(s) < 0.85 else 1
            if y % 5 == 2:
                tone = max(0, tone - 1)
            c.p(cx + dx, y, HIDE[tone])
    open_ = ((1.0, 0.8), (1.0, 0.6, 0.85, 0.55))[1 if anger else 0][frame % (4 if anger else 2)]
    worm_head(c, 32 + sway, 19, 15, open_, frame * (0.22 if anger else 0.08), anger)
    c.outline(H("#22140a"))
    return c


def worm_mound(c, seed, spray):
    """The sand it broke, heaped round it and still falling"""
    rng = random.Random(5 + seed)
    for x in range(8, 57):
        h = 5 * math.exp(-(((x - 32) / 17) ** 2)) + 1
        for k in range(int(h) + 1):
            c.p(x, 62 - k, SAND[1] if k < h - 1 else SAND[2])
    for x in range(8, 57, 3):
        c.p(x, 62, SAND[0]), c.p(x + 1, 61, SAND[0])
    for _ in range(spray):
        c.p(rng.randint(10, 54), rng.randint(40, 56), SAND[rng.randint(1, 2)])


def sandworm(frame, anger=0.0):
    """Risen out of the sand and looking straight at you"""
    c = worm_body(frame, anger)
    worm_mound(c, frame, 10 if anger else 5)
    return c


def worm_rising(k):
    """Coming up through the dune: k of 3 lengths out. Played backwards, it is the dive"""
    body = worm_body(0).im
    drop = (40, 26, 12)[k]
    c = C(64, 64)
    c.im.paste(body.crop((0, 0, 64, 59 - drop)), (0, drop))
    c.d = ImageDraw.Draw(c.im)
    worm_mound(c, 20 + k, 26 - k * 5)
    return c


def wormsign(t):
    """The furrow: a ridge of sand running ahead of nothing, drawn on the mob's own tile"""
    rng = random.Random(40 + t)
    c = C(64, 64)
    cx, cy = 32, 52
    # Rings running out from it, the ridge itself, and the dark line where the sand is falling in behind
    for r, tone in ((15 + 2 * t, 0), (11 + t, 0)):
        for a in range(0, 360, 5):
            x, y = cx + r * math.cos(math.radians(a)), cy + r * 0.42 * math.sin(math.radians(a))
            if rng.random() < 0.6:
                c.p(x, y, H("#8a6a30", 150))
    c.ellipse(cx, cy, 11, 4.5, SAND[1])
    c.ellipse(cx - 1, cy - 1.5, 8, 2.4, SAND[2])
    for x in range(cx - 7, cx + 8):
        c.p(x, cy + 2 + (1 if (x + t) % 3 == 0 else 0), SAND[0])
    c.line(cx - 6, cy - 3, cx + 5, cy - 3, H("#fff3c8"))
    for x in range(cx - 4, cx + 5, 2):
        c.p(x + (t % 2), cy, H("#8a6a30"))
    for _ in range(7):
        c.p(rng.randint(cx - 12, cx + 12), rng.randint(cy - 9, cy - 3), SAND[rng.randint(1, 2)])
    return c


def worm_maw(t):
    """Seen from above, a moment before: the sand sinking in a ring, and the teeth it is running down into"""
    c = C(64, 64)
    cx, cy = 32, 32
    r = (6, 9, 12, 14)[t]
    for y in range(64):
        for x in range(64):
            d = math.hypot(x - cx, y - cy)
            if d <= r:
                k = d / r
                # The funnel: lit sand at the lip, shadow down the slope
                c.p(x, y, mix(H("#5a3f1c"), SAND[1], k ** 1.5))
            elif d <= r + 1.2:
                c.p(x, y, SAND[2])
    # Sand running down the slope
    rng = random.Random(60 + t)
    for _ in range(10 + 6 * t):
        a = rng.uniform(0, 2 * math.pi)
        r0 = rng.uniform(r * 0.45, r)
        for i in range(3):
            c.p(cx + (r0 - i) * math.cos(a), cy + (r0 - i) * math.sin(a), H("#8a6a30"))
    if t >= 1:
        throat = (0, 2.5, 4, 5.5)[t]
        c.ellipse(cx, cy, throat + 1, throat + 1, H("#5a1420"))
        c.ellipse(cx, cy, throat, throat, H("#12040a"))
    if t >= 2:
        teeth, reach = (0, 0, 10, 14)[t], (0, 0, 2, 3.5)[t]
        base = (0, 0, 5.5, 8)[t]
        for k in range(teeth):
            a = k * 2 * math.pi / teeth
            for i in range(5):
                rr = base - reach * i / 4
                c.p(cx + rr * math.cos(a), cy + rr * math.sin(a), H("#fff3d0") if i < 3 else H("#cdbb8a"))
    return c


def sandworm_dead():
    c = C(64, 64)
    grey = [mix(h, H("#6a6258"), 0.45) for h in HIDE]
    # Fallen across the sand, the mouth slack
    for x in range(4, 46):
        k = (x - 4) / 42
        cy = 52 - round(2 * math.sin(k * 3))
        w = round(3 + 7 * min(1, k * 2.2))
        for dy in range(-w, w + 1):
            s = (dy + 0.35 * w) / w
            tone = 4 if abs(s) < 0.18 else 3 if abs(s) < 0.5 else 2 if abs(s) < 0.85 else 1
            if x % 5 == 2:
                tone = max(0, tone - 1)
            c.p(x, cy + dy, grey[tone])
    for y in range(36, 62):
        for x in range(40, 62):
            d = math.hypot((x - 50) / 10.5, (y - 49) / 12.5)
            if d <= 1:
                if d > 0.72:
                    c.p(x, y, grey[2 if x < 50 else 1])
                elif d > 0.62:
                    c.p(x, y, H("#4a1a20"))
                else:
                    c.p(x, y, H("#180608"))
    for k in range(11):
        a = k * 2 * math.pi / 11
        for i in range(4):
            c.p(50 + (6.3 - i) * math.cos(a), 49 + (7.6 - i * 1.2) * math.sin(a), H("#d8cba8"))
    c.outline(H("#22140a"))
    for x in range(2, 62, 4):
        c.p(x, 62, SAND[0]), c.p(x + 2, 61, SAND[1])
    return c


# ================= ships =================
def fuel_port():
    c = C()
    steel = H("#6f7680")
    c.rect(5, 7, 26, 28, steel)
    c.bevel(0.3, 0.35)
    # Hazard stripes at the corners, a gauge, and the socket the canister locks onto
    for k in range(4):
        col = H("#e8c020") if k % 2 == 0 else H("#1c1c1c")
        c.p(6 + k, 8, col), c.p(6, 8 + k, col), c.p(25 - k, 8, col), c.p(25, 8 + k, col)
        c.p(6 + k, 27, col), c.p(6, 27 - k, col), c.p(25 - k, 27, col), c.p(25, 27 - k, col)
    c.rect(11, 9, 20, 10, H("#15161a"))
    c.rect(11, 9, 17, 10, H("#b05cff"))
    c.p(17, 9, H("#f0d9ff"))
    c.ellipse(16, 19, 7, 7, H("#2a2d33"))
    c.ellipse(16, 19, 6, 6, H("#9a4dff"))
    c.ellipse(16, 19, 5, 5, H("#3a3f47"))
    c.ellipse(16, 19, 3.4, 3.4, H("#101114"))
    c.ellipse(16, 19, 1, 1, H("#d9a6ff"))
    for a in range(0, 360, 60):
        c.p(16 + 4.6 * math.cos(math.radians(a)), 19 + 4.6 * math.sin(math.radians(a)), H("#c9ced6"))
    c.p(13, 16, H("#c58bff")), c.p(12, 17, H("#c58bff"))
    for x, y in ((8, 13), (23, 13), (8, 25), (23, 25)):
        c.p(x, y, H("#c9ced6"))
    c.outline()
    return c


TEAL, TEAL_L = H("#2fd6c0"), H("#9ffff0")


def capsule(c, x0, x1, cy, r, col):
    c.rect(x0, cy - r, x1, cy + r, col)
    c.ellipse(x0, cy, r, r, col)
    c.ellipse(x1, cy, r, r, col)


def cryo_pod(t, opened=False):
    """A sleeper of the seed ship: a white capsule lying in its cradle, head to the left"""
    c = C()
    # The cradle and its skids
    c.rect(6, 24, 25, 26, H("#5a646e"))
    c.rect(7, 27, 10, 27, H("#3a424a")), c.rect(21, 27, 24, 27, H("#3a424a"))
    c.line(6, 24, 25, 24, H("#8c98a3"))
    shell = C()
    capsule(shell, 8, 23, 17, 7, H("#e9eef2"))
    shell.bevel(0.0, 0.28)
    c.over(shell)
    # The light along her side: it breathes while someone sleeps
    for x in range(7, 23):
        c.p(x, 23, H("#1f6f66") if opened else (TEAL_L if t == 1 and x % 3 else TEAL))
    # The collar where the machinery is: a teal band, a status light, vents
    c.rect(24, 11, 25, 23, H("#1f6f66") if opened else TEAL)
    c.line(24, 11, 24, 23, H("#27323a") if opened else H("#1fa898"))
    c.p(27, 15, H("#3a4650") if opened else (H("#ffb347") if t == 0 else H("#7dff7d")))
    c.p(28, 15, H("#3a4650") if opened else (H("#c97a1e") if t == 0 else H("#3fbf5f")))
    for y in (18, 20):
        c.line(27, y, 28, y, H("#8c98a3"))
    if opened:
        # Empty: the cushion, a blanket thrown back, and the canopy raised on its struts
        capsule(c, 9, 20, 16, 4, H("#27323a"))
        capsule(c, 10, 20, 16, 3, H("#2a7f78"))
        c.ellipse(9.5, 16, 2, 2, H("#3fa59c"))
        c.poly([(14, 13), (21, 13), (22, 19), (16, 19)], H("#d7dde2"))
        c.line(14, 13, 16, 19, H("#aab4bd"))
        for x in range(6, 24):
            y = 8 - round(3.5 * math.sin((x - 6) / 17 * math.pi))
            c.p(x, y, H("#ffffff", 210)), c.p(x, y + 1, H("#bfe9f5", 140))
        c.line(6, 9, 7, 11, H("#8c98a3")), c.line(23, 9, 22, 11, H("#8c98a3"))
    else:
        # Frosted glass, and under it someone who has been asleep a very long time
        glass = C()
        capsule(glass, 9, 20, 16, 4, H("#ffffff"))
        for y in range(11, 22):
            for x in range(4, 26):
                if glass.solid(x, y):
                    c.p(x, y, mix(H("#d4f3fb"), H("#4f9cbf"), ((x - 5) + (y - 12) * 1.6) / 32))
        c.ellipse(9, 16, 2.2, 2.2, H("#a9cfdc"))
        c.p(8, 15, H("#c9e6ee")), c.p(9, 17, H("#7fb2c6")), c.p(10, 17, H("#7fb2c6"))
        c.rect(12, 14, 21, 18, H("#3f7f9c"))
        c.rect(13, 13, 20, 19, H("#3f7f9c"))
        c.line(12, 16, 21, 16, H("#4f93b2"))
        c.line(13, 14, 20, 14, H("#5aa0bd"))
        for x, y in ((6, 14), (7, 13), (15, 12), (16, 12), (17, 13), (22, 19), (21, 20), (12, 20), (6, 18), (23, 14)):
            if glass.solid(x, y):
                c.p(x, y, H("#ffffff"))
        if t == 1:
            for x, y in ((18, 15), (19, 14), (10, 19), (14, 18)):
                c.p(x, y, H("#ffffff"))
        src = glass.im
        for y in range(10, 23):
            for x in range(3, 27):
                if not src.getpixel((x, y))[3] and any(src.getpixel((x + dx, y + dy))[3] for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                    c.p(x, y, H("#9aa6b0") if y > 16 else H("#f8fcfe"))
    c.outline()
    return c


# ================= console screens =================
def screen_front(kind, t):
    """The 22 by 8 pixels of a console's screen, seen from the front"""
    c = C()
    x0, y0, w, h = 5, 8, 22, 8
    if kind == "helm":
        c.rect(x0, y0, x0 + w - 1, y0 + h - 1, H("#06101f"))
        for i, (x, y) in enumerate(((7, 9), (11, 13), (14, 9), (20, 14), (24, 12), (9, 15), (18, 8), (25, 9))):
            c.p(x, y, H("#ffffff") if (i + t) % 3 else H("#5a6f8f"))
        # A world off the bow, the ship, and the course laid in
        c.ellipse(5, 16, 4, 4, H("#d9772b"))
        c.ellipse(4, 16, 3, 3, H("#f0a04a"))
        for y in range(32):
            for x in range(32):
                if not (x0 <= x < x0 + w and y0 <= y < y0 + h):
                    c.p(x, y, (0, 0, 0, 0))
        c.p(15, 11, H("#60ff80")), c.p(14, 12, H("#60ff80")), c.p(15, 12, H("#b8ffc8")), c.p(16, 12, H("#60ff80")), c.p(15, 13, H("#2f9f50"))
        for i, (x, y) in enumerate(((17, 11), (18, 10), (20, 10), (21, 9), (23, 9))):
            c.p(x, y, H("#60ff80") if (i - t) % 3 == 0 else H("#1f5f3a"))
        c.p(24, 9, H("#7fd6ff"))
    elif kind == "exploration":
        c.rect(x0, y0, x0 + w - 1, y0 + h - 1, H("#04161a"))
        cx, cy = 16, 15
        for r in (4, 8, 11):
            for a in range(180, 361, 4):
                x, y = cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a)) * 0.75
                if x0 <= round(x) < x0 + w and y0 <= round(y) < y0 + h:
                    c.p(x, y, H("#0f5f5a"))
        # The sweep, and what it has found: four worlds, in their colours
        a = math.radians((205, 270, 335)[t])
        for i in range(12):
            x, y = cx + i * math.cos(a), cy + i * math.sin(a) * 0.75
            if x0 <= round(x) < x0 + w and y0 <= round(y) < y0 + h:
                c.p(x, y, H("#3ff2d0") if i > 2 else H("#1f8f80"))
        for x, y, col in ((9, 11, "#6fd67a"), (13, 9, "#dff1ff"), (20, 9, "#b05cff"), (23, 12, "#e88a2a")):
            c.p(x, y, H(col))
        c.p(cx, cy, H("#9ffff0"))
    else:
        c.rect(x0, y0, x0 + w - 1, y0 + h - 1, H("#0a1420"))
        # A card, and the lines of the manifest beside it
        c.rect(7, 10, 13, 14, H("#e9eef2"))
        c.rect(8, 11, 9, 13, H("#2b3640"))
        c.line(11, 11, 12, 11, H("#2fd6c0")), c.line(11, 13, 12, 13, H("#8c98a3"))
        for i, (y, n) in enumerate(((9, 9), (11, 6), (13, 8), (15, 4))):
            c.line(15, y, 15 + n, y, H("#9ffff0") if i == t * 2 else H("#1f8f80"))
        if t:
            c.p(21, 15, H("#ffffff"))
    return c


TINT = {"helm": "#2f6fd0", "exploration": "#2fd6c0", "registry": "#5fa9c9"}


def tinted(im, hexcolour):
    """An original screen frame in a new colour: its light and dark kept, its hue replaced"""
    hue, sat, _ = colorsys.rgb_to_hsv(*[v / 255 for v in H(hexcolour)[:3]])
    out = im.copy()
    for y in range(im.height):
        for x in range(im.width):
            r, g, b, a = im.getpixel((x, y))
            if a:
                v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)[2]
                nr, ng, nb = colorsys.hsv_to_rgb(hue, sat, 0.25 + 0.75 * v)
                out.putpixel((x, y), (round(nr * 255), round(ng * 255), round(nb * 255), a))
    return out


def sheet_frame(path, state, index):
    meta = json.load(open(os.path.join(ICONS, path + ".json")))
    im = Image.open(os.path.join(ICONS, path + ".png")).convert("RGBA")
    st, cols, w, h = meta["states"][state], meta["columns"], meta["width"], meta["height"]
    i = st["offset"] + index
    return im.crop(((i % cols) * w, (i // cols) * h, (i % cols) * w + w, (i // cols) * h + h)), st


def screen_frames(kind, frames):
    """Frame-major, then south, north, east, west"""
    out = []
    for f in range(frames):
        out.append(screen_front(kind, f).im)
        for d in (1, 2, 3):
            src, st = sheet_frame("obj/computer", "generic", 0)
            src, _ = sheet_frame("obj/computer", "generic", (f % st["frames"]) * st["dirs"] + d)
            out.append(tinted(src, TINT[kind]))
    return out


# ================= the snow fox =================
def snow(im):
    """The original's fox in its winter coat: the red goes white, with blue in the shadows; eyes, nose and outline stay"""
    out = im.copy()
    for y in range(im.height):
        for x in range(im.width):
            r, g, b, a = im.getpixel((x, y))
            if not a:
                continue
            h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
            if s < 0.2 and v < 0.3:
                continue
            if s >= 0.2:
                # Bright fur goes near white; the dark fur that draws its edges goes slate blue, so it shows on snow
                nr, ng, nb = colorsys.hsv_to_rgb(0.60, 0.09 + 0.32 * (1 - v) ** 1.3, min(0.95, 0.30 + 0.68 * v))
                out.putpixel((x, y), (round(nr * 255), round(ng * 255), round(nb * 255), a))
    # A thin slate edge: without one a white fox on snow is only a pair of eyes
    c = C(im.width, im.height)
    c.over(out)
    c.outline(H("#62728c"))
    return c.im


# ================= the Builders' pillars =================
STONE = {
    # dark face, lit face, highlight, the colour its own circle burns in
    "verdance": ("#8f8d80", "#b9b7a8", "#dcdacb", "#7dff7d"),
    "isenmark": ("#6fa4c9", "#9fd0ee", "#e6f6ff", "#ffffff"),
    "vesper": ("#33264a", "#4a3a66", "#6a56a0", "#c58bff"),
    "saffra": ("#a8763f", "#d9a86a", "#f0cf9a", "#ffa040"),
}
# Four circles round a fifth: each world's own is cut deepest, and lit
CIRCLES = {"isenmark": (32, 23), "vesper": (37, 30), "saffra": (32, 37), "verdance": (27, 30)}


def pillar(world, t):
    dark, lit, high, glow = [H(v) for v in STONE[world]]
    rng = random.Random(sum(map(ord, world)))
    c = C(64, 64)
    # A plinth, a shaft that narrows as it rises, and a cap cut to a point
    c.rect(21, 56, 43, 60, dark)
    c.rect(21, 56, 31, 60, lit)
    c.line(21, 56, 43, 56, high)
    for y in range(12, 56):
        w = 6 + (y - 12) * 5 // 44
        for x in range(32 - w, 32 + w + 1):
            c.p(x, y, lit if x < 32 else dark)
        c.p(32 - w, y, high)
    for y in range(4, 12):
        w = (y - 4) * 6 // 8
        for x in range(32 - w, 32 + w + 1):
            c.p(x, y, high if x < 32 else lit)
    if world == "saffra":
        # Wind has cut it in bands, and sand has drifted against its foot
        for y in range(14, 56, 6):
            for x in range(20, 44):
                if c.solid(x, y):
                    c.blend(x, y, (0, 0, 0, 255), 0.18)
    elif world == "vesper":
        # Veins of the same violet that grows in the dust outside
        for _ in range(5):
            x, y = rng.randint(27, 37), rng.randint(14, 50)
            for _ in range(7):
                if c.solid(x, y):
                    c.p(x, y, H("#9a4dff") if t == 0 else H("#c58bff"))
                x += rng.choice((-1, 0, 1))
                y += 1
    elif world == "isenmark":
        for _ in range(14):
            x, y = rng.randint(25, 39), rng.randint(8, 58)
            if c.solid(x, y):
                c.p(x, y, H("#ffffff"))
        c.line(29, 14, 29, 50, H("#c9e9fa"))
    else:
        # Moss, from the ground up
        for _ in range(60):
            x, y = rng.randint(21, 43), rng.randint(40, 60)
            if c.solid(x, y) and rng.random() < (y - 38) / 22:
                c.p(x, y, rng.choice((H("#5f8a3a"), H("#4a7030"), H("#7fa850"))))
    # The carving
    cut = darken(dark, 0.45)
    for name, (x, y) in CIRCLES.items():
        own = name == world
        col = (glow if t == 1 else mix(glow, dark, 0.3)) if own else cut
        for dx, dy in ((0, -1), (-1, 0), (1, 0), (0, 1)):
            c.p(x + dx, y + dy, col)
        if own:
            c.p(x, y, H("#ffffff") if t == 1 else glow)
    for dx, dy in ((0, -1), (-1, 0), (1, 0), (0, 1), (0, 0)):
        c.p(32 + dx, 30 + dy, mix(cut, glow, 0.35 + 0.3 * t))
    for name, (x, y) in CIRCLES.items():
        if name == world:
            # The line cut from its own circle to the fifth
            sx, sy = (32 - x) // max(1, abs(32 - x)) if x != 32 else 0, (30 - y) // max(1, abs(30 - y)) if y != 30 else 0
            px, py = x + 2 * sx, y + 2 * sy
            while (px, py) != (32 - sx, 30 - sy) and abs(px - 32) + abs(py - 30) > 1:
                c.p(px, py, mix(glow, dark, 0.45 - 0.25 * t))
                px, py = px + sx, py + sy
    c.outline(darken(dark, 0.6))
    if world == "saffra":
        c.ellipse(32, 61, 16, 2, SAND[1])
        c.ellipse(28, 60, 8, 1.4, SAND[2])
    elif world == "isenmark":
        c.ellipse(32, 61, 15, 1.8, H("#eef6fb"))
    return c


# ================= clothes =================
def speck(x, y, n):
    return ((x * 73856093) ^ (y * 19349663)) % n


def sleeve(x, d):
    return d in (0, 1) and (x <= 10 or x >= 21)


def front(x, d):
    """How far forward a pixel is, seen from the side: the chest is high, the back low"""
    return x if d == 2 else 31 - x


TEAL_C, TEAL_D, WHITE_C, NAVY, GOLD_C = H("#1f9d94"), H("#17494a"), H("#e9eef2"), H("#1c2e55"), H("#f2c230")


def colony(x, y, d):
    if y == 20:
        return TEAL_D
    if y <= 12 or (sleeve(x, d) and y >= 16):
        return WHITE_C
    if d in (0, 1) and x in (12, 18) and y >= 22:
        return H("#bfeee8")
    if d == 0 and (x, y) == (18, 14):
        return H("#ffffff")
    if d == 0 and (x, y) == (18, 15):
        return H("#bfe6a0")
    return TEAL_C


def colony_command(x, y, d):
    if y == 20:
        return GOLD_C if d == 0 and x in (15, 16) else H("#0f1a33")
    if y in (11, 12) and ((d in (0, 1) and (x <= 11 or x >= 20)) or (d in (2, 3) and 13 <= front(x, d) <= 16)):
        return GOLD_C
    if (sleeve(x, d) and y >= 16) or (d == 0 and x == 15 and 13 <= y <= 19):
        return H("#2fd6c0")
    if d in (0, 1) and x in (12, 18) and y >= 22:
        return H("#2fd6c0")
    return NAVY


def colony_medic(x, y, d):
    if y == 20 or y in (17, 18) and not sleeve(x, d):
        return TEAL_C
    if d == 0 and (x, y) in ((18, 12), (17, 13), (18, 13), (19, 13), (18, 14)):
        return H("#17807a")
    if sleeve(x, d) and y >= 16:
        return TEAL_C
    return H("#e6ecef")


def homespun(x, y, d):
    if sleeve(x, d) and y >= 15:
        return None  # sleeves rolled past the elbow
    if y == 20:
        return H("#8a6a3a")
    if y >= 21:
        if d == 0 and x == 13 and y in (25, 26):
            return H("#8a6a3a")  # a patch on the knee
        return H("#6b4a2b")
    braces = H("#4a321c")
    if d == 0 and x in (13, 18) and y >= 11:
        return braces
    if d == 1 and y >= 11 and (x == min(15, 13 + max(0, y - 13) // 2) or x == max(16, 18 - max(0, y - 13) // 2)):
        return braces
    if d in (2, 3) and front(x, d) == 17 and y >= 12:
        return braces
    return H("#d8c9a3")


def furs(x, y, d):
    trim = H("#efeae0")
    if y <= 11 or y == 22 or (sleeve(x, d) and y >= 16) or y == 27:
        return trim if speck(x, y, 4) else H("#cfc8ba")
    if y in (19, 20):
        return H("#e8c020") if (x + y) % 3 == 0 else H("#a8322a")
    if y >= 23:
        return H("#3d3027")
    return H("#93826e") if speck(x, y, 5) == 0 else H("#5f5143") if speck(x, y, 7) == 0 else H("#7a6a58")


def scout(x, y, d):
    green, edge = H("#1d6b3a"), H("#f2c230")
    if sleeve(x, d):
        return None  # bare arms: scales are warm enough
    if y == 20:
        return H("#a87a10")
    if d in (0, 1):
        if 12 <= x <= 19 and y <= 25:
            if x in (12, 19) or y == 25:
                return edge
            if d == 0 and (x, y) in ((15, 14), (16, 14), (15, 15), (16, 15), (14, 13), (17, 13), (14, 16), (17, 16)):
                return edge
            return green
    elif front(x, d) >= 17 and y <= 25:
        return edge if front(x, d) == 17 or y == 25 else green
    return H("#3a2f24")


def colony_dress(x, y, d):
    if y <= 12:
        return WHITE_C
    if y == 13:
        return H("#bfeee8")
    if y == 20:
        return TEAL_D
    if y <= 19:
        return TEAL_C
    if y >= 25:
        return TEAL_C
    return H("#bfeee8") if speck(x, y, 6) == 0 else WHITE_C


def homespun_dress(x, y, d):
    cream = H("#e8dcc0")
    if y <= 12 or y == 20:
        return cream
    if d == 0 and 13 <= x <= 18 and y > 20:
        return cream if y < 25 else H("#cfc0a0")
    if y >= 26:
        return H("#3a5c2a")
    if y > 20 and speck(x, y, 9) == 0:
        return H("#e8c020") if speck(x, y, 2) else H("#c8483a")
    return H("#4f7a3a")


CLOTHES = [
    # state, the original's garment it is cut from, how it is coloured
    ("colony", "white", colony), ("colony_command", "white", colony_command), ("colony_medic", "white", colony_medic),
    ("homespun", "white", homespun), ("furs", "white", furs), ("scout", "white", scout),
    ("colony_dress", "sundress", colony_dress), ("homespun_dress", "sundress", homespun_dress),
]


def cut_cloth(template, painter, d, yshift=0, flat=False):
    """A garment in the shape of one of the original's, coloured and patterned as the painter says. The original gives
    the cut and the folds (how light each pixel is); every colour is ours"""
    w, h = template.size
    top = max((sum(template.getpixel((x, y))[:3]) / 3 for y in range(h) for x in range(w) if template.getpixel((x, y))[3]), default=255) or 255
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    for y in range(h):
        for x in range(w):
            r, g, b, a = template.getpixel((x, y))
            if not a:
                continue
            col = painter(x, y + yshift, d)
            if col is None:
                continue
            if flat:
                edge = any(not (0 <= x + dx < w and 0 <= y + dy < h and template.getpixel((x + dx, y + dy))[3]) for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
                f = 0.5 if edge else 0.82 if (x % 3 == 0 and y + yshift > 20) else 1.0 if x < 15 else 0.92
            else:
                f = (r + g + b) / 3 / top
            out.putpixel((x, y), mix(darken(col, 0.62), lighten(col, 0.1) if f > 0.95 else col, min(1.0, f * 1.05))[:3] + (a,))
    return out


def clothes():
    worn, items = [], []
    for state, template, painter in CLOTHES:
        flat = template != "white"
        worn.append((state, 4, [cut_cloth(sheet_frame("mob/uniform", template, d)[0], painter, d, 0, flat) for d in range(4)], None, 0))
        item = sheet_frame("obj/clothing/uniforms", template, 0)[0]
        # Folded, the item shows the garment from the front, two rows higher
        items.append((state, 1, [cut_cloth(item, painter, 0, 2, flat)], None, 0))
    return worn, items


# ================= the sheets =================
def write(name, size, states):
    """states: (name, dirs, [frames in order], delay or None, rewind)"""
    total = sum(len(f) for _, _, f, _, _ in states)
    cols = min(total, 8)
    rows = (total + cols - 1) // cols
    sheet = Image.new("RGBA", (cols * size, rows * size), (0, 0, 0, 0))
    meta = {"width": size, "height": size, "columns": cols, "states": {}}
    i = 0
    for state, dirs, frames, delay, rewind in states:
        entry = {"offset": i, "dirs": dirs, "frames": len(frames) // dirs}
        if delay:
            entry["delay"] = [float(delay)] * (len(frames) // dirs)
        if rewind:
            entry["rewind"] = 1
        meta["states"][state] = entry
        for f in frames:
            f = f.im if isinstance(f, C) else f
            sheet.paste(f, ((i % cols) * size, (i // cols) * size))
            i += 1
    os.makedirs(OUT, exist_ok=True)
    sheet.save(os.path.join(OUT, name + ".png"))
    json.dump(meta, open(os.path.join(OUT, name + ".json"), "w"), indent=1)
    print("wrote", name, list(meta["states"]))
    return "icons/vm/space/" + name


def main():
    sides = ("nanotrasen", "lizard", "syndicate", "settlers")
    objects = [("flag_" + s, 1, [flag_planted(s, t) for t in range(3)], 3, 0) for s in sides]
    objects += [("flagitem_" + s, 1, [flag_rolled(s)], None, 0) for s in sides]
    objects += [
        ("spice", 1, [spice_handful()], None, 0),
        ("spice_bloom", 1, [spice_bloom(0), spice_bloom(1)], 7, 0),
        ("plasma_crystal", 1, [plasma_crystal(t) for t in range(3)], 6, 1),
        ("ice_hole", 1, [ice_hole(0), ice_hole(1)], 12, 0),
        ("icefish", 1, [icefish()], None, 0),
        ("wormtooth", 1, [wormtooth()], None, 0),
        ("fuel_port", 1, [fuel_port()], None, 0),
        ("cryo_pod", 1, [cryo_pod(0), cryo_pod(1)], 10, 0),
        ("cryo_pod_open", 1, [cryo_pod(0, True)], None, 0),
    ]
    screens = [
        ("helm", 4, screen_frames("helm", 3), 4, 0),
        ("exploration", 4, screen_frames("exploration", 3), 5, 0),
        ("registry", 4, screen_frames("registry", 2), 6, 0),
    ]
    fox, st = sheet_frame("mob/pets", "fox", 0)
    mobs = [
        ("snowfox", 4, [snow(sheet_frame("mob/pets", "fox", d)[0]) for d in range(st["dirs"])], None, 0),
        ("snowfox_dead", 1, [snow(sheet_frame("mob/pets", "fox_dead", 0)[0])], None, 0),
    ]
    del fox
    big = [
        ("sandworm", 1, [sandworm(0), sandworm(1)], 6, 0),
        ("sandworm_alert", 1, [sandworm(f, 1.0) for f in range(4)], 2, 0),
        ("sandworm_dead", 1, [sandworm_dead()], None, 0),
        ("sandworm_rise", 1, [worm_rising(k) for k in range(3)], 2, 0),
        ("sandworm_dive", 1, [worm_rising(k) for k in (2, 1, 0)], 2, 0),
        ("wormsign", 1, [wormsign(t) for t in range(3)], 2, 0),
        ("worm_maw", 1, [worm_maw(t) for t in range(4)], 3.5, 0),
        ("vesper_heart", 1, [vesper_heart(t) for t in range(4)], 5, 1),
    ]
    big += [("pillar_" + w, 1, [pillar(w, 0), pillar(w, 1)], 9, 0) for w in STONE]
    worn, items = clothes()
    made = [write("objects", 32, objects), write("screens", 32, screens), write("mobs", 32, mobs), write("big", 64, big), write("clothes", 32, items), write("clothes_worn", 32, worn)]
    index_path = os.path.join(ICONS, "_index.json")
    index = json.load(open(index_path))
    merged = sorted(set(index) | set(made))
    if merged != index:
        json.dump(merged, open(index_path, "w"), indent=0)
        print("added to the icon index")


if __name__ == "__main__":
    main()
