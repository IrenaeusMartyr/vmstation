#!/usr/bin/env python3
"""Draws what a ship's surgeon has for the worlds' own sicknesses (docs/2026-12-21-frontier.md; server/src/game/frontier/
ailments.ts) into client/public/assets/icons/vm/space:

  physic.png    32x32  the physic case, shut and open, the vials, the five simples, and the eight sicknesses' alerts

Everything is drawn here, every pixel. Run it from anywhere: python3 tools/scripts/art/make_frontier_physic_icons.py
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_frontier_ship_icons import BRASS, INK, IRON, glow, shade  # noqa: E402
from make_space_icons import C, H, ICONS, darken, lighten, mix, write  # noqa: E402

LEATHER = H("#7a4a34")
CREAM = H("#e8dcc0")
GLASS = H("#bfe4e8")
LEAF, FLESH, EARTH, STONE, WATER = H("#6cb552"), H("#cc6a62"), H("#9a6b3e"), H("#9a9fb0"), H("#5aa8e0")


def case(open_):
    c = C()
    if open_:
        c.rect(4, 3, 27, 14, darken(LEATHER, 0.25)), c.rect(6, 5, 25, 13, CREAM), c.line(4, 3, 27, 3, lighten(LEATHER, 0.35))
        # Notes pinned in the lid, and a grid nobody has finished
        for x in range(8, 24, 4):
            c.line(x, 6, x, 12, mix(CREAM, INK, 0.35))
        for y in (6, 9, 12):
            c.line(8, y, 20, y, mix(CREAM, INK, 0.35))
        c.p(10, 7, FLESH), c.p(14, 10, LEAF), c.p(18, 7, FLESH), c.p(18, 11, H("#2a7a30"))
        c.rect(3, 16, 28, 27, LEATHER), c.rect(5, 15, 26, 18, H("#3a2620"))
        for x, col in zip((7, 11, 15, 19, 23), (LEAF, FLESH, EARTH, STONE, WATER)):
            c.rect(x - 1, 13, x + 1, 18, lighten(col, 0.15)), c.line(x - 1, 13, x - 1, 18, lighten(col, 0.6)), c.rect(x - 1, 11, x + 1, 12, BRASS)
    else:
        c.rect(3, 12, 28, 27, LEATHER), c.stroke([(11, 11), (12, 7), (19, 7), (20, 11)], 0.9, darken(LEATHER, 0.35)), c.line(12, 6, 19, 6, lighten(LEATHER, 0.2))
        for y in range(12, 17):
            c.line(3 + (12 == y), y, 28 - (12 == y), y, lighten(LEATHER, 0.22 - (y - 12) * 0.04))
        c.line(3, 17, 28, 17, darken(LEATHER, 0.55))
    c.rect(3, 26, 28, 27, darken(LEATHER, 0.4))
    for x in (3, 27):
        c.rect(x, 25, x + 1, 27, BRASS)
    if not open_:
        c.rect(14, 15, 17, 19, BRASS), c.p(15, 18, INK), c.line(14, 15, 17, 15, lighten(BRASS, 0.5))
    # A green cross would be the harbour's; hers is a leaf
    c.ellipse(15.5 if open_ else 22, 22.5, 3.2, 2.8, CREAM), c.stroke([((14 if open_ else 20.5), 24), ((17 if open_ else 23.5), 21)], 0.8, H("#3f8f3a"))
    c.outline(INK)
    return c


def vial(liquid, sure):
    c = C()
    c.rect(12, 9, 19, 26, GLASS), c.rect(13, 14, 18, 25, liquid), c.line(13, 14, 18, 14, lighten(liquid, 0.5)), c.line(13, 15, 13, 25, lighten(liquid, 0.3)), c.line(18, 15, 18, 25, darken(liquid, 0.3))
    c.rect(13, 5, 18, 8, H("#b08a5a")), c.line(13, 5, 18, 5, H("#d8b98a")), c.rect(11, 8, 20, 9, lighten(GLASS, 0.4))
    c.rect(12, 17, 19, 22, CREAM), c.line(14, 19, 17, 19, INK)
    if sure:
        c.stroke([(13, 20), (15, 22), (18, 18)], 0.7, H("#2a8a34")), c.line(11, 11, 20, 11, H("#d04a4a")), c.rect(19, 12, 21, 15, H("#d04a4a"))
    else:
        c.line(14, 21, 16, 21, INK)
    c.outline(INK)
    if sure:
        glow(c, 15.5, 18, 10, lighten(liquid, 0.3), 0.3)
    return c


def leaf():
    c = C()
    for t in range(-60, 61):
        k = t / 60
        w = 5.5 * (1 - k * k) ** 0.7
        x, y = 15.5 + k * 9, 16 - k * 9
        for s in range(-round(w * 2), round(w * 2) + 1):
            c.p(round(x + s * 0.36), round(y + s * 0.36), shade(LEAF, 0.45 if s < 0 else -0.25))
    c.line(6, 26, 24, 7, lighten(LEAF, 0.55))
    for i in range(4):
        c.line(10 + i * 4, 21 - i * 4, 10 + i * 4, 17 - i * 4, darken(LEAF, 0.3)), c.line(10 + i * 4, 21 - i * 4, 14 + i * 4, 21 - i * 4, darken(LEAF, 0.3))
    c.outline(INK)
    return c


def flesh():
    c = C()
    c.ellipse(15.5, 17, 10, 7.5, FLESH), c.ellipse(14, 15.5, 7.5, 5, lighten(FLESH, 0.2)), c.ellipse(20, 18, 3, 2.6, CREAM), c.ellipse(20, 18, 1.4, 1.2, darken(FLESH, 0.35))
    for pts in ([(8, 14), (12, 12), (16, 13)], [(8, 18), (12, 17), (15, 19)]):
        c.stroke(pts, 0.6, lighten(FLESH, 0.55))
    c.outline(INK)
    return c


def earth():
    c = C()
    for y in range(12, 27):
        w = 3 + (y - 12) * 0.75
        for x in range(round(15.5 - w), round(15.5 + w) + 1):
            c.p(x, y, shade(EARTH, 0.5 - (x - 10) / 14 - (y - 12) / 30 + (0.3 if (x * 7 + y * 5) % 11 == 0 else 0)))
    c.stroke([(16, 13), (15, 9), (18, 6)], 0.6, LEAF), c.ellipse(19, 6, 2, 1.2, LEAF)
    c.outline(INK)
    return c


def stone():
    c = C()
    c.poly([(5, 20), (9, 11), (18, 8), (26, 14), (27, 22), (19, 26), (9, 25)], STONE), c.poly([(9, 11), (18, 8), (16, 16), (8, 18)], lighten(STONE, 0.35)), c.poly([(16, 16), (26, 14), (27, 22), (19, 26)], darken(STONE, 0.3))
    c.line(16, 16, 19, 26, darken(STONE, 0.5))
    for p in ((12, 13), (21, 20), (12, 21)):
        c.p(*p, H("#fff2b0"))
    c.outline(INK)
    return c


def water():
    c = C()
    for y in range(5, 27):
        w = 0.6 + (y - 5) * 0.5 if y < 18 else math.sqrt(max(0, 1 - ((y - 18) / 8.6) ** 2)) * 7.4
        for x in range(round(15.5 - w), round(15.5 + w) + 1):
            c.p(x, y, shade(WATER, 0.45 - (x - 12) / 12))
    c.stroke([(12, 18), (12, 21), (14, 23)], 0.7, H("#e8f8ff"))
    c.outline(INK)
    return c


def tile(color):
    """An alert's plate, with the world's own colour behind"""
    c = C()
    for y in range(1, 31):
        for x in range(1, 31):
            if (x in (1, 30)) and (y in (1, 30)):
                continue
            d = math.hypot(x - 15.5, y - 15.5) / 21
            c.p(x, y, mix(mix(color, H("#1c1a26"), 0.45), H("#14121c"), min(1, d * 1.1)))
    for i in range(2, 30):
        c.p(i, 1, lighten(color, 0.1)), c.p(1, i, color), c.p(i, 30, darken(color, 0.45)), c.p(30, i, darken(color, 0.35))
    return c


SKIN = H("#e0b18e")


def head(c, tint=SKIN, dx=0, dy=0, eyes="open"):
    c.ellipse(15.5 + dx, 16 + dy, 7, 8, tint), c.ellipse(13.5 + dx, 13 + dy, 4, 4, lighten(tint, 0.18))
    for x in (12, 19):
        if eyes == "open":
            c.rect(x + dx, 14 + dy, x + 1 + dx, 16 + dy, INK)
        elif eyes == "shut":
            c.line(x - 1 + dx, 16 + dy, x + 2 + dx, 16 + dy, INK)
        else:
            c.p(x + dx, 14 + dy, INK), c.p(x + 1 + dx, 15 + dy, INK), c.p(x + dx, 16 + dy, INK)


def shivers():
    c = tile(H("#5ed36a"))
    head(c, eyes="tight"), c.ellipse(15.5, 18.5, 2.6, 2, H("#e0605a")), c.p(14, 18, H("#ffc0b0"))
    for x, y in ((5, 8), (25, 10), (6, 22), (26, 21), (23, 5), (9, 5)):
        c.ellipse(x, y, 1.3, 1.3, H("#ffe27a")), c.p(x, y, H("#fff8d0"))
    c.stroke([(18, 21), (22, 24), (26, 25)], 0.7, H("#e8fff0")), c.stroke([(17, 22), (19, 26), (22, 28)], 0.7, H("#e8fff0"))
    return c


def toe():
    c = tile(H("#8fcfef"))
    c.ellipse(13, 19, 6.5, 8.5, H("#8ab4e0")), c.ellipse(12, 16, 4, 5, H("#b4d4f0"))
    for i, (x, y, r) in enumerate(((9, 9, 3), (14, 7.5, 2.3), (18, 9, 2), (21, 11.5, 1.8), (23, 15, 1.6))):
        c.ellipse(x, y, r, r, H("#5a86d8") if i == 0 else H("#8ab4e0")), c.p(round(x), round(y - r + 1), H("#e8f8ff"))
    for x, y in ((25, 24), (6, 26), (26, 6)):
        for a, b in ((1, 0), (0, 1), (1, 1), (1, -1)):
            c.p(x + a, y + b, H("#ffffff")), c.p(x - a, y - b, H("#ffffff"))
    return c


def tongue():
    c = tile(H("#c069ff"))
    c.ellipse(15.5, 11, 10, 5.5, H("#b04a58")), c.ellipse(15.5, 11, 8, 3.8, H("#3a1020")), c.rect(10, 8, 21, 9, H("#f4f0e4"))
    c.ellipse(15.5, 18, 5, 8.5, H("#9a4ae0")), c.ellipse(14, 17, 2.5, 6.5, H("#c08aff")), c.line(15, 12, 16, 24, H("#5a2090"))
    for x, y in ((12, 20), (19, 16), (18, 22)):
        c.p(x, y, H("#ffd0ff"))
    return c


def dreams():
    c = tile(H("#ffb347"))
    head(c, eyes="shut", dy=3)
    for x in (12, 19):
        c.line(x - 1, 19, x + 2, 19, H("#ff9a20"))
    for i in range(26):
        a = i * 0.42
        c.p(round(15.5 + a * 1.1 * math.cos(a)), round(6 + a * 0.36 * math.sin(a)), H("#ffe0a0"))
    for x, y in ((6, 12), (25, 13), (7, 25), (25, 26)):
        c.p(x, y, H("#ff8a1e")), c.p(x + 1, y, H("#ffc46b"))
    return c


def ear():
    c = tile(H("#4aa0c8"))
    c.ellipse(15, 14, 8, 10, SKIN), c.ellipse(15, 24, 4, 4, SKIN), c.ellipse(15.5, 14, 5.5, 7.5, darken(SKIN, 0.3)), c.ellipse(14, 15, 3.6, 5, darken(SKIN, 0.55))
    for k in range(3):
        for x in range(9, 27):
            c.p(x, round(14 + k * 4 + 1.6 * math.sin(x / 2.2 + k)), H("#7fd4ff") if k % 2 else H("#d0f4ff"))
    c.rect(22, 22, 23, 26, H("#7fd4ff")), c.p(22, 21, H("#d0f4ff"))
    return c


def cough():
    c = tile(H("#5ae0b8"))
    head(c, H("#9ac8a8"), dx=-4, eyes="shut"), c.ellipse(13, 20, 1.8, 1.8, H("#24382e"))
    for x, y, r in ((18, 20, 1.6), (22, 18, 2.1), (23, 23, 1.7), (27, 20, 1.5), (26, 14, 1.2)):
        c.ellipse(x, y, r, r, H("#6affc8")), c.p(round(x), round(y - 1), H("#f0fff8"))
    glow(c, 22, 20, 9, H("#6affc8"), 0.55)
    return c


def leans():
    c = tile(H("#e8c890"))
    lean = 0.42
    for y in range(8, 28):
        x = 21 - (y - 8) * lean
        w = 1.5 if y > 20 else 3
        for i in range(round(x - w), round(x + w) + 1):
            c.p(i, y, H("#4a5a8a") if y > 17 else H("#c06a4a"))
    c.ellipse(22.5, 6.5, 3.2, 3.4, SKIN), c.stroke([(17, 13), (10, 9)], 0.9, H("#a0563a")), c.stroke([(20, 13), (27, 15)], 0.9, H("#a0563a"))
    c.line(4, 28, 27, 28, H("#fff0d0"))
    for y in range(8, 27, 3):
        c.p(8, y, H("#fff0d0"))
    return c


def whisper():
    c = tile(H("#b0a898"))
    head(c, H("#c8c0b4"), dx=5, dy=1, eyes="open")
    for x in (17, 24):
        c.rect(x, 15, x + 1, 17, H("#f8f4e8")), c.p(x + 1, 16, INK)
    for k, (x0, y0) in enumerate(((3, 10), (4, 16), (3, 22))):
        for x in range(x0, x0 + 9):
            c.p(x, round(y0 + 1.3 * math.sin(x * 0.9 + k * 2)), H("#fff8e0") if k == 1 else H("#d8d0c0"))
    c.ellipse(6, 5, 2.2, 2.2, H("#d8d0c0")), c.p(5, 5, INK), c.p(7, 5, INK)
    return c


def main():
    still = lambda n, c: (n, 1, [c], None, False)  # noqa: E731
    name = write("physic", 32, [
        still("case", case(False)), still("case_open", case(True)), still("vial", vial(H("#d8a848"), False)), still("vial_sure", vial(H("#58d088"), True)),
        still("leaf", leaf()), still("flesh", flesh()), still("earth", earth()), still("stone", stone()), still("water", water()),
        still("shivers", shivers()), still("toe", toe()), still("tongue", tongue()), still("dreams", dreams()), still("ear", ear()), still("cough", cough()), still("leans", leans()), still("whisper", whisper()),
    ])
    path = os.path.join(ICONS, "_index.json")
    index = json.load(open(path))
    if name not in index:
        json.dump(sorted(set(index) | {name}), open(path, "w"), indent=0)


if __name__ == "__main__":
    main()
