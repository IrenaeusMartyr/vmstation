#!/usr/bin/env python3
"""Draws what the Syndicate's SV Compound Interest is furnished with, and what her contractors wear
(docs/2026-12-21-frontier.md), into client/public/assets/icons/vm/space:

  fr_syndicate.png               furniture, signs and the company's mark in the lobby floor
  fr_syndicate_clothes.png       the suits, folded
  fr_syndicate_clothes_worn.png  the same worn, in four directions

The furniture is drawn here pixel by pixel. The clothes are cut to the shape of the original's white jumpsuit and
black suit jacket so that they fit the body, with every colour and pattern ours, as make_space_icons.py does it.

Run it from anywhere: python3 tools/scripts/art/make_frontier_syndicate_icons.py
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image  # noqa: E402

from make_space_icons import C, H, ICONS, cut_cloth, darken, front, lighten, mix, sheet_frame, sleeve, speck, write  # noqa: E402

INK, BLACK, COAL, GREY, PALE = H("#0d0d11"), H("#18181d"), H("#2a2a32"), H("#4a4b56"), H("#8d909c")
WHITE, RED, RED_LO, RED_HI = H("#e9e6e0"), H("#c4242c"), H("#74141b"), H("#f0564e")
BRASS, BRASS_HI, BRASS_LO = H("#b8923c"), H("#efd68c"), H("#6f5520")
GREEN, AMBER, GLASS, GLASS_HI = H("#54e08a"), H("#ffb43c"), H("#1b3a4a"), H("#6fb8d0")


# ================= the company's mark =================
def mark():
    """Ninety-six pixels square, let into the lobby floor: four bars climbing out of a ring, the last through it"""
    c = C(96, 96)
    cx = cy = 47.5
    for y in range(96):
        for x in range(96):
            # a ring with its corners cut off: the greater of a circle and a square turned on its point
            d = max(math.hypot(x - cx, y - cy), (abs(x - cx) + abs(y - cy)) * 0.78)
            if d > 45:
                continue
            if d > 43.4:
                k = BRASS_HI if x + y < 80 else BRASS_LO
            elif d > 37:
                k = mix(RED, RED_LO, (x + y) / 190)
            elif d > 35.6:
                k = BRASS if x + y < 100 else BRASS_LO
            else:
                k = mix(COAL, INK, (y - 12) / 80)
            c.p(x, y, k)
    # the curve every investor is shown, faint, behind the bars
    for i in range(60):
        x = 19 + i
        c.blend(x, 70 - 2.2 * math.exp(i / 19), RED_HI, 0.7)
        c.blend(x, 71 - 2.2 * math.exp(i / 19), RED, 0.5)
    for k, top in enumerate((60, 52, 38, 5)):
        x0 = 25 + k * 12
        for y in range(top, 72):
            for x in range(x0, x0 + 9):
                t = (x - x0) / 8
                c.p(x, y, mix(BRASS_HI, BRASS_LO, t * 0.9 + (y - top) / 200))
        c.line(x0, top, x0 + 8, top, H("#fff2c8"))
        c.line(x0 - 1, top, x0 - 1, 71, INK)
        c.line(x0 + 9, top, x0 + 9, 71, INK)
    # the last bar ends in an arrowhead that leaves the ring altogether
    for i in range(9):
        c.line(65 - 8 + i, 9 - i // 1, 65 + 8 - i, 9 - i // 1, mix(BRASS, BRASS_HI, i / 8))
    c.rect(22, 72, 74, 73, BRASS)
    c.rect(22, 74, 74, 74, BRASS_LO)
    return [c.im.crop((tx * 32, ty * 32, tx * 32 + 32, ty * 32 + 32)) for ty in range(3) for tx in range(3)]


# ================= signs =================
FONT = {
    "A": "010101111101101", "B": "110101110101110", "C": "011100100100011", "D": "110101101101110", "E": "111100110100111", "G": "011100101101011", "H": "101101111101101",
    "I": "111010010010111", "K": "101101110101101", "L": "100100100100111", "M": "101111111101101", "N": "110101101101101", "O": "010101101101010", "P": "110101110100100",
    "R": "110101110101101", "S": "011100010001110", "T": "111010010010010", "U": "101101101101111", "V": "101101101101010", "W": "101101111111101", "Y": "101101010010010",
    "%": "101001010100101", "+": "000010111010000", "0": "111101101101111", "1": "010110010010111", "2": "110001010100111", "4": "101101111001001", "7": "111001010010010", "9": "111101111001111", ".": "000000000000010", " ": "0" * 15,
}


def text(c, x, y, s, col):
    for ch in s:
        g = FONT[ch]
        for i, b in enumerate(g):
            if b == "1":
                c.p(x + i % 3, y + i // 3, col)
        x += 4


def name_plate(half):
    """COMPOUND INTEREST in brass, over the desk: two tiles of it"""
    c = C()
    c.rect(0, 7, 31, 24, BLACK)
    c.line(0, 7, 31, 7, GREY)
    c.line(0, 24, 31, 24, INK)
    c.line(0, 9, 31, 9, RED)
    c.line(0, 22, 31, 22, RED)
    if half == 0:
        c.line(0, 7, 0, 24, GREY)
    else:
        c.line(31, 7, 31, 24, INK)
    s = "COMPOUND" if half == 0 else "INTEREST"
    text(c, 1 if half == 0 else 0, 14, s, BRASS_LO)
    text(c, 1 if half == 0 else 0, 13, s, BRASS_HI)
    return c


def frame(bg):
    c = C()
    c.rect(4, 2, 27, 29, INK)
    c.rect(5, 3, 26, 28, bg)
    return c


def poster(kind):
    """A picture in a black frame, and one word under it"""
    if kind == "growth":
        c = frame(H("#132433"))
        for i in range(20):
            for y in range(3, 20):
                c.p(6 + i, y, mix(H("#24506b"), H("#e8a860"), y / 20))
        c.poly([(5, 20), (11, 11), (15, 16), (20, 7), (26, 18), (26, 20)], H("#22303c"))
        c.poly([(18, 10), (20, 7), (22, 10), (20, 11)], WHITE)
        c.rect(20, 4, 20, 7, INK)
        c.rect(21, 4, 23, 5, RED)
        word = "GROW"
    elif kind == "team":
        c = frame(H("#c8703a"))
        c.ellipse(16, 12, 6, 6, H("#f0b060"))
        for x, h in ((9, 14), (13, 12), (17, 13), (22, 11)):
            c.ellipse(x, h - 3, 1.2, 1.2, INK)
            c.rect(x - 1, h - 1, x + 1, 20, INK)
        c.rect(21, 12, 23, 20, H("#c8703a"))  # one of the four has been cut out, neatly
        c.p(22, 8, H("#c8703a"))
        word = "TEAM"
    elif kind == "silence":
        c = frame(H("#1b1622"))
        c.ellipse(16, 12, 8, 7, H("#caa088"))
        c.rect(11, 9, 13, 9, INK)
        c.rect(18, 9, 20, 9, INK)
        c.rect(11, 14, 20, 16, RED)
        c.line(11, 14, 20, 14, RED_HI)
        word = "TRUST"
    elif kind == "time":
        c = frame(H("#dcd6c6"))
        c.ellipse(16, 12, 8, 8, INK)
        c.ellipse(16, 12, 7, 7, WHITE)
        c.line(16, 12, 16, 6, INK)
        c.line(16, 12, 20, 14, RED)
        for a in range(12):
            c.p(16 + 6 * math.cos(a * math.pi / 6), 12 + 6 * math.sin(a * math.pi / 6), GREY)
        word = "0900"
    elif kind == "hang":
        c = frame(H("#6fa8c8"))
        c.line(5, 7, 26, 9, H("#6b4a2b"))
        c.line(5, 8, 26, 10, H("#4a321c"))
        fur = H("#d8843a")
        c.rect(14, 12, 18, 18, fur)
        c.ellipse(16, 11, 3, 2.6, fur)
        c.p(13, 8, fur); c.p(19, 8, fur)
        c.rect(13, 9, 13, 11, fur); c.rect(19, 9, 19, 11, fur)
        c.p(15, 11, INK); c.p(17, 11, INK)
        c.line(18, 18, 20, 20, fur)
        word = "HANG"
    else:
        c = frame(H("#7a1218"))
        c.rect(11, 5, 21, 19, WHITE)
        for y in range(7, 18, 2):
            c.line(13, y, 19 - (y % 3), y, PALE)
        c.rect(12, 9, 20, 10, INK)
        c.rect(12, 13, 18, 14, INK)
        c.line(16, 17, 20, 16, H("#2a50a0"))
        word = "SIGN"
    c.rect(5, 21, 26, 28, BLACK)
    text(c, 16 - len(word) * 2, 22, word, WHITE)
    return c


def ticker(t):
    """Figures going past, on a wall"""
    c = C()
    c.rect(0, 9, 31, 22, INK)
    c.rect(1, 10, 30, 21, H("#0f1a14"))
    c.line(0, 9, 31, 9, GREY)
    s = "NT 47.2   RED 99.1   ORE 0.4   "
    off = t * 8
    strip = C(len(s) * 4 * 2, 8)
    x = 0
    for w in (s + s).split(" "):
        col = RED_HI if w.startswith(("NT", "47", "ORE", "0.")) else GREEN
        text(strip, x, 0, w, col)
        x += 4 * (len(w) + 1)
    c.over_part = strip.im.crop((off, 0, off + 28, 6))
    c.im.paste(c.over_part, (2, 13), c.over_part)
    for x in range(2, 30, 3):
        c.blend(x, 11, GREEN if (x + t) % 4 else RED, 0.5)
    c.p(29, 20, GREEN)
    return c


def org_chart():
    c = C()
    c.rect(1, 4, 30, 27, H("#5a4632"))
    c.rect(2, 5, 29, 26, H("#c9b58c"))

    def card(x, y, face):
        c.rect(x, y, x + 5, y + 5, WHITE)
        c.rect(x + 1, y + 1, x + 4, y + 4, face)
        c.p(x + 2, y - 1, RED)

    c.line(15, 12, 15, 14, RED); c.line(6, 14, 25, 14, RED)
    for x in (6, 15, 25):
        c.line(x, 14, x, 16, RED)
    card(13, 6, INK)
    card(4, 17, H("#9c7a66"))
    card(13, 17, INK)
    card(22, 17, H("#c8a088"))
    c.line(21, 17, 28, 23, RED); c.line(28, 17, 21, 23, RED)
    c.rect(4, 24, 9, 24, PALE); c.rect(13, 24, 17, 24, PALE)
    return c


def punch_clock(t):
    c = C()
    c.rect(8, 6, 23, 26, GREY)
    c.rect(9, 7, 22, 25, COAL)
    c.rect(11, 9, 20, 14, INK)
    text(c, 11, 9, "09" if t == 0 else "09", RED_HI)
    c.p(19, 10 + t, RED_HI)
    c.rect(11, 17, 20, 18, INK)
    c.rect(13, 16, 18, 17, H("#e6d8a8"))
    c.rect(12, 21, 14, 22, RED)
    c.rect(17, 21, 19, 22, GREEN if t else H("#1d5a34"))
    c.bevel(0.2, 0.2)
    return c


# ================= furniture =================
def sculpture():
    """The lobby's sculpture: three red blades going up out of a black block"""
    c = C()
    c.rect(8, 24, 23, 29, BLACK)
    c.line(8, 24, 23, 24, GREY)
    c.rect(13, 27, 18, 27, BRASS)
    for pts, col in (([(9, 23), (12, 23), (15, 6), (12, 9)], RED_LO), ([(13, 23), (17, 23), (21, 2), (17, 6)], RED), ([(18, 23), (21, 23), (25, 12), (22, 14)], RED_LO)):
        c.poly(pts, col)
        c.line(*pts[0], *pts[3], RED_HI)
    c.outline(INK)
    return c


