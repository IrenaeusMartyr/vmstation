#!/usr/bin/env python3
"""Draws the Snuffers and what they camp in (docs/2026-12-21-frontier.md; server/src/game/frontier/camps.ts) into
client/public/assets/icons/vm/space:

  snuffers.png     32x32  the people who put out lights: a snuffer, a wick and a beadle, four ways and fallen
  camps.png        32x32  their cots, kegs of dark, strongbox, embers and black bunting
  camps_tall.png   32x64  the cold lamp, out and lit again, their standard, and the cage
  camps_big.png    96x64  the tent

The people are put together from the game's own bodies and clothing, as the crews are, with hats and what they carry drawn
here. Everything else is drawn here, every pixel. Run it from anywhere: python3 tools/scripts/art/make_frontier_camps_icons.py
"""
import json
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_frontier_crews_icons import GUN, fallen, person  # noqa: E402
from make_frontier_hires_icons import wide  # noqa: E402
from make_frontier_plant_icons import write_tall  # noqa: E402
from make_frontier_ship_icons import BRASS, INK, IRON, glow, shade, vcyl  # noqa: E402
from make_frontier_town_icons import PAL, hold, skirt, wear  # noqa: E402
from make_space_icons import C, H, ICONS, darken, lighten, mix, write  # noqa: E402

PAL.update({"Q": "#4a4658", "q": "#24212e", "V": "#8f6ad8", "v": "#4a2f86", "Z": "#c9a24a", "z": "#7a5c22"})
PITCH = H("#26232f")
CLOTH = H("#332f3f")
VIOLET = H("#9a6cff")
DEEP = H("#4a2f86")
WARM = H("#ffc864")
PINE = H("#8a6a44")
ASH = H("#6b6672")

CONE = ["....ZZ....", "....Zz....", "...ZZzz...", "...ZZzz...", "..ZZZzzz..", "..ZZZzzz..", ".ZZZZzzzz.", "zzzzzzzzzz"]
CONE_SIDE = ["...ZZ....", "...Zz....", "..ZZzz...", "..ZZzz...", ".ZZZzzz..", ".ZZZzzz..", "ZZZZzzzz.", "zzzzzzzzz"]
BELL = ["....ZZ....", "...ZZZz...", "..ZZZZzz..", ".ZZZZZzzz.", ".ZZZZZzzz.", ".ZZZZZzzz.", "ZZZZZZzzzz", "zzzzzzzzzz", ".kVkkkkVk."]
BELL_BACK = BELL[:-1] + [".kkkkkkkk."]
BELL_SIDE = ["...ZZ....", "..ZZZz...", ".ZZZZzz..", ".ZZZZzz..", "ZZZZZzzz.", "ZZZZZzzz.", "ZZZZZzzzz", "zzzzzzzzz", ".kkkkkVk."]
#  A candle-snuffer on a pole, taller than whoever carries it
POLE = ["..zz...", ".zZZz..", ".zZZz..", "zZZZZz.", "zzzzzz.", "..Bb...", "..Bb...", "..Bb...", "..Bb...", "..Bb...", "..Bb...", "..Bb...", "..Bb...", "..Bb...", "..Bb...", "..Bb...", "..Bb...", "..Bb...", "..Bb...", "..Bb..."]
MACE = [".zZZz..", "zZZZZz.", "zZVVZz.", "zZVVZz.", ".zZZz..", "..Qq...", "..Qq...", "..Qq...", "..ZZ...", "..Qq...", "..Qq...", "..Qq...", "..Qq...", "..Qq...", "..Qq...", "..Qq..."]


