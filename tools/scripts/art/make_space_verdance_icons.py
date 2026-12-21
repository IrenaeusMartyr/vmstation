#!/usr/bin/env python3
"""Draws the sprites of Verdance (docs/2026-12-20-space.md) into client/public/assets/icons/vm/space/verdance.png.

Everything here is drawn by this script, pixel by pixel: the ground the colony walks on (cobbles, footpaths, ploughed
furrows, the mown stripes of the landing field, the forest floor, meadow, gravel and the river's shallows), the chalk
on the landing field, and what stands about a farming village: rail fences and their gates, lamp posts, the well, a
scarecrow, hay, a fingerpost, grave markers, a rowing boat, the wind sock and the field's beacons, the mill's wheel,
hedges, a trough, a hand cart, a wood pile, a bench, lily pads, stepping stones, mushrooms, a basket of apples,
the sundial on the green and the tavern's painted board.

Run it from anywhere: python3 tools/scripts/art/make_space_verdance_icons.py
"""
import json
import math
import os
import random

from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..")
OUT = os.path.join(ROOT, "client", "public", "assets", "icons", "vm", "space")
S = 32


def H(s, a=255):
    s = s.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), a)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3)) + (255,)


def shade(c, k):
    return tuple(max(0, min(255, int(c[i] * k))) for i in range(3)) + (c[3] if len(c) > 3 else 255,)


def blank():
    return Image.new("RGBA", (S, S), (0, 0, 0, 0))


def rng(seed):
    return random.Random(seed)


def speckle(base, seed, spread=0.09, patches=()):
    """A tile of one colour with grain in it; patches are (colour, how many, size)"""
    r = rng(seed)
    im = Image.new("RGBA", (S, S), base)
    px = im.load()
    for y in range(S):
        for x in range(S):
            px[x, y] = shade(base, 1 + (r.random() - 0.5) * 2 * spread)
    for colour, n, size in patches:
        for _ in range(n):
            x, y = r.randrange(S), r.randrange(S)
            for dx in range(size):
                for dy in range(size if size < 3 else 1):
                    px[(x + dx) % S, (y + dy) % S] = shade(colour, 1 + (r.random() - 0.5) * 0.15)
    return im


# ================= the ground =================
def cobble(seed):
    r = rng(seed)
    im = Image.new("RGBA", (S, S), H("5b5a55"))
    d = ImageDraw.Draw(im)
    stones = [H("9a968c"), H("8c887f"), H("a39f94"), H("7f7b73"), H("938b7d")]
    y = 0
    row = 0
    while y < S:
        h = 5 if row % 2 else 6
        x = -r.randrange(4) - (3 if row % 2 else 0)
        while x < S:
            w = r.choice([5, 6, 6, 7, 8])
            c = shade(r.choice(stones), 0.94 + r.random() * 0.12)
            for wrap in (0, S):
                d.rounded_rectangle([x + wrap * 0 , y, x + w - 2, y + h - 2], radius=2, fill=c)
                d.line([x + 1, y, x + w - 3, y], fill=shade(c, 1.12))
                d.line([x + 1, y + h - 2, x + w - 3, y + h - 2], fill=shade(c, 0.85))
            x += w
        y += h
        row += 1
    px = im.load()
    for _ in range(26):
        x, y = r.randrange(S), r.randrange(S)
        px[x, y] = shade(px[x, y], 0.9)
    for _ in range(5):
        x, y = r.randrange(S), r.randrange(S)
        px[x, y] = H("5d7a3d")
    return im


def footpath(seed):
    return speckle(H("a48a5e"), seed, 0.07, [(H("8f764e"), 12, 2), (H("b89e72"), 10, 2), (H("7c7468"), 5, 1), (H("c7b48f"), 4, 1)])


def furrows(seed):
    r = rng(seed)
    im = Image.new("RGBA", (S, S), H("4a3524"))
    px = im.load()
    for y in range(S):
        band = y % 8
        k = [0.78, 0.9, 1.05, 1.18, 1.22, 1.1, 0.95, 0.82][band]
        for x in range(S):
            px[x, y] = shade(H("553c28"), k * (1 + (r.random() - 0.5) * 0.16))
    for _ in range(9):
        x, y = r.randrange(S), r.randrange(S)
        px[x, y] = H("7a6046")
    return im