def shredder(t):
    c = C()
    c.rect(8, 14, 23, 29, COAL)
    c.rect(9, 19, 22, 28, H("#3a4650"))
    for i in range(24):
        x, y = 10 + (i * 7) % 12, 21 + (i * 5) % 7
        c.p(x, y, WHITE if i % 5 else RED)
        c.p(x, y + 1, PALE)
    c.rect(7, 12, 24, 17, GREY)
    c.rect(10, 13, 21, 13, INK)
    c.rect(12, 7 + t * 2, 19, 13, WHITE)
    c.line(13, 9 + t * 2, 18, 9 + t * 2, PALE)
    c.line(13, 11 + t, 17, 11 + t, PALE)
    c.p(22, 15, GREEN if t else RED_HI)
    c.bevel(0.2, 0.25)
    c.outline(INK)
    return c


def fish_tank(t):
    c = C()
    c.rect(3, 26, 28, 30, BLACK)
    c.line(3, 26, 28, 26, GREY)
    c.rect(3, 7, 28, 25, GREY)
    c.rect(4, 8, 27, 24, H("#0f2c3c"))
    for y in range(8, 25):
        c.line(4, y, 27, y, mix(H("#2f7f96"), H("#0f2c3c"), (y - 8) / 17))
    c.rect(4, 23, 27, 24, H("#c04a3a"))
    for x in (7, 9, 22, 24):
        for y in range(16 + x % 3, 23):
            c.p(x + (1 if (y + t) % 4 < 2 else 0), y, H("#3f8a4c"))
    # one fish, all jaw. There used to be others
    x = (9, 13, 16, 12)[t]
    f = 1 if t < 2 else -1
    c.ellipse(x + 3, 14, 3.4, 2.4, H("#8a2a30"))
    c.ellipse(x + 3 + f, 15, 2.2, 1.2, H("#d8643c"))
    tail = x + 3 - f * 5
    c.line(tail, 12, tail, 16, H("#8a2a30"))
    c.p(tail + f, 14, H("#8a2a30"))
    c.p(x + 3 + f * 2, 13, H("#fff3a0"))
    c.p(x + 3 + f * 3, 15, WHITE)
    c.p(20 + t % 2, 20 - t * 3, H("#bfeaf4"))
    c.line(5, 9, 5, 20, H("#9fd8e6"))
    c.rect(3, 5, 28, 7, BLACK)
    c.line(6, 7, 25, 7, H("#eafcff"))
    return c


