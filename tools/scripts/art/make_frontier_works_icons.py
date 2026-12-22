#!/usr/bin/env python3
"""Draws what a crew builds beside a marker it holds (docs/2026-12-21-frontier.md, server/src/game/frontier/works.ts)
into client/public/assets/icons/vm/space/fr_works.png, 64 pixels square: a signal mast that turns its dish and winks, an
auger that never quite finishes, and a landing beacon with a running ring of lights; each at work in the four factions'
colours, dark, and wrecked. fr_work_cases.png has the crates they come in. Every pixel is drawn here.

Run it from anywhere: python3 tools/scripts/art/make_frontier_works_icons.py
"""
import json
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_frontier_sentry_icons import COLOURS, EYES  # noqa: E402
from make_frontier_ship_icons import DARK, DEEP, INK, IRON, STEEL, WHITE, box, glow, hcyl, shade, vcyl  # noqa: E402
from make_space_icons import C, H, ICONS, darken, lighten, write  # noqa: E402

YELLOW = H("#e0ac2a")
DIRT = H("#6b5340")


def feet(c, pts):
    for x, y in pts:
        c.rect(x - 2, y, x + 2, y + 1, DARK), c.rect(x - 2, y, x + 1, y, STEEL)


# ---- the mast ----
def mast(side, t, lit=True):
    """A lattice tower on three stays. The dish swings through four positions, and the lamp at the top winks"""
    paint, eye = H(COLOURS[side]), H(EYES[side])
    c = C(64, 64)
    # Stays, thin, down to pegs
    for x in (12, 52):
        c.line(32, 16, x, 59, darken(IRON, 0.25)), c.rect(x - 1, 58, x + 1, 61, DARK)
    # Two rails, drawing together, laced across
    for y in range(12, 60):
        w = 2 + (y - 12) * 5 / 48
        c.p(32 - w, y, lighten(STEEL, 0.25)), c.p(32 - w + 1, y, STEEL)
        c.p(32 + w, y, darken(IRON, 0.1)), c.p(32 + w - 1, y, IRON)
    y = 14
    while y < 58:
        w = 2 + (y - 12) * 5 / 48
        c.line(32 - w, y, 32 + w, y + 5, IRON), c.line(32 + w, y, 32 - w, y + 5, darken(IRON, 0.3))
        y += 6
    # The hut at its foot, with a window that is somebody's meter
    box(c, 22, 48, 42, 61, 51, paint)
    c.rect(25, 54, 31, 58, DEEP)
    for i, x in enumerate(range(26, 31)):
        c.rect(x, 57 - ((i * 7 + t * 3) % 4 if lit else 0), x, 57, eye if lit else DARK)
    c.rect(34, 53, 39, 61, darken(paint, 0.45)), c.p(38, 57, YELLOW)
    c.line(22, 61, 42, 61, darken(paint, 0.6))
    # The dish: broad, half turned, edge on, half turned the other way
    k = t % 4
    w = (8, 5, 1.6, 5)[k]
    off = (0, -3, -5, 3)[k]
    c.ellipse(32 + off, 21, w + 1, 9, darken(IRON, 0.35)), c.ellipse(32 + off, 21, w, 8, lighten(paint, 0.55))
    if w > 2:
        c.ellipse(32 + off + 0.8, 22, w * 0.7, 6, lighten(paint, 0.25)), c.ellipse(32 + off + 1.2, 22.6, w * 0.4, 3.6, paint)
        c.line(32 + off, 21, 32 + off, 25, DARK), c.rect(32 + off - 1, 20, 32 + off + 1, 21, YELLOW)
    c.rect(31, 5, 32, 12, STEEL), c.rect(30, 3, 33, 5, darken(IRON, 0.2))
    c.outline(INK)
    if lit:
        on = k in (0, 1)
        c.rect(30, 3, 33, 4, WHITE if on else darken(eye, 0.4))
        if on:
            glow(c, 31.5, 3.5, 6, eye, 0.7)
    return c