def mown(light):
    base = H("6fae4f") if light else H("5f9c45")
    im = speckle(base, 31 if light else 32, 0.05, [(shade(base, 1.1), 16, 1), (shade(base, 0.9), 14, 1)])
    px = im.load()
    for y in range(0, S, 4):
        for x in range(S):
            px[x, y] = shade(px[x, y], 0.96)
    return im


def forest_floor(seed):
    return speckle(H("3f5f34"), seed, 0.1, [(H("34502b"), 22, 2), (H("4f6b3a"), 14, 2), (H("6b5a35"), 9, 1), (H("7d6a3e"), 5, 1), (H("2e4426"), 10, 1)])


def meadow(seed):
    return speckle(H("7fb85a"), seed, 0.07, [(H("8fc866"), 18, 1), (H("6fa64f"), 16, 2), (H("f3e27a"), 4, 1), (H("f4f1e6"), 4, 1), (H("d98ac0"), 2, 1)])


def gravel(seed):
    return speckle(H("b3aa97"), seed, 0.08, [(H("9c9483"), 20, 2), (H("c8c0ae"), 16, 1), (H("857d6f"), 10, 1), (H("d9d2c2"), 6, 1)])


def shallows(t):
    r = rng(77)
    im = Image.new("RGBA", (S, S), H("4f8a86"))
    px = im.load()
    for y in range(S):
        for x in range(S):
            w = math.sin((x + t * 4) / 5.0 + y / 9.0) * 0.5 + math.sin((y - t * 3) / 4.0) * 0.5
            px[x, y] = mix(H("4a857f"), H("6aa79c"), 0.5 + w * 0.3 + (r.random() - 0.5) * 0.1)
    for _ in range(12):
        x, y = r.randrange(S - 2), r.randrange(S - 1)
        c = r.choice([H("a59f8c"), H("8f8b7e"), H("b7b09c")])
        for dx in range(2):
            px[x + dx, y] = mix(c, px[x + dx, y], 0.45)
    for i in range(3):
        x = (5 + i * 11 + t * 3) % (S - 4)
        y = 6 + i * 9
        for dx in range(4):
            px[x + dx, y] = H("a9d3c8")
    return im


# ================= chalk on the landing field =================
def chalk_line():
    """Along the south edge: the sheet turns it for the other three"""
    im = blank()
    d = ImageDraw.Draw(im)
    r = rng(5)
    for x in range(S):
        for y in (28, 29, 30):
            if r.random() > 0.12:
                d.point((x, y), fill=(245, 245, 235, 215 if y != 29 else 240))
    return im


def chalk_corner():
    """South and west edges"""
    im = chalk_line()
    d = ImageDraw.Draw(im)
    r = rng(6)
    for y in range(S):
        for x in (1, 2, 3):
            if r.random() > 0.12:
                d.point((x, y), fill=(245, 245, 235, 215 if x != 2 else 240))
    return im


def chalk_cross():
    im = blank()
    d = ImageDraw.Draw(im)
    d.line([6, 6, 25, 25], fill=(245, 245, 235, 230), width=3)
    d.line([25, 6, 6, 25], fill=(245, 245, 235, 230), width=3)
    return im


def turned(im):
    """South, north, east, west from the south one"""
    return [im, im.rotate(180), im.rotate(90), im.rotate(270)]


# ================= what stands about =================
WOOD = H("8a5a34")
WOOD_D = H("5e3b20")
WOOD_L = H("b07c4b")


def post(d, x, y0, y1, c=WOOD):
    d.rectangle([x, y0, x + 2, y1], fill=c)
    d.line([x, y0, x, y1], fill=shade(c, 1.2))
    d.line([x + 2, y0, x + 2, y1], fill=shade(c, 0.75))
    d.line([x, y0, x + 2, y0], fill=shade(c, 1.3))


def rail(kind):
    im = blank()
    d = ImageDraw.Draw(im)
    if kind == "post":
        post(d, 15, 10, 26)
        return im
    n, s, e, w = ("n" in kind), ("s" in kind), ("e" in kind), ("w" in kind)
    if e or w:
        x0, x1 = (0 if w else 15), (31 if e else 17)
        for y in (15, 21):
            d.rectangle([x0, y, x1, y + 1], fill=WOOD_L)
            d.line([x0, y + 2, x1, y + 2], fill=WOOD_D)
    if n or s:
        y0, y1 = (0 if n else 14), (31 if s else 18)
        d.rectangle([14, y0, 15, y1], fill=WOOD_L)
        d.line([16, y0, 16, y1], fill=WOOD_D)
        d.rectangle([18, y0, 18, y1], fill=WOOD)
    if e or w:
        for x in ([2, 29] if (e and w and not (n or s)) else []):
            post(d, x - 1, 11, 26)
    post(d, 15, 10, 26)
    return im


