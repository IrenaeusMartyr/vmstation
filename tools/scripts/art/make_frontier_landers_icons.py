#!/usr/bin/env python3
"""Draws what the Dandelion's two landers are fitted with (docs/2026-12-21-frontier.md; frontier/ships/pappus.ts and
achene.ts) into client/public/assets/icons/vm/space:

  landers.png  32x32  the hall's bell, stove and song board, the flag chute, the name boards and painted seeds, the
                      patches, the hauler's ramp (five tiles by five), her travelling hoist, tie-downs and goat pen, the pews,
                      the bunting, a front door and a tin bath

Every pixel is drawn here. Run it from anywhere: python3 tools/scripts/art/make_frontier_landers_icons.py
"""
import json
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_frontier_ship_icons import DEEP, INK, IRON, RED, STEEL, WHITE, YELLOW, box, glow, hcyl, ring, shade, vcyl  # noqa: E402
from make_space_icons import C, H, ICONS, darken, lighten, mix, write  # noqa: E402

WOOD, WOOD_D = H("#a8743f"), H("#6d4524")
BRASS = H("#d9a441")
CREAM = H("#f0e2c0")
BLUE = H("#2f5f9e")
GREEN = H("#5f9a4c")
OCHRE = H("#d8a020")

DIGITS = {
    "0": ("111", "101", "101", "101", "111"), "1": ("010", "110", "010", "010", "111"), "2": ("111", "001", "111", "100", "111"),
    "3": ("111", "001", "011", "001", "111"), "4": ("101", "101", "111", "001", "001"), "7": ("111", "001", "010", "010", "010"),
}
LETTERS = {
    "A": ("010", "101", "111", "101", "101"), "C": ("111", "100", "100", "100", "111"), "D": ("110", "101", "101", "101", "110"), "E": ("111", "100", "110", "100", "111"),
    "G": ("111", "100", "101", "101", "111"), "H": ("101", "101", "111", "101", "101"), "I": ("111", "010", "010", "010", "111"), "M": ("101", "111", "111", "101", "101"),
    "N": ("111", "101", "101", "101", "101"), "O": ("111", "101", "101", "101", "111"), "P": ("110", "101", "110", "100", "100"), "S": ("111", "100", "111", "001", "111"),
    "T": ("111", "010", "010", "010", "010"), "U": ("101", "101", "101", "101", "111"), "W": ("101", "101", "111", "111", "101"),
}


def write_text(c, x, y, s, col):
    for ch in s:
        for j, row in enumerate({**DIGITS, **LETTERS}.get(ch, ("000",) * 5)):
            for i, v in enumerate(row):
                if v == "1":
                    c.p(x + i, y + j, col)
        x += 4


def plank(c, x0, y0, x1, y1, col, seed=1):
    """A board with a grain to it, lit from above"""
    r = random.Random(seed)
    c.rect(x0, y0, x1, y1, col)
    for y in range(y0 + 1, y1):
        x = x0 + r.randint(0, 3)
        while x < x1:
            n = r.randint(2, 6)
            c.line(x, y, min(x + n, x1), y, darken(col, r.choice((0.06, 0.12, 0.18))))
            x += n + r.randint(2, 5)
    c.line(x0, y0, x1, y0, lighten(col, 0.3))
    c.line(x0, y1, x1, y1, darken(col, 0.4))


# ================= the old hall's things =================
def bell(t=0.0):
    """A brass handbell's big sister, hung in an oak frame. t is how far it has swung, -1 to 1"""
    c = C()
    # The frame
    for x in (4, 25):
        c.rect(x, 5, x + 2, 28, WOOD), c.line(x, 5, x, 28, lighten(WOOD, 0.3)), c.line(x + 2, 5, x + 2, 28, WOOD_D)
        c.rect(x - 2, 28, x + 4, 30, WOOD_D), c.line(x - 2, 28, x + 4, 28, WOOD)
    plank(c, 3, 3, 28, 6, WOOD, 3)
    c.line(7, 25, 24, 25, WOOD_D), c.line(7, 24, 24, 24, WOOD)
    # The bell
    a = t * 0.42
    ca, sa = math.cos(a), math.sin(a)
    for i in range(0, 60):
        v = i / 4
        w = 2.2 + 1.3 * min(1, v / 2) + (0.12 * v if v < 10 else 1.2 + (v - 10) * 0.8)
        for j in range(-40, 41):
            u = j / 40 * w
            x, y = 15.5 + u * ca - v * sa, 7 + u * sa + v * ca
            c.p(x, y, shade(BRASS, 0.9 - abs(u / w + 0.35) * 1.5 - (0.35 if 10 < v < 11 else 0)))
    x, y = 15.5 - 16.2 * sa * 1.05, 7 + 16.2 * ca
    c.ellipse(x, y, 1.4, 1.2, IRON)
    # Its rope, with a wool grip in the Colonies' blue
    c.line(23, 7, 23 + round(t), 21, H("#d8c49a")), c.rect(22 + round(t), 15, 24 + round(t), 19, BLUE), c.line(22 + round(t), 15, 22 + round(t), 19, lighten(BLUE, 0.35))
    c.outline(INK)
    return c