def people():
    beak = ("mask", "plaguedoctor")
    coat = lambda c: ("suit", "leathercoat", c)  # noqa: E731
    one = skirt(person("human", "m", "#b08a72", ("uniform", "blackpants"), ("feet", "jackboots"), coat("#6a6478"), beak, ("back", "oxygen")), "#2c2836", 19, 27, 2)
    one = hold(wear(one, (11, 0, CONE), east=(12, 0, CONE_SIDE)), POLE, 2, 11)
    two = person("human", "f", "#d0a88c", ("uniform", "blackpants"), ("feet", "jackboots"), coat("#585264"), beak, ("neck", "stripedredscarf", "#7a5ad0"), GUN("shotgun"), ("back", "oxygen"))
    two = wear(two, (11, 0, CONE), east=(12, 0, CONE_SIDE))
    boss = skirt(person("human", "m", "#a07a60", ("uniform", "blackpants"), ("feet", "jackboots"), coat("#7a6aa8"), beak, ("back", "oxygen")), "#352c52", 18, 28, 4, hem="#c9a24a")
    boss = hold(wear(wide(boss), (11, 0, BELL), (11, 0, BELL_BACK), (12, 0, BELL_SIDE)), MACE, 2, 8)
    return {"snuffer": one, "wick": two, "beadle": boss}


def shadow(c, cx, cy, rx, ry):
    for y in range(int(cy - ry), int(cy + ry) + 1):
        for x in range(int(cx - rx), int(cx + rx) + 1):
            if ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1 and not c.solid(x, y):
                c.p(x, y, (10, 8, 16, 90))


def cold_lamp(lit, t=0):
    """An iron post with a lantern on it that burns the wrong way round: it takes the light out of what is near"""
    c = C(32, 64)
    vcyl(c, 24, 56, 15.5, 2, IRON)
    for y in (28, 40, 52):
        c.rect(12, y, 19, y + 1, BRASS), c.line(12, y, 17, y, lighten(BRASS, 0.4))
    # Three feet, spiked into the ground
    for x in (7, 15, 24):
        c.stroke([(15.5, 54), (x, 60)], 0.9, darken(IRON, 0.25)), c.p(x, 61, lighten(IRON, 0.4))
    # The cage, eight sided, with a snuffer's cone let down on it
    c.rect(8, 11, 23, 24, darken(PITCH, 0.4))
    glass = WARM if lit else DEEP
    for y in range(12, 24):
        for x in range(9, 23):
            d = math.hypot((x - 15.5) / 7, (y - 18) / 6)
            c.p(x, y, mix(lighten(glass, 0.55) if lit else VIOLET, darken(glass, 0.5 if lit else 0.75), min(1, d * (1.05 if lit else 1.25))))
    if lit:
        for dy, w in ((22, 2), (20, 2), (18, 1), (16, 1), (15, 0)):
            c.rect(15 - w + (t % 2) * (w == 1), dy, 16 + w, dy + 1, H("#fff6d8") if w < 2 else H("#ffe08a"))
    else:
        # Something like a flame, hanging down
        for i, (dy, w) in enumerate(((13, 2), (15, 2), (17, 1), (19, 1), (21, 0))):
            sway = round(math.sin(t * math.pi / 2 + i) * 0.7)
            c.rect(15 - w + sway, dy, 16 + w + sway, dy + 1, PITCH if i < 2 else mix(PITCH, VIOLET, 0.35))
    for x in (8, 13, 18, 23):
        c.line(x, 11, x, 24, IRON if x < 20 else darken(IRON, 0.35))
    c.rect(7, 24, 24, 26, darken(IRON, 0.15)), c.line(7, 24, 23, 24, lighten(IRON, 0.35))
    if lit:
        c.poly([(6, 10), (25, 10), (20, 5), (11, 5)], BRASS), c.line(11, 5, 20, 5, lighten(BRASS, 0.5)), c.line(6, 10, 25, 10, darken(BRASS, 0.4))
        c.ellipse(15.5, 3, 1.6, 1.6, BRASS)
    else:
        for y in range(1, 13):
            half = 1 + (y - 1) * 0.72
            for x in range(round(15.5 - half), round(15.5 + half) + 1):
                n = (x - 15.5) / (half + 0.1)
                c.p(x, y, shade(BRASS, 0.6 - abs(n + 0.35) * 1.4))
        c.line(7, 13, 24, 13, darken(BRASS, 0.5))
    c.outline(INK)
    glow(c, 15.5, 18, 15 + (t % 2), WARM if lit else VIOLET, (0.62 if lit else 0.4) + 0.05 * (t % 2))
    shadow(c, 15.5, 60.5, 11, 2.2)
    return c