# ---- the auger ----
def auger(side, t, lit=True):
    """A derrick with a screw in it as thick as a man, a hopper, and a heap that has been somewhere darker"""
    paint, eye = H(COLOURS[side]), H(EYES[side])
    c = C(64, 64)
    rnd = random.Random(4)
    # What has come up
    for x in range(8, 58):
        top = 60 - 5 * max(0, 1 - ((x - 32) / 25) ** 2)
        for y in range(int(top), 63):
            c.p(x, y, shade(DIRT, 0.5 - (y - top) * 0.25 + rnd.uniform(-0.3, 0.3)))
    # The screw: a dark shaft and a bright flight that climbs it
    for y in range(20, 60):
        for x in range(27, 38):
            n = (x - 32) / 5.5
            turn = (y + x * 0.6 - (t * 2 if lit else 0)) % 8
            c.p(x, y, shade(STEEL if turn < 3.2 else darken(IRON, 0.35), 0.75 - abs(n + 0.35) * 1.25))
    for x in range(24, 41):
        c.p(x, 59, darken(DIRT, 0.35)), c.p(x, 60, darken(DIRT, 0.5))
    # Legs and cross-ties
    for x0, x1, col in ((22, 13, STEEL), (42, 51, IRON)):
        for d in range(3):
            c.line(x0 + d - 1, 14, x1 + d - 1, 60, (lighten(col, 0.25), col, darken(col, 0.4))[d])
    for y in (30, 44):
        w = 10 + (y - 14) * 9 / 46
        hcyl(c, 32 - w, 26, y, 1, YELLOW), hcyl(c, 38, 32 + w, y, 1, YELLOW)
        for x in list(range(int(32 - w), 26, 4)) + list(range(39, int(32 + w), 4)):
            c.rect(x, y - 1, x + 1, y + 1, INK)
    feet(c, ((13, 60), (51, 60)))
    # The head: a motor in the crew's colours, with a stack
    jolt = (0, 1, 0, 0)[t % 4] if lit else 0
    box(c, 20, 6 + jolt, 44, 19 + jolt, 10 + jolt, paint)
    c.rect(24, 13 + jolt, 31, 16 + jolt, DEEP)
    for i in range(4):
        c.p(25 + i * 2, 14 + jolt, eye if lit and (i + t) % 4 < 2 else DARK), c.p(25 + i * 2, 15 + jolt, darken(eye, 0.4) if lit else DARK)
    c.ellipse(38, 14.5 + jolt, 3, 3, DARK), c.ellipse(38, 14.5 + jolt, 2, 2, STEEL)
    a = t * math.pi / 4
    c.line(38 - 2 * math.cos(a), 14.5 + jolt - 2 * math.sin(a), 38 + 2 * math.cos(a), 14.5 + jolt + 2 * math.sin(a), DARK)
    vcyl(c, 1 + jolt, 6 + jolt, 40, 1.6, IRON)
    # The hopper it all goes into
    c.poly([(44, 46), (60, 46), (57, 60), (47, 60)], paint)
    for x in range(44, 61):
        c.p(x, 46, lighten(paint, 0.4))
    c.line(58, 48, 56, 59, darken(paint, 0.45)), c.line(47, 53, 58, 53, darken(paint, 0.35))
    c.ellipse(52, 45, 6, 2, DIRT), c.ellipse(50, 44, 3, 1.4, lighten(DIRT, 0.25)), c.p(54, 44, YELLOW), c.p(49, 43, H("#a8d8ff"))
    c.outline(INK)
    if lit:
        for i in range(3):
            r = 1 + i * 0.8
            y = 0 - i * 1 + jolt
            c.ellipse(41 + i * 4 + (t + i) % 2, y + 1, r, r * 0.7, (150, 145, 140, 150 - i * 45))
        for i in range(5):
            x = 25 + (i * 5 + t * 3) % 15
            c.p(x, 57 - (i * 3 + t * 2) % 6, lighten(DIRT, 0.35))
    return c


# ---- the beacon ----
def beacon(side, t, lit=True):
    """A plate for coming down on: a ring of lights that runs, chevrons in, and a post to one side that says who for"""
    paint, eye = H(COLOURS[side]), H(EYES[side])
    c = C(64, 64)
    c.ellipse(32, 40, 28, 20, DARK), c.ellipse(32, 38, 28, 20, IRON), c.ellipse(32, 38, 26, 18.4, STEEL), c.ellipse(32, 38.6, 25, 17.6, darken(IRON, 0.12))
    c.ellipse(32, 38, 17, 12, YELLOW), c.ellipse(32, 38, 15, 10.6, darken(IRON, 0.2))
    c.ellipse(32, 38, 9, 6.4, paint), c.ellipse(32, 38, 7.4, 5, darken(paint, 0.45)), c.ellipse(32, 38, 2.4, 1.7, lighten(paint, 0.4))
    # Plates and rivets
    for a in range(0, 360, 45):
        x, y = math.cos(math.radians(a)), math.sin(math.radians(a))
        c.line(32 + x * 18.5, 38 + y * 13, 32 + x * 25, 38 + y * 17.6, darken(IRON, 0.4))
    # Chevrons, pointing in
    for dx, dy in ((0, -1), (0, 1), (-1, 0), (1, 0)):
        for i in range(3):
            if dx:
                c.p(32 + dx * (13 - i), 38 - i, WHITE), c.p(32 + dx * (13 - i), 38 + i, WHITE)
            else:
                c.p(32 - i, 38 + dy * (9.4 - i * 0.8), WHITE), c.p(32 + i, 38 + dy * (9.4 - i * 0.8), WHITE)
    lamps = [(32 + math.cos(math.radians(a)) * 21.6, 38 + math.sin(math.radians(a)) * 15.2, i) for i, a in enumerate(range(22, 382, 45))]
    for x, y, i in lamps:
        c.rect(int(x) - 1, int(y) - 1, int(x) + 1, int(y) + 1, DARK)
    # The post
    vcyl(c, 12, 30, 54, 1.4, STEEL), c.rect(51, 29, 57, 31, DARK)
    c.poly([(44, 8), (53, 6), (53, 14), (44, 15)], paint), c.line(44, 8, 53, 6, lighten(paint, 0.45)), c.line(44, 15, 53, 14, darken(paint, 0.45))
    c.rect(47, 9, 50, 12, lighten(paint, 0.6))
    c.rect(53, 9, 55, 11, darken(IRON, 0.2))
    c.outline(INK)
    if lit:
        for x, y, i in lamps:
            on = (i - t) % 4 == 0
            c.p(int(x), int(y), WHITE if on else darken(eye, 0.35))
            if on:
                glow(c, int(x), int(y), 5, eye, 0.75)
        c.p(54, 9, WHITE if t % 2 else eye)
        glow(c, 54, 9, 4 + t % 2, eye, 0.6)
    return c


