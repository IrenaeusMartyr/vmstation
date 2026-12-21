#!/usr/bin/env python3
"""Draws what the Lizard Empire's flagship IHS Ninth Noon is furnished with, and what her crew wear
(docs/2026-12-21-frontier.md), into client/public/assets/icons/vm/space/:

  fr_lizard.png         32x32  the sun let into a deck (nine tiles), pillars, the forge, trophies, urns, nests and the like
  fr_lizard_big.png     96x96  the great hearth (6 frames)
  fr_lizard_wear.png    32x32  the crew's dress, folded
  fr_lizard_worn.png    32x32  the same, worn, in four directions

Every furnishing is drawn here pixel by pixel. The clothes are cut to the shape of garments the game has, as
make_space_icons.py cuts its own: the cut and the folds are the original's, the colours and patterns ours.

Run it from anywhere: python3 tools/scripts/art/make_frontier_lizard_icons.py
"""
import math
import random

from PIL import Image

from make_space_icons import H, cut_cloth, mix, sheet_frame, speck, write

S = 32
INK = H("#1c120a")
GOLD, GOLD_HI, GOLD_LO = H("#d9a441"), H("#ffe08a"), H("#8a5a18")
BRONZE, BRONZE_LO = H("#a9702c"), H("#5f3a14")
IRON, IRON_HI, IRON_LO = H("#4a4a52"), H("#8c8c98"), H("#2a2a30")
GREEN, GREEN_LO = H("#1d6b3a"), H("#0f3f22")
RED, RED_LO = H("#9c2c22"), H("#5c1612")
BONE, BONE_LO = H("#e6dcc0"), H("#a08f68")
WOOD, WOOD_HI, WOOD_LO = H("#5c3a20"), H("#7d5430"), H("#3a2212")
FIRE = [H("#a02a10"), H("#e05a18"), H("#ffa030"), H("#ffe27a"), H("#fffbe0")]


class C:
    """A canvas of any size, drawn on in pixels"""

    def __init__(self, n=S):
        self.n = n
        self.im = Image.new("RGBA", (n, n), (0, 0, 0, 0))

    def px(self, x, y, c):
        x, y = int(x), int(y)
        if 0 <= x < self.n and 0 <= y < self.n and c is not None:
            self.im.alpha_composite(Image.new("RGBA", (1, 1), c), (x, y))

    def rect(self, x0, y0, x1, y1, c):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                self.px(x, y, c(x, y) if callable(c) else c)

    def line(self, x0, y0, x1, y1, c):
        n = max(abs(x1 - x0), abs(y1 - y0), 1)
        for i in range(int(n) + 1):
            self.px(round(x0 + (x1 - x0) * i / n), round(y0 + (y1 - y0) * i / n), c)

    def disc(self, cx, cy, rx, ry, shade):
        for y in range(int(cy - ry) - 1, int(cy + ry) + 2):
            for x in range(int(cx - rx) - 1, int(cx + rx) + 2):
                nx, ny = (x - cx) / rx, (y - cy) / ry
                if nx * nx + ny * ny <= 1.0:
                    self.px(x, y, shade(nx, ny) if callable(shade) else shade)

    def outline(self, c=INK):
        src = self.im.copy()
        for y in range(self.n):
            for x in range(self.n):
                if src.getpixel((x, y))[3] >= 200:
                    continue
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    u, v = x + dx, y + dy
                    if 0 <= u < self.n and 0 <= v < self.n and src.getpixel((u, v))[3] >= 200:
                        self.im.putpixel((x, y), c)
                        break
        return self


def metal(base, hi, lo):
    """Shading for something round, lit from the top left"""
    return lambda nx, ny: mix(mix(base, hi, max(0.0, -(nx + ny) * 0.8 - 0.1)), lo, max(0.0, (nx + ny) * 0.7))


def bar(c, x0, x1, y, base, hi, lo):
    """One row of an upright round thing"""
    w = max(1, x1 - x0)
    for x in range(x0, x1 + 1):
        t = (x - x0) / w
        c.px(x, y, mix(hi, base, t * 3) if t < 0.34 else mix(base, lo, (t - 0.34) * 1.4))


def flame(c, cx, base, height, width, phase, seed=0):
    """A flame standing on (cx, base)"""
    for i in range(height):
        t = i / height
        sway = math.sin(phase + i * 0.55 + seed) * t * width * 0.45
        w = width * (1 - t) ** 0.75 * (0.85 + 0.15 * math.sin(phase * 2 + i + seed))
        for x in range(int(cx + sway - w), int(cx + sway + w) + 1):
            d = abs(x - cx - sway) / (w + 0.01)
            heat = (1 - d) * (1 - t * 0.8)
            c.px(x, base - i, FIRE[min(4, max(0, int(heat * 4.9)))])