def stove(t=0):
    """A pot-bellied stove, bolted to the deck, with a kettle on it"""
    c = C()
    r = random.Random(40 + t)
    vcyl(c, 0, 9, 21.5, 2, IRON), c.line(19, 6, 24, 6, lighten(IRON, 0.3))
    for y in range(11, 28):
        w = 7.2 + 2.4 * math.sin((y - 11) / 16 * math.pi)
        for x in range(round(16 - w), round(16 + w)):
            c.p(x, y, shade(IRON, 0.6 - abs((x - 13) / w) * 1.3))
    c.ellipse(16, 11, 8, 2.2, lighten(IRON, 0.25)), c.ellipse(16, 11, 6.4, 1.3, darken(IRON, 0.3))
    for x in (8, 22):
        c.rect(x, 27, x + 2, 30, darken(IRON, 0.35))
    # The door, and the fire behind its bars
    c.rect(11, 16, 20, 23, darken(IRON, 0.55))
    for y in range(17, 23):
        for x in range(12, 20):
            c.p(x, y, mix(H("#ff7a22"), H("#ffe07a"), max(0, min(1, (y - 17) / 6 + r.uniform(-0.4, 0.4)))))
    for x in (14, 17):
        c.line(x, 17, x, 22, INK)
    c.p(21, 19, BRASS), c.p(21, 20, BRASS)
    # The kettle
    c.ellipse(12, 7, 4, 3, BLUE), c.line(9, 5, 11, 4, lighten(BLUE, 0.6)), c.rect(11, 3, 13, 3, WHITE), c.line(7, 6, 5, 4, BLUE), c.p(5, 3, BLUE)
    ring(c, 12, 4.5, 3.4, 3.2, darken(BLUE, 0.4), 190, 350)
    c.outline(INK)
    for k in range(2):
        y = 2 - (t + k * 2) % 4
        c.p(4 + (t + k) % 2, y, (240, 245, 250, 150))
    glow(c, 16, 20, 9, H("#ff9a3a"), 0.35)
    return c


def song_board():
    """The hymn board out of the hall. It counts landings now"""
    c = C()
    plank(c, 6, 5, 25, 29, WOOD_D, 5)
    c.poly([(5, 6), (15, 1), (16, 1), (26, 6)], WOOD), c.line(5, 6, 15, 1, lighten(WOOD, 0.35))
    for i, (s, col) in enumerate((("DOWN", None), ("314", CREAM), ("313", CREAM))):
        y = 8 + i * 7
        if not col:
            write_text(c, 8, y, s, H("#ecc45a"))
        else:
            for k, ch in enumerate(s):
                x = 8 + k * 6
                c.rect(x, y - 1, x + 4, y + 5, col if not (i == 2 and k == 2) else H("#e4b7a0")), write_text(c, x + 1, y, ch, INK)
    c.outline(INK)
    return c