def broken(im, seed):
    """Whatever it was, with bites out of it, scorched, and leaning"""
    rnd = random.Random(seed)
    c = C(64, 64)
    lean = {1: 0.22, 2: 0.10, 3: 0.0}[seed]
    for y in range(64):
        for x in range(64):
            p = im.im.getpixel((x, y))
            if p[3] < 200:
                continue
            c.p(x + (60 - y) * lean, y + (60 - y) * lean * 0.9, darken(p, 0.45))
    for _ in range(5):
        cx, cy, r = rnd.randint(18, 46), rnd.randint(18, 50), rnd.randint(2, 5)
        for y in range(cy - r, cy + r + 1):
            for x in range(cx - r, cx + r + 1):
                d = math.hypot(x - cx, y - cy) + rnd.uniform(-0.8, 0.8)
                if d < r - 1.2 and seed != 3:
                    c.p(x, y, (0, 0, 0, 0))
                elif d < r and c.solid(x, y):
                    c.p(x, y, DEEP)
    for _ in range(6):
        x, y = rnd.randint(16, 48), rnd.randint(24, 54)
        if c.solid(x, y):
            c.p(x, y, rnd.choice((H("#ff9a3a"), H("#ff5a28"), H("#ffd76a"))))
    c.outline(INK)
    return c


def case(kind):
    """The crate it comes in, with a picture on the lid for whoever lost the instructions"""
    wood, band = H("#8a6b45"), {"mast": H("#6fa8e8"), "auger": H("#d98a3a"), "beacon": H("#7ee0a8")}[kind]
    c = C()
    for y in range(10, 27):
        for x in range(3, 29):
            c.p(x, y, shade(wood, (0.7 if y < 15 else 0.1) - (0.25 if (x - 3) % 6 == 5 else 0)))
    c.line(3, 15, 28, 15, darken(wood, 0.5))
    c.rect(5, 10, 7, 26, band), c.rect(24, 10, 26, 26, band), c.line(7, 10, 7, 26, darken(band, 0.35)), c.line(26, 10, 26, 26, darken(band, 0.35))
    c.rect(11, 16, 20, 25, H("#e9dfc4"))
    if kind == "mast":
        c.line(15, 18, 13, 24, INK), c.line(16, 18, 18, 24, INK), c.ellipse(15.5, 18.5, 2, 1, H("#a83a2a"))
    elif kind == "auger":
        for y in range(18, 25):
            c.line(14, y, 17, y, INK if y % 2 else IRON)
        c.p(15, 25, INK), c.line(12, 17, 19, 17, INK)
    else:
        c.ellipse(15.5, 21, 3.4, 2.4, INK), c.ellipse(15.5, 21, 2.2, 1.4, H("#e9dfc4")), c.p(15, 21, INK), c.p(16, 21, INK)
    c.outline(INK)
    return c


def main():
    draw = {"mast": mast, "auger": auger, "beacon": beacon}
    states, cases = [], []
    for n, (kind, fn) in enumerate(draw.items(), 1):
        for s in COLOURS:
            states.append((f"{kind}_{s}", 1, [fn(s, t) for t in range(4)], 5 if kind == "mast" else 2 if kind == "auger" else 3, 0))
            states.append((f"{kind}_{s}_off", 1, [fn(s, 0, False)], None, 0))
        states.append((f"{kind}_wreck", 1, [broken(fn("nanotrasen", 0, False), n)], None, 0))
        cases.append((f"case_{kind}", 1, [case(kind)], None, 0))
    made = [write("fr_works", 64, states), write("fr_work_cases", 32, cases)]
    path = os.path.join(ICONS, "_index.json")
    index = json.load(open(path))
    merged = sorted(set(index) | set(made))
    if merged != index:
        json.dump(merged, open(path, "w"), indent=0)


if __name__ == "__main__":
    main()