def gate(open_, vertical):
    im = blank()
    d = ImageDraw.Draw(im)
    if not vertical:
        post(d, 0, 9, 27)
        post(d, 29, 9, 27)
        if open_:
            # swung back against the left post
            d.polygon([(3, 12), (9, 5), (10, 6), (4, 14)], fill=WOOD_L)
            d.polygon([(3, 22), (9, 15), (10, 16), (4, 24)], fill=WOOD_L)
            d.line([9, 5, 9, 16], fill=WOOD_D, width=2)
        else:
            for y in (13, 18, 23):
                d.rectangle([3, y, 28, y + 1], fill=WOOD_L)
                d.line([3, y + 2, 28, y + 2], fill=WOOD_D)
            d.line([4, 24, 27, 13], fill=WOOD, width=2)
            d.rectangle([15, 16, 17, 18], fill=H("3b3b3b"))
    else:
        post(d, 15, 0, 5)
        post(d, 15, 26, 31)
        if open_:
            d.polygon([(17, 5), (27, 9), (27, 11), (17, 8)], fill=WOOD_L)
            d.line([17, 9, 27, 12], fill=WOOD_D)
        else:
            d.rectangle([14, 5, 15, 26], fill=WOOD_L)
            d.line([16, 5, 16, 26], fill=WOOD_D)
            d.rectangle([18, 5, 18, 26], fill=WOOD)
            d.rectangle([14, 14, 18, 16], fill=H("3b3b3b"))
    return im


def lamp(t):
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([11, 26, 21, 30], fill=(0, 0, 0, 60))
    d.rectangle([15, 10, 16, 28], fill=H("3a3a3a"))
    d.line([15, 10, 15, 28], fill=H("5a5a5a"))
    d.rectangle([13, 27, 18, 28], fill=H("2d2d2d"))
    glow = [(255, 214, 120, 70), (255, 224, 150, 95)][t]
    d.ellipse([8, 0, 23, 13], fill=glow)
    d.rectangle([12, 3, 19, 10], fill=H("2d2d2d"))
    d.rectangle([13, 4, 18, 9], fill=[H("ffd66e"), H("ffe59a")][t])
    d.rectangle([15, 5, 16, 8], fill=H("fff6cf"))
    d.polygon([(11, 3), (15, 0), (16, 0), (20, 3)], fill=H("3a3a3a"))
    return im


def well():
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([4, 25, 27, 31], fill=(0, 0, 0, 55))
    d.ellipse([4, 14, 27, 29], fill=H("8d8a82"))
    d.ellipse([4, 12, 27, 26], fill=H("a8a59c"))
    d.ellipse([8, 15, 23, 23], fill=H("23404a"))
    d.arc([8, 15, 23, 23], 200, 340, fill=H("6fb7c4"))
    for x in (7, 14, 21):
        d.line([x, 25, x, 28], fill=H("6f6c65"))
    post(d, 5, 2, 18)
    post(d, 24, 2, 18)
    d.polygon([(2, 5), (15, 0), (16, 0), (29, 5), (29, 7), (2, 7)], fill=H("7a3f2a"))
    d.line([2, 7, 29, 7], fill=H("532818"))
    d.line([7, 9, 24, 9], fill=WOOD_D)
    d.line([16, 9, 16, 15], fill=H("c9b98a"))
    d.rectangle([14, 15, 18, 18], fill=WOOD)
    return im


