#!/usr/bin/env python3
"""Draws the frontier's sentry gun (docs/2026-12-21-frontier.md, server/src/game/frontier/sentry.ts) into
client/public/assets/icons/vm/space/fr_sentry.png: a tripod with a twin-barrelled head and a painted cowl in each
faction's colour, facing south, north, east and west, idle and firing, and the case it comes in. Every pixel is drawn
here.

Run it from anywhere: python3 tools/scripts/art/make_frontier_sentry_icons.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_frontier_ship_icons import DARK, DEEP, INK, IRON, STEEL, WHITE, hcyl, shade, vcyl  # noqa: E402
from make_space_icons import C, H, ICONS, darken, lighten, write  # noqa: E402

COLOURS = {"nanotrasen": "#3d78d8", "lizard": "#c8961e", "syndicate": "#a82a26", "settlers": "#1f9c84"}
EYES = {"nanotrasen": "#9fd0ff", "lizard": "#ffe07a", "syndicate": "#ff5a48", "settlers": "#7dffe6"}


def tripod(c):
    for x0, y0, x1, y1 in ((16, 19, 7, 28), (16, 19, 25, 28), (16, 19, 16, 30)):
        c.line(x0, y0, x1, y1, IRON), c.line(x0 + 1, y0, x1 + 1, y1, darken(IRON, 0.35)), c.line(x0 - 1, y0, x1 - 1, y1, lighten(IRON, 0.3))
    for x, y in ((7, 28), (25, 28), (16, 30)):
        c.rect(x - 2, y, x + 2, y, DARK), c.rect(x - 1, y - 1, x + 1, y - 1, STEEL)
    c.ellipse(16, 19, 4, 2, DARK), c.ellipse(16, 18, 4, 1.6, STEEL), c.ellipse(15.5, 17.6, 2.4, 0.8, lighten(STEEL, 0.4))


def flare(c, x, y, r):
    for d in range(r, 0, -1):
        col = {1: WHITE, 2: H("#fff2b0"), 3: H("#ffb63a")}.get(d, H("#ff7a28"))
        for i in range(-d, d + 1):
            c.p(x + i, y + (d - abs(i)), col), c.p(x + i, y - (d - abs(i)), col)


def sentry(side, d, firing=False):
    paint, eye = H(COLOURS[side]), H(EYES[side])
    c = C()
    tripod(c)
    kick = 1 if firing else 0
    if d in (2, 3):
        # Drawn facing east; west is the same turned round
        for cy in (9, 13):
            hcyl(c, 17 - kick, 27 - kick, cy, 1.2, STEEL), c.rect(26 - kick, cy - 1, 28 - kick, cy + 1, DARK), c.p(28 - kick, cy, DEEP)
        c.rect(7, 6, 18, 15, paint)
        for y in range(6, 16):
            for x in range(7, 19):
                c.p(x, y, shade(paint, 0.8 - (y - 6) * 0.17))
        c.line(7, 6, 9, 6, (0, 0, 0, 0)), c.p(7, 7, (0, 0, 0, 0)), c.p(18, 15, darken(paint, 0.6))
        c.rect(10, 8, 15, 9, DEEP), c.rect(13, 8, 15, 9, eye), c.p(14, 8, WHITE)
        c.rect(8, 11, 12, 13, darken(paint, 0.45)), c.line(8, 12, 12, 12, darken(paint, 0.65))
        c.rect(4, 8, 7, 14, IRON), c.line(4, 8, 7, 8, lighten(IRON, 0.5)), c.line(4, 14, 7, 14, darken(IRON, 0.4)), c.rect(5, 10, 6, 10, H("#e8b52c")), c.rect(5, 12, 6, 12, H("#e8b52c"))
        c.line(16, 5, 16, 2, STEEL), c.p(16, 1, eye)
    else:
        w = 6
        for y in range(5, 17):
            for x in range(16 - w, 16 + w + 1):
                if (y in (5, 16)) and abs(x - 16) > w - 2:
                    continue
                c.p(x, y, shade(paint, 0.75 - (y - 5) * 0.14 - (0.35 if x > 19 else 0)))
        c.line(22, 4, 22, 2, STEEL), c.p(22, 1, eye)
        if d == 0:
            c.rect(13, 7, 19, 8, DEEP), c.rect(15, 7, 17, 8, eye), c.p(16, 7, WHITE)
            for x in (13, 19):
                c.ellipse(x, 13 + kick, 2, 2, DARK), c.ellipse(x, 13 + kick, 1, 1, STEEL), c.p(x, 13 + kick, INK)
        else:
            for x in (13, 19):
                vcyl(c, 1 + kick, 6, x, 1.1, STEEL), c.rect(x - 1, 1 + kick, x + 1, 2 + kick, DARK)
            c.rect(12, 9, 20, 14, IRON), c.line(12, 9, 20, 9, lighten(IRON, 0.5)), c.line(12, 14, 20, 14, darken(IRON, 0.5))
            for x in (13, 15, 17, 19):
                c.rect(x, 11, x, 12, H("#e8b52c"))
    c.outline(INK)
    if firing:
        if d in (2, 3):
            flare(c, 29, 9, 2), flare(c, 29, 13, 2)
        else:
            for x in (13, 19):
                flare(c, x, 14 if d == 0 else 2, 3 if d == 0 else 2)
    if d == 3:
        c.im = c.im.transpose(0)
    return c


def wreck():
    c = C()
    tripod(c)
    for x, y, r in ((13, 14, 3), (18, 13, 4), (16, 10, 2)):
        c.ellipse(x, y, r, r * 0.8, darken(IRON, 0.35)), c.ellipse(x - 0.6, y - 0.8, r * 0.6, r * 0.4, IRON)
    c.line(18, 12, 26, 8, STEEL), c.line(18, 13, 26, 9, DARK), c.line(12, 14, 6, 17, STEEL)
    c.p(15, 11, H("#ff9a3a")), c.p(19, 14, H("#ffcf5a")), c.p(12, 13, H("#ff6a28"))
    c.outline(INK)
    return c


def case(side):
    paint = H(COLOURS[side])
    c = C()
    for y in range(12, 25):
        for x in range(5, 27):
            c.p(x, y, shade(IRON, 0.7 - (y - 12) * 0.12))
    c.rect(5, 16, 26, 18, paint), c.line(5, 16, 26, 16, lighten(paint, 0.4)), c.line(5, 19, 26, 19, darken(IRON, 0.5))
    for x in (8, 22):
        c.rect(x, 14, x + 2, 20, STEEL), c.p(x + 1, 17, DEEP)
    c.rect(12, 9, 19, 11, DARK), c.rect(13, 10, 18, 11, (0, 0, 0, 0)), c.line(12, 9, 19, 9, STEEL)
    c.rect(14, 20, 17, 22, H("#d8c98a")), c.line(14, 21, 16, 21, H("#6a5a30"))
    c.outline(INK)
    return c


def main():
    states = []
    for s in COLOURS:
        states.append((s, 4, [sentry(s, d) for d in range(4)], None, 0))
        states.append((s + "_firing", 4, [sentry(s, d, True) for d in range(4)], None, 0))
        states.append((s + "_case", 1, [case(s)], None, 0))
    states.append(("wreck", 1, [wreck()], None, 0))
    made = [write("fr_sentry", 32, states)]
    path = os.path.join(ICONS, "_index.json")
    index = json.load(open(path))
    merged = sorted(set(index) | set(made))
    if merged != index:
        json.dump(merged, open(path, "w"), indent=0)


if __name__ == "__main__":
    main()