def standard(t):
    """A black flag with a white candle on it, upside down"""
    c = C(32, 64)
    vcyl(c, 4, 60, 8, 1, PINE)
    c.poly([(8, 1), (6, 5), (10, 5)], BRASS)
    for x in range(10, 29):
        dip = round(math.sin((x - 10) / 4 + t * math.pi / 2) * 1.3 * (x - 9) / 18)
        ragged = 0 if x < 26 else (x * 7 + t) % 3
        for y in range(8 + dip, 27 + dip - ragged):
            v = math.cos((x - 10) / 4 + t * math.pi / 2) * 0.45
            c.p(x, y, shade(CLOTH, v - (0.4 if y > 23 + dip else 0)))
        for y in range(13, 23):
            if x in (17, 18, 19, 20):
                c.p(x, y + dip, H("#d9d3c4") if x < 20 else H("#a49c8c"))
        if x in (18, 19):
            c.p(x, 23 + dip, VIOLET), c.p(x, 24 + dip, DEEP)
        if x in (15, 16, 21, 22):
            c.p(x, 12 + dip, H("#a49c8c"))
    c.outline(INK)
    shadow(c, 8, 60.5, 4, 1.4)
    return c


def cage(full):
    c = C(32, 64)
    c.rect(4, 57, 27, 60, PINE), c.line(4, 57, 27, 57, lighten(PINE, 0.35)), c.rect(4, 60, 27, 60, darken(PINE, 0.45))
    c.rect(5, 26, 26, 56, (16, 14, 22, 150))
    if full:
        # Somebody sitting with their arms round their knees
        skin, wool = H("#c99a78"), H("#7a9a5a")
        c.ellipse(15.5, 40, 3.4, 3.6, skin), c.rect(12, 35, 19, 38, H("#6a4428")), c.p(12, 39, H("#6a4428")), c.p(19, 39, H("#6a4428"))
        c.p(14, 41, INK), c.p(17, 41, INK), c.p(15, 43, darken(skin, 0.35)), c.p(16, 43, darken(skin, 0.35))
        c.ellipse(15.5, 49, 5, 5, wool), c.ellipse(12, 52, 3.4, 4, H("#5a5a74")), c.ellipse(19, 52, 3.4, 4, H("#4a4a62")), c.rect(11, 49, 20, 50, darken(wool, 0.25)), c.p(15, 50, skin), c.p(16, 50, skin)
    for x in (5, 10, 15, 20, 26):
        for y in range(25, 57):
            c.p(x, y, lighten(IRON, 0.3) if x < 16 else IRON)
            if x != 26:
                c.p(x + 1, y, darken(IRON, 0.35)) if full or y % 2 else None
    for y in (25, 41):
        c.rect(4, y, 27, y + 1, IRON), c.line(4, y, 25, y, lighten(IRON, 0.45))
    c.rect(4, 22, 27, 25, PINE), c.line(4, 22, 27, 22, lighten(PINE, 0.35))
    c.rect(21, 42, 25, 46, BRASS), c.p(23, 44, INK), c.line(21, 42, 25, 42, lighten(BRASS, 0.5))
    c.outline(INK)
    shadow(c, 15.5, 60.5, 13, 1.8)
    return c


