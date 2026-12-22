#!/usr/bin/env python3
"""Draws a billy-can and what comes out of it, and the pegs surveyors sight on (docs/2026-12-21-frontier.md;
server/src/game/frontier/mess.ts and trig.ts) into client/public/assets/icons/vm/space:

  mess.png    32x32  the can, on its burner and off, a bowl, the five meals' alerts, and a sight peg

Everything is drawn here, every pixel. Run it from anywhere: python3 tools/scripts/art/make_frontier_mess_icons.py
"""
import json
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_frontier_physic_icons import tile  # noqa: E402
from make_frontier_ship_icons import BRASS, INK, IRON, glow, shade, vcyl  # noqa: E402
from make_space_icons import C, H, ICONS, darken, lighten, mix, write  # noqa: E402

TIN = H("#a8b0bc")
STEW = H("#b86a32")


def can(stew=False, fire=None):
    c = C()
    # Three legs and a ring for the burner
    for x in (8, 15, 22):
        c.line(x, 24, x + (x - 15) // 3, 28, IRON), c.line(x + 1, 24, x + 1 + (x - 15) // 3, 28, darken(IRON, 0.35))
    c.rect(7, 23, 24, 24, darken(IRON, 0.1)), c.line(7, 23, 24, 23, lighten(IRON, 0.35))
    if fire is not None:
        rnd = random.Random(fire)
        for x in range(10, 22):
            h = 3 + rnd.randint(0, 3) - abs(x - 15.5) * 0.3
            for k in range(int(h)):
                c.p(x, 28 - k, (H("#7fc8ff"), H("#ffd060"), H("#ff9a3a"), H("#ff6a2a"))[min(3, k + (x % 2))])
    c.stroke([(8, 12), (9, 5), (15.5, 2.5), (22, 5), (23, 12)], 0.7, darken(TIN, 0.3))
    for y in range(11, 23):
        for x in range(8, 24):
            n = (x - 15.5) / 8
            c.p(x, y, shade(TIN, 0.65 - abs(n + 0.4) * 1.3 - (0.25 if y > 20 else 0)))
    for x, y in ((11, 20), (19, 18), (14, 21), (21, 21)):
        c.p(x, y, darken(TIN, 0.6)), c.p(x, y + 1, darken(TIN, 0.6))
    c.ellipse(15.5, 11, 8, 2.8, lighten(TIN, 0.3)), c.ellipse(15.5, 11, 6.6, 1.9, STEW if stew else H("#2a2c34"))
    if stew:
        for x, y, col in ((12, 11, "#e8a24a"), (16, 10, "#6cb552"), (19, 11, "#f0d090"), (14, 12, "#d0503a")):
            c.p(x, y, H(col)), c.p(x + 1, y, H(col))
    c.outline(INK)
    if stew or fire is not None:
        t = fire or 0
        for k in range(3):
            for y in range(1, 9):
                c.p(round(11 + k * 4.5 + 1.3 * math.sin(y * 0.9 + k * 2 + t * math.pi / 2)), y, (255, 255, 255, 60 + y * 12)) if not c.solid(round(11 + k * 4.5 + 1.3 * math.sin(y * 0.9 + k * 2 + t * math.pi / 2)), y) else None
    if fire is not None:
        glow(c, 15.5, 26, 9, H("#ffb040"), 0.45)
    return c


def bowl():
    c = C()
    for y in range(16, 26):
        w = math.sqrt(max(0, 1 - ((y - 16) / 10.5) ** 2)) * 10
        for x in range(round(15.5 - w), round(15.5 + w) + 1):
            c.p(x, y, shade(H("#b58450"), 0.45 - (x - 10) / 15))
    c.ellipse(15.5, 16, 10, 3.4, H("#d0a068")), c.ellipse(15.5, 16, 8.4, 2.4, STEW)
    for x, y, col in ((11, 16, "#e8a24a"), (15, 15, "#6cb552"), (18, 17, "#f0d090"), (13, 17, "#d0503a"), (20, 15, "#e8a24a")):
        c.p(x, y, H(col)), c.p(x + 1, y, H(col))
    c.stroke([(20, 15), (27, 6)], 0.9, H("#d8b98a")), c.ellipse(27, 5, 2, 2.4, H("#d8b98a"))
    c.outline(INK)
    for k in range(2):
        for y in range(4, 12):
            c.p(round(10 + k * 5 + 1.4 * math.sin(y * 0.8 + k * 2)), y, (255, 255, 255, 40 + y * 12))
    return c


def hearty():
    c = tile(H("#e0604a"))
    c.ellipse(13, 13, 7, 6, H("#b8643a")), c.ellipse(11.5, 11.5, 4, 3, H("#e09a5a")), c.stroke([(17, 17), (24, 24)], 1.3, H("#f4ecd8")), c.ellipse(24, 26, 2, 2, H("#f4ecd8")), c.ellipse(26, 24, 2, 2, H("#f4ecd8"))
    c.rect(22, 6, 24, 12, H("#7ae080")), c.rect(20, 8, 26, 10, H("#7ae080"))
    return c


def brisk():
    c = tile(H("#6cc850"))
    c.poly([(10, 7), (16, 7), (17, 18), (26, 20), (27, 25), (9, 25)], H("#8a5a38")), c.poly([(10, 7), (13, 7), (13, 24), (9, 25)], lighten(H("#8a5a38"), 0.3)), c.rect(8, 25, 28, 27, H("#3a2a20")), c.rect(9, 5, 17, 8, H("#c8a070"))
    for y, x in ((10, 3), (15, 2), (20, 4)):
        c.line(x, y, x + 4, y, H("#e8ffe0"))
    c.stroke([(19, 17), (22, 11), (26, 10)], 0.7, H("#b8f090")), c.ellipse(25, 9, 2.6, 1.8, H("#7ae060"))
    return c


def warming():
    c = tile(H("#ff9a3a"))
    rnd = random.Random(3)
    for x in range(8, 24):
        h = 17 - abs(x - 15.5) * 1.5 + rnd.uniform(-1.5, 1.5)
        for k in range(int(h)):
            f = k / max(h, 1)
            c.p(x, 26 - k, mix(H("#fff0a0"), H("#e8431a"), min(1, f * 0.9 + abs(x - 15.5) / 14)))
    c.ellipse(15.5, 23, 3, 3.5, H("#fff8d0"))
    c.stroke([(7, 27), (24, 25)], 1.2, H("#7a4a2a")), c.stroke([(7, 25), (24, 28)], 1.2, H("#5a3420"))
    return c


def steady():
    c = tile(H("#e87aa8"))
    c.ellipse(11.5, 12.5, 5.5, 5.5, H("#e0486a")), c.ellipse(19.5, 12.5, 5.5, 5.5, H("#e0486a")), c.poly([(6, 14), (25, 14), (15.5, 26)], H("#e0486a")), c.ellipse(10.5, 11, 2.2, 2, H("#ffb0c0"))
    pts = [(3, 17), (10, 17), (12, 12), (15, 23), (18, 15), (20, 17), (28, 17)]
    c.stroke(pts, 0.8, H("#fff4f8"))
    return c


def bright():
    c = tile(H("#d8c04a"))
    for i in range(12):
        a = i / 12 * 2 * math.pi
        c.stroke([(15.5 + 9.5 * math.cos(a), 15.5 + 9.5 * math.sin(a)), (15.5 + 12.5 * math.cos(a), 15.5 + 12.5 * math.sin(a))], 0.7, H("#ffe890"))
    for x in range(6, 26):
        half = 5.2 * math.sqrt(max(0, 1 - ((x - 15.5) / 10) ** 2))
        for y in range(round(15.5 - half), round(15.5 + half) + 1):
            c.p(x, y, H("#fdf8ec"))
    c.ellipse(15.5, 15.5, 4, 4, H("#e8902a")), c.ellipse(15.5, 15.5, 1.8, 1.8, INK), c.p(14, 14, H("#ffffff"))
    return c


def peg(sighted):
    """A brass peg with a fan of glass on top, and a ribbon once somebody has sighted on it"""
    c = C()
    vcyl(c, 13, 28, 15.5, 1.6, BRASS)
    c.poly([(9, 28), (22, 28), (20, 30), (11, 30)], H("#8a8578")), c.line(9, 28, 22, 28, H("#c0baa8"))
    c.poly([(15, 2), (16, 2), (22, 9), (16, 13), (15, 13), (9, 9)], H("#8fe0ff")), c.poly([(15, 2), (9, 9), (15, 13)], H("#d8f8ff")), c.line(9, 9, 22, 9, H("#4a90b8"))
    c.rect(12, 12, 19, 14, lighten(BRASS, 0.2))
    if sighted:
        c.stroke([(17, 17), (22, 18), (24, 22), (27, 21)], 1, H("#ff6a4a")), c.stroke([(17, 18), (20, 21), (21, 26)], 0.9, H("#d8482e")), c.rect(13, 16, 18, 18, H("#ff6a4a"))
    c.outline(INK)
    glow(c, 15.5, 8, 8, H("#8fe0ff"), 0.4)
    return c


def main():
    still = lambda n, c: (n, 1, [c], None, False)  # noqa: E731
    name = write("mess", 32, [
        still("can", can()), ("can_on", 1, [can(True, t) for t in range(4)], 1.5, 0), still("can_ready", can(True)), still("bowl", bowl()),
        still("hearty", hearty()), still("brisk", brisk()), still("warming", warming()), still("steady", steady()), still("bright", bright()),
        still("peg", peg(False)), still("peg_sighted", peg(True)),
    ])
    path = os.path.join(ICONS, "_index.json")
    index = json.load(open(path))
    if name not in index:
        json.dump(sorted(set(index) | {name}), open(path, "w"), indent=0)


if __name__ == "__main__":
    main()