def drawing():
    """The lander, by somebody of six, in crayon"""
    c = C()
    c.rect(4, 6, 27, 26, H("#f6f2e6")), c.line(4, 26, 27, 26, H("#c9c2ac")), c.line(27, 6, 27, 26, H("#d8d2be"))
    c.line(5, 23, 26, 23, GREEN), c.line(5, 24, 26, 24, lighten(GREEN, 0.25)), c.line(5, 25, 26, 25, GREEN)
    # A round ship with a smile, three flames, and everybody waving
    ring(c, 14, 14, 5, 4.4, BLUE), ring(c, 14, 14, 2.6, 2.2, RED, 20, 160), c.p(12, 13, INK), c.p(16, 13, INK)
    for x, col in ((12, OCHRE), (14, RED), (16, OCHRE)):
        c.line(x, 19, x, 21, col)
    ring(c, 24, 9, 1.6, 1.6, OCHRE), c.p(24, 9, OCHRE), c.p(21, 9, OCHRE), c.p(24, 12, OCHRE)
    for x, col in ((6, RED), (21, BLUE), (24, H("#9a4fb0"))):
        c.p(x, 18, H("#e8b48a")), c.line(x, 19, x, 21, col), c.p(x - 1, 19, col), c.p(x + 1, 18, col), c.p(x - 1, 22, INK), c.p(x + 1, 22, INK)
    c.rect(14, 4, 17, 7, H("#7fb0d8")), c.line(14, 4, 17, 4, WHITE)
    c.outline(darken(CREAM, 0.6))
    return c


def straps():
    """Two crash straps on a rail, buckled together so that they don't swing"""
    c = C()
    hcyl(c, 5, 26, 7, 1.4, STEEL)
    for x in (4, 26):
        c.rect(x, 5, x + 1, 9, IRON)
    for x, s in ((10, 1), (21, -1)):
        for i in range(17):
            xx = x + s * round(3.6 * math.sin(i / 16 * math.pi / 2))
            c.rect(xx - 1, 8 + i, xx + 1, 8 + i, H("#c65f2e")), c.p(xx - 1, 8 + i, H("#f09256")), c.p(xx + 1, 8 + i, H("#7e3514"))
    c.rect(12, 22, 19, 27, STEEL), c.line(12, 22, 19, 22, WHITE), c.line(12, 27, 19, 27, darken(STEEL, 0.5)), c.rect(14, 24, 17, 25, RED)
    c.outline(INK)
    return c


def flag_chute():
    """Three slots in a deal box, and a lip at the bottom that things slide out on"""
    c = C()
    box(c, 2, 4, 29, 29, 9, WOOD)
    for i, col in enumerate((BLUE, H("#c9503c"), GREEN)):
        x = 4 + i * 8
        c.rect(x, 5, x + 7, 8, DEEP), c.line(x, 8, x + 7, 8, lighten(WOOD, 0.2))
        c.rect(x, 12, x + 7, 21, darken(WOOD, 0.55)), c.line(x, 12, x + 7, 12, INK), c.rect(x + 1, 10, x + 6, 10, col)
    # What is in them: rolled flags, handles, seed packets
    for x, col in ((5, H("#d8d8d8")), (8, H("#c8c8cc"))):
        c.rect(x, 0, x + 1, 7, WOOD_D), c.rect(x - 0, 1, x + 2, 5, BLUE), c.line(x, 1, x, 5, lighten(BLUE, 0.4)), c.p(x + 1, 0, col)
    c.line(14, 1, 14, 7, WOOD), c.line(13, 1, 15, 1, H("#d0a060")), c.line(17, 2, 17, 7, WOOD), c.rect(16, 1, 18, 2, STEEL)
    for x, col in ((21, OCHRE), (23, H("#e07050")), (25, H("#8fc070"))):
        c.rect(x, 4, x + 1, 7, col), c.p(x, 4, WHITE)
    # The lip
    c.poly([(3, 22), (28, 22), (30, 27), (1, 27)], lighten(WOOD, 0.12)), c.line(1, 27, 30, 27, lighten(WOOD, 0.45)), c.line(1, 28, 30, 28, WOOD_D)
    c.line(11, 22, 10, 27, WOOD_D), c.line(20, 22, 21, 27, WOOD_D)
    c.outline(INK)
    return c


