#!/usr/bin/env python3
"""Draws what Isenmark is built of (docs/2026-12-20-space.md) into client/public/assets/icons/vm/space/isenmark.png.

Everything here is drawn by this script, pixel by pixel, except the igloo wall, which is the original's packed snow
wall with courses of cut blocks laid over it so that it joins up the way that wall does.

  the igloo wall (the twenty corner pieces a joined wall is made of, and one whole block), the hide flap that is an
  igloo's door (shut, opening, closing, open), a sleeping bench under furs, pelts on the floor, a soapstone lamp, a
  hide on its stretching frame, a rack of drying fish, a sled empty and loaded, a split-log bench, a woodpile, cut snow
  blocks, the store pit's hatch, a way pole with its rag, a cairn, a carved post, the landing field's pennant and its
  flare pot, a length of wind fence both ways, a hide windbreak, a grave board, pressure ridges in the lake ice,
  snowdrifts, the steam of the hot spring and a penguin's nest of stones.

Run it from anywhere: python3 tools/scripts/art/make_space_isenmark_icons.py
"""
import json
import math
import os
import random
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_space_icons import C, H, ICONS, darken, lighten, mix, sheet_frame  # noqa: E402

OUT = os.path.join(ICONS, "vm", "space")
INK = H("#1b1a22")
SNOW = H("#f4f8fc")
SNOW_SH = H("#c5d6e8")
SNOW_DK = H("#9fb6cf")
WOOD = H("#8a5a32")
WOOD_DK = H("#5b3a1f")
WOOD_LT = H("#b07a48")
HIDE = H("#b58a5a")
HIDE_DK = H("#7d5a36")
FUR = H("#e9e2d2")
FUR_SH = H("#bdb39c")
ICE = H("#bfe6fb")
ICE_DK = H("#6fa9d6")
STONE = H("#7c8794")
STONE_DK = H("#4f5864")
RED = H("#c4342c")
ORANGE = H("#f08a24")


def snowcap(c, pts, rng=None):
    """Snow lying on the upper edges of what is drawn: a white pixel, with a shaded one under some"""
    for x, y in pts:
        c.p(x, y, SNOW)
        if rng is None or rng.random() < 0.5:
            c.blend(x, y + 1, SNOW_SH, 0.5)


def cap_tops(c, chance=1.0, seed=1):
    """Snow on every pixel that has nothing above it"""
    rng = random.Random(seed)
    src = c.im.copy()
    for x in range(c.w):
        for y in range(c.h):
            if src.getpixel((x, y))[3] > 200:
                if rng.random() < chance:
                    c.p(x, y, SNOW)
                    if y + 1 < c.h and src.getpixel((x, y + 1))[3] > 200 and rng.random() < 0.4:
                        c.p(x, y + 1, SNOW_SH)
                break


def shadow(c, cx, cy, rx, ry):
    """The shadow a thing throws on snow: under it, drawn first"""
    c.ellipse(cx, cy, rx, ry, (120, 150, 185, 70))


# ================= the igloo =================
def igloo_piece(frame):
    """A piece of the packed snow wall with cut blocks on it: courses eight pixels high, the joints staggered"""
    out = frame.copy()
    for y in range(32):
        for x in range(32):
            r, g, b, a = frame.getpixel((x, y))
            if not a:
                continue
            base = (r, g, b, a)
            # Colder and a little bluer than the plain wall
            px = mix(base, H("#e3eef8"), 0.55)
            course = y // 8
            jx = (x + (8 if course % 2 else 0)) % 16
            if y % 8 == 7:
                px = mix(px, SNOW_DK, 0.75)
            elif y % 8 == 0:
                px = mix(px, H("#ffffff"), 0.8)
            elif jx == 15:
                px = mix(px, SNOW_DK, 0.6)
            elif jx == 0:
                px = mix(px, H("#ffffff"), 0.6)
            elif (x * 7 + y * 13) % 23 == 0:
                px = mix(px, SNOW_SH, 0.5)
            out.putpixel((x, y), px)
    return out