# ================= let into the deck =================
def sun_floor():
    """The ninth noon: a sun with nine rays, three tiles by three. Returns its nine tiles, the top row first"""
    c = C(96)
    m = 47.5
    for y in range(96):
        for x in range(96):
            dx, dy = x - m, y - m
            r = math.hypot(dx, dy)
            a = (math.degrees(math.atan2(dx, -dy)) + 360) % 360
            k = a % 40
            off = min(k, 40 - k)
            ray = 24 < r < 44 and off < (44 - r) * 0.55
            noon = a < 20 or a > 340
            col = None
            if r < 20:
                col = mix(GOLD, GOLD_HI, 0.5 - r / 40) if r < 17.5 else GOLD_LO
                # The talon laid across it
                if r < 16 and abs(dx * 0.7 + dy * 0.7 - 3 * math.sin(dx * 0.12)) < 2.4 - abs(dx) * 0.06:
                    col = BRONZE_LO
            elif 21 < r < 23:
                col = BRONZE
            elif ray:
                col = GOLD_HI if noon else GOLD
                if off > (44 - r) * 0.55 - 1.3:
                    col = GOLD_LO
            elif 45 < r < 47:
                col = BRONZE
            if col:
                wear = 235 - (speck(x, y, 5) == 0) * 45
                c.px(x, y, col[:3] + (wear,))
    return [c.im.crop((i % 3 * 32, i // 3 * 32, i % 3 * 32 + 32, i // 3 * 32 + 32)) for i in range(9)]


# ================= the hall =================
def hearth(t, frames=6):
    c = C(96)
    ph = t / frames * 2 * math.pi
    # The kerb: a ring of cut stone banded in bronze
    c.disc(47.5, 56, 40, 31, lambda nx, ny: mix(H("#5a4c42"), H("#2e2520"), 0.5 + ny * 0.5))
    c.disc(47.5, 52, 40, 31, lambda nx, ny: mix(H("#8d7a68"), H("#54463a"), 0.5 + (nx + ny) * 0.35))
    for i in range(18):
        a = i / 18 * 2 * math.pi
        c.line(47.5 + math.cos(a) * 33, 52 + math.sin(a) * 25, 47.5 + math.cos(a) * 39, 52 + math.sin(a) * 30, H("#3a2f27"))
    c.disc(47.5, 52, 34, 26, lambda nx, ny: GOLD if nx + ny < 0 else GOLD_LO)
    c.disc(47.5, 53, 32, 24, H("#1a100a"))
    # Coals
    rnd = random.Random(9)
    for _ in range(420):
        a, r = rnd.random() * 6.283, math.sqrt(rnd.random())
        x, y = 47.5 + math.cos(a) * r * 31, 54 + math.sin(a) * r * 22
        g = 0.5 + 0.5 * math.sin(ph + rnd.random() * 6.283)
        hot = (1 - r) * 0.7 + g * 0.4
        c.px(x, y, mix(H("#2a0f08"), FIRE[2], hot))
        c.px(x + 1, y, mix(H("#1a0a06"), FIRE[1], hot))
    # Logs, laid to a point
    for a in (0.3, 1.35, 2.4, 3.6, 4.7, 5.7):
        x1, y1 = 47.5 + math.cos(a) * 24, 55 + math.sin(a) * 15
        for o in range(-2, 3):
            c.line(47.5, 46 + o, x1, y1 + o, mix(WOOD_HI, H("#1a0f08"), 0.35 + (o + 2) * 0.16))
        c.disc(x1, y1, 2.5, 2.5, H("#c9702c"))
    for cx, base, h, w, s in ((36, 60, 30, 7, 1), (59, 60, 33, 7, 3), (47, 64, 44, 11, 0), (42, 66, 24, 6, 5), (54, 67, 22, 6, 2)):
        flame(c, cx, base, h, w, ph, s)
    for i in range(7):
        r2 = random.Random(i)
        k = ((t / frames) + r2.random()) % 1
        c.px(34 + r2.random() * 28 + math.sin(k * 6 + i) * 3, 40 - k * 38, FIRE[3] if k < 0.6 else FIRE[1])
    # Nine little noons round the kerb, the first of them lit
    for i in range(9):
        a = -math.pi / 2 + i / 9 * 2 * math.pi
        x, y = 47.5 + math.cos(a) * 36.5, 52 + math.sin(a) * 28
        c.disc(x, y, 1.6, 1.6, GOLD_HI if i == 0 else GOLD)
    return c.im


def pillar():
    c = C()
    for y in range(3, 28):
        bar(c, 11, 20, y, H("#6d5a4a"), H("#9b8672"), H("#37291f"))
    for y0, y1 in ((0, 3), (14, 15), (27, 31)):
        for y in range(y0, y1 + 1):
            grow = 2 if y in (0, 1, 29, 30, 31) else 1
            bar(c, 11 - grow, 20 + grow, y, GOLD, GOLD_HI, GOLD_LO)
    # A story goes round it: little hunters after a big thing
    for x, y in ((12, 7), (14, 9), (12, 20), (14, 22), (16, 19)):
        c.line(x, y, x, y + 2, GOLD)
        c.px(x + 1, y, GOLD_HI)
    c.disc(17.5, 8, 1.6, 2.4, GOLD_LO)
    c.disc(17.5, 23, 1.6, 1.6, GOLD)
    return c.outline().im


def gong():
    c = C()
    for x in (4, 27):
        c.rect(x, 3, x + 1, 29, lambda X, Y: WOOD_HI if X == x else WOOD_LO)
        c.rect(x - 1, 29, x + 2, 30, WOOD_LO)
    c.rect(2, 2, 30, 4, lambda X, Y: WOOD_HI if Y == 2 else WOOD)
    c.line(10, 5, 11, 9, BONE_LO)
    c.line(21, 5, 20, 9, BONE_LO)
    c.disc(15.5, 17, 9.4, 9.4, metal(BRONZE, GOLD_HI, BRONZE_LO))
    c.disc(15.5, 17, 7, 7, metal(GOLD, GOLD_HI, GOLD_LO))
    c.disc(15.5, 17, 2.4, 2.4, metal(GOLD_HI, H("#ffffff"), GOLD))
    return c.outline().im


# ================= arms and trophies =================
def spear_stand():
    c = C()
    for i, x in enumerate((6, 11, 16, 21, 26)):
        lean = (i - 2) * 0.6
        c.line(x + lean, 6, x, 27, WOOD_HI)
        c.line(x + lean + 1, 6, x + 1, 27, WOOD_LO)
        c.line(x + lean, 1, x + lean, 5, H("#dfe6ee"))
        c.line(x + lean + 1, 2, x + lean + 1, 5, IRON_HI)
        c.px(x + lean - 1, 4, IRON_HI)
        c.line(x + lean - 1, 7, x + lean + 2, 7, RED)
        c.px(x + lean - 1, 8, RED_LO)
    for y in (13, 24):
        c.rect(3, y, 29, y + 1, lambda X, Y: GOLD if Y == y else GOLD_LO)
    c.rect(2, 26, 30, 29, lambda X, Y: mix(WOOD_HI, WOOD_LO, (Y - 26) / 3))
    return c.outline().im


def horned_head():
    c = C()
    c.disc(15.5, 18, 9, 11, lambda nx, ny: mix(WOOD_HI, WOOD_LO, 0.5 + (nx + ny) * 0.4))
    c.disc(15.5, 17, 6, 8, lambda nx, ny: mix(H("#7a4a3a"), H("#3a1c18"), 0.5 + (nx + ny) * 0.45))
    c.disc(15.5, 23, 4, 4, lambda nx, ny: mix(H("#8d5a48"), H("#4a2620"), 0.5 + ny * 0.5))
    for s in (-1, 1):
        for i in range(11):
            t = i / 10
            c.disc(15.5 + s * (5 + 8 * math.sin(t * 2.0)), 13 - t * 11, 1.9 - t * 1.4, 1.6 - t * 1.1, mix(BONE_LO, BONE, t))
        c.px(15.5 + s * 3, 16, H("#ffcf40"))
        c.px(15.5 + s * 3.9, 16, INK)
        c.px(15.5 + s * 1.6, 24, INK)
        c.line(15.5 + s * 2, 26, 15.5 + s * 2, 28, BONE)
    return c.outline().im


def tusks():
    """A pair of tusks as tall as a hunter, set in a bronze foot"""
    c = C()
    for s in (-1, 1):
        for i in range(27):
            t = i / 26
            x = 15.5 + s * (5 + 7 * math.sin(t * 2.9))
            r = 2.3 - t * 1.6
            c.disc(x, 27 - t * 25, r, r, metal(BONE, H("#fffdf0"), BONE_LO))
        c.disc(15.5 + s * 11.6, 15, 2.4, 1.2, GOLD)
    c.rect(6, 26, 25, 30, lambda X, Y: mix(GOLD, GOLD_LO, (Y - 26) / 4))
    c.line(6, 26, 25, 26, GOLD_HI)
    c.rect(13, 28, 18, 29, BRONZE_LO)
    return c.outline().im


def worm_jaw():
    """The ring of a sandworm's mouth, teeth inwards, on the wall"""
    c = C()
    for i in range(28):
        a = i / 28 * 2 * math.pi
        c.disc(15.5 + math.cos(a) * 12, 15.5 + math.sin(a) * 12, 2.2, 2.2, mix(H("#b07a50"), H("#5a3520"), 0.5 + (math.cos(a) + math.sin(a)) * 0.35))
    for i in range(14):
        a = i / 14 * 2 * math.pi
        x, y = math.cos(a), math.sin(a)
        c.line(15.5 + x * 10, 15.5 + y * 10, 15.5 + x * 5, 15.5 + y * 5, BONE)
        c.px(15.5 + x * 10 - y, 15.5 + y * 10 + x, BONE_LO)
    return c.outline().im


# ================= the forge =================
def forge_fire(t):
    c = C()
    c.rect(2, 14, 29, 30, lambda X, Y: mix(H("#7a6a5c"), H("#3d332b"), (Y - 14) / 16 + (speck(X, Y, 4) == 0) * 0.15))
    for y in (18, 22, 26):
        c.line(2, y, 29, y, H("#3a2f28"))
        for x in range(4 + (y // 4 % 2) * 4, 29, 8):
            c.line(x, y - 3, x, y, H("#3a2f28"))
    c.rect(2, 12, 29, 14, lambda X, Y: mix(GOLD, GOLD_LO, (Y - 12) / 2))
    c.disc(15.5, 13, 12, 4, H("#1a0c08"))
    rnd = random.Random(3)
    for _ in range(80):
        x, y = 5 + rnd.random() * 21, 11 + rnd.random() * 4
        c.px(x, y, FIRE[int(rnd.random() * 3)] if (rnd.random() * 4 + t) % 4 < 2.5 else FIRE[3])
    for cx, h, w, s in ((10, 9, 3, 0), (16, 13, 4, 2), (22, 8, 3, 4)):
        flame(c, cx, 13, h, w, t * math.pi / 2, s)
    # The mouth of the bellows' pipe
    c.rect(13, 23, 18, 28, IRON_LO)
    c.rect(14, 24, 17, 27, FIRE[1] if t % 2 else FIRE[2])
    return c.outline().im


def anvil():
    c = C()
    c.rect(9, 21, 22, 29, lambda X, Y: mix(WOOD_HI, WOOD_LO, (X - 9) / 13))
    c.line(9, 24, 22, 24, GOLD_LO)
    c.rect(12, 16, 19, 20, lambda X, Y: mix(IRON, IRON_LO, (X - 12) / 7))
    c.rect(8, 11, 24, 15, lambda X, Y: IRON_HI if Y == 11 else mix(IRON, IRON_LO, (Y - 12) / 3))
    for i in range(6):
        c.line(7 - i, 11 + i // 2, 7 - i, 14 - i // 3, IRON_HI if i < 2 else IRON)
    c.line(14, 10, 21, 7, WOOD_HI)
    c.rect(11, 8, 14, 10, IRON_HI)
    return c.outline().im


def quench():
    c = C()
    c.rect(3, 15, 28, 28, lambda X, Y: mix(BRONZE, BRONZE_LO, (Y - 15) / 13))
    c.rect(3, 13, 28, 15, lambda X, Y: GOLD_HI if Y == 13 else GOLD)
    c.rect(5, 15, 26, 19, lambda X, Y: H("#5aa0b8") if speck(X, Y, 7) == 0 else H("#245a70"))
    c.line(20, 4, 14, 17, IRON_HI)
    c.line(21, 4, 15, 17, IRON)
    for x in (6, 15, 24):
        c.line(x, 20, x, 28, GOLD_LO)
    return c.outline().im


# ================= the cabins =================
def nest(hue):
    """A sleeping nest: a shallow bronze bowl padded with hides"""
    c = C()
    c.disc(15.5, 18, 14.5, 11, metal(BRONZE, GOLD, BRONZE_LO))
    c.disc(15.5, 16.5, 13, 9.3, lambda nx, ny: mix(hue, INK, 0.28 + ny * -0.22 + (speck(int(nx * 40), int(ny * 40), 5) == 0) * 0.12))
    c.disc(15.5, 18, 9, 5.5, lambda nx, ny: mix(hue, H("#fff0d0"), 0.12 - ny * 0.1))
    c.disc(15.5, 11, 6, 2.6, lambda nx, ny: mix(BONE, BONE_LO, 0.5 + ny * 0.5))
    for x in (4, 9, 22, 27):
        c.line(x, 24, x + 1, 27, GOLD_LO)
    return c.outline().im


def clutch():
    """Four eggs in warm sand, in a bronze dish"""
    c = C()
    c.disc(15.5, 20, 13, 9, metal(BRONZE, GOLD, BRONZE_LO))
    c.disc(15.5, 18, 11.4, 6.8, lambda nx, ny: H("#d8bd84") if speck(int(nx * 30), int(ny * 30), 3) else H("#b89658"))
    for x, y, hue in ((11, 15, "#8fbf8a"), (20, 15, "#cfd8b0"), (16, 19, "#7fae96"), (15, 12, "#b8cf98")):
        c.disc(x, y, 3.3, 4.2, metal(H(hue), H("#ffffff"), H("#4a6a50")))
        for i in range(3):
            c.px(x - 1 + i, y + (i * 5) % 3 - 1, H("#5a7a58"))
    return c.outline().im


def urns(t):
    """The ancestors' shelf: ashes in five urns, and a small light before each"""
    c = C()
    for y in (12, 27):
        c.rect(1, y, 30, y + 2, lambda X, Y: WOOD_HI if Y == y else WOOD_LO)
    for x, y, w, hue in ((6, 11, 3, "#3a7a5a"), (15, 11, 4, "#c8963c"), (24, 11, 3, "#8a3a30"), (9, 26, 4, "#40607a"), (21, 26, 4, "#6a4a7a")):
        k = H(hue)
        for i in range(9):
            r = w * (0.55 + 0.45 * math.sin(min(1, i / 6) * math.pi))
            bar(c, int(round(x - r)), int(round(x + r)), y - i, k, mix(k, H("#ffffff"), 0.5), mix(k, INK, 0.5))
        c.line(x - 2, y - 9, x + 2, y - 9, GOLD)
        c.line(x - w + 1, y - 4, x + w - 1, y - 4, GOLD_HI)
    for i, (x, y) in enumerate(((11, 11), (20, 11), (15, 26), (28, 26), (3, 26))):
        c.line(x, y - 1, x, y, BONE)
        c.px(x, y - 2, FIRE[3] if (i + t) % 3 else FIRE[2])
        c.px(x, y - 3, FIRE[2] if (i + t) % 2 else None)
    return c.outline().im


def drying_meat():
    c = C()
    for x in (3, 27):
        c.line(x, 4, x, 30, WOOD_HI)
        c.line(x + 1, 4, x + 1, 30, WOOD_LO)
    c.rect(1, 3, 30, 4, lambda X, Y: WOOD_HI if Y == 3 else WOOD)
    for x, l, hue in ((7, 15, "#8a3228"), (12, 19, "#a84a34"), (17, 13, "#6d241e"), (22, 18, "#94402e")):
        c.line(x, 5, x, 7, BONE_LO)
        for i in range(l):
            w = 2 if i > 2 else 1
            for d in range(-w, w + 1):
                c.px(x + d, 7 + i, mix(H(hue), H("#e8b0a0") if speck(x + d, i, 6) == 0 else INK, 0.15 + (d + 2) * 0.1))
    return c.outline().im


# ================= the observatory and the sick bay =================
def telescope():
    c = C()
    for x in (9, 16, 23):
        c.line(16, 17, x, 30, WOOD_HI)
        c.line(17, 17, x + 1, 30, WOOD_LO)
    for i in range(24):
        t = i / 23
        x, y = 5 + t * 21, 22 - t * 18
        r = 2.2 + (t > 0.35) * 0.8 + (t > 0.7) * 0.9
        c.disc(x, y, r, r, metal(GOLD, GOLD_HI, GOLD_LO) if int(i) not in (8, 9, 16, 17) else BRONZE_LO)
    c.disc(26, 4, 3, 3, H("#8fd0ff"))
    c.px(25, 3, H("#ffffff"))
    c.disc(16, 17, 2, 2, GOLD_HI)
    return c.outline().im


def star_globe(t):
    c = C()
    c.line(15, 24, 15, 29, GOLD)
    c.line(16, 24, 16, 29, GOLD_LO)
    c.rect(10, 29, 21, 30, GOLD_LO)
    c.disc(15.5, 14, 10.5, 10.5, metal(H("#1b2c5c"), H("#4a6ab0"), H("#0a1230")))
    for i in range(16):
        rnd = random.Random(i)
        a, b = rnd.random() * 6.283 + t * math.pi / 8, (rnd.random() - 0.5) * 2.4
        if math.cos(a) > 0:
            c.px(15.5 + math.sin(a) * math.cos(b) * 9.4, 14 + math.sin(b) * 9.4, H("#ffffff") if i % 3 else GOLD_HI)
    for i in range(40):
        a = i / 40 * 2 * math.pi
        c.px(15.5 + math.cos(a) * 11.5, 14 + math.sin(a) * 3.2, GOLD if math.sin(a) > 0 else GOLD_LO)
    return c.outline().im


def hide_wall():
    """A panel of painted hide laced to poles: the bone-mender's tent"""
    c = C()
    c.rect(1, 3, 30, 29, lambda X, Y: mix(H("#c9a878"), H("#8d6a44"), 0.25 + 0.25 * math.sin(X * 0.7) + (speck(X, Y, 9) == 0) * 0.2))
    for x in (1, 30):
        c.line(x, 1, x, 31, WOOD_LO)
    c.rect(0, 1, 31, 3, lambda X, Y: WOOD_HI if Y == 1 else WOOD)
    for x in range(3, 30, 4):
        c.line(x, 2, x + 1, 5, BONE)
    c.disc(15.5, 16, 6, 6, RED)
    c.disc(15.5, 16, 4.6, 4.6, H("#c0a070"))
    c.rect(14, 12, 17, 20, RED)
    c.rect(12, 14, 19, 17, RED)
    for x in range(3, 29, 3):
        c.line(x, 26, x + 1, 24, GREEN)
        c.line(x + 1, 24, x + 2, 26, GREEN)
    return c.outline().im


# ================= on the walls =================
def noon_dial():
    """Nine noons cut in a bronze plate, eight of them filled with gold when their worlds are taken"""
    c = C()
    c.disc(15.5, 15.5, 14, 14, metal(BRONZE, GOLD, BRONZE_LO))
    c.disc(15.5, 15.5, 12, 12, lambda nx, ny: mix(H("#3a2412"), H("#6b431c"), 0.4 - ny * 0.3))
    for i in range(9):
        a = -math.pi / 2 + i / 9 * 2 * math.pi
        c.disc(15.5 + math.cos(a) * 9, 15.5 + math.sin(a) * 9, 1.7, 1.7, GOLD_HI if i == 0 else GOLD_LO)
    c.disc(15.5, 15.5, 4, 4, metal(GOLD, GOLD_HI, GOLD_LO))
    c.line(15.5, 15.5, 20, 8, INK)
    return c.outline().im


def tapestry(side):
    """Two panels: the fleet going out from the sun on the left one, the eighth world on the right"""
    c = C()
    c.rect(1, 1, 30, 28, lambda X, Y: mix(RED, RED_LO, 0.2 + 0.25 * math.sin(X * 0.9) + (Y / 60)))
    for y in (3, 26):
        c.line(1, y, 30, y, GOLD)
    c.line(1 if side == 0 else 30, 1, 1 if side == 0 else 30, 28, GOLD)
    for x in range(2, 31, 3):
        c.line(x, 29, x, 30, GOLD)
    if side == 0:
        c.disc(8, 14, 5, 5, GOLD)
        for i in range(9):
            a = i / 9 * 6.283
            c.line(8 + math.cos(a) * 6, 14 + math.sin(a) * 6, 8 + math.cos(a) * 8, 14 + math.sin(a) * 8, GOLD_HI)
        for x, y in ((19, 9), (24, 14), (19, 19), (29, 11), (29, 18)):
            c.line(x, y, x + 2, y, GOLD_HI)
            c.px(x - 1, y - 1, GOLD)
            c.px(x - 1, y + 1, GOLD)
    else:
        c.disc(21, 15, 7, 7, metal(H("#3f8a5a"), H("#a0d8a0"), H("#1a4030")))
        c.line(21, 8, 21, 3, GOLD_HI)
        c.rect(22, 3, 26, 6, GREEN)
        c.px(24, 4, GOLD_HI)
        for x, y in ((3, 11), (6, 17), (3, 21)):
            c.line(x, y, x + 2, y, GOLD_HI)
            c.px(x - 1, y - 1, GOLD)
            c.px(x - 1, y + 1, GOLD)
    return c.im


def deck_bell():
    c = C()
    c.rect(8, 2, 23, 4, lambda X, Y: WOOD_HI if Y == 2 else WOOD_LO)
    c.line(15, 5, 15, 7, IRON_HI)
    for y in range(8, 23):
        w = 4 + (y - 8) * 0.22 + (3 if y > 20 else 0)
        bar(c, int(15.5 - w), int(15.5 + w), y, GOLD, GOLD_HI, GOLD_LO)
    c.line(9, 18, 22, 18, BRONZE_LO)
    c.disc(15.5, 25, 1.8, 1.8, IRON)
    c.line(16, 26, 17, 31, RED)
    return c.outline().im


# ================= dress =================
def belt(y, lo=20, hi=20):
    return lo <= y <= hi


def arms(x, d):
    return d in (0, 1) and (x <= 10 or x >= 21)


def fwd(x, d):
    return x if d == 2 else 31 - x


def on_chest(d, x, y, cx=15.5, cy=14.5, r=2.6):
    return d == 0 and math.hypot(x - cx, y - cy) < r


def crew(x, y, d):
    """What all of them have in common: green over bare arms, a gold hem, leather to the knee"""
    if arms(x, d) or y >= 27:
        return None
    if belt(y):
        return H("#a87a10")
    if y > 20:
        return GREEN if d in (0, 1) and 14 <= x <= 17 and y <= 25 else H("#4a3420")
    return GOLD if y <= 11 else GREEN


def captain(x, y, d):
    if y >= 28:
        return None
    if belt(y, 19, 20):
        return GOLD_HI if d == 0 and x in (15, 16) else GOLD_LO
    if y <= 11 or (arms(x, d) and y in (17, 18)) or y in (26, 27):
        return GOLD
    if on_chest(d, x, y):
        return GOLD_HI
    if d in (0, 1) and x in (12, 19):
        return GOLD
    return H("#7a1f2a")


def claw(x, y, d):
    if arms(x, d) and y >= 15 or y >= 27:
        return None
    if belt(y):
        return GOLD
    if d in (0, 1) and abs((x if d == 0 else 31 - x) - (y - 11) * 0.8 - 11) < 1.3 and y < 20:
        return GOLD_HI
    return H("#5c1f3a") if y < 20 else H("#33202a")


def wind(x, y, d):
    if y >= 27:
        return None
    if arms(x, d):
        return H("#e8d8a8") if y % 3 else GOLD
    if belt(y):
        return GOLD
    return H("#3f86a8") if (y + (x if d in (0, 1) else 0) // 3) % 5 else H("#bfe6f0")


def thunder(x, y, d):
    if arms(x, d) and y >= 14 or y >= 28:
        return None
    if belt(y):
        return GOLD
    if d == 0 and (x, y) in ((17, 12), (16, 13), (15, 14), (16, 14), (17, 14), (16, 15), (15, 16), (14, 17)):
        return FIRE[3]
    return H("#3a3a44") if y < 20 else H("#24242c")


def forge(x, y, d):
    if arms(x, d) or y >= 28:
        return None
    if belt(y):
        return BRONZE
    return H("#6b4326") if speck(x, y, 6) else H("#3c2413")


def mender(x, y, d):
    if arms(x, d) and y >= 16 or y >= 28:
        return None
    if belt(y):
        return RED
    if d == 0 and (x in (15, 16) and 12 <= y <= 17 or 13 <= x <= 18 and y in (14, 15)):
        return RED
    return BONE if speck(x, y, 7) else H("#cbbd98")


def star(x, y, d):
    if y >= 28:
        return None
    if belt(y) or y <= 11:
        return H("#c8cfe8")
    if speck(x, y, 11) == 0:
        return GOLD_HI
    return H("#1f2a5c")


def talon(x, y, d):
    if arms(x, d):
        return None
    if y > 20:
        return RED if (x + y // 9) % 2 else RED_LO
    return H("#3a2a20")


def hoard(x, y, d):
    if y >= 28 or arms(x, d) and y >= 17:
        return None
    if belt(y):
        return H("#3a2212")
    if d == 0 and y in (13, 15, 17) and x in (13, 18):
        return GOLD_HI
    return H("#8a6a1e") if y < 20 else H("#4a3420")


UNIFORMS = [("crew", crew), ("captain", captain), ("claw", claw), ("wind", wind), ("thunder", thunder), ("forge", forge), ("mender", mender), ("star", star), ("hoard", hoard)]


def cuirass(x, y, d):
    """Talons' breastplate: beaten bronze scales, a sun on the front"""
    if on_chest(d, x, y, 15.5, 15, 2.2):
        return GOLD_HI
    if y <= 11:
        return RED
    return GOLD if (x + (y % 2)) % 3 else BRONZE_LO


def mantle(x, y, d):
    edge = sheet_edge(("mob/neck", "capcloak"), x, y, d)
    if edge:
        return GOLD_HI
    if d == 1 and math.hypot(x - 15.5, y - 17) < 4.2:
        return GOLD
    return H("#7a1f2a") if y > 12 else H("#4a2a18") if speck(x, y, 3) else H("#8a6038")


def starcloak(x, y, d):
    if speck(x, y, 13) == 0:
        return H("#ffffff")
    if d in (0, 1) and x in (15, 16):
        return H("#c8cfe8")
    return H("#26356e") if y < 24 else H("#1a2450")


def leather(x, y, d):
    return H("#8f8478") if speck(x, y, 5) else H("#5a5148")


_frames = {}


def sheet_edge(which, x, y, d):
    im = _frames.setdefault((which, d), sheet_frame(which[0], which[1], d)[0])
    return any(not (0 <= x + a < 32 and 0 <= y + b < 32 and im.getpixel((x + a, y + b))[3]) for a, b in ((1, 0), (-1, 0), (0, 1), (0, -1)))


def sun_crest(d):
    """A circlet with a sun standing up from it, on a lizard's brow"""
    c = C()
    if d in (0, 1):
        c.line(11, 6, 20, 6, GOLD)
        c.line(11, 7, 20, 7, GOLD_LO)
        for dx, h in ((-4, 1), (-2, 3), (0, 4), (1, 4), (3, 3), (5, 1)):
            c.line(15 + dx, 5, 15 + dx + (dx > 1) - (dx < -1), 5 - h, GOLD_HI if d == 0 else GOLD)
        if d == 0:
            c.rect(15, 5, 16, 6, H("#e04030"))
    else:
        s = 1 if d == 2 else -1
        c.line(15.5 - 4 * s, 6, 15.5 + 5 * s, 6, GOLD)
        for i, h in ((4, 2), (2, 3), (0, 4), (-2, 2)):
            c.line(15.5 + i * s, 5, 15.5 + i * s, 5 - h, GOLD_HI if i > 0 else GOLD)
    return c.im


def recolour(kind, state, d, painter):
    return cut_cloth(sheet_frame(kind, state, d)[0], painter, d)


def helm(x, y, d):
    return GOLD if y > 5 else RED if d in (0, 1) and 14 <= x <= 17 else GOLD


def clothes():
    worn, folded = [], []
    for state, painter in UNIFORMS:
        worn.append((state, 4, [recolour("mob/uniform", "white", d, painter) for d in range(4)], None, 0))
        folded.append((state, 1, [cut_cloth(sheet_frame("obj/clothing/uniforms", "white", 0)[0], painter, 0, 2)], None, 0))
    worn.append(("talon", 4, [recolour("mob/uniform", "roman", d, talon) for d in range(4)], None, 0))
    folded.append(("talon", 1, [cut_cloth(sheet_frame("obj/clothing/uniforms", "roman", 0)[0], talon, 0, 2)], None, 0))
    for state, kind, cut, item, painter in (("cuirass", "suit", "armor", ("obj/clothing/suits", "armor"), cuirass), ("apron", "suit", "apron", ("obj/clothing/suits", "apron"), leather), ("starcloak", "suit", "whiterobe", ("obj/clothing/suits", "whiterobe"), starcloak)):
        worn.append((state, 4, [recolour("mob/" + kind, cut, d, painter) for d in range(4)], None, 0))
        folded.append((state, 1, [cut_cloth(sheet_frame(*item, 0)[0], painter, 0)], None, 0))
    worn.append(("mantle", 4, [recolour("mob/neck", "capcloak", d, mantle) for d in range(4)], None, 0))
    folded.append(("mantle", 1, [recolour("mob/neck", "capcloak", 1, mantle)], None, 0))
    worn.append(("talon_helm", 4, [recolour("mob/head", "roman", d, helm) for d in range(4)], None, 0))
    folded.append(("talon_helm", 1, [cut_cloth(sheet_frame("obj/clothing/hats", "roman", 0)[0], lambda x, y, d: GOLD if y > 14 else RED, 0)], None, 0))
    worn.append(("sun_crest", 4, [sun_crest(d) for d in range(4)], None, 0))
    big = sun_crest(0).crop((8, 0, 24, 9)).resize((32, 18), 0)
    lying = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    lying.alpha_composite(big, (0, 8))
    folded.append(("sun_crest", 1, [lying], None, 0))
    return worn, folded


if __name__ == "__main__":
    one = lambda name, im: (name, 1, [im], None, 0)
    write("fr_lizard", 32, [
        *[one(f"sun_{i}", im) for i, im in enumerate(sun_floor())],
        one("pillar", pillar()), one("gong", gong()), one("spear_stand", spear_stand()), one("horned_head", horned_head()), one("tusks", tusks()), one("worm_jaw", worm_jaw()),
        ("forge_fire", 1, [forge_fire(t) for t in range(4)], 2, 0),
        one("anvil", anvil()), one("quench", quench()),
        one("nest_hide", nest(H("#8a5a3a"))), one("nest_green", nest(H("#3a7048"))), one("nest_red", nest(H("#8a2f2f"))),
        one("clutch", clutch()),
        ("urns", 1, [urns(t) for t in range(4)], 4, 0),
        one("drying_meat", drying_meat()), one("telescope", telescope()),
        ("star_globe", 1, [star_globe(t) for t in range(8)], 5, 0),
        one("hide_wall", hide_wall()), one("noon_dial", noon_dial()), one("tapestry_0", tapestry(0)), one("tapestry_1", tapestry(1)), one("deck_bell", deck_bell()),
    ])
    write("fr_lizard_big", 96, [("hearth", 1, [hearth(t) for t in range(6)], 1.5, 0)])
    w, f = clothes()
    write("fr_lizard_worn", 32, w)
    write("fr_lizard_wear", 32, f)