def espresso(t):
    c = C()
    c.rect(6, 10, 25, 27, GREY)
    c.rect(6, 10, 25, 12, BRASS)
    c.line(6, 10, 25, 10, BRASS_HI)
    c.rect(8, 17, 23, 25, INK)
    c.rect(6, 26, 25, 28, COAL)
    c.rect(10, 14, 12, 18, PALE)
    c.rect(19, 14, 21, 18, PALE)
    c.p(15, 15, RED_HI); c.p(16, 15, GREEN)
    for x in (10, 19):
        c.rect(x, 22, x + 3, 25, WHITE)
        c.line(x, 22, x + 3, 22, H("#4a2a18"))
    c.line(11, 19, 11, 21, H("#6b3a1c"))
    if t:
        c.line(20, 19, 20, 21, H("#6b3a1c"))
    for k in range(3):
        c.p(12 + (k + t) % 2, 7 - k * 2 + t, H("#d8dce4", 150))
        c.p(19 + (k + t + 1) % 2, 8 - k * 2 - t, H("#d8dce4", 150))
    c.outline(INK)
    return c


def polygraph(t):
    c = C()
    c.rect(2, 16, 29, 25, GREY)
    c.line(2, 16, 29, 16, PALE)
    c.rect(4, 26, 6, 30, INK); c.rect(25, 26, 27, 30, INK)
    c.rect(4, 8, 22, 18, COAL)
    c.rect(5, 9, 21, 17, WHITE)
    for k, col in enumerate((RED, INK, H("#2a50a0"))):
        for x in range(5, 22):
            amp = (3 if (x + t * 4) % 12 in (3, 4) and k == 0 else 1)
            c.p(x, 11 + k * 2 + round(math.sin((x + t * 4) * 1.3 + k) * amp * 0.6), col)
    c.rect(24, 12, 28, 18, BLACK)
    c.p(25, 13, RED_HI if t % 2 else RED_LO); c.p(27, 13, AMBER); c.p(25, 16, PALE); c.p(27, 16, PALE)
    c.line(23, 19, 18, 22, INK); c.line(18, 22, 10, 21, INK)
    c.rect(7, 20, 10, 22, RED_LO)
    c.outline(INK)
    return c