def scarecrow():
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([10, 27, 22, 31], fill=(0, 0, 0, 55))
    post(d, 15, 8, 29, WOOD_D)
    d.rectangle([4, 11, 27, 12], fill=WOOD_D)
    d.rectangle([10, 10, 21, 22], fill=H("7b4b2e"))
    d.rectangle([4, 10, 9, 13], fill=H("7b4b2e"))
    d.rectangle([22, 10, 27, 13], fill=H("7b4b2e"))
    d.line([13, 13, 13, 21], fill=H("5c3620"))
    d.rectangle([11, 22, 20, 24], fill=H("d9bf5a"))
    for x in (2, 3, 28, 29):
        d.point((x, 11), fill=H("e6cf6e"))
        d.point((x, 13), fill=H("e6cf6e"))
    d.ellipse([12, 2, 19, 10], fill=H("d8c79a"))
    d.point((14, 5), fill=H("222222"))
    d.point((17, 5), fill=H("222222"))
    d.line([14, 8, 17, 8], fill=H("7a2f2f"))
    d.polygon([(9, 3), (22, 3), (19, 0), (12, 0)], fill=H("5a4a2a"))
    d.line([8, 3, 23, 3], fill=H("3f3319"))
    return im


def hay():
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([3, 25, 28, 31], fill=(0, 0, 0, 55))
    d.rounded_rectangle([3, 9, 28, 28], radius=4, fill=H("d6b64c"))
    d.rounded_rectangle([3, 9, 28, 14], radius=4, fill=H("e7cc66"))
    r = rng(9)
    for _ in range(40):
        x, y = r.randrange(4, 28), r.randrange(10, 28)
        d.line([x, y, x + r.choice([1, 2, 3]), y], fill=r.choice([H("b8963a"), H("f0da82"), H("c9a744")]))
    for x in (10, 21):
        d.line([x, 9, x, 28], fill=H("7a5a2a"))
    return im


def fingerpost():
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([11, 27, 21, 31], fill=(0, 0, 0, 55))
    post(d, 15, 6, 29)
    d.polygon([(17, 7), (28, 7), (31, 9), (28, 12), (17, 12)], fill=H("d9c79c"))
    d.line([18, 12, 28, 12], fill=H("9a8a63"))
    d.line([19, 9, 27, 9], fill=H("4a3a22"))
    d.polygon([(15, 14), (4, 14), (1, 16), (4, 19), (15, 19)], fill=H("cdbb90"))
    d.line([4, 19, 14, 19], fill=H("9a8a63"))
    d.line([5, 16, 13, 16], fill=H("4a3a22"))
    return im


def headstone():
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([7, 26, 25, 31], fill=(0, 0, 0, 55))
    d.rounded_rectangle([9, 8, 22, 29], radius=5, fill=H("9b9b98"))
    d.rectangle([9, 18, 22, 29], fill=H("9b9b98"))
    d.line([9, 13, 9, 29], fill=H("b9b9b5"))
    d.line([22, 13, 22, 29], fill=H("72726f"))
    for y in (15, 18, 21):
        d.line([12, y, 19, y], fill=H("6a6a67"))
    d.point((11, 26), fill=H("5d7a3d"))
    d.point((12, 27), fill=H("5d7a3d"))
    d.rectangle([7, 28, 24, 29], fill=H("5f9c45"))
    return im


def cross():
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([10, 27, 22, 31], fill=(0, 0, 0, 55))
    post(d, 15, 6, 29)
    d.rectangle([9, 12, 23, 14], fill=WOOD)
    d.line([9, 12, 23, 12], fill=WOOD_L)
    d.line([9, 14, 23, 14], fill=WOOD_D)
    d.ellipse([12, 26, 15, 29], fill=H("f3e27a"))
    d.ellipse([18, 27, 20, 29], fill=H("d98ac0"))
    return im


def boat():
    im = blank()
    d = ImageDraw.Draw(im)
    d.polygon([(2, 16), (8, 10), (24, 10), (30, 16), (24, 23), (8, 23)], fill=WOOD_D)
    d.polygon([(5, 16), (9, 12), (23, 12), (27, 16), (23, 21), (9, 21)], fill=WOOD_L)
    d.rectangle([13, 12, 14, 21], fill=WOOD)
    d.rectangle([19, 12, 20, 21], fill=WOOD)
    d.line([6, 16, 26, 16], fill=shade(WOOD_L, 0.85))
    d.line([10, 6, 22, 26], fill=H("c9b98a"))
    d.ellipse([21, 24, 24, 28], fill=H("c9b98a"))
    return im