def pew(part):
    """A length of pew seen from behind, folded down off its hinges, with an orange lap strap over the back for each person"""
    c = C()
    x0, x1 = (4, 31) if part == "l" else (0, 27) if part == "r" else (0, 31)
    oak = H("#c08a4e")
    # The seat, beyond the back, and the back itself: a rail and three boards
    c.rect(x0, 6, x1, 9, darken(oak, 0.3)), c.line(x0, 6, x1, 6, darken(oak, 0.12))
    c.rect(x0, 10, x1, 13, lighten(oak, 0.18)), c.line(x0, 10, x1, 10, lighten(oak, 0.45)), c.line(x0, 13, x1, 13, darken(oak, 0.35))
    r = random.Random(ord(part))
    for x in range(x0, x1 + 1):
        for y in range(14, 25):
            c.p(x, y, darken(oak, 0.1 + 0.02 * (y - 14) + (0.1 if r.random() < 0.16 else 0) + (0.38 if y in (17, 21) else 0)))
    # The rack for the books, which has sick bags in it
    c.rect(max(x0, 11), 18, min(x1, 20), 23, WOOD_D), c.line(max(x0, 11), 18, min(x1, 20), 18, lighten(WOOD, 0.2))
    c.rect(13, 15, 15, 19, CREAM), c.rect(17, 16, 19, 19, H("#d9e4ea"))
    # The strap, its buckle hanging down behind
    for x in (6, 24):
        c.rect(x, 7, x + 2, 19, H("#d86a34")), c.line(x, 7, x, 19, H("#f39a63")), c.line(x + 2, 7, x + 2, 19, H("#8d3d18"))
        c.rect(x - 1, 19, x + 3, 22, STEEL), c.line(x - 1, 19, x + 3, 19, WHITE), c.p(x + 1, 21, RED)
    # Hinged feet
    for x in (3, 27):
        c.rect(x, 25, x + 1, 28, IRON), c.rect(x - 1, 28, x + 2, 28, darken(IRON, 0.3))
    c.outline(INK)
    if part != "m":
        x = 1 if part == "l" else 27
        c.rect(x, 5, x + 3, 27, WOOD), c.line(x, 5, x, 27, lighten(WOOD, 0.3)), c.line(x + 3, 5, x + 3, 27, WOOD_D), c.rect(x, 3, x + 3, 5, lighten(oak, 0.2)), c.line(x, 28, x + 3, 28, INK), c.line(x, 2, x + 3, 2, INK), c.line(x - 1, 3, x - 1, 28, INK), c.line(x + 4, 3, x + 4, 9, INK)
    return c


def bunting(part):
    """From the one dance: a string of flags, dipping between its nails"""
    c = C()
    cols = (H("#d9503f"), H("#f0c040"), BLUE, H("#f4f0e4"), GREEN)
    k0 = {"l": 0, "m": 1, "r": 3}[part]
    ys = [6 + round(4 * math.sin(x / 31 * math.pi)) for x in range(32)]
    for i in range(4):
        x, col = 1 + i * 8, cols[(i + k0 * 4) % 5]
        for k in range(8):
            w = 3 - k * 0.42
            for xx in range(round(x + 3 - w), round(x + 3 + w) + 1):
                if 0 <= xx < 32:
                    c.p(xx, ys[min(31, x + 3)] + 1 + k, darken(col, 0.18) if xx > x + 3 else col)
    c.outline(darken(CREAM, 0.75))
    for x in range(32):
        c.p(x, ys[x], H("#e8dcc0"))
    if part != "m":
        c.p(0 if part == "l" else 31, 5, STEEL)
    return c