IGLOO_STATES = ["1-i", "2-i", "3-i", "4-i", "1-n", "2-n", "3-s", "4-s", "1-w", "2-e", "3-w", "4-e", "1-nw", "2-ne", "3-sw", "4-se", "1-f", "2-f", "3-f", "4-f"]


def igloo_wall():
    states = [(s, 1, [igloo_piece(sheet_frame("turf/walls/snow_wall", s, 0)[0])], None, 0) for s in IGLOO_STATES]
    states.append(("igloo", 1, [igloo_piece(sheet_frame("turf/walls/snow_wall", "snow", 0)[0])], None, 0))
    return states


def hide_door(openness):
    """A hide hung in an arch of snow blocks. openness 0 is shut, 1 is drawn all the way to the left"""
    c = C()
    # The arch: snow jambs and a lintel
    for x0, x1 in ((0, 4), (27, 31)):
        c.rect(x0, 0, x1, 31, H("#e3eef8"))
        for y in range(0, 32, 8):
            c.line(x0, y + 7, x1, y + 7, SNOW_DK)
            c.line(x0, y, x1, y, H("#ffffff"))
    c.rect(0, 0, 31, 5, H("#e3eef8"))
    c.line(0, 5, 31, 5, SNOW_DK)
    c.line(0, 0, 31, 0, H("#ffffff"))
    for x in (9, 20):
        c.line(x, 1, x, 4, SNOW_SH)
    # The pole the hide hangs from
    c.line(4, 6, 27, 6, WOOD_DK)
    c.line(4, 7, 27, 7, WOOD)
    # The hide: full width shut, gathered to the left as it opens
    right = round(26 - 17 * openness)
    for x in range(5, right + 1):
        fold = math.sin((x - 5) * (0.55 + 1.6 * openness)) * (0.5 + 1.5 * openness)
        for y in range(8, 30):
            col = HIDE if (x + y // 3) % 7 else HIDE_DK
            col = mix(col, HIDE_DK, 0.5) if fold < -0.6 else lighten(col, 0.18) if fold > 0.6 else col
            c.p(x, y, col)
        # The ragged fur at its foot
        c.p(x, 30, FUR if x % 3 else FUR_SH)
        if x % 2:
            c.p(x, 31, FUR_SH)
    c.line(right, 8, right, 30, HIDE_DK)
    c.line(5, 8, right, 8, HIDE_DK)
    if openness < 0.2:
        # Stitches down the middle seam, and a toggle
        for y in range(10, 29, 3):
            c.p(15, y, FUR), c.p(16, y + 1, HIDE_DK)
        c.rect(18, 18, 19, 19, H("#e8dcc0"))
    return c


def fur_bed():
    """A sleeping bench of snow under hides and a fur"""
    c = C()
    shadow(c, 16, 27, 14, 3)
    c.rect(2, 10, 29, 26, H("#dfeaf5"))
    c.line(2, 26, 29, 26, SNOW_DK)
    c.line(2, 10, 29, 10, H("#ffffff"))
    # The hide under, the fur over, a rolled pelt for a pillow
    c.rect(3, 11, 28, 24, HIDE)
    c.rect(3, 23, 28, 24, HIDE_DK)
    c.rect(9, 12, 28, 22, FUR)
    rng = random.Random(4)
    for _ in range(40):
        x, y = rng.randint(9, 28), rng.randint(12, 22)
        c.p(x, y, FUR_SH)
    for y in range(12, 23):
        c.p(9, y, FUR_SH if y % 2 else FUR)
        c.p(28, y, FUR_SH)
    c.line(9, 22, 28, 22, FUR_SH)
    c.rect(4, 13, 7, 21, H("#8b6a48"))
    c.line(4, 13, 7, 13, H("#a88560"))
    c.line(4, 21, 7, 21, H("#5c4329"))
    c.outline(H("#6b7f96"))
    return c


def fur_sleeper():
    """The same bench with somebody asleep on it: a head on the rolled pelt, a shape under the fur"""
    c = fur_bed()
    # The sleeper's shape lifts the fur
    c.ellipse(19, 17, 8, 4, lighten(FUR, 0.35))
    c.ellipse(19, 19, 8, 2.5, FUR_SH)
    c.ellipse(19, 16.5, 7, 3, FUR)
    # A head in a fur hood, turned away
    c.ellipse(6, 17, 3, 3.2, H("#6b4a2c"))
    c.ellipse(6.4, 17.2, 2, 2.2, H("#e0b48c"))
    c.p(7, 17, H("#3a2a1c")), c.p(7, 18, H("#c99672"))
    c.line(9, 14, 9, 20, FUR_SH)
    return c


def pelt(kind):
    """A pelt spread on the floor: a bear's, white, or a brown hide"""
    main, dark, light = (FUR, FUR_SH, H("#ffffff")) if kind == 0 else (H("#8b6238"), H("#5d3f20"), H("#a67c4e"))
    c = C()
    # The body and four legs splayed
    c.ellipse(16, 17, 8, 9, main)
    for (ax, ay), (bx, by) in (((10, 11), (4, 6)), ((22, 11), (28, 6)), ((10, 23), (5, 29)), ((22, 23), (27, 29))):
        c.stroke([(ax, ay), (bx, by)], 2.2, main)
    # The head at the top
    c.ellipse(16, 6, 3.5, 3.5, main)
    c.p(13, 3, dark), c.p(19, 3, dark)
    c.p(15, 6, INK), c.p(17, 6, INK), c.p(16, 8, INK)
    rng = random.Random(7 + kind)
    src = c.im.copy()
    for y in range(32):
        for x in range(32):
            if src.getpixel((x, y))[3] and rng.random() < 0.16:
                c.p(x, y, dark if rng.random() < 0.6 else light)
    c.line(16, 11, 16, 24, dark)
    c.outline(darken(dark, 0.45))
    return c


def oil_lamp(t):
    """A soapstone lamp: a shallow bowl of oil with a wick burning along its lip"""
    c = C()
    shadow(c, 16, 25, 9, 3)
    c.ellipse(16, 21, 9, 4.5, STONE_DK)
    c.ellipse(16, 20, 9, 4, STONE)
    c.ellipse(16, 19.5, 7, 2.6, H("#3b2f1e"))
    c.ellipse(15, 19.5, 4, 1.4, H("#6b5428"))
    c.outline(INK)
    # A row of small flames
    for i, x in enumerate((11, 14, 17, 20)):
        h = 3 + ((i + t) % 2)
        for k in range(h):
            c.p(x, 17 - k, H("#ffd65a") if k < h - 1 else H("#ff9a2e"))
        c.p(x, 17, H("#fff4c0"))
    for x in (12, 13, 15, 16, 18, 19):
        c.p(x, 17, H("#ffb347"))
    return c


def hide_frame():
    """A hide laced into a frame of poles to be scraped"""
    c = C()
    shadow(c, 16, 29, 12, 2)
    for x in (4, 27):
        c.line(x, 3, x, 29, WOOD_DK)
        c.line(x + (1 if x == 4 else -1), 3, x + (1 if x == 4 else -1), 29, WOOD)
    for y in (4, 25):
        c.line(3, y, 28, y, WOOD)
        c.line(3, y + 1, 28, y + 1, WOOD_DK)
    pts = [(8, 8), (16, 7), (24, 8), (23, 15), (24, 22), (16, 23), (8, 22), (9, 15)]
    c.poly(pts, HIDE)
    rng = random.Random(2)
    for _ in range(26):
        x, y = rng.randint(9, 23), rng.randint(9, 21)
        if c.get(x, y) == HIDE:
            c.p(x, y, lighten(HIDE, 0.2) if rng.random() < 0.5 else HIDE_DK)
    # The lacing out to the frame
    for (ax, ay), (bx, by) in (((8, 8), (5, 5)), ((24, 8), (26, 5)), ((8, 22), (5, 24)), ((24, 22), (26, 24)), ((16, 7), (16, 5)), ((16, 23), (16, 24)), ((9, 15), (5, 15)), ((23, 15), (26, 15))):
        c.line(ax, ay, bx, by, H("#e8dcc0"))
    c.outline(INK)
    return c


def fish_rack():
    """Two forked poles and a rail, with the catch split and hung to dry"""
    c = C()
    shadow(c, 16, 29, 13, 2)
    for x in (4, 27):
        c.line(x, 6, x, 29, WOOD_DK)
        c.line(x + 1, 6, x + 1, 29, WOOD)
        c.p(x - 1, 5, WOOD), c.p(x + 2, 5, WOOD)
    c.line(2, 8, 30, 8, WOOD_LT)
    c.line(2, 9, 30, 9, WOOD_DK)
    for i, x in enumerate(range(7, 26, 4)):
        length = 11 + (i % 2) * 2
        for k in range(length):
            w = 1 if k < 2 or k > length - 3 else 2
            col = H("#c9d6de") if k % 3 else H("#9fb3c0")
            for dx in range(w):
                c.p(x + dx, 10 + k, col)
        c.p(x, 10 + length, H("#8fa3b0")), c.p(x + 1, 11 + length, H("#8fa3b0")), c.p(x - 1, 11 + length, H("#8fa3b0"))
        c.p(x, 12, H("#d8a070"))
    c.outline(INK)
    cap_tops(c, 0.55, 5)
    return c


def sled(loaded):
    """A sled on two runners, lashed crosspieces, a haul line coiled at the front"""
    c = C()
    shadow(c, 16, 26, 14, 3)
    for y in (12, 22):
        c.line(3, y, 27, y, WOOD_DK)
        c.line(3, y + 1, 27, y + 1, WOOD)
        c.line(27, y, 30, y - 2, WOOD_DK)
        c.p(30, y - 3, WOOD_DK)
    for x in (6, 11, 16, 21, 25):
        c.rect(x, 11, x + 1, 23, WOOD_LT)
        c.p(x, 11, H("#e8dcc0")), c.p(x, 23, H("#e8dcc0"))
    if loaded:
        # A bundle under a hide, roped down
        c.rect(6, 9, 24, 21, HIDE)
        c.rect(6, 19, 24, 21, HIDE_DK)
        c.line(6, 9, 24, 9, lighten(HIDE, 0.25))
        for x in (11, 19):
            c.line(x, 9, x, 21, H("#e8dcc0"))
        c.line(6, 15, 24, 15, H("#e8dcc0"))
        c.rect(8, 5, 14, 9, FUR)
        c.rect(8, 8, 14, 9, FUR_SH)
        c.rect(16, 6, 21, 9, H("#9fb3c0"))
    else:
        c.ellipse(27, 17, 2, 2, H("#e8dcc0"))
        c.p(27, 17, WOOD_DK)
    c.outline(INK)
    if not loaded:
        cap_tops(c, 0.3, 9)
    return c


def log_bench():
    """Half a split log on two rounds"""
    c = C()
    shadow(c, 16, 24, 13, 3)
    c.rect(6, 18, 9, 23, WOOD_DK)
    c.rect(22, 18, 25, 23, WOOD_DK)
    c.rect(3, 13, 28, 18, WOOD_LT)
    c.rect(3, 17, 28, 19, WOOD)
    c.line(3, 19, 28, 19, WOOD_DK)
    for x in range(5, 28, 4):
        c.line(x, 14, x + 2, 14, WOOD)
        c.p(x + 1, 16, WOOD)
    c.ellipse(3, 16, 1, 3, H("#d9b27c"))
    c.outline(INK)
    return c


def woodpile():
    """Split firewood stacked between two stakes, with snow on top"""
    c = C()
    shadow(c, 16, 28, 14, 3)
    rng = random.Random(11)
    for row in range(4):
        y = 24 - row * 5
        for i in range(5 - (row == 3)):
            x = 5 + i * 5 + (2 if row % 2 else 0)
            c.ellipse(x, y, 2.3, 2.3, WOOD)
            c.ellipse(x, y, 1.2, 1.2, H("#d9b27c") if rng.random() < 0.7 else WOOD_LT)
            c.p(x, y, WOOD)
    for x in (2, 29):
        c.line(x, 5, x, 27, WOOD_DK)
    c.outline(INK)
    cap_tops(c, 0.9, 3)
    return c


def snow_blocks():
    """Blocks cut for building, stacked"""
    c = C()
    shadow(c, 16, 27, 13, 3)
    for x0, y0, x1, y1 in ((3, 18, 14, 26), (15, 18, 27, 26), (8, 10, 20, 17), (21, 12, 28, 17)):
        c.rect(x0, y0, x1, y1, H("#e3eef8"))
        c.line(x0, y0, x1, y0, H("#ffffff"))
        c.line(x0, y1, x1, y1, SNOW_DK)
        c.line(x1, y0, x1, y1, SNOW_SH)
    c.outline(H("#6b7f96"))
    return c


def pit_hatch():
    """A plank lid set in a frame of logs, flush with the snow: the store pit is under it"""
    c = C()
    c.rect(4, 6, 27, 27, WOOD_DK)
    c.rect(6, 8, 25, 25, WOOD)
    for x in range(6, 26, 5):
        c.line(x, 8, x, 25, WOOD_DK)
    for y in (11, 22):
        c.rect(6, y, 25, y + 1, H("#4a4f58"))
    c.rect(14, 15, 17, 18, H("#2a2d33"))
    c.rect(15, 16, 16, 17, H("#8a8f98"))
    c.outline(INK)
    rng = random.Random(6)
    for _ in range(26):
        x, y = rng.randint(4, 27), rng.choice((6, 7, 26, 27))
        c.p(x, y, SNOW)
    for _ in range(14):
        c.p(rng.choice((4, 5, 26, 27)), rng.randint(6, 27), SNOW)
    return c


def pit_open():
    """The lid thrown back: the frame, the dark of the pit, a ladder's top rungs"""
    c = C()
    c.rect(4, 6, 27, 27, WOOD_DK)
    c.rect(6, 8, 25, 25, H("#141820"))
    c.rect(6, 8, 25, 10, H("#2a3340"))
    for y in (12, 17, 22):
        c.line(10, y, 15, y, WOOD_LT)
    c.line(10, 9, 10, 25, WOOD), c.line(15, 9, 15, 25, WOOD)
    # The lid, stood on its edge behind
    c.rect(4, 2, 27, 6, WOOD)
    c.line(4, 2, 27, 2, SNOW)
    for x in range(6, 26, 5):
        c.line(x, 3, x, 6, WOOD_DK)
    c.outline(INK)
    return c


def way_pole(t):
    """A tall pole with a red rag at its head, to steer by when the snow blows"""
    c = C()
    shadow(c, 17, 30, 4, 1.5)
    c.line(15, 3, 15, 30, WOOD_DK)
    c.line(16, 3, 16, 30, WOOD)
    for y in (12, 20):
        c.p(15, y, H("#e8dcc0")), c.p(16, y, H("#e8dcc0"))
    # The rag, blown to the right
    for i in range(9):
        y = 4 + round(math.sin((i + t * 2) * 0.9) * 1.2) + i // 4
        c.p(17 + i, y, RED)
        c.p(17 + i, y + 1, RED if i < 7 else darken(RED, 0.3))
        if i < 5:
            c.p(17 + i, y + 2, darken(RED, 0.25))
    c.outline(INK)
    c.p(15, 2, SNOW), c.p(16, 2, SNOW)
    return c


def cairn():
    """Stones piled to mark a way or a grave, capped with snow"""
    c = C()
    shadow(c, 16, 28, 11, 3)
    rng = random.Random(8)
    for cx, cy, r in ((9, 25, 4), (16, 26, 4), (23, 25, 4), (12, 20, 4), (20, 20, 4), (16, 15, 3.5), (16, 10, 2.5)):
        col = mix(STONE, STONE_DK, rng.random() * 0.6)
        c.ellipse(cx, cy, r, r * 0.8, col)
        c.ellipse(cx - 1, cy - 1, r * 0.5, r * 0.35, lighten(col, 0.22))
    c.outline(INK)
    cap_tops(c, 0.8, 2)
    return c


def carved_post():
    """A pine post with words cut into it and a band of red"""
    c = C()
    shadow(c, 16, 30, 5, 1.5)
    c.rect(13, 4, 18, 30, WOOD)
    c.line(13, 4, 13, 30, WOOD_LT)
    c.line(18, 4, 18, 30, WOOD_DK)
    c.rect(13, 8, 18, 9, RED)
    for y in range(12, 27, 3):
        c.line(14, y, 17, y, WOOD_DK)
        c.p(15 + (y % 2), y + 1, WOOD_DK)
    c.poly([(13, 4), (15, 1), (16, 1), (18, 4)], WOOD_LT)
    c.outline(INK)
    c.p(15, 0, SNOW), c.p(16, 0, SNOW), c.p(14, 2, SNOW), c.p(17, 2, SNOW)
    return c


def field_flag(t):
    """The landing field's marker: a pole with an orange pennant"""
    c = C()
    shadow(c, 17, 30, 4, 1.5)
    c.line(15, 4, 15, 30, H("#4a4f58"))
    c.line(16, 4, 16, 30, H("#8a8f98"))
    for i in range(10):
        h = max(1, 5 - i // 2)
        y = 5 + round(math.sin((i + t * 2) * 0.8) * 1.1)
        for k in range(h):
            c.p(17 + i, y + k, ORANGE if (i // 3) % 2 == 0 else H("#ffffff"))
    c.outline(INK)
    c.rect(14, 28, 17, 30, STONE_DK)
    return c


def flare_pot(t):
    """A can of oil and rags burning, set out so a pilot can find the field"""
    c = C()
    shadow(c, 16, 28, 7, 2.5)
    c.rect(11, 17, 20, 27, H("#5a5f68"))
    c.line(11, 17, 11, 27, H("#8a8f98"))
    c.line(20, 17, 20, 27, H("#33363c"))
    c.rect(11, 21, 20, 22, H("#b0462a"))
    c.outline(INK)
    flames = [[(15, 9), (13, 13), (16, 11), (18, 14)], [(16, 8), (14, 12), (17, 12), (19, 13)], [(14, 10), (13, 14), (16, 9), (18, 12)]][t]
    for fx, fy in flames:
        c.stroke([(fx, fy), (fx + (15.5 - fx) * 0.6, 17)], 1.4, H("#ff7a1a"))
    for fx, fy in flames[1:3]:
        c.stroke([(fx, fy + 2), (15.5, 17)], 0.8, H("#ffd65a"))
    c.p(15, 16, H("#fff4c0")), c.p(16, 16, H("#fff4c0"))
    return c


def wind_fence(vertical):
    """Slats wired between posts: it drops the blowing snow before it reaches the field"""
    c = C()
    if vertical:
        c.rect(14, 0, 17, 31, (0, 0, 0, 0))
        for y in range(0, 32, 4):
            c.rect(12, y, 19, y + 2, WOOD_LT if (y // 4) % 2 else WOOD)
            c.line(12, y + 2, 19, y + 2, WOOD_DK)
        c.line(15, 0, 15, 31, H("#4a4f58"))
        c.rect(14, 0, 17, 2, WOOD_DK)
        c.rect(14, 29, 17, 31, WOOD_DK)
        c.outline(INK)
        for y in range(0, 32, 4):
            c.p(12, y, SNOW), c.p(13, y, SNOW)
    else:
        shadow(c, 16, 29, 15, 2)
        for x in range(0, 32, 4):
            c.rect(x, 10, x + 2, 28, WOOD_LT if (x // 4) % 2 else WOOD)
            c.line(x + 2, 10, x + 2, 28, WOOD_DK)
        c.line(0, 14, 31, 14, H("#4a4f58"))
        c.line(0, 23, 31, 23, H("#4a4f58"))
        c.outline(INK)
        cap_tops(c, 0.8, 4)
        # The drift piled against its foot
        rng = random.Random(5)
        for x in range(32):
            for k in range(rng.randint(1, 3)):
                c.p(x, 29 - k, SNOW if k else SNOW_SH)
    return c


def hide_wall():
    """Hides laced between three poles: a windbreak"""
    c = C()
    shadow(c, 16, 29, 15, 2)
    c.rect(1, 9, 30, 27, HIDE)
    rng = random.Random(3)
    for _ in range(60):
        x, y = rng.randint(1, 30), rng.randint(9, 27)
        c.p(x, y, HIDE_DK if rng.random() < 0.6 else lighten(HIDE, 0.2))
    for x in (10, 21):
        for y in range(10, 27, 3):
            c.p(x, y, H("#e8dcc0"))
        c.line(x + 1, 9, x + 1, 27, HIDE_DK)
    c.line(1, 27, 30, 27, HIDE_DK)
    for x in (0, 15, 31):
        c.line(x, 5, x, 30, WOOD_DK)
    c.outline(INK)
    cap_tops(c, 0.7, 12)
    return c


def grave_board():
    """A board at the head of a grave, a cap frozen onto it"""
    c = C()
    shadow(c, 16, 29, 8, 2)
    # The mound
    c.ellipse(16, 26, 11, 4, H("#e3eef8"))
    c.ellipse(15, 25, 8, 2, H("#ffffff"))
    c.rect(15, 8, 17, 26, WOOD)
    c.line(17, 8, 17, 26, WOOD_DK)
    c.rect(10, 11, 22, 16, WOOD_LT)
    c.line(10, 16, 22, 16, WOOD_DK)
    for x in range(12, 21, 2):
        c.p(x, 13, WOOD_DK), c.p(x + 1, 14, WOOD_DK)
    # The captain's cap
    c.rect(12, 5, 20, 8, H("#26344f"))
    c.rect(11, 8, 21, 9, H("#16203a"))
    c.p(16, 6, H("#e0c050"))
    c.outline(INK)
    c.p(13, 4, SNOW), c.p(14, 4, SNOW), c.p(17, 4, SNOW), c.p(18, 4, SNOW), c.p(19, 4, SNOW)
    return c


def ice_ridge(kind):
    """Where the lake ice has buckled: slabs thrown up on edge"""
    c = C()
    rng = random.Random(20 + kind)
    shadow(c, 16, 27, 14, 3)
    slabs = [((2, 26), (7, 9), (12, 26)), ((9, 27), (16, 5), (20, 27)), ((17, 26), (24, 11), (30, 26)), ((5, 28), (10, 17), (15, 28))] if kind == 0 else [((1, 25), (6, 13), (13, 25)), ((10, 27), (15, 8), (22, 27)), ((19, 26), (26, 14), (31, 26)), ((14, 28), (19, 18), (25, 28))]
    for a, b, d in slabs:
        c.poly([a, b, d], mix(ICE, ICE_DK, rng.random() * 0.5))
        # The lit face
        c.poly([a, b, ((a[0] + d[0]) // 2 - 1, a[1])], lighten(ICE, 0.45))
        c.line(b[0], b[1], (a[0] + d[0]) // 2, a[1], ICE_DK)
    c.outline(H("#2f5f8f"))
    cap_tops(c, 0.5, 30 + kind)
    return c


def drift(kind):
    """Snow piled by the wind: a soft mound with a shaded lee"""
    c = C()
    rng = random.Random(40 + kind)
    cx, cy, rx, ry = ((15, 20, 13, 6), (17, 19, 11, 7), (16, 21, 14, 5))[kind]
    for y in range(32):
        for x in range(32):
            d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2
            if d < 1:
                lee = (x - cx) / rx * 0.5 + (y - cy) / ry * 0.8
                col = H("#ffffff") if lee < -0.25 else H("#e6eef8") if lee < 0.2 else SNOW_SH if lee < 0.55 else SNOW_DK
                if d > 0.82 and rng.random() < 0.45:
                    continue
                c.p(x, y, col)
    for _ in range(8):
        x = rng.randint(cx - rx, cx + rx)
        c.blend(x, cy + ry - 1, SNOW_DK, 0.6)
    return c


def steam(t):
    """Steam standing over hot water: soft puffs that rise and thin"""
    c = C()
    for i, (x, y) in enumerate(((9, 25), (20, 22), (14, 15))):
        ph = (t + i * 2) % 4
        yy = y - ph * 2.2
        a = (150, 125, 95, 60)[ph]
        r = 3.2 + ph * 0.7
        c.ellipse(x, yy, r, r * 0.7, (255, 255, 255, a))
        c.ellipse(x + r * 0.8, yy - 1, r * 0.7, r * 0.55, (255, 255, 255, int(a * 0.8)))
        c.ellipse(x - r * 0.7, yy + 0.5, r * 0.6, r * 0.5, (240, 248, 255, int(a * 0.7)))
    return c


def nest():
    """A ring of small stones a penguin has gathered, with an egg in it"""
    c = C()
    rng = random.Random(13)
    for i in range(14):
        a = i / 14 * math.tau
        x, y = 16 + math.cos(a) * 8, 20 + math.sin(a) * 4.5
        col = mix(STONE, STONE_DK, rng.random())
        c.ellipse(x, y, 1.6, 1.3, col)
    c.outline(INK)
    c.ellipse(16, 19.5, 2.4, 3, H("#f0ead8"))
    c.ellipse(15.3, 18.5, 1, 1.2, H("#ffffff"))
    c.p(18, 21, H("#c9c0a8")), c.p(17, 22, H("#c9c0a8"))
    return c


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


def main():
    states = igloo_wall()
    opening = [hide_door(k / 4) for k in range(1, 5)]
    states += [
        ("hide_door", 1, [hide_door(0)], None, 0),
        ("hide_dooropening", 1, opening, 2, 0),
        ("hide_doorclosing", 1, opening[::-1], 2, 0),
        ("hide_dooropen", 1, [hide_door(1)], None, 0),
        ("fur_bed", 1, [fur_bed()], None, 0),
        ("fur_sleeper", 1, [fur_sleeper()], None, 0),
        ("pelt_white", 1, [pelt(0)], None, 0),
        ("pelt_brown", 1, [pelt(1)], None, 0),
        ("oil_lamp", 1, [oil_lamp(0), oil_lamp(1)], 4, 0),
        ("hide_frame", 1, [hide_frame()], None, 0),
        ("fish_rack", 1, [fish_rack()], None, 0),
        ("sled", 1, [sled(False)], None, 0),
        ("sled_loaded", 1, [sled(True)], None, 0),
        ("log_bench", 1, [log_bench()], None, 0),
        ("woodpile", 1, [woodpile()], None, 0),
        ("snow_blocks", 1, [snow_blocks()], None, 0),
        ("pit_hatch", 1, [pit_hatch()], None, 0),
        ("pit_hatchopen", 1, [pit_open()], None, 0),
        ("way_pole", 1, [way_pole(t) for t in range(3)], 3, 0),
        ("cairn", 1, [cairn()], None, 0),
        ("carved_post", 1, [carved_post()], None, 0),
        ("field_flag", 1, [field_flag(t) for t in range(3)], 3, 0),
        ("flare_pot", 1, [flare_pot(t) for t in range(3)], 2, 0),
        ("wind_fence", 1, [wind_fence(False)], None, 0),
        ("wind_fence_v", 1, [wind_fence(True)], None, 0),
        ("hide_wall", 1, [hide_wall()], None, 0),
        ("grave_board", 1, [grave_board()], None, 0),
        ("ice_ridge", 1, [ice_ridge(0)], None, 0),
        ("ice_ridge2", 1, [ice_ridge(1)], None, 0),
        ("drift", 1, [drift(0)], None, 0),
        ("drift2", 1, [drift(1)], None, 0),
        ("drift3", 1, [drift(2)], None, 0),
        ("steam", 1, [steam(t) for t in range(4)], 4, 0),
        ("nest", 1, [nest()], None, 0),
    ]
    write("isenmark", 32, states)


if __name__ == "__main__":
    main()