def windsock(t):
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([3, 27, 11, 31], fill=(0, 0, 0, 55))
    d.rectangle([6, 3, 7, 29], fill=H("8d8d8d"))
    d.line([6, 3, 6, 29], fill=H("c2c2c2"))
    sag = [0, 2, 1][t]
    stripes = [H("f0762b"), H("f4f1e6"), H("f0762b"), H("f4f1e6"), H("f0762b")]
    for i, c in enumerate(stripes):
        x0 = 8 + i * 4
        top = 4 + (i * sag) // 2
        bot = 12 + (i * sag) // 2 - i
        d.polygon([(x0, top), (x0 + 4, top + (sag // 2 if i else 0)), (x0 + 4, bot), (x0, bot + 1)], fill=c)
    return im


def beacon(t):
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([9, 26, 22, 31], fill=(0, 0, 0, 55))
    d.rectangle([11, 22, 20, 28], fill=H("5a5a5a"))
    d.rectangle([11, 22, 20, 23], fill=H("f2c230"))
    d.rectangle([13, 14, 18, 22], fill=H("3a3a3a"))
    if t:
        d.ellipse([7, 4, 24, 20], fill=(120, 255, 150, 70))
    d.ellipse([12, 8, 19, 16], fill=H("7dff9a") if t else H("2f6a3d"))
    d.point((14, 10), fill=H("eafff0") if t else H("4f9a62"))
    return im


def waterwheel(t):
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([2, 2, 29, 29], outline=WOOD_D, width=3)
    d.ellipse([5, 5, 26, 26], outline=WOOD_L, width=1)
    for i in range(8):
        a = (i / 8 + t / 24) * math.tau
        x, y = 15.5 + math.cos(a) * 13, 15.5 + math.sin(a) * 13
        d.line([15.5, 15.5, x, y], fill=WOOD, width=2)
        d.rectangle([x - 2, y - 2, x + 2, y + 2], fill=WOOD_L)
    d.ellipse([12, 12, 19, 19], fill=H("3b3b3b"))
    d.ellipse([14, 14, 17, 17], fill=H("8d8d8d"))
    for i in range(4):
        x = (3 + i * 8 + t * 2) % 28
        d.line([x, 30, x + 3, 30], fill=H("d8f1f2"))
    return im


def hedge():
    r = rng(12)
    im = blank()
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 6, 31, 31], radius=6, fill=H("2f5a2b"))
    d.rounded_rectangle([0, 3, 31, 24], radius=7, fill=H("3f7436"))
    px = im.load()
    for _ in range(150):
        x, y = r.randrange(S), r.randrange(4, 30)
        if px[x, y][3]:
            px[x, y] = r.choice([H("4f8a41"), H("356630"), H("5c9a4b"), H("2a4f27")])
    for _ in range(5):
        x, y = r.randrange(3, 28), r.randrange(6, 20)
        px[x, y] = H("f4f1e6")
    return im


def trough():
    im = blank()
    d = ImageDraw.Draw(im)
    d.rectangle([3, 14, 28, 25], fill=WOOD_D)
    d.rectangle([4, 13, 27, 22], fill=WOOD)
    d.rectangle([6, 14, 25, 20], fill=H("4f9fb3"))
    d.line([8, 16, 14, 16], fill=H("a8dbe2"))
    d.line([17, 18, 23, 18], fill=H("a8dbe2"))
    post(d, 4, 23, 28, WOOD_D)
    post(d, 25, 23, 28, WOOD_D)
    return im


def cart():
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([4, 26, 27, 31], fill=(0, 0, 0, 55))
    d.polygon([(5, 11), (26, 11), (24, 22), (7, 22)], fill=WOOD)
    d.polygon([(5, 11), (26, 11), (25, 14), (6, 14)], fill=WOOD_L)
    for x in (10, 15, 20):
        d.line([x, 14, x, 22], fill=WOOD_D)
    d.ellipse([7, 6, 23, 13], fill=H("c9a744"))
    d.ellipse([9, 5, 14, 10], fill=H("e7cc66"))
    d.ellipse([10, 20, 20, 30], fill=H("3b3b3b"))
    d.ellipse([12, 22, 18, 28], fill=WOOD_L)
    d.point((15, 25), fill=H("3b3b3b"))
    d.line([26, 13, 31, 9], fill=WOOD_D, width=2)
    return im


def woodpile():
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([2, 26, 29, 31], fill=(0, 0, 0, 55))
    rows = [(4, 22, 4), (7, 16, 3), (10, 10, 2)]
    for x0, y, n in rows:
        for i in range(n):
            x = x0 + i * 6
            d.ellipse([x, y, x + 6, y + 6], fill=WOOD_D)
            d.ellipse([x + 1, y + 1, x + 5, y + 5], fill=H("c99b63"))
            d.point((x + 3, y + 3), fill=WOOD)
    post(d, 1, 12, 29, WOOD_D)
    post(d, 28, 12, 29, WOOD_D)
    return im


def bench():
    im = blank()
    d = ImageDraw.Draw(im)
    d.rectangle([3, 10, 28, 12], fill=WOOD_L)
    d.rectangle([3, 13, 28, 14], fill=WOOD_D)
    d.rectangle([3, 17, 28, 21], fill=WOOD)
    d.line([3, 17, 28, 17], fill=WOOD_L)
    d.line([3, 22, 28, 22], fill=WOOD_D)
    for x in (4, 26):
        d.rectangle([x, 10, x + 1, 27], fill=WOOD_D)
    return im


def lilies():
    im = blank()
    d = ImageDraw.Draw(im)
    for x, y, r_ in ((5, 7, 5), (19, 4, 4), (14, 19, 6), (25, 22, 3)):
        d.pieslice([x - r_, y - r_ + 3, x + r_, y + r_ + 3], 20, 340, fill=H("3f8a45"))
        d.arc([x - r_, y - r_ + 3, x + r_, y + r_ + 3], 180, 300, fill=H("67b36a"))
    d.ellipse([12, 17, 16, 21], fill=H("f6d6e6"))
    d.point((14, 19), fill=H("f3e27a"))
    return im


def stepping_stones():
    im = blank()
    d = ImageDraw.Draw(im)
    for x, y, w, h in ((3, 5, 10, 7), (17, 9, 11, 8), (6, 19, 12, 8), (21, 22, 8, 6)):
        d.ellipse([x, y + 1, x + w, y + h + 1], fill=H("5f6f72"))
        d.ellipse([x, y, x + w, y + h], fill=H("a8a59c"))
        d.arc([x, y, x + w, y + h], 180, 300, fill=H("c8c5bc"))
    return im


def mushrooms():
    im = blank()
    d = ImageDraw.Draw(im)
    for x, y in ((6, 20), (15, 12), (24, 21), (11, 27), (21, 8)):
        d.rectangle([x, y, x + 1, y + 3], fill=H("efe6d2"))
        d.pieslice([x - 3, y - 4, x + 4, y + 3], 180, 360, fill=H("c0392b"))
        d.point((x - 1, y - 2), fill=H("fbeee0"))
        d.point((x + 2, y - 3), fill=H("fbeee0"))
    return im


def basket():
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([6, 24, 26, 30], fill=(0, 0, 0, 55))
    d.polygon([(6, 16), (26, 16), (23, 28), (9, 28)], fill=H("b98b4e"))
    for y in (19, 22, 25):
        d.line([7, y, 25, y], fill=H("8a6534"))
    for x in (11, 16, 21):
        d.line([x, 16, x, 28], fill=H("8a6534"))
    for x, y, c in ((9, 11, "c0392b"), (15, 9, "d94b3a"), (20, 11, "b8d24a"), (12, 13, "d94b3a"), (18, 14, "c0392b")):
        d.ellipse([x, y, x + 5, y + 5], fill=H(c))
        d.point((x + 1, y + 1), fill=H("ffffff", 180))
    return im


def sundial():
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([7, 25, 25, 31], fill=(0, 0, 0, 55))
    d.rectangle([13, 16, 18, 28], fill=H("9b9b98"))
    d.line([13, 16, 13, 28], fill=H("b9b9b5"))
    d.rectangle([10, 27, 21, 29], fill=H("8a8a87"))
    d.ellipse([6, 8, 25, 19], fill=H("8a8a87"))
    d.ellipse([6, 6, 25, 17], fill=H("b9b9b5"))
    d.polygon([(15, 11), (16, 4), (20, 12)], fill=H("b98b2e"))
    d.line([15, 11, 9, 13], fill=H("555555"))
    return im


def tavern_board():
    """The Last Furrow's board, for a wall: a plough under a setting sun, on oak hung from an iron bracket"""
    im = blank()
    d = ImageDraw.Draw(im)
    iron = H("3a3a3e")
    d.line([6, 4, 26, 4], fill=iron)
    d.line([9, 4, 9, 7], fill=iron)
    d.line([22, 4, 22, 7], fill=iron)
    d.rectangle([5, 7, 26, 25], fill=H("5a3a1f"))
    d.rectangle([6, 8, 25, 24], fill=H("c9b07a"))
    # Evening over the field: a band of sky, the sun half down, the furrows under it
    d.rectangle([6, 8, 25, 15], fill=H("e7a24a"))
    d.rectangle([6, 8, 25, 10], fill=H("d9793a"))
    d.pieslice([11, 10, 20, 19], 180, 360, fill=H("f6dc6a"))
    d.rectangle([6, 15, 25, 24], fill=H("6d4a26"))
    for i, x in enumerate(range(6, 26, 4)):
        d.line([x, 24, 13 + i * 2 - 2, 15], fill=H("4a3018"))
    # The plough, small and black against it
    d.line([12, 21, 19, 18], fill=H("1c1a18"))
    d.line([19, 18, 21, 16], fill=H("1c1a18"))
    d.line([12, 21, 11, 23], fill=H("1c1a18"))
    d.point((14, 22), fill=H("1c1a18"))
    d.rectangle([5, 25, 26, 26], fill=H("3d2714"))
    return im


def write(name, size, states):
    """states: (name, dirs, [frames in order], delay or None)"""
    total = sum(len(f) for _, _, f, _ in states)
    cols = min(total, 8)
    rows = (total + cols - 1) // cols
    sheet = Image.new("RGBA", (cols * size, rows * size), (0, 0, 0, 0))
    meta = {"width": size, "height": size, "columns": cols, "states": {}}
    i = 0
    for state, dirs, frames, delay in states:
        entry = {"offset": i, "dirs": dirs, "frames": len(frames) // dirs}
        if delay:
            entry["delay"] = [float(delay)] * (len(frames) // dirs)
        meta["states"][state] = entry
        for f in frames:
            sheet.paste(f, ((i % cols) * size, (i // cols) * size))
            i += 1
    os.makedirs(OUT, exist_ok=True)
    sheet.save(os.path.join(OUT, name + ".png"))
    json.dump(meta, open(os.path.join(OUT, name + ".json"), "w"), indent=1)
    print("wrote", name, list(meta["states"]))


def main():
    one = lambda name, im: (name, 1, [im], None)
    states = [
        one("cobble", cobble(1)), one("cobble2", cobble(2)), one("path", footpath(3)), one("path2", footpath(4)),
        one("field", furrows(5)), one("mown_a", mown(True)), one("mown_b", mown(False)),
        one("forest", forest_floor(6)), one("forest2", forest_floor(7)), one("meadow", meadow(8)), one("meadow2", meadow(9)),
        one("gravel", gravel(10)), ("shallows", 1, [shallows(t) for t in range(4)], 4),
        ("chalk_line", 4, turned(chalk_line()), None), ("chalk_corner", 4, turned(chalk_corner()), None), one("chalk_cross", chalk_cross()),
    ]
    for kind in ("post", "ew", "ns", "ne", "nw", "se", "sw", "e", "w", "n", "s", "nse", "nsw", "new", "sew", "nsew"):
        states.append(one("rail_" + kind, rail(kind)))
    # A fence door's two states, as the original's fence has them: across a fence that runs east and west, then north and south
    states.append(("door_closed", 4, [gate(False, False), gate(False, False), gate(False, True), gate(False, True)], None))
    states.append(("door_opened", 4, [gate(True, False), gate(True, False), gate(True, True), gate(True, True)], None))
    states += [
        ("lamp", 1, [lamp(0), lamp(1)], 6), one("well", well()), one("scarecrow", scarecrow()), one("hay", hay()), one("fingerpost", fingerpost()),
        one("headstone", headstone()), one("cross", cross()), one("boat", boat()), ("windsock", 1, [windsock(t) for t in range(3)], 4),
        ("beacon", 1, [beacon(0), beacon(1)], 8), ("waterwheel", 1, [waterwheel(t) for t in range(3)], 2), one("hedge", hedge()),
        one("trough", trough()), one("cart", cart()), one("woodpile", woodpile()), one("bench", bench()), one("lilies", lilies()),
        one("stepping_stones", stepping_stones()), one("mushrooms", mushrooms()), one("basket", basket()), one("sundial", sundial()),
        one("tavern_board", tavern_board()),
    ]
    write("verdance", S, states)


if __name__ == "__main__":
    main()