# ================= names and marks =================
def board(name, mark):
    c = C()
    plank(c, 1, 9, 30, 22, WOOD if mark == "pappus" else H("#5b6660"), 8)
    for x in (2, 29):
        c.p(x, 10, STEEL), c.p(x, 21, STEEL)
    w = len(name) * 4 - 1
    write_text(c, 16 - w // 2, 14, name, CREAM if mark == "pappus" else OCHRE)
    c.line(4, 20, 27, 20, mix(WOOD_D, CREAM, 0.3)), c.line(4, 11, 27, 11, mix(WOOD_D, CREAM, 0.3))
    c.outline(INK)
    return c


def seed(kind):
    """The two halves of one dandelion seed, a half to a ship, in house paint"""
    c = C()
    if kind == "pappus":
        c.ellipse(15.5, 15.5, 13, 13, BLUE), ring(c, 15.5, 15.5, 13, 13, lighten(BLUE, 0.35), 150, 290)
        for i in range(13):
            a = math.radians(188 + i * 14.3)
            for k in range(3, 11):
                c.p(15.5 + k * math.cos(a), 15 + k * math.sin(a), WHITE if k > 4 else CREAM)
            c.p(15.5 + 11 * math.cos(a) + 0.6, 15 + 11 * math.sin(a), WHITE), c.p(15.5 + 10 * math.cos(a + 0.09), 15 + 10 * math.sin(a + 0.09), WHITE)
        c.line(15, 15, 15, 25, CREAM), c.line(16, 16, 16, 25, darken(CREAM, 0.25))
    else:
        c.ellipse(15.5, 15.5, 13, 13, GREEN), ring(c, 15.5, 15.5, 13, 13, lighten(GREEN, 0.35), 150, 290)
        for y in range(7, 27):
            n = (y - 7) / 19
            w = 4.6 * math.sin(min(1, n * 1.25 + 0.12) * math.pi * 0.86) + 0.4
            for x in range(round(15.5 - w), round(15.5 + w) + 1):
                c.p(x, y, shade(H("#a9763c"), 0.6 - abs((x - 14) / (w + 0.1)) * 1.1 - (0.5 if (x - 15) % 3 == 0 else 0)))
        for x, y in ((11, 9), (20, 9), (10, 12), (21, 12)):
            c.p(x, y, H("#d8a860"))
        c.line(15, 3, 15, 7, CREAM)
    # Where the paint has come away
    r = random.Random(4 if kind == "pappus" else 9)
    for _ in range(16):
        a, k = r.uniform(0, 6.28), r.uniform(9, 13)
        c.p(15.5 + k * math.cos(a), 15.5 + k * math.sin(a), H("#8c8f92"))
    c.outline(INK)
    return c


def patch(kind):
    c = C()
    if kind == "tray":  # A tea tray, riveted
        c.ellipse(15.5, 16, 12, 9, H("#a83c34")), ring(c, 15.5, 16, 12, 9, H("#e8b04a")), ring(c, 15.5, 16, 10, 7, darken(H("#a83c34"), 0.3))
        for x, y in ((12, 14), (19, 14), (15, 18)):
            c.ellipse(x, y, 1.6, 1.4, CREAM), c.p(x, y, OCHRE)
        for x, y in ((12, 19), (19, 18), (16, 13)):
            c.p(x, y, GREEN), c.p(x + 1, y, GREEN)
        pts = ((5, 16), (26, 16), (9, 9), (22, 9), (9, 23), (22, 23))
    elif kind == "boards":  # Three pew backs
        for i in range(3):
            plank(c, 3 + (i % 2), 6 + i * 7, 27 + (i % 2), 11 + i * 7, (WOOD, H("#b98450"), H("#94622f"))[i], 20 + i)
        pts = tuple((x, 8 + i * 7) for i in range(3) for x in (6, 25))
    elif kind == "plate":  # Tractor bonnet, with half its maker's name
        box(c, 3, 7, 28, 25, 23, GREEN)
        c.rect(5, 13, 26, 18, darken(GREEN, 0.25)), write_text(c, 6, 13, "HMAN", OCHRE), c.line(4, 21, 14, 21, H("#8a4a22")), c.line(6, 22, 11, 22, H("#a85c2a"))
        pts = ((5, 9), (26, 9), (5, 21), (26, 21), (15, 9))
    else:  # Tin, in two pieces
        c.poly([(3, 8), (20, 5), (22, 21), (5, 24)], STEEL), c.line(3, 8, 20, 5, WHITE), c.poly([(14, 13), (28, 11), (29, 26), (15, 27)], darken(STEEL, 0.18)), c.line(14, 13, 28, 11, lighten(STEEL, 0.4))
        for y in range(9, 21, 3):
            c.line(6, y + 1, 12, y, darken(STEEL, 0.2))
        pts = ((5, 10), (19, 7), (7, 22), (16, 15), (27, 13), (17, 25), (27, 24))
    for x, y in pts:
        c.p(x, y, H("#dfe5ea")), c.p(x, y + 1, INK)
    c.outline(INK)
    return c


# ================= the hauler's =================
def ramp():
    """160 by 160: ribbed plate from the tail gate to the ground, with what has been driven down it still on it"""
    W = 160
    c = C(W, W)
    base = H("#6c7278")
    r = random.Random(77)
    for y in range(W):
        fall = y / W
        for x in range(W):
            col = darken(base, 0.05 + fall * 0.22)
            if y % 8 == 0:
                col = lighten(col, 0.26)
            elif y % 8 == 1:
                col = lighten(col, 0.1)
            elif y % 8 == 7:
                col = darken(col, 0.38)
            c.p(x, y, col)
    # The plates it is made of
    for y in (39, 40, 95, 96):
        c.line(0, y, W, y, INK if y % 2 else darken(base, 0.5))
    # Two chevrons down the middle: which way is out
    for y0 in (48, 66):
        for k in range(26):
            for w in range(7):
                for s in (-1, 1):
                    x, y = 79.5 + s * (26 - k), y0 + k * 0.62 + w
                    if r.random() > 0.12:
                        c.blend(x, y, OCHRE, 0.72)
    # Mud, by the crawler's treads
    for tx in (38, 112):
        for y in range(8, W):
            for x in range(tx - 8, tx + 9):
                lug = (y + abs(x - tx)) % 9 < 4
                if lug and r.random() < 0.42 + 0.4 * y / W:
                    c.blend(x, y, H("#5b4028"), 0.7)
    for _ in range(150):
        x, y = r.uniform(12, 148), 160 - abs(r.gauss(0, 26))
        c.ellipse(x, y, r.uniform(0.3, 2), r.uniform(0.2, 1), mix(H("#5b4028"), base, r.uniform(0, 0.4)))
    # Hoofs, going the wrong way
    for i in range(9):
        x, y = 62 + (i % 2) * 6 + i * 1.5, 150 - i * 12
        for dx in (0, 2):
            c.rect(x + dx, y, x + dx, y + 2, H("#3e2b1a"))
    # The rails, and their stripes
    for x0 in (0, 151):
        for y in range(W):
            for x in range(x0, x0 + 9):
                c.p(x, y, mix(OCHRE if (x + y) % 16 < 8 else H("#231f1a"), base, 0.12 + (0.35 if r.random() < 0.08 else 0)))
        c.line(x0, 0, x0, W, lighten(OCHRE, 0.3)), c.line(x0 + 8, 0, x0 + 8, W, INK)
    # The hinge at the top, and the lip at the foot
    c.rect(0, 0, W, 5, IRON), c.line(0, 0, W, 0, lighten(IRON, 0.5)), c.line(0, 6, W, 6, INK)
    for x in range(6, W, 20):
        c.rect(x, 1, x + 9, 4, STEEL), c.line(x, 1, x + 9, 1, WHITE), c.line(x, 4, x + 9, 4, darken(STEEL, 0.5))
    c.rect(0, 153, W, 156, STEEL), c.line(0, 152, W, 152, INK), c.line(0, 153, W, 153, WHITE), c.rect(0, 157, W, 159, darken(IRON, 0.5))
    return [("ramp_%d_%d" % (j, i), 1, [c.im.crop((i * 32, j * 32, i * 32 + 32, j * 32 + 32))], None, 0) for j in range(5) for i in range(5)]


def beam(part):
    """The travelling hoist's girder, over everybody's heads"""
    c = C()
    x0, x1 = (3, 31) if part == "l" else (0, 28) if part == "r" else (0, 31)
    c.rect(x0, 10, x1, 11, lighten(OCHRE, 0.4)), c.rect(x0, 12, x1, 17, OCHRE), c.rect(x0, 18, x1, 19, darken(OCHRE, 0.45))
    for x in range(-4, 34, 8):
        for k in range(6):
            for xx in (x + k, x + 1 + k):
                if x0 <= xx <= x1:
                    c.p(xx, 12 + k, darken(OCHRE, 0.45))
    if part != "m":
        # Its bogey, on the rail along the wall
        x = 1 if part == "l" else 21
        box(c, x, 5, x + 9, 24, 14, IRON), c.rect(x + 2, 8, x + 7, 11, RED), c.line(x + 2, 8, x + 7, 8, lighten(RED, 0.4))
        for y in (17, 21):
            c.ellipse(x + 4.5, y, 1.6, 1.2, STEEL)
    c.outline(INK)
    return c


def hoist():
    """The trolley on the girder, and a hook on three falls of chain"""
    c = beam("m")
    box(c, 8, 5, 23, 17, 9, H("#58606a")), c.rect(10, 11, 21, 15, darken(IRON, 0.3))
    for x in range(11, 21, 2):
        c.line(x, 11, x, 15, H("#8b949c"))
    c.p(21, 7, H("#7dffb0")), c.rect(9, 6, 13, 7, RED)
    for x in (13, 15, 17):
        for y in range(18, 24):
            c.p(x, y, H("#c8d0d8") if y % 2 else H("#4c545c"))
    box(c, 12, 23, 18, 26, 24, OCHRE)
    for x, y in ((15, 27), (15, 28), (16, 29), (17, 29), (18, 28), (18, 27), (14, 29), (15, 30), (16, 30), (17, 30)):
        c.p(x, y, STEEL)
    c.outline(INK)
    return c


def tie_down():
    """A ring let into the deck at each corner, and a pair of straps across"""
    c = C()
    for (x0, y0, x1, y1) in ((4, 4, 27, 27), (27, 4, 4, 27)):
        for i in range(24):
            x, y = x0 + (x1 - x0) * i / 23, y0 + (y1 - y0) * i / 23
            c.p(x, y, H("#c65f2e")), c.p(x, y + 1, H("#8a3f18")), c.p(x, y - 1, H("#e8874e"))
    c.rect(13, 13, 18, 18, STEEL), c.line(13, 13, 18, 13, WHITE), c.line(13, 18, 18, 18, darken(STEEL, 0.5)), c.rect(15, 15, 16, 16, INK)
    for x in (4, 27):
        for y in (4, 27):
            c.ellipse(x, y, 3, 3, IRON), ring(c, x, y, 2, 2, STEEL), c.p(x - 1, y - 2, WHITE)
    return c


def trough():
    """An oil drum cut in half the long way, full of water, with a tooth-mark in the rim"""
    c = C()
    for x in (5, 24):
        c.rect(x, 22, x + 2, 28, WOOD_D), c.line(x, 22, x, 28, WOOD)
    for y in range(13, 26):
        n = (y - 13) / 12
        inset = round(2.5 * n * n)
        for x in range(2 + inset, 30 - inset):
            c.p(x, y, shade(H("#4f7f9e"), 0.4 - n * 1.3))
    c.rect(2, 11, 29, 16, H("#4f7f9e")), c.line(2, 11, 29, 11, H("#a8cce0")), c.rect(4, 12, 27, 15, H("#2a4f6a"))
    for x0, x1, y in ((6, 11, 13), (15, 22, 14), (24, 26, 13)):
        c.line(x0, y, x1, y, H("#9fd0ea"))
    c.rect(2, 19, 29, 19, H("#a85c2a")), c.p(19, 11, INK), c.p(20, 11, INK)
    c.outline(INK)
    return c


def pen_sign():
    c = C()
    plank(c, 4, 8, 27, 24, H("#c39a62"), 14)
    c.line(9, 3, 15, 8, H("#b8a888")), c.line(22, 3, 16, 8, H("#b8a888"))
    # A goat, from the side, and what he did to the corner
    g = H("#f4f0e4")
    c.rect(9, 14, 16, 17, g), c.line(9, 18, 9, 21, g), c.line(11, 18, 11, 21, g), c.line(14, 18, 14, 21, g), c.line(16, 18, 16, 21, g)
    c.rect(17, 11, 20, 14, g), c.p(21, 13, g), c.p(20, 15, g), c.p(20, 16, g), c.p(8, 13, g), c.line(17, 10, 15, 9, INK), c.line(18, 10, 17, 9, INK), c.p(19, 12, INK)
    c.line(23, 11, 23, 18, RED), c.p(23, 20, RED), c.line(24, 11, 24, 18, darken(RED, 0.3)), c.p(24, 20, darken(RED, 0.3))
    for x, y in ((27, 24), (26, 24), (25, 24), (27, 23), (26, 23), (27, 22), (27, 21)):
        c.im.putpixel((x, y), (0, 0, 0, 0))
    c.outline(INK)
    return c


def front_door():
    """Somebody's front door, in its frame, roped upright: red, with a brass knocker and the number still on"""
    c = C()
    c.rect(5, 1, 26, 30, CREAM), c.line(5, 1, 26, 1, WHITE), c.line(26, 1, 26, 30, darken(CREAM, 0.3)), c.line(5, 30, 26, 30, darken(CREAM, 0.45))
    c.rect(8, 4, 23, 29, H("#a8322c")), c.line(8, 4, 8, 29, H("#d8605a")), c.line(23, 4, 23, 29, H("#6a1a18")), c.line(8, 4, 23, 4, INK)
    for x in (10, 17):
        c.rect(x, 17, x + 4, 25, H("#8d2824")), c.line(x, 17, x + 4, 17, H("#6a1a18")), c.line(x, 25, x + 4, 25, H("#cc5a52"))
    # A fanlight with four panes
    c.rect(10, 6, 21, 10, H("#8fc4d8")), c.line(15, 6, 15, 10, CREAM), c.line(10, 8, 21, 8, CREAM), c.p(11, 7, WHITE), c.p(18, 7, WHITE)
    ring(c, 15.5, 13.5, 1.7, 1.7, BRASS), c.p(15, 11, lighten(BRASS, 0.4)), c.rect(12, 20, 12, 20, BRASS)
    c.rect(20, 14, 21, 15, BRASS), c.p(20, 14, WHITE)
    c.rect(12, 27, 19, 28, BRASS), c.line(13, 27, 18, 27, darken(BRASS, 0.55))
    # The rope
    for y in (12, 26):
        for x in range(3, 29):
            c.p(x, y + (1 if 9 < x < 22 and y == 26 else 0), H("#d8c49a") if x % 3 else H("#8f7a50"))
    c.outline(INK)
    return c


def tin_bath():
    """A tin bath, full of what they said they could manage without"""
    c = C()
    # The clock, the ladle, the lamp and the saucepans sticking up out of it
    c.ellipse(9, 9, 4, 4, WOOD), c.ellipse(9, 9, 2.8, 2.8, H("#f4f0e4")), c.line(9, 9, 9, 7, INK), c.line(9, 9, 11, 10, INK)
    c.line(16, 2, 17, 14, STEEL), c.ellipse(16, 2, 1.6, 1.2, STEEL)
    c.poly([(19, 9), (22, 3), (25, 3), (28, 9)], H("#e8b04a")), c.line(19, 9, 28, 9, darken(H("#e8b04a"), 0.4)), c.rect(23, 10, 24, 14, BRASS)
    c.ellipse(15, 12, 3.4, 2.6, H("#6f7a84")), c.line(12, 11, 7, 14, H("#4c545c"))
    for y in range(14, 28):
        n = (y - 14) / 13
        inset = round(4 * n * n)
        for x in range(1 + inset, 31 - inset):
            v = 0.55 - abs((x - 11) / 15) * 1.0 - (0.4 if y in (18, 23) else 0)
            c.p(x, y, shade(H("#9fabb5"), v))
    c.rect(1, 13, 30, 15, H("#c8d2da")), c.line(1, 13, 30, 13, WHITE), c.line(1, 15, 30, 15, H("#6f7a84"))
    for x in (0, 29):
        c.rect(x, 17, x + 2, 19, H("#6f7a84"))
    c.rect(6, 28, 9, 29, IRON), c.rect(22, 28, 25, 29, IRON)
    c.outline(INK)
    return c


def main():
    one = lambda name, c: (name, 1, [c], None, 0)  # noqa: E731
    swing = [math.sin(i / 8 * 2 * math.pi) for i in range(8)]
    name = write("landers", 32, [
        one("bell", bell()), ("bell_ring", 1, [bell(t) for t in swing], 1.5, 0),
        ("stove", 1, [stove(t) for t in range(4)], 3, 0), one("song_board", song_board()), one("drawing", drawing()), one("straps", straps()), one("flag_chute", flag_chute()),
        one("board_pappus", board("PAPPUS", "pappus")), one("board_achene", board("ACHENE", "achene")), one("seed_pappus", seed("pappus")), one("seed_achene", seed("achene")),
        *(one(f"patch_{k}", patch(k)) for k in ("tray", "boards", "plate", "tin")),
        *(one(f"beam_{k}", beam(k)) for k in ("l", "m", "r")), one("hoist", hoist()), one("tie_down", tie_down()), one("trough", trough()), one("pen_sign", pen_sign()),
        *ramp(),
        *(one(f"pew_{k}", pew(k)) for k in ("l", "m", "r")), *(one(f"bunting_{k}", bunting(k)) for k in ("l", "m", "r")), one("front_door", front_door()), one("tin_bath", tin_bath()),
    ])
    path = os.path.join(ICONS, "_index.json")
    index = json.load(open(path))
    if name not in index:
        json.dump(sorted(set(index) | {name}), open(path, "w"), indent=0)
        print("indexed", name)


if __name__ == "__main__":
    main()