def partition(d):
    """A cubicle wall along one side of a tile: south, north, east, west"""
    c = C()
    cloth, top = H("#4a4048"), H("#8d8690")
    if d in (0, 1):
        y = 24 if d == 0 else 0
        c.rect(0, y, 31, y + 7, cloth)
        c.rect(0, y, 31, y + 1, top)
        c.line(0, y + 7, 31, y + 7, INK)
        c.line(15, y + 2, 15, y + 7, H("#3a3238"))
        if d == 1:
            c.rect(5, 2, 9, 6, H("#e8d870"))
            c.rect(20, 3, 25, 6, WHITE)
            c.line(21, 4, 24, 4, PALE)
    else:
        x = 28 if d == 2 else 0
        c.rect(x, 0, x + 3, 31, top)
        c.line(x if d == 2 else x + 3, 0, x if d == 2 else x + 3, 31, cloth)
        c.line(x + 3 if d == 2 else x, 0, x + 3 if d == 2 else x, 31, INK)
    return c


def projection(t):
    """What hangs over the boardroom table: a world, sliced like a pie"""
    c = C()
    ox, oy = 15.5, 13
    for y in range(32):
        for x in range(32):
            d = math.hypot(x - ox, y - oy)
            if d <= 10.5:
                a = (math.degrees(math.atan2(y - oy, x - ox)) + 360 + t * 15) % 360
                col = RED if a < 150 else H("#4f8fe6") if a < 230 else H("#d9a520") if a < 290 else H("#35c0b0")
                edge = d > 9.4
                c.p(x, y, (col[:3] + (230,)) if edge else (mix(col, WHITE, 0.15)[:3] + (110 if (y + t) % 2 else 150,)))
    for i in range(7):
        w = 1 + i * 0.6
        c.line(ox - w, 25 + i * 0.7, ox + w, 25 + i * 0.7, H("#ff8a80", 60))
    c.line(12, 30, 19, 30, RED_HI)
    c.line(13, 31, 18, 31, BLACK)
    return c