def tent():
    """Black canvas over a ridge, patched, with the flap tied back and a violet glow inside"""
    c = C(96, 64)
    rnd = random.Random(11)
    ridge = 9
    for y in range(ridge, 60):
        k = (y - ridge) / (60 - ridge)
        sag = 3 * math.sin(k * math.pi)
        x0, x1 = round(26 - 22 * k + sag), round(69 + 22 * k - sag)
        for x in range(x0, x1 + 1):
            # The gable is in front; a slope shows past it on each side
            gable = abs(x - 47.5) <= 6 + 30 * k
            fold = math.sin(x * 0.55 + k * 2.5) * 0.35
            v = (0.15 if gable else (0.35 if x < 48 else -0.65)) + fold - k * 0.35
            c.p(x, y, shade(CLOTH if gable else PITCH, v))
    # The way in
    for y in range(24, 60):
        k = (y - 24) / 36
        for x in range(round(47.5 - 11 * k), round(47.5 + 11 * k) + 1):
            c.p(x, y, mix(DEEP, H("#0c0a12"), min(1, 0.45 + abs(x - 47.5) / 16 + (1 - k) * 0.3)))
        a = round(47.5 - 11 * k)
        for i in range(3):
            c.p(a - i, y, shade(CLOTH, 0.75 - i * 0.35)), c.p(95 - a + i, y, shade(CLOTH, 0.2 - i * 0.35))
    c.ellipse(47.5, 53, 3, 2, darken(VIOLET, 0.1)), c.ellipse(47.5, 52.5, 1.5, 1, lighten(VIOLET, 0.5))
    # Poles, guys and pegs
    c.stroke([(47.5, 4), (47.5, 24)], 0.8, PINE), c.rect(46, 2, 49, 4, BRASS)
    for (ax, ay), (bx, by) in (((26, 11), (2, 58)), ((69, 11), (93, 58))):
        c.line(ax, ay, bx, by, H("#8a8070")), c.rect(bx - 1, by - 1, bx + 1, by + 2, PINE)
    for px, py, col in ((24, 36, "#4d4660"), (66, 41, "#3d4a52"), (33, 20, "#54483c")):
        for y in range(py, py + 7):
            for x in range(px, px + 8):
                if c.solid(x, y):
                    c.p(x, y, mix(c.get(x, y), H(col), 0.75))
        for i in range(0, 8, 2):
            c.p(px + i, py, H("#8a8070")), c.p(px + i, py + 6, H("#8a8070"))
    # A row of dead candles along the hem
    for x in list(range(14, 34, 5)) + list(range(63, 83, 5)):
        if rnd.random() < 0.85:
            h = rnd.randint(2, 4)
            c.rect(x, 59 - h, x + 1, 59, H("#d9d3c4")), c.p(x + 1, 59, H("#a49c8c")), c.p(x, 58 - h, INK)
    c.outline(INK)
    glow(c, 47.5, 50, 17, VIOLET, 0.35)
    shadow(c, 47.5, 60, 45, 3)
    return c


def cot():
    c = C()
    c.rect(4, 12, 27, 24, darken(PINE, 0.2)), c.line(4, 12, 27, 12, lighten(PINE, 0.3))
    c.rect(6, 10, 25, 21, CLOTH), c.line(6, 10, 25, 10, lighten(CLOTH, 0.4)), c.rect(6, 19, 25, 21, darken(CLOTH, 0.35))
    c.rect(6, 9, 11, 15, H("#8a8494")), c.line(6, 9, 11, 9, H("#c4beca")), c.line(6, 15, 11, 15, H("#5a5566"))
    for x in (15, 19, 23):
        c.line(x, 11, x - 1, 18, darken(CLOTH, 0.25))
    for x in (5, 26):
        c.rect(x, 24, x, 27, darken(PINE, 0.45))
    c.outline(INK), shadow(c, 15.5, 27, 12, 1.6)
    return c


def keg(open_=False):
    """What they carry the dark about in"""
    c = C()
    for y in range(8, 28):
        r = 7 + 1.8 * math.sin((y - 8) / 19 * math.pi)
        for x in range(math.ceil(15.5 - r), math.floor(15.5 + r) + 1):
            n = (x - 15.5) / r
            c.p(x, y, shade(H("#4a4152"), 0.75 - abs(n + 0.35) * 1.3 - (0.3 if x % 4 == 0 else 0)))
    for y in (11, 24):
        r = 7.6
        for x in range(8, 24):
            c.p(x, y, shade(BRASS, 0.6 - abs((x - 13) / r)))
    c.ellipse(15.5, 8, 6.5, 2.4, darken(PITCH, 0.3)), c.ellipse(15.5, 8, 4.5, 1.4, DEEP if open_ else CLOTH)
    c.rect(14, 15, 17, 19, H("#d9d3c4")), c.rect(15, 19, 16, 20, VIOLET), c.line(17, 15, 17, 19, H("#a49c8c"))
    c.outline(INK), glow(c, 15.5, 6, 6, VIOLET, 0.3), shadow(c, 15.5, 28, 9, 1.6)
    return c