def core_rack():
    """Drill cores from five worlds, standing in a rack with the price tied to each"""
    c = C()
    c.rect(3, 5, 28, 29, COAL)
    c.rect(4, 6, 27, 27, INK)
    for k, cols in enumerate((("#6aa05a", "#5a4632"), ("#dff1ff", "#8fb0c8"), ("#a060d8", "#50306a"), ("#e8a050", "#a86a30"), ("#c8c8d0", "#707080"))):
        x = 5 + k * 5
        for y in range(8, 26):
            c.rect(x, y, x + 2, y, H(cols[(y // 3 + k) % 2]))
            c.p(x, y, lighten(c.get(x, y), 0.3))
        c.rect(x, 20, x + 3, 22, WHITE)
        c.p(x + 1, 21, RED)
    c.rect(3, 27, 28, 29, GREY)
    c.bevel(0.15, 0.2)
    return c


def exhibit_case():
    """The first contract: under glass, with most of it blacked out"""
    c = C()
    c.rect(5, 18, 26, 30, BLACK)
    c.line(5, 18, 26, 18, BRASS)
    c.rect(9, 23, 22, 25, BRASS)
    c.rect(5, 5, 26, 17, H("#24343c"))
    c.poly([(9, 7), (22, 7), (23, 16), (8, 16)], H("#efe6cc"))
    for y in (9, 11, 13):
        c.line(10, y, 21, y, INK)
    c.p(14, 11, PALE); c.p(15, 11, PALE)
    c.rect(19, 14, 21, 16, RED)
    c.line(6, 5, 6, 17, GLASS_HI); c.line(7, 5, 10, 5, GLASS_HI); c.line(23, 6, 25, 9, GLASS_HI)
    c.rect(4, 4, 27, 4, BRASS)
    c.outline(INK)
    return c


# ================= clothes =================
SHIRT, TIE, CHAR, CHAR_LO = H("#e8e4de"), H("#c4242c"), H("#3c3c46"), H("#26262e")


def lapels(x, y, d):
    """The shirt and tie in a jacket's opening, or nothing where the jacket is closed"""
    if d == 0 and 11 <= y <= 16:
        half = (17 - y) // 2
        if x in (15, 16) and y >= 11:
            return TIE if x == 15 or y > 12 else darken(TIE, 0.2)
        if abs(x - 15.5) <= half:
            return SHIRT
    return None


def contractor(x, y, d):
    return lapels(x, y, d) or (INK if y == 20 else CHAR_LO if y > 20 and (d in (0, 1)) and x in (15, 16) else H("#6a6a78") if d == 0 and y == 13 and x == 19 else CHAR)


def director(x, y, d):
    if d == 0 and 11 <= y <= 19 and 13 <= x <= 18:
        if x in (15, 16) and y <= 14:
            return SHIRT if x == 15 and y == 11 else TIE
        if y <= 12:
            return SHIRT
        return BRASS if x == 16 and y in (15, 17) else H("#7a1a22")
    if y == 20:
        return BRASS if d == 0 and x in (15, 16) else INK
    if not sleeve(x, d) and x % 2 == 0:
        return H("#4a4a58")
    return H("#1c1c24")


def deputy(x, y, d):
    return lapels(x, y, d) or (INK if y == 20 else BRASS if y == 17 and sleeve(x, d) else H("#5a1a24") if y < 20 else H("#241c22"))


def route(x, y, d):
    """The pilot's: a black shirt, brass on the shoulders and one red line down the trouser"""
    if y == 11 and ((d in (0, 1) and (x <= 12 or x >= 19)) or d > 1):
        return BRASS
    if d == 0 and x in (15, 16) and 11 <= y <= 17:
        return TIE
    if y == 20:
        return BRASS_LO
    if y > 20 and ((d in (0, 1) and x in (12, 19)) or (d > 1 and x == 15)):
        return RED
    return H("#24242c") if y > 20 else H("#34343e")


def technician(x, y, d):
    if y in (16, 17) and (not sleeve(x, d)) or (sleeve(x, d) and y == 15) or y == 26:
        return AMBER if (x + y) % 4 < 2 else INK
    if y == 20:
        return H("#6b4a2b")
    if d == 0 and x == 15 and y < 20:
        return PALE
    if d == 0 and y == 13 and 17 <= x <= 19:
        return RED
    return H("#4c4650")


def physician(x, y, d):
    if d == 0 and (x, y) in ((18, 12), (17, 13), (18, 13), (19, 13), (18, 14)):
        return RED
    if y >= 20:
        return INK if y == 20 else CHAR_LO
    if sleeve(x, d) and y >= 17:
        return RED
    if d == 0 and x in (15, 16) and y <= 12:
        return H("#26262e")
    return H("#dcdce0")


def analyst(x, y, d):
    if sleeve(x, d) and y >= 16:
        return None  # sleeves rolled: the figures were late
    if y == 20:
        return H("#4a321c")
    if y > 20:
        return H("#4a4656")
    if d == 0 and x in (15, 16) and 11 <= y <= 18:
        return TIE
    if d < 2 and x in (12, 19):
        return H("#2a2a32")
    return H("#d6dce8")


def agent(x, y, d):
    """A suit's shirt and tie, with webbing over it and knee pads under"""
    if y in (17, 18) and not sleeve(x, d):
        return H("#6a5a3a") if x % 3 else H("#443a26")
    if d < 2 and x in (12, 13, 18, 19) and 11 <= y <= 16:
        return H("#5c5034")
    if d == 0 and x in (15, 16) and y <= 16:
        return TIE
    if y == 20:
        return INK
    if y in (25, 26):
        return GREY
    if y > 20:
        return H("#1e1e26")
    return H("#4a4a54") if not sleeve(x, d) else H("#3a3a44")


def intern(x, y, d):
    if d == 0 and y in (11, 12, 13, 14) and x in (14 + (y - 11) // 2, 17 - (y - 11) // 2):
        return RED  # the lanyard
    if d == 0 and 15 <= x <= 16 and 15 <= y <= 17:
        return H("#ffffff") if y != 16 else H("#2a50a0")
    if y == 20:
        return H("#5a4632")
    if y > 20:
        return H("#8a7a62")
    if speck(x, y, 23) == 0 and y > 14:
        return H("#a88a60")  # coffee
    return H("#cfd4c8")


UNIFORMS = [("contractor", contractor), ("director", director), ("deputy", deputy), ("route", route), ("technician", technician), ("physician", physician), ("analyst", analyst), ("agent", agent), ("intern", intern)]


def coat(kind):
    def paint(x, y, d):
        """A business jacket with plates let into it: the seams of them show if you know to look"""
        if kind == "agent":
            if d == 1 and y in (15, 16) and 12 <= x <= 19:
                return H("#e8e4de") if (x + y) % 2 else RED
            if y in (14, 19) and not sleeve(x, d):
                return INK
            return H("#34343e") if not sleeve(x, d) else H("#2a2a33")
        if d < 2 and y == 13 and (x <= 12 or x >= 19):
            return BRASS
        return H("#5a1218") if (y in (15, 19) and not sleeve(x, d)) else H("#1e1a22")
    return paint


def clothes():
    worn, items = [], []
    for state, painter in UNIFORMS:
        worn.append((state, 4, [cut_cloth(sheet_frame("mob/uniform", "white", d)[0], painter, d) for d in range(4)], None, 0))
        items.append((state, 1, [cut_cloth(sheet_frame("obj/clothing/uniforms", "white", 0)[0], painter, 0, 2)], None, 0))
    for state, kind in (("jacket_agent", "agent"), ("jacket_board", "board")):
        worn.append((state, 4, [cut_cloth(sheet_frame("mob/suit", "suitjacket_black", d)[0], coat(kind), d) for d in range(4)], None, 0))
        items.append((state, 1, [cut_cloth(sheet_frame("obj/clothing/suits", "suitjacket_black", 0)[0], coat(kind), 0)], None, 0))
    return worn, items


def main():
    things = [("mark_%d" % i, 1, [im], None, 0) for i, im in enumerate(mark())]
    things += [("name_0", 1, [name_plate(0)], None, 0), ("name_1", 1, [name_plate(1)], None, 0)]
    things += [("poster_" + k, 1, [poster(k)], None, 0) for k in ("growth", "team", "silence", "time", "hang", "sign")]
    things += [
        ("ticker", 1, [ticker(t) for t in range(15)], 3, 0),
        ("org_chart", 1, [org_chart()], None, 0),
        ("punch_clock", 1, [punch_clock(0), punch_clock(1)], 5, 0),
        ("sculpture", 1, [sculpture()], None, 0),
        ("shredder", 1, [shredder(0), shredder(1)], 4, 0),
        ("fish_tank", 1, [fish_tank(t) for t in range(4)], 6, 0),
        ("espresso", 1, [espresso(0), espresso(1)], 4, 0),
        ("polygraph", 1, [polygraph(t) for t in range(3)], 3, 0),
        ("partition", 4, [partition(d) for d in range(4)], None, 0),
        ("projection", 1, [projection(t) for t in range(6)], 3, 0),
        ("core_rack", 1, [core_rack()], None, 0),
        ("exhibit_case", 1, [exhibit_case()], None, 0),
    ]
    worn, items = clothes()
    made = [write("fr_syndicate", 32, things), write("fr_syndicate_clothes", 32, items), write("fr_syndicate_clothes_worn", 32, worn)]
    index_path = os.path.join(ICONS, "_index.json")
    index = json.load(open(index_path))
    merged = sorted(set(index) | set(made))
    if merged != index:
        json.dump(merged, open(index_path, "w"), indent=0)
        print("added to the icon index")


if __name__ == "__main__":
    main()