def strongbox(open_):
    c = C()
    body = H("#3d3a4a")
    c.rect(5, 14, 26, 26, body), c.rect(5, 23, 26, 26, darken(body, 0.35))
    if open_:
        c.rect(5, 6, 26, 12, darken(body, 0.2)), c.line(5, 6, 26, 6, lighten(body, 0.35)), c.rect(6, 12, 25, 15, INK), c.rect(8, 13, 22, 15, BRASS), c.p(10, 13, H("#fff3c0")), c.p(16, 14, H("#fff3c0")), c.p(20, 13, H("#fff3c0"))
    else:
        c.rect(5, 9, 26, 14, lighten(body, 0.12)), c.line(5, 9, 26, 9, lighten(body, 0.45)), c.line(5, 14, 26, 14, INK)
        c.rect(13, 13, 18, 18, BRASS), c.line(13, 13, 18, 13, lighten(BRASS, 0.5)), c.rect(15, 15, 16, 16, INK)
    for x in (8, 23):
        c.rect(x, 9 if not open_ else 15, x + 1, 26, darken(BRASS, 0.25))
    c.outline(INK), shadow(c, 15.5, 27.5, 12, 1.5)
    return c


def embers(t):
    c = C()
    for i in range(9):
        a = i / 9 * 2 * math.pi
        x, y = 15.5 + 9 * math.cos(a), 19 + 5.5 * math.sin(a)
        c.ellipse(x, y, 2.3, 1.7, ASH), c.p(x - 1, y - 1, lighten(ASH, 0.4)), c.p(x + 1, y + 1, darken(ASH, 0.4))
    c.ellipse(15.5, 19, 6.5, 3.6, H("#1a161e"))
    rnd = random.Random(5 + t)
    for _ in range(12):
        x, y = 15.5 + rnd.uniform(-5, 5), 19 + rnd.uniform(-2.4, 2.4)
        c.p(x, y, rnd.choice([VIOLET, DEEP, H("#c9a4ff"), DEEP]))
    for x0, y0, x1, y1 in ((10, 20, 19, 15), (12, 15, 21, 21)):
        c.stroke([(x0, y0), (x1, y1)], 0.9, H("#3a2e2a")), c.line(x0, y0 - 1, x1, y1 - 1, H("#5a4a40"))
    c.outline(INK), glow(c, 15.5, 17, 11 + t % 2, VIOLET, 0.42)
    return c


def bunting():
    c = C()
    for x in range(32):
        y = 6 + round(3 * math.sin(x / 31 * math.pi))
        c.p(x, y, H("#8a8070"))
    for i, x in enumerate(range(1, 30, 6)):
        y = 7 + round(3 * math.sin((x + 2) / 31 * math.pi))
        for k in range(8):
            for xx in range(x + k // 3, x + 5 - k // 3):
                c.p(xx, y + k, shade(CLOTH if i % 2 else DEEP, 0.3 - k * 0.12))
    c.outline(INK)
    return c


def main():
    still = lambda n, c: (n, 1, [c], None, False)  # noqa: E731
    folk = []
    for name, four in people().items():
        folk += [(name, 4, four, None, False), (name + "_dead", 1, [fallen(four)], None, False)]
    names = [
        write("snuffers", 32, folk),
        write("camps", 32, [still("cot", cot()), still("keg", keg()), still("keg_open", keg(True)), still("strongbox", strongbox(False)), still("strongbox_open", strongbox(True)), ("embers", 1, [embers(t) for t in range(4)], 3, 0), still("bunting", bunting())]),
        write_tall("camps_tall", 32, 64, [("lamp_cold", [cold_lamp(False, t) for t in range(4)], 3), ("lamp_lit", [cold_lamp(True, t) for t in range(4)], 2.5), ("standard", [standard(t) for t in range(4)], 3), ("cage_full", [cage(True)], None), ("cage", [cage(False)], None)]),
        write_tall("camps_big", 96, 64, [("tent", [tent()], None)]),
    ]
    path = os.path.join(ICONS, "_index.json")
    index = json.load(open(path))
    new = [n for n in names if n not in index]
    if new:
        json.dump(sorted(set(index) | set(new)), open(path, "w"), indent=0)
    print("indexed", new)


if __name__ == "__main__":
    main()
