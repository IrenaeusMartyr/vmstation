#!/usr/bin/env python3
"""Draws the FCV Dandelion, the seed ship that is a world (docs/2026-12-21-frontier.md; server/src/game/frontier/dandelion)
into client/public/assets/icons/vm/space:

  dandelion_ground.png  32x32  the rim's paving, standing crops, the painted sky, the decks of the vault and the hangars
  dandelion_emblem.png  32x32  the clock and its seeds, seven tiles by seven, let into the muster hall's floor
  dandelion.png         32x32  shop signs, hives, drawers, a washing line, a school, a bakery, the ship's name in paint
  dandelion_tall.png    32x64  the clock lamps, the sleepers' pods, the seed vault's cabinets, the village bell
  dandelion_big.png     96x96  the sky lamp, the mill's wheel, the bandstand's roof
  dandelion_trees.png   64x96  fir, birch, apple, blossom and oak
  dandelion_folk.png    32x32  the people of the valley, four directions each, dressed from the game's own clothes

Every pixel is drawn here but the people's. Run it from anywhere: python3 tools/scripts/art/make_frontier_dandelion_icons.py
"""
import json
import math
import os
import random
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_frontier_plant_icons import write_tall  # noqa: E402
from make_frontier_ship_icons import BRASS, DARK, DEEP, INK, IRON, RED, STEEL, WHITE, YELLOW, box, glow, hazard, hcyl, ring, shade, shadow, vcyl  # noqa: E402
from make_space_icons import C, H, ICONS, OUT, darken, lighten, mix, write  # noqa: E402

TEAL = H("#2f9c92")
TEAL_D = H("#1c6660")
CREAM = H("#e9dfc4")
OAK = H("#8a5a34")
OAK_D = H("#5c3a22")
STRAW = H("#dcb45c")
LEAF = H("#4f8a3a")
LEAF_D = H("#2f5c2a")
CLOCK = H("#f4f1e4")
SOIL = H("#4b3425")
WARM = H("#ffd27a")
COLD = H("#8fdcf2")


def still(name, c):
    return (name, 1, [c], None, 0)


# ================= the ground =================
def paving(seed, motif=False):
    """The rim's street: baked brick the colour of a biscuit, laid by people with forty years to do it in"""
    r = random.Random(seed)
    c = C()
    c.rect(0, 0, 31, 31, H("#a3957a"))
    for row in range(4):
        y = row * 8
        for k in range(-1, 3):
            x = k * 16 + (8 if row % 2 else 0)
            col = mix(H("#cdbf9f"), H("#bba98a"), r.random())
            c.rect(x, y, x + 14, y + 6, col)
            c.line(x, y, x + 14, y, lighten(col, 0.22)), c.line(x, y, x, y + 6, lighten(col, 0.14))
            c.line(x, y + 6, x + 14, y + 6, darken(col, 0.12))
            for _ in range(3):
                c.blend(x + r.randint(1, 13), y + r.randint(1, 5), H("#7c6c52"), 0.25)
    if motif:
        # One seed on its thread, in pale stone, going whichever way the draught goes
        for x in range(5, 27):
            for y in range(3, 29):
                if (x - 15.5) ** 2 / 100 + (y - 15.5) ** 2 / 144 <= 1:
                    c.p(x, y, mix(H("#3f8f86"), H("#357a73"), r.random()))
        ring(c, 15.5, 15.5, 10, 12, H("#8a7a5c"), w=1)
        c.line(15, 13, 15, 22, CREAM), c.line(16, 13, 16, 22, CREAM), c.rect(15, 22, 16, 25, H("#d8c08a"))
        for a in range(-80, 81, 20):
            c.line(15.5, 13, 15.5 + 7 * math.sin(math.radians(a)), 13 - 7 * math.cos(math.radians(a)), CREAM)
    return c


def turf_grass(seed):
    """Grass of the same green as Verdance's meadow, cropped by goats, so that the one runs into the other"""
    r = random.Random(seed)
    c = C()
    for y in range(32):
        for x in range(32):
            n = math.sin(x / 32 * math.tau) * math.sin(y / 32 * math.tau) * 0.12
            c.p(x, y, mix(MEADOW_LO, MEADOW_HI, 0.45 + n + (r.random() - 0.5) * 0.35))
    for _ in range(38):
        x, y = r.randint(0, 31), r.randint(2, 31)
        col = r.choice((MEADOW_HI, lighten(MEADOW_HI, 0.12), darken(MEADOW_LO, 0.18)))
        c.p(x, y, col), c.p(x, y - 1, col)
        if r.random() < 0.4:
            c.p(x + r.choice((-1, 1)), y - 2, lighten(col, 0.1))
    if seed % 4 == 3:
        x, y = r.randint(5, 26), r.randint(5, 26)
        c.p(x, y, H("#f4f1e4")), c.p(x + 1, y, H("#f4f1e4")), c.p(x, y + 1, H("#e8c83c"))
    return c


def boards(seed, col):
    """Floorboards, scrubbed: four planks a tile, their ends never in line"""
    r = random.Random(seed)
    c = C()
    base = H(col)
    for i in range(4):
        y = i * 8
        cut = (5, 21, 13, 28)[(i + seed) % 4]
        for x in range(32):
            t = mix(base, darken(base, 0.12), ((i * 7 + (x >= cut) * 5 + seed) % 5) / 5)
            for k in range(8):
                c.p(x, y + k, mix(t, darken(t, 0.2), 0.35 if (x * 3 + k * 11 + i * 5) % 17 < 2 else 0.05 * r.random()))
            c.p(x, y, lighten(t, 0.16)), c.p(x, y + 7, darken(t, 0.38))
        c.line(cut, y, cut, y + 7, darken(base, 0.4)), c.p(cut - 2, y + 2, darken(base, 0.45)), c.p(cut + 2, y + 5, darken(base, 0.45))
    return c


MEADOW_LO, MEADOW_HI = H("#5f9a3c"), H("#7cb84e")


def field_base(seed):
    r = random.Random(seed)
    c = C()
    for y in range(32):
        band = [0.06, 0.0, -0.1, -0.22, -0.3, -0.18, -0.06, 0.05][y % 8]
        for x in range(32):
            v = band + (r.random() - 0.5) * 0.1
            c.p(x, y, lighten(SOIL, v) if v > 0 else darken(SOIL, -v))
    return c


def wheat(seed):
    r = random.Random(seed)
    c = C()
    for y in range(32):
        for x in range(32):
            c.p(x, y, mix(H("#a87c30"), H("#8a6426"), r.random()))
    for row in range(8):
        for x in range(0, 32):
            if (x + row) % 2 and r.random() < 0.85:
                y = row * 4 + r.randint(0, 2)
                col = mix(H("#e6c266"), H("#c89a3e"), r.random())
                for k in range(5):
                    c.p(x, (y + k) % 32, darken(col, k * 0.07))
                c.p(x, y % 32, lighten(col, 0.35)), c.p((x + 1) % 32, (y + 1) % 32, lighten(col, 0.12))
    return c


def rows_of(kind, seed):
    r = random.Random(seed)
    c = field_base(seed)
    for row in range(2):
        cy = 7 + row * 16
        for k in range(3 if kind != "carrot" else 5):
            cx = (5 + k * 11 if kind != "carrot" else 3 + k * 6.5) + r.randint(0, 1)
            if kind == "cabbage":
                c.ellipse(cx, cy + 2, 4.6, 3.8, H("#3a2a1c")), c.ellipse(cx, cy, 4.6, 4.2, H("#5f9a58"))
                c.ellipse(cx, cy, 3, 2.8, H("#8cc27a")), c.ellipse(cx - 0.6, cy - 0.6, 1.4, 1.2, H("#c4e6a8"))
                for a in range(0, 360, 60):
                    c.p(cx + 4 * math.cos(math.radians(a)), cy + 3.4 * math.sin(math.radians(a)), H("#8cc27a"))
            elif kind == "carrot":
                for a in (-50, -25, 0, 25, 50):
                    L = r.randint(5, 7)
                    c.line(cx, cy + 3, cx + L * math.sin(math.radians(a)), cy + 3 - L * math.cos(math.radians(a)), mix(LEAF, H("#8cc84e"), r.random()))
                c.p(cx, cy + 3, H("#f08a2c")), c.p(cx, cy + 4, H("#c8661c"))
            elif kind == "bean":
                c.line(cx, cy - 6, cx, cy + 6, H("#c8a468")), c.line(cx + 1, cy - 6, cx + 1, cy + 6, H("#7a5a34"))
                for j in range(-5, 6, 2):
                    s = 1 if j % 4 else -1
                    c.ellipse(cx + 2 * s, cy + j, 1.6, 1.1, mix(LEAF, H("#79b04a"), r.random()))
                c.p(cx + 2, cy - 2, H("#e85a4a")), c.p(cx - 2, cy + 3, H("#e85a4a"))
            elif kind == "squash":
                for a in range(0, 360, 72):
                    c.ellipse(cx + 3.6 * math.cos(math.radians(a)), cy + 2.8 * math.sin(math.radians(a)), 2, 1.6, mix(LEAF_D, LEAF, r.random()))
                c.ellipse(cx, cy + 1, 3.1, 2.5, H("#d8782a")), c.line(cx - 1, cy - 1, cx - 1, cy + 3, H("#f2a24a")), c.p(cx, cy - 2, H("#5c7a2c"))
    return c


SKY_W = 16 * 32


def sky_strip(high):
    """Sixteen tiles of weather that has never moved: painted once, touched up every spring by the school"""
    r = random.Random(40)
    im = C(SKY_W, 32)
    clouds = []
    for _ in range(26):
        x, y, s = r.uniform(0, SKY_W), r.uniform(2, 26 if high else 14), r.uniform(5, 13)
        clouds += [(x + r.uniform(-s, s) * 1.3, y + r.uniform(-1.5, 1.5), s * r.uniform(0.35, 0.8)) for _ in range(6)]
    for x in range(SKY_W):
        w = x / SKY_W * math.tau
        far = 17 + 3.2 * math.sin(w * 3 + 1) + 1.8 * math.sin(w * 7)
        near = 22 + 2.4 * math.sin(w * 4 + 2.2) + 1.4 * math.sin(w * 11 + 1)
        for y in range(32):
            t = y / 31 if not high else y / 62
            col = mix(H("#5fa8dc"), H("#cfe9ee"), t if not high else t * 1.1)
            k = 0
            for cx, cy, s in clouds:
                dx = min(abs(x - cx), SKY_W - abs(x - cx))
                d = (dx / s) ** 2 + ((y - cy) / (s * 0.45)) ** 2
                if d < 1:
                    k = max(k, 0.95 if y < cy + s * 0.1 else 0.62)
            col = mix(col, WHITE, k)
            if not high:
                if y > far:
                    col = mix(H("#8fb8b4"), H("#7aa89a"), (y - far) / 8)
                if y > near:
                    col = mix(H("#6f9c5c"), H("#557f48"), (y - near) / 8)
                    if (x * 7 + y * 3) % 23 == 0:
                        col = lighten(col, 0.2)
                if y >= 28:
                    col = [H("#f4ecd4"), H("#d9cca8"), H("#b9a981"), H("#6e6148")][y - 28]
            elif y < 2:
                col = H("#efe6cc") if y == 0 else H("#b9a981")
            im.p(x, y, col)
    if not high:
        # Things the school has added over the years, and nobody has had the heart to paint out
        for x, s in ((70, -1), (74, 1), (300, -1), (306, 1), (310, -1)):
            im.line(x - 2, 6 + (x % 3), x, 8 + (x % 3), H("#3c5560")), im.line(x, 8 + (x % 3), x + 2, 6 + (x % 3), H("#3c5560"))
        im.ellipse(176, 9, 4, 4, H("#ffe08a")), im.ellipse(176, 9, 3, 3, H("#fff2b8"))
        for i in range(8):
            a = i * math.pi / 4
            im.line(176 + 5 * math.cos(a), 9 + 5 * math.sin(a), 176 + 7 * math.cos(a), 9 + 7 * math.sin(a), H("#ffe08a"))
        # A ship, or a very square cow
        im.rect(420, 21, 427, 24, H("#e8e2d0")), im.rect(421, 22, 422, 23, INK), im.p(428, 21, H("#e8e2d0")), im.p(420, 25, INK), im.p(427, 25, INK)
    out = []
    for i in range(16):
        c = C()
        c.im.paste(im.im.crop((i * 32, 0, i * 32 + 32, 32)), (0, 0))
        out.append(c)
    return out


def bank(side):
    """The edge of a terrace: turf rolled over a lip, and the shade under it"""
    c = C()
    r = random.Random(side)
    for i in range(32):
        d = 5 + r.randint(0, 2)
        for k in range(d + 4):
            col = (*[(H("#8cc46a"), H("#6aa04c"), H("#4a7a36"))[min(2, k * 3 // d)][j] for j in range(3)], 235) if k < d else (20, 34, 12, 110 - (k - d) * 26)
            x, y = {"s": (i, 32 - d - 4 + k), "n": (i, d + 3 - k), "e": (32 - d - 4 + k, i), "w": (d + 3 - k, i)}[side]
            c.p(x, y, col)
    return c


def pond(t):
    c = C()
    r = random.Random(3)
    for y in range(32):
        for x in range(32):
            c.p(x, y, mix(H("#2f6f7c"), H("#3a8088"), 0.5 + 0.5 * math.sin((x + 2 * y) / 32 * math.tau)))
    for k in range(7):
        x, y, L = r.randint(0, 31), r.randint(1, 30), r.randint(3, 7)
        lit = (k + t) % 4
        if lit < 3:
            for i in range(L + lit):
                c.blend((x + i + t) % 32, y, WHITE, 0.5 - 0.13 * lit)
    return c


def frostdeck(seed, lane=False):
    r = random.Random(seed)
    c = C()
    base = H("#c3d4da")
    c.rect(0, 0, 31, 31, base)
    for x0 in (0, 16):
        for y0 in (0, 16):
            col = mix(base, H("#aebfc8"), r.random() * 0.7)
            c.rect(x0, y0, x0 + 15, y0 + 15, col), c.line(x0, y0, x0 + 15, y0, lighten(col, 0.4)), c.line(x0, y0, x0, y0 + 15, lighten(col, 0.3))
            c.line(x0, y0 + 15, x0 + 15, y0 + 15, H("#7f939e")), c.line(x0 + 15, y0, x0 + 15, y0 + 15, H("#8fa3ad"))
    for _ in range(26):
        x, y = r.randint(0, 31), r.randint(0, 31)
        c.blend(x, y, WHITE, 0.6), c.blend(x + 1, y, WHITE, 0.3), c.blend(x, y + 1, WHITE, 0.3)
    if lane:
        for y in range(32):
            c.p(14, y, H("#4e6670")), c.p(17, y, H("#4e6670"))
            c.p(15, y, COLD if y % 8 < 6 else H("#5a8a9c")), c.p(16, y, lighten(COLD, 0.5) if y % 8 < 6 else H("#5a8a9c"))
    return c


def deck(seed, col, bolts_=True, seam=True):
    """Working plate: treaded, scuffed, and swept"""
    r = random.Random(seed)
    c = C()
    col = H(col)
    for y in range(32):
        for x in range(32):
            c.p(x, y, mix(col, darken(col, 0.18), r.random() * 0.5))
    for y in range(2, 32, 4):
        for x in range(2 + (y // 4 % 2) * 4, 32, 8):
            c.p(x, y, lighten(col, 0.25)), c.p(x + 1, y + 1, lighten(col, 0.25)), c.p(x + 1, y, darken(col, 0.25)), c.p(x + 2, y + 1, darken(col, 0.25))
    if seam:
        c.line(0, 0, 31, 0, lighten(col, 0.3)), c.line(0, 0, 0, 31, lighten(col, 0.2)), c.line(0, 31, 31, 31, darken(col, 0.4)), c.line(31, 0, 31, 31, darken(col, 0.35))
        for x, y in ((2, 2), (29, 2), (2, 29), (29, 29)):
            c.p(x, y, lighten(col, 0.5)), c.p(x, y + 1, darken(col, 0.5))
    for _ in range(r.randint(1, 3)):
        x, y, L = r.randint(2, 22), r.randint(3, 28), r.randint(3, 9)
        for i in range(L):
            c.blend(x + i, y + i // 3, darken(col, 0.5), 0.35)
    return c


def decklamp():
    """Landing deck with a lamp let into it, under thick glass"""
    c = deck(5, "#6f7b80")
    for y in range(32):
        for x in range(32):
            d = ((x - 15.5) ** 2 + (y - 15.5) ** 2) ** 0.5
            if d < 9:
                c.p(x, y, H("#3f484c") if d > 7.6 else H("#a9b6ba") if d > 6.6 else mix(H("#ffffff"), H("#cfe6ee"), d / 6.6))
    for x, y in ((15, 7), (16, 7), (15, 24), (16, 24), (7, 15), (7, 16), (24, 15), (24, 16)):
        c.p(x, y, H("#d9c26a"))
    return c


def ground():
    lo, hi = sky_strip(False), sky_strip(True)
    return write("dandelion_ground", 32, [
        *(still(f"paving_{i}", paving(i + 11)) for i in range(4)), still("paving_seed", paving(9, True)),
        *(still(f"grass_{i}", turf_grass(i + 40)) for i in range(4)), *(still(f"boards_{i}", boards(i, "#b98a56")) for i in range(2)), *(still(f"pale_{i}", boards(i, "#cbb48e")) for i in range(2)),
        still("field", field_base(5)), *(still(f"wheat_{i}", wheat(i + 21)) for i in range(2)),
        *(still(k, rows_of(k, 7 + i)) for i, k in enumerate(("cabbage", "carrot", "bean", "squash"))),
        *(still(f"bank_{s}", bank(s)) for s in "nsew"), ("pond", 1, [pond(t) for t in range(4)], 4, 0),
        still("frost_0", frostdeck(1)), still("frost_1", frostdeck(2)), still("frost_lane", frostdeck(3, True)),
        still("hold_0", deck(1, "#8b8472")), still("hold_1", deck(2, "#857e6d")), still("hangar_0", deck(3, "#6f7b80")), still("hangar_1", deck(4, "#69757b")), still("hangar_lamp", decklamp()), still("plant_0", deck(6, "#5d625e")),
        *(still(f"sky_lo_{i}", c) for i, c in enumerate(lo)), *(still(f"sky_hi_{i}", c) for i, c in enumerate(hi)),
    ])


# ================= the emblem =================
def emblem():
    """A dandelion clock two hundred and twenty-four pixels across, with some of it already gone"""
    n, s = 224, 3
    im = Image.new("RGBA", (n * s, n * s), (0, 0, 0, 0))
    from PIL import ImageDraw
    d = ImageDraw.Draw(im)
    m = n * s / 2

    def disc(x, y, r, col):
        d.ellipse([x - r, y - r, x + r, y + r], fill=col)

    disc(m, m, m - 2, H("#7a6a45")), disc(m, m, m - 5 * s, H("#d9bd6e")), disc(m, m, m - 7 * s, H("#8a7440")), disc(m, m, m - 8 * s, H("#1f5f63"))
    for i in range(48):
        a = i / 48 * math.tau
        disc(m + (m - 4 * s) * math.cos(a), m + (m - 4 * s) * math.sin(a), 1.4 * s, H("#fff0c0"))
    disc(m, m, m - 14 * s, H("#246c70"))
    r = random.Random(40)
    cx, cy = m - 6 * s, m - 12 * s
    d.line([(cx, cy), (cx + 3 * s, cy + 40 * s), (cx - 2 * s, cy + 82 * s)], fill=H("#7fb86a"), width=4 * s)
    # Leaves at the foot of the stem
    for side in (-1, 1):
        pts = [(cx - 2 * s, cy + 82 * s)]
        for k in range(1, 8):
            x = cx + side * k * 6 * s
            pts.append((x, cy + (80 - k * 2 - (6 if k % 2 else 0)) * s))
        pts.append((cx + side * 46 * s, cy + 72 * s))
        for k in range(7, 0, -1):
            pts.append((cx + side * k * 6 * s, cy + (83 - k) * s))
        d.polygon(pts, fill=H("#4f8f52")), d.line([pts[0], pts[8]], fill=H("#8cc47a"), width=s)

    def pappus(x, y, a, L, w, col):
        ex, ey = x + L * math.cos(a), y + L * math.sin(a)
        d.line([(x, y), (ex, ey)], fill=col, width=max(1, w))
        for k in range(-3, 4):
            b = a + k * 0.3
            d.line([(ex, ey), (ex + 9 * s * math.cos(b), ey + 9 * s * math.sin(b))], fill=col, width=max(1, w - 1))
        return ex, ey

    for i in range(46):
        a = i / 46 * math.tau + r.uniform(-0.03, 0.03)
        # A gap to the north-east, where the first of them have gone
        if -1.15 < math.atan2(math.sin(a), math.cos(a)) < -0.28:
            continue
        pappus(cx, cy, a, r.uniform(30, 40) * s, 2, mix(CLOCK, H("#bfd8cf"), r.random() * 0.6))
    disc(cx, cy, 9 * s, H("#c8a868")), disc(cx - s, cy - s, 6.5 * s, H("#e6cf98"))
    for x, y, a in ((52, -48, -0.6), (66, -20, -0.35), (34, -66, -0.95), (76, 14, 0.1), (62, 46, 0.4)):
        bx, by = m + x * s, m + y * s
        pappus(bx - 10 * s * math.cos(a), by - 10 * s * math.sin(a), a, 14 * s, 2, CLOCK)
        disc(bx - 11 * s * math.cos(a), by - 11 * s * math.sin(a), 2 * s, H("#d8b070"))
    im = im.resize((n, n), Image.LANCZOS)
    states = []
    for y in range(7):
        for x in range(7):
            c = C()
            c.im.paste(im.crop((x * 32, y * 32, x * 32 + 32, y * 32 + 32)), (0, 0))
            states.append(still(f"e_{x}_{y}", c))
    return write("dandelion_emblem", 32, states)


# ================= things a tile across =================
def board(draw, col="#2f6a5e"):
    """A shop's sign: a painted board on an iron arm"""
    c = C()
    c.line(3, 3, 28, 3, IRON), c.line(3, 4, 28, 4, darken(IRON, 0.45)), c.rect(3, 1, 4, 6, IRON)
    for x in (9, 22):
        c.line(x, 5, x, 7, STEEL)
    c.rect(4, 8, 27, 28, OAK_D), c.rect(5, 9, 26, 27, OAK), c.rect(6, 10, 25, 26, H(col))
    c.line(6, 10, 25, 10, lighten(H(col), 0.25)), c.line(6, 26, 25, 26, darken(H(col), 0.3))
    draw(c)
    c.outline(INK)
    return c


def s_bakery(c):
    c.ellipse(15.5, 19, 7, 3.6, H("#b8742e")), c.ellipse(15.5, 18, 6.6, 3.2, H("#dca050"))
    for x in (11, 15, 19):
        c.line(x, 20, x + 2, 16, H("#f6dca0"))
    for x in (12, 16, 20):
        c.p(x, 13, WHITE), c.p(x + 1, 12, WHITE)


def s_tavern(c):
    c.rect(10, 14, 18, 24, H("#d99a2c")), c.rect(10, 12, 18, 14, WHITE), c.ellipse(12, 12, 1.5, 1.5, WHITE), c.ellipse(16, 12, 2, 1.5, WHITE)
    c.line(12, 16, 12, 23, H("#f6cf70")), c.rect(19, 15, 21, 16, H("#d99a2c")), c.rect(21, 16, 21, 21, H("#d99a2c")), c.rect(19, 21, 21, 22, H("#d99a2c"))


def s_school(c):
    c.poly([(8, 14), (15, 16), (15, 24), (8, 22)], CREAM), c.poly([(23, 14), (16, 16), (16, 24), (23, 22)], WHITE)
    for y in (17, 19, 21):
        c.line(9, y, 13, y + 1, H("#8a8674")), c.line(18, y + 1, 22, y, H("#8a8674"))


def s_smithy(c):
    c.rect(9, 15, 21, 17, STEEL), c.poly([(21, 15), (24, 15), (21, 18)], STEEL), c.rect(12, 18, 18, 20, IRON), c.rect(10, 21, 20, 23, STEEL)
    c.p(14, 12, WARM), c.p(17, 13, H("#ff9a3c")), c.p(12, 13, H("#ff9a3c"))


def s_shop(c):
    c.poly([(9, 16), (22, 16), (20, 24), (11, 24)], H("#c89248")), c.line(9, 16, 22, 16, H("#eec07a"))
    for y in (19, 22):
        c.line(10, y, 21, y, H("#8a5e28"))
    ring(c, 15.5, 16, 5, 4, H("#eec07a"), 180, 360), c.ellipse(13, 15, 1.5, 1.2, RED), c.ellipse(18, 15, 1.5, 1.2, H("#9bd35a"))


def s_clinic(c):
    c.rect(13, 13, 18, 24, WHITE), c.rect(10, 16, 21, 21, WHITE), c.ellipse(15.5, 18.5, 1.8, 1.8, H("#e0584e"))


def s_hall(c):
    clock_mark(c, 15.5, 15, 5.5), c.line(15, 17, 15, 25, H("#a8d890"))


def s_meeting(c):
    for x in (10, 15, 20):
        c.ellipse(x, 15, 1.8, 1.8, CREAM), c.rect(x - 2, 18, x + 2, 23, CREAM)


def s_mill(c):
    ring(c, 15.5, 18, 6, 6, H("#d8b070"), w=2)
    for i in range(8):
        a = i * math.pi / 4
        c.line(15.5, 18, 15.5 + 6 * math.cos(a), 18 + 6 * math.sin(a), H("#e8ca90"))
    c.p(15, 18, OAK_D), c.p(16, 18, OAK_D)


def clock_mark(c, cx, cy, r, col=CLOCK):
    for i in range(16):
        a = i * math.tau / 16
        c.line(cx, cy, cx + (r - 1) * math.cos(a), cy + (r - 1) * math.sin(a), darken(col, 0.18))
        c.p(cx + r * math.cos(a), cy + r * math.sin(a), WHITE)
    c.ellipse(cx, cy, max(1, r * 0.25), max(1, r * 0.25), H("#c8a868"))


def plate(draw):
    """The rim's signs: teal enamel, so that nobody has to ask the way more than once a day"""
    c = C()
    c.rect(3, 7, 28, 24, CREAM), c.rect(4, 8, 27, 23, TEAL_D), c.line(4, 8, 27, 8, TEAL), c.p(5, 9, WHITE), c.p(26, 9, WHITE), c.p(5, 22, WHITE), c.p(26, 22, WHITE)
    draw(c)
    c.outline(INK)
    return c


def p_valley(c):
    c.ellipse(12, 13, 4, 3, H("#8cd06a")), c.rect(11, 15, 12, 20, OAK), c.line(6, 20, 25, 20, H("#8cd06a")), c.ellipse(21, 13, 2, 2, WARM)


def p_bow(c):
    c.poly([(15, 10), (21, 18), (17, 18), (17, 21), (14, 21), (14, 18), (10, 18)], CREAM)


def p_stern(c):
    c.poly([(16, 21), (22, 13), (18, 13), (18, 10), (14, 10), (14, 13), (10, 13)], CREAM)


def p_boats(c):
    c.poly([(8, 15), (20, 12), (24, 15), (20, 18), (8, 18)], CREAM), c.rect(18, 14, 20, 15, COLD), c.p(6, 16, WARM), c.p(7, 17, WARM)


def p_vault(c):
    c.ellipse(15.5, 15.5, 8, 4.5, COLD), c.ellipse(13, 15, 5, 2.6, H("#3f7f9c")), c.ellipse(10, 15, 1.4, 1.4, CREAM)


def p_seed(c):
    c.line(15, 14, 15, 21, CREAM), c.rect(15, 19, 16, 21, H("#d8b070"))
    for a in range(-75, 76, 25):
        c.line(15, 14, 15 + 5 * math.sin(math.radians(a)), 14 - 5 * math.cos(math.radians(a)), WHITE)


def skep():
    """A straw hive on a stool, coiled by hand"""
    c = C()
    c.rect(6, 25, 25, 26, OAK), c.rect(8, 27, 10, 30, OAK_D), c.rect(21, 27, 23, 30, OAK_D)
    for i, w in enumerate((3, 6, 8, 9, 9.5, 9.5, 9)):
        y = 6 + i * 3
        for x in range(int(15.5 - w), int(16.5 + w)):
            n = (x - 15.5) / w
            for k in range(3):
                c.p(x, y + k, shade(STRAW, 0.7 - abs(n + 0.4) - k * 0.35 + (0.2 if (x + i) % 3 == 0 else 0)))
    c.ellipse(15.5, 22, 2.4, 2, INK)
    for x, y in ((12, 19), (20, 24), (25, 13), (5, 15)):
        c.p(x, y, H("#ffcf3c")), c.p(x + 1, y, INK)
    c.outline(INK)
    return c


def washing(part):
    c = C()
    y = lambda x: 7 + round(2.5 * math.sin(((x + {"l": 0, "m": 32, "n": 32, "r": 64}[part]) / 96) * math.pi))
    if part in "lr":
        x = 4 if part == "l" else 27
        c.rect(x - 1, 4, x + 1, 30, OAK), c.line(x - 1, 4, x - 1, 30, lighten(OAK, 0.3)), c.rect(x - 4, 4, x + 4, 5, OAK_D)
    for x in range(4 if part == "l" else 0, 28 if part == "r" else 32):
        c.p(x, y(x), H("#e8e0cc"))

    def sheet_(x, w, h, col, legs=False):
        t = y(x) + 1
        for i in range(w):
            for k in range(h):
                if legs and k > h * 0.45 and abs(i - w / 2) < 1.2:
                    continue
                c.p(x + i, t + k, mix(H(col), darken(H(col), 0.25), 0.8 if (i + k // 4) % 5 == 0 else 0.1))
        c.p(x, t - 1, OAK), c.p(x + w - 1, t - 1, OAK)

    if part == "l":
        sheet_(9, 9, 13, "#2f9c92"), sheet_(21, 7, 14, "#4a6ea8", True)
    elif part == "m":
        sheet_(2, 15, 17, "#f2ecdc"), sheet_(20, 9, 11, "#d8574a")
    elif part == "n":
        sheet_(2, 5, 7, "#e8c44a"), sheet_(9, 5, 7, "#e8c44a"), sheet_(17, 12, 15, "#9cc0d8")
    else:
        sheet_(3, 8, 13, "#7a5a9c", True), sheet_(14, 3, 5, "#f2ecdc"), sheet_(18, 3, 5, "#c8c0b0"), sheet_(22, 2, 4, "#c8c0b0")
    c.outline(INK)
    return c


def desk():
    c = C()
    box(c, 5, 10, 26, 17, 14, OAK), c.rect(6, 18, 8, 26, OAK_D), c.rect(23, 18, 25, 26, OAK_D)
    c.rect(9, 9, 16, 13, H("#3b4a44")), c.line(10, 10, 14, 10, H("#c8d8cc")), c.line(10, 12, 13, 12, H("#c8d8cc")), c.rect(21, 10, 23, 12, H("#26324a")), c.p(22, 10, H("#5a7ac0"))
    c.outline(INK)
    return c


def slateboard(part):
    c = C()
    x0, x1 = (3, 31) if part == "l" else (0, 28)
    c.rect(x0, 3, x1, 26, OAK), c.rect(x0 + (3 if part == "l" else 0), 6, x1 - (0 if part == "l" else 3), 23, H("#2c4038")), c.rect(x0, 25, x1, 26, lighten(OAK, 0.3))
    chalk = H("#d8e4da")
    if part == "l":
        clock_mark(c, 14, 13, 5, chalk), c.line(14, 15, 13, 22, chalk), c.line(20, 9, 28, 9, chalk), c.line(20, 12, 27, 12, chalk), c.line(20, 15, 29, 15, chalk), c.p(24, 25, WHITE), c.p(25, 25, WHITE)
    else:
        for y, n in ((8, 14), (11, 18), (14, 11), (17, 16)):
            c.line(2, y, 2 + n, y, chalk)
        c.rect(18, 13, 23, 20, H("#2c4038")), c.line(18, 13, 23, 13, chalk), c.line(20, 13, 20, 20, chalk), c.line(18, 17, 23, 17, chalk)
    c.outline(INK)
    return c


def bread_oven(t):
    c = C()
    brick = H("#a8573e")
    c.ellipse(15.5, 15, 13, 12, brick), c.rect(2, 15, 29, 29, brick)
    for y in range(4, 30, 4):
        for x in range(1 + (y // 4 % 2) * 4, 31, 8):
            if c.solid(x, y):
                c.line(x, y, x, y + 3, darken(brick, 0.35))
        for x in range(32):
            if c.solid(x, y):
                c.p(x, y, darken(brick, 0.3))
    c.rect(13, 0, 18, 5, darken(brick, 0.25))
    c.ellipse(15.5, 18, 7, 5.5, H("#3a1c14")), c.rect(9, 18, 22, 23, H("#3a1c14"))
    r = random.Random(t)
    for x in range(10, 22):
        h = r.randint(1, 5)
        for k in range(h):
            c.p(x, 23 - k, [H("#fff0a0"), H("#ffc23c"), H("#ff7f1e"), H("#d8401a"), H("#a82a14")][k])
    c.rect(7, 24, 24, 25, STEEL)
    c.bevel(0.25, 0.3), c.outline(INK)
    glow(c, 15.5, 20, 9, H("#ffb347"), 0.35)
    return c


def loaves():
    c = C()
    box(c, 2, 9, 29, 27, 17, OAK)
    for i, (x, y) in enumerate(((7, 9), (15, 8), (23, 9), (7, 14), (15, 14), (23, 14))):
        col = H(("#d8984a", "#c07a34", "#e6b468")[i % 3])
        c.ellipse(x, y, 3.4, 2.3, col), c.line(x - 2, y - 1, x + 1, y - 1, lighten(col, 0.4)), c.p(x, y, darken(col, 0.4))
    c.rect(5, 20, 26, 25, H("#f0e6cc")), c.line(7, 22, 20, 22, H("#7a6a50")), c.line(7, 24, 16, 24, H("#7a6a50"))
    c.outline(INK)
    return c


def millstones(t):
    c = C()
    c.ellipse(15.5, 21, 13, 7, H("#6e6a62")), c.ellipse(15.5, 18, 12, 6.5, H("#a49e92")), c.ellipse(15.5, 13, 11, 6, H("#7e786e")), c.ellipse(15.5, 11, 11, 6, H("#bcb6a8"))
    for i in range(6):
        a = i * math.pi / 3 + t * math.pi / 12
        c.line(15.5 + 3 * math.cos(a), 11 + 1.6 * math.sin(a), 15.5 + 9.5 * math.cos(a), 11 + 5 * math.sin(a), H("#8c8678"))
    c.ellipse(15.5, 11, 2.2, 1.4, OAK_D), c.rect(14, 1, 17, 10, OAK), c.line(14, 1, 14, 10, lighten(OAK, 0.3))
    for x in range(3, 29, 3):
        c.p(x, 26, H("#f4eee0")), c.p(x + 1, 27, H("#f4eee0"))
    c.outline(INK)
    return c


def headboard(kind):
    """The graves on the hill: river stone, or a board, and what grows there"""
    c = C()
    if kind == "first":
        box(c, 6, 27, 26, 30, 28, H("#8a877c"))
        c.poly([(9, 27), (10, 8), (15, 3), (18, 3), (22, 9), (23, 27)], H("#a8a698")), c.line(10, 9, 9, 26, H("#d0cec0")), c.line(22, 9, 23, 26, H("#6e6c62"))
        clock_mark(c, 16, 11, 4), c.line(16, 14, 16, 18, CLOCK)
        for y in (20, 22, 24):
            c.line(12, y, 20, y, H("#5e5c52"))
    elif kind == "seed":
        c.ellipse(16, 27, 8, 2.5, H("#6b5238")), c.line(16, 16, 16, 27, LEAF)
        c.ellipse(16, 13, 5, 5, H("#f0c020"))
        for i in range(12):
            a = i * math.pi / 6
            c.line(16, 13, 16 + 6 * math.cos(a), 13 + 6 * math.sin(a), H("#ffd84a"))
        c.ellipse(16, 13, 2, 2, H("#d89a18"))
    else:
        c.ellipse(16, 27, 8, 2.5, H("#6f9a50")), c.rect(11, 12, 21, 27, H("#9a988c")), c.ellipse(16, 12, 5, 4, H("#9a988c"))
        c.line(11, 13, 11, 26, H("#c8c6b8")), c.line(13, 17, 19, 17, H("#5e5c52")), c.line(13, 20, 18, 20, H("#5e5c52"))
        c.ellipse(9, 27, 1.5, 1.5, H("#e8c83c")), c.ellipse(23, 28, 1.5, 1.5, CLOCK)
    c.outline(INK)
    return c


def drawers(kind):
    c = C()
    box(c, 1, 4, 30, 30, 8, H("#8fa4a8"))
    for r in range(4):
        for k in range(4):
            x, y = 3 + k * 7, 10 + r * 5
            opened = kind == 1 and (r, k) == (2, 1)
            col = H("#d6e6e8") if not opened else H("#fff3c8")
            c.rect(x, y, x + 5, y + 3, col), c.line(x, y + 3, x + 5, y + 3, H("#6a8088")), c.p(x + 2, y + 2, BRASS), c.p(x + 3, y + 2, BRASS), c.line(x + 1, y, x + 4, y, [LEAF, H("#c8a040"), TEAL, H("#b05a4a")][(r + k + kind) % 4])
    c.outline(INK)
    return c


def letter(ch):
    """The ship's name on her own hull, in teal a tile high"""
    G = {
        "D": ["1110", "1001", "1001", "1001", "1110"], "A": ["0110", "1001", "1111", "1001", "1001"], "N": ["1001", "1101", "1011", "1001", "1001"],
        "E": ["1111", "1000", "1110", "1000", "1111"], "L": ["1000", "1000", "1000", "1000", "1111"], "I": ["1110", "0100", "0100", "0100", "1110"], "O": ["0110", "1001", "1001", "1001", "0110"],
        "F": ["1111", "1000", "1110", "1000", "1000"], "C": ["0111", "1000", "1000", "1000", "0111"], "V": ["1001", "1001", "1001", "0110", "0110"],
    }[ch]
    c = C()
    for y, row in enumerate(G):
        for x, b in enumerate(row):
            if b == "1":
                c.rect(6 + x * 5, 3 + y * 5, 10 + x * 5, 7 + y * 5, TEAL)
    for y in range(32):
        for x in range(32):
            if c.solid(x, y):
                if not c.solid(x - 1, y - 1):
                    c.p(x, y, lighten(TEAL, 0.25))
                if (x * 13 + y * 7) % 31 == 0:
                    c.p(x, y, mix(TEAL, WHITE, 0.4))
    c.outline(TEAL_D)
    return c


def notice():
    c = C()
    c.rect(2, 4, 29, 26, OAK_D), c.rect(4, 6, 27, 24, H("#c8a878"))
    for x, y, w, h, col in ((5, 7, 7, 9, "#f4efe0"), (13, 8, 6, 6, "#f8e8a0"), (20, 7, 6, 10, "#f4efe0"), (6, 17, 8, 6, "#c8e4e0"), (15, 16, 5, 7, "#f4efe0"), (21, 18, 5, 5, "#f0b8a8")):
        c.rect(x, y, x + w - 1, y + h - 1, H(col)), c.p(x + w // 2, y, RED)
        for k in range(2, h - 1, 2):
            c.line(x + 1, y + k, x + w - 2 - (k % 3), y + k, H("#8a8474"))
    c.outline(INK)
    return c


def bunting():
    c = C()
    for x in range(32):
        c.p(x, 6 + round(3 * math.sin(x / 31 * math.pi)), CREAM)
    for i, col in enumerate((TEAL, STRAW, RED, CLOCK)):
        x = 3 + i * 8
        t = 7 + round(3 * math.sin((x + 2) / 31 * math.pi))
        c.poly([(x, t), (x + 5, t), (x + 2, t + 7)], col)
    c.outline(INK)
    return c


def railing(kind):
    c = C()
    if kind == "h":
        c.rect(0, 14, 31, 15, H("#f0ead8")), c.rect(0, 24, 31, 25, H("#d8d0b8"))
        for x in range(2, 32, 5):
            c.rect(x, 16, x + 1, 23, H("#e8e0cc"))
    elif kind == "v":
        for y in range(0, 32, 5):
            c.rect(14, y, 17, y + 3, H("#e8e0cc"))
        c.rect(15, 0, 16, 31, H("#f0ead8"))
    else:
        c.rect(13, 2, 18, 29, H("#f0ead8")), c.line(13, 2, 13, 29, WHITE), c.rect(12, 0, 19, 3, TEAL), c.rect(12, 28, 19, 30, H("#c8c0a8"))
    c.outline(INK)
    return c


def flyboard():
    """What is flying, and when it is meant to be back"""
    c = C()
    c.rect(1, 3, 30, 27, IRON), c.rect(3, 5, 28, 25, H("#12201e"))
    for i, col in enumerate((WARM, H("#7dffb0"), H("#7dffb0"), RED)):
        y = 8 + i * 5
        c.line(5, y, 14, y, CREAM), c.line(5, y + 1, 11, y + 1, H("#8a8674")), c.line(17, y, 22, y, H("#8fdcf2")), c.rect(25, y, 26, y + 1, col)
    c.outline(INK)
    return c


def fuelhose():
    c = C()
    box(c, 9, 4, 22, 29, 8, H("#b04a34"))
    c.rect(11, 11, 20, 16, DEEP), c.line(12, 13, 17, 13, WARM), c.rect(11, 25, 20, 27, YELLOW), hazard(c, 11, 25, 20, 27)
    ring(c, 15.5, 21, 6, 4, H("#2a2a2e"), w=2), ring(c, 15.5, 21, 3.4, 2.2, H("#3c3c42"))
    c.stroke([(21, 21), (26, 24), (27, 29)], 1, H("#2a2a2e"))
    c.outline(INK)
    return c


def samplewall():
    c = C()
    box(c, 1, 2, 30, 30, 5, H("#6a7a70"))
    r = random.Random(4)
    for row in range(3):
        y = 8 + row * 7
        c.rect(3, y, 28, y + 5, DEEP)
        for k in range(6):
            x = 4 + k * 4
            col = r.choice((H("#8cc27a"), H("#d8b070"), H("#c58bff"), COLD, H("#e0584e")))
            c.rect(x, y + 1, x + 2, y + 5, darken(col, 0.15)), c.line(x, y + 1, x, y + 5, lighten(col, 0.4)), c.rect(x, y, x + 2, y, OAK)
    c.outline(INK)
    return c


def small():
    return write("dandelion", 32, [
        *(still(f"sign_{n}", board(f, col)) for n, f, col in (("bakery", s_bakery, "#7a3a2c"), ("tavern", s_tavern, "#2c4a3a"), ("school", s_school, "#2f5f8a"), ("smithy", s_smithy, "#3a3634"), ("shop", s_shop, "#3f6a44"), ("clinic", s_clinic, "#2f7f8a"), ("hall", s_hall, "#1f5f63"), ("meeting", s_meeting, "#5c4a6e"), ("mill", s_mill, "#4a5a30"))),
        *(still(f"way_{n}", plate(f)) for n, f in (("valley", p_valley), ("bow", p_bow), ("stern", p_stern), ("boats", p_boats), ("vault", p_vault), ("seed", p_seed))),
        still("skep", skep()), *(still(f"washing_{p}", washing(p)) for p in "lmnr"), still("desk", desk()), still("slate_l", slateboard("l")), still("slate_r", slateboard("r")),
        ("bread_oven", 1, [bread_oven(t) for t in range(4)], 2, 0), still("loaves", loaves()), ("millstones", 1, [millstones(t) for t in range(4)], 3, 0),
        *(still(f"grave_{k}", headboard(k)) for k in ("first", "seed", "stone")), still("drawers_0", drawers(0)), still("drawers_1", drawers(1)),
        *(still(f"name_{ch}", letter(ch)) for ch in "DANELIOFCV"), still("notice", notice()), still("bunting", bunting()), *(still(f"rail_{k}", railing(k)) for k in ("h", "v", "post")),
        still("flyboard", flyboard()), still("fuelhose", fuelhose()), still("samplewall", samplewall()),
    ])


# ================= things taller than they are wide =================
def clocklamp(t):
    """A lamp post with a dandelion clock for a head: glass threads, a seed of light on the end of each"""
    c = C(32, 64)
    box(c, 11, 57, 20, 62, 58, IRON), vcyl(c, 24, 57, 15.5, 1.5, H("#4f7a5a"))
    for side in (-1, 1):
        c.stroke([(15.5, 50), (15.5 + side * 5, 45), (15.5 + side * 7, 47)], 0.8, H("#4f7a5a"))
    r = random.Random(12)
    for i in range(26):
        a = i * math.tau / 26
        L = 10.5 + r.random() * 1.6
        x, y = 15.5 + L * math.cos(a), 13 + L * math.sin(a)
        c.line(15.5, 13, x, y, (255, 246, 214, 150)), c.p(x, y, WHITE if (i + t) % 5 else WARM)
        x, y = 15.5 + L * 0.62 * math.cos(a + 0.12), 13 + L * 0.62 * math.sin(a + 0.12)
        c.p(x, y, H("#fff6d6"))
    c.ellipse(15.5, 13, 2.6, 2.6, WARM), c.ellipse(15, 12.5, 1.2, 1.2, WHITE), c.rect(14, 23, 17, 25, BRASS)
    glow(c, 15.5, 13, 14, H("#ffe6a0"), 0.3)
    return c


def pod(kind, t=0):
    """A sleeper stood on end: enamel, a window with somebody in it, and a drawer at the foot for what they brought"""
    c = C(32, 64)
    shell = H("#e6ebe6")
    for y in range(8, 60):
        w = 12 if y > 16 else 12 - (16 - y) ** 1.5 * 0.33
        for x in range(math.ceil(15.5 - w), math.floor(15.5 + w) + 1):
            c.p(x, y, shade(shell, 0.55 - abs((x - 15.5) / w + 0.35) * 0.95))
    c.rect(4, 58, 27, 61, IRON), c.line(4, 58, 27, 58, STEEL)
    c.rect(6, 48, 25, 56, darken(shell, 0.12)), c.rect(7, 49, 24, 55, H("#c8d0cc")), c.rect(13, 51, 18, 52, BRASS), c.line(6, 56, 25, 56, darken(shell, 0.45))
    c.rect(4, 45, 27, 46, TEAL), c.line(4, 46, 27, 46, TEAL_D)
    for y in range(13, 43):
        w = 8 if y > 18 else 8 - (18 - y) ** 1.5 * 0.45
        for x in range(math.ceil(15.5 - w), math.floor(15.5 + w) + 1):
            c.p(x, y, H("#14303a") if kind == "open" else mix(H("#bfeaf6"), H("#3f86a4"), (x - 7 + (y - 13) * 0.9) / 36))
    if kind == "open":
        c.rect(9, 20, 22, 41, H("#24605c")), c.rect(10, 21, 21, 24, H("#e8ecea")), c.line(9, 41, 22, 41, H("#17403d"))
        for k in range(26, 41, 4):
            c.line(10, k, 21, k, H("#1c4d49"))
        # The lid, swung out to one side, and a blanket nobody has folded
        c.rect(26, 14, 28, 44, (206, 238, 246, 190)), c.line(26, 14, 26, 44, WHITE)
        c.poly([(12, 36), (22, 33), (24, 44), (10, 44)], H("#d8a84a")), c.line(12, 36, 22, 33, H("#f0c878"))
    else:
        skin, hair = (H("#b98a6a"), H("#3a2a22")) if kind == "shut" else (H("#7fae7a"), H("#4f7a50"))
        skin, hair = mix(skin, COLD, 0.4), mix(hair, COLD, 0.3)
        c.ellipse(15.5, 21, 3.4, 3.8, hair), c.ellipse(15.5, 22, 2.8, 3, skin), c.line(13, 22, 14, 22, darken(skin, 0.4)), c.line(17, 22, 18, 22, darken(skin, 0.4))
        c.rect(10, 27, 21, 41, H("#4f93a8")), c.rect(12, 26, 19, 27, H("#4f93a8")), c.line(12, 32, 19, 32, H("#7fbccc")), c.line(13, 33, 18, 33, H("#386f82"))
        for k, (x, y) in enumerate(((8, 38), (9, 40), (22, 37), (21, 15), (10, 17), (22, 41), (8, 30), (20, 39), (12, 40))):
            c.p(x, y, WHITE), c.p(x + 1, y + 1, H("#d8f2fa"))
        c.line(10, 16, 10, 34, (240, 252, 255, 255))
    light = H("#ffb347") if kind == "open" else (H("#7dffb0") if t == 0 else H("#4fc08a"))
    c.rect(22, 10, 23, 11, light), c.outline(INK)
    return c


def cabinet(kind):
    """The seed vault's cabinets: forty years at eighteen below"""
    c = C(32, 64)
    box(c, 1, 12, 30, 61, 17, H("#a9bcc0"))
    for r in range(7):
        for k in range(3):
            x, y = 3 + k * 9, 19 + r * 6
            lit = kind and (r * 3 + k) == kind * 5
            c.rect(x, y, x + 7, y + 4, H("#dfeaec") if not lit else H("#fff0b8")), c.line(x, y + 4, x + 7, y + 4, H("#6f868e")), c.rect(x + 1, y + 1, x + 4, y + 2, [H("#8cc27a"), H("#e0c060"), H("#d88a6a"), H("#9ab8e0")][(r * 2 + k + kind) % 4]), c.p(x + 6, y + 2, BRASS)
    r = random.Random(kind)
    for x in range(1, 31):
        for k in range(r.randint(0, 3)):
            c.p(x, 18 + k, mix(WHITE, COLD, 0.2))
    c.rect(4, 13, 10, 15, DEEP), c.line(5, 14, 9, 14, COLD), c.p(27, 14, H("#7dffb0")), c.outline(INK)
    return c


def bell(t):
    c = C(32, 64)
    for x in (4, 26):
        c.rect(x, 12, x + 2, 61, OAK), c.line(x, 12, x, 61, lighten(OAK, 0.3)), c.rect(x - 2, 59, x + 4, 62, H("#8a877c"))
    c.poly([(0, 14), (15, 3), (16, 3), (31, 14)], TEAL_D), c.line(0, 14, 15, 3, TEAL), c.line(16, 3, 31, 14, darken(TEAL_D, 0.3)), c.rect(3, 15, 28, 17, OAK_D)
    tilt = (0, 3, 0, -3)[t]
    for y in range(20, 38):
        w = 3 + (y - 20) * 0.32 + (2 if y > 34 else 0)
        off = tilt * (y - 20) / 18
        for x in range(math.ceil(15.5 + off - w), math.floor(15.5 + off + w) + 1):
            c.p(x, y, shade(BRASS, 0.8 - abs((x - 15.5 - off) / w + 0.4) * 1.3))
    c.rect(13, 17, 18, 20, IRON), c.ellipse(15.5 - tilt * 0.6, 39, 1.6, 1.6, IRON), c.line(20, 38, 21, 52, H("#c8b890")), c.rect(20, 51, 22, 54, RED)
    c.outline(INK)
    return c


def standpipe():
    """The village pump, with a trough"""
    c = C(32, 64)
    box(c, 3, 48, 28, 61, 53, H("#8a877c")), c.rect(5, 49, 26, 52, H("#3a8088")), c.line(7, 50, 14, 50, H("#b8e4e8"))
    vcyl(c, 24, 50, 10, 3, H("#3f6f58")), c.rect(8, 21, 12, 24, BRASS), c.rect(13, 32, 21, 34, H("#3f6f58")), c.rect(20, 34, 21, 37, H("#3f6f58"))
    for y in range(38, 50):
        c.p(20, y, H("#a8dce4")), c.p(21, y, H("#dff4f8"))
    c.stroke([(9, 27), (3, 30), (2, 40)], 0.8, IRON)
    c.outline(INK)
    return c


def tall():
    return write_tall("dandelion_tall", 32, 64, [
        ("clocklamp", [clocklamp(t) for t in range(5)], 4), ("pod", [pod("shut", t) for t in range(2)], 12), ("pod_green", [pod("green", t) for t in range(2)], 15), ("pod_open", [pod("open")], None),
        *((f"cabinet_{k}", [cabinet(k)], None) for k in range(3)), ("bell", [bell(0)], None), ("bell_ring", [bell(t) for t in range(4)], 2), ("pump", [standpipe()], None),
    ])


# ================= trees =================
def crown(c, blobs, dark, light, seed, spots=()):
    """Leaves in clumps, lit from the top left"""
    r = random.Random(seed)
    for x, y, q in sorted(blobs, key=lambda b: b[1]):
        c.ellipse(x + 1, y + 2, q + 1, q, darken(dark, 0.35))
        c.ellipse(x, y, q, q * 0.88, dark), c.ellipse(x - q * 0.2, y - q * 0.22, q * 0.72, q * 0.6, mix(dark, light, 0.5)), c.ellipse(x - q * 0.35, y - q * 0.38, q * 0.38, q * 0.3, light)
    for _ in range(330):
        x, y = r.randint(2, 61), r.randint(2, 76)
        if c.solid(x, y):
            col = mix(dark, light, r.random())
            c.p(x, y, col), c.p(x + 1, y, col), c.p(x, y + 1, darken(col, 0.2))
    for x, y, col in spots:
        if c.solid(x, y):
            c.ellipse(x, y, 1.5, 1.5, col), c.p(x, y - 1, lighten(col, 0.5))


def trunk(c, x, top, w, col, bark=None):
    for y in range(top, 93):
        q = w + (max(0, y - 87) * 0.8)
        for k in range(int(-q), int(q) + 1):
            c.p(x + k, y, shade(col, 0.55 - (k / max(1, q)) * 0.6))
        if bark and y % 5 == 0:
            c.line(x - w + (y % 3), y, x + (y % 4) - 1, y, bark)


def tree(kind):
    c = C(64, 96)
    c.ellipse(32, 91, 16, 3.4, (20, 34, 12, 90))
    r = random.Random(len(kind))
    if kind == "fir":
        trunk(c, 32, 70, 2, OAK_D)
        for i in range(6):
            y, w = 74 - i * 12, 21 - i * 3.2
            for k in range(20):
                ww = w * (1 - k / 21)
                for x in range(int(-ww), int(ww) + 1):
                    if k > 1 or (x + i) % 3:
                        c.p(32 + x, y - k + 6, mix(H("#2c5a34"), H("#5c9450"), max(0, min(1, 0.35 + k / 34 - x / 40 + r.uniform(-0.18, 0.18)))))
                if k == 0:
                    for x in range(int(-w), int(w) + 1):
                        c.p(32 + x, y + 7, H("#1f4028"))
    elif kind == "birch":
        trunk(c, 32, 34, 2, H("#e8e4d4"), H("#4a463c"))
        c.line(32, 52, 22, 38, H("#d8d2c0")), c.line(32, 46, 43, 33, H("#d8d2c0"))
        crown(c, [(32, 14, 11), (22, 25, 11), (43, 24, 11), (32, 32, 12), (18, 39, 8), (46, 39, 8)], H("#6f9a34"), H("#b4d45c"), 3)
    else:
        dark, light = {"apple": (H("#3f7a32"), H("#7fb84c")), "blossom": (H("#d48aa8"), H("#fbe0ea")), "oak": (H("#386a2c"), H("#74a644"))}[kind]
        big_ = kind == "oak"
        trunk(c, 32, 50, 4 if big_ else 3, OAK)
        c.stroke([(32, 66), (20, 52)], 1.4, OAK), c.stroke([(32, 64), (45, 50)], 1.4, OAK)
        blobs = [(32, 20, 15), (17, 32, 13), (47, 31, 13), (32, 38, 16), (14, 47, 10), (50, 46, 10), (32, 52, 11)] if big_ else [(32, 30, 12), (20, 40, 11), (44, 39, 11), (32, 47, 13), (17, 52, 7), (47, 52, 7)]
        spots = [(r.randint(12, 52), r.randint(24, 60), RED) for _ in range(16)] if kind == "apple" else []
        crown(c, blobs, dark, light, 5, spots)
        if kind == "blossom":
            for _ in range(14):
                c.p(r.randint(16, 48), r.randint(84, 94), H("#fbd8e6"))
    c.outline(mix(INK, H("#1c3018"), 0.5))
    return c


def trees():
    return write_tall("dandelion_trees", 64, 96, [(k, [tree(k)], None) for k in ("fir", "birch", "apple", "blossom", "oak")])


# ================= things three tiles across =================
def skylamp(t):
    """What the valley calls the sun: eight tubes and a reflector on a rail, four of them, so that one may be mended"""
    c = C(96, 96)
    for a in (45, 135, 225, 315):
        c.stroke([(47.5, 47.5), (47.5 + 44 * math.cos(math.radians(a)), 47.5 + 44 * math.sin(math.radians(a)))], 1.2, H("#7a8288"))
    for rr, col in ((27, "#8a9298"), (25, "#dfe6e6"), (22, "#f8f0d0")):
        c.ellipse(47.5, 47.5, rr, rr, H(col))
    for i in range(8):
        a = i * math.pi / 4 + math.pi / 8
        for k in range(8, 21):
            x, y = 47.5 + k * math.cos(a), 47.5 + k * math.sin(a)
            c.ellipse(x, y, 1.8, 1.8, H("#fffbe6") if (i + t) % 8 else H("#ffeeb0"))
    c.ellipse(47.5, 47.5, 6, 6, STEEL), c.ellipse(46.5, 46.5, 4, 4, lighten(STEEL, 0.4)), clock_mark(c, 47.5, 47.5, 3)
    c.outline(H("#4a4a44"))
    glow(c, 47.5, 47.5, 46, H("#fff2b0"), 0.34)
    return c


def millwheel(t):
    c = C(96, 96)
    cx, cy, R = 47.5, 47.5, 38
    turn = t * math.tau / 12 / 4
    for i in range(12):
        a = i * math.tau / 12 + turn
        x0, y0, x1, y1 = cx + (R - 9) * math.cos(a), cy + (R - 9) * math.sin(a), cx + (R + 5) * math.cos(a), cy + (R + 5) * math.sin(a)
        c.stroke([(x0, y0), (x1, y1)], 2.2, OAK_D), c.stroke([(x0, y0 - 1), (x1, y1 - 1)], 1, OAK)
        c.stroke([(cx, cy), (x0, y0)], 1.5, OAK), c.line(cx, cy, x0, y0, lighten(OAK, 0.3))
    for rr in (R, R - 7):
        for i in range(900):
            a = i / 900 * math.tau
            for k, col in ((0, lighten(OAK, 0.25)), (1, OAK), (2, OAK_D)):
                c.p(cx + (rr - k) * math.cos(a), cy + (rr - k) * math.sin(a), col)
    c.ellipse(cx, cy, 6, 6, IRON), c.ellipse(cx - 1, cy - 1, 3, 3, STEEL)
    r = random.Random(t)
    for _ in range(60):
        x = r.gauss(30, 16)
        c.p(x, r.uniform(80, 94), (214, 240, 246, 220))
    for _ in range(16):
        a = r.uniform(2.2, 4)
        c.p(cx + 43 * math.cos(a), cy + 43 * math.sin(a), (224, 244, 248, 230))
    c.outline(INK)
    return c


def bandroof():
    """Only its rim and its ribs are solid, so that whoever is playing can be seen"""
    c = C(96, 96)
    pts = [(47.5 + 45 * math.cos(math.pi / 8 + i * math.pi / 4), 46 + 40 * math.sin(math.pi / 8 + i * math.pi / 4)) for i in range(8)]
    c.poly(pts, (47, 156, 146, 70))
    for i, p in enumerate(pts):
        q = pts[(i + 1) % 8]
        c.stroke([p, q], 2.2, TEAL_D), c.stroke([(p[0], p[1] - 1), (q[0], q[1] - 1)], 1, TEAL)
        c.stroke([(47.5, 40), p], 0.9, CREAM)
        for k in range(1, 6):
            x, y = p[0] + (q[0] - p[0]) * k / 6, p[1] + (q[1] - p[1]) * k / 6
            c.ellipse(x, y + 3, 1.2, 1.6, [STRAW, CREAM, RED][k % 3])
    c.ellipse(47.5, 40, 6, 5, TEAL), c.ellipse(46.5, 38.5, 3.4, 2.6, lighten(TEAL, 0.35)), c.line(47.5, 24, 47.5, 36, BRASS), clock_mark(c, 47.5, 23, 5)
    c.outline(INK)
    return c


def large():
    return write("dandelion_big", 96, [("skylamp", 1, [skylamp(t) for t in range(8)], 6, 0), ("millwheel", 1, [millwheel(t) for t in range(4)], 2, 0), still("bandroof", bandroof())])


# ================= the people =================
_sheets = {}


def look(sheet, state, tint=None):
    """The four directions of a state of one of the game's mob sheets, frame one"""
    if sheet not in _sheets:
        _sheets[sheet] = (json.load(open(os.path.join(ICONS, "mob", sheet + ".json"))), Image.open(os.path.join(ICONS, "mob", sheet + ".png")).convert("RGBA"))
    meta, im = _sheets[sheet]
    s = meta["states"][state]
    out = []
    for d in range(4):
        i = s["offset"] + (d if s["dirs"] >= 4 else 0)
        x, y = (i % meta["columns"]) * 32, (i // meta["columns"]) * 32
        t = im.crop((x, y, x + 32, y + 32))
        if tint:
            col, q = H(tint), t.load()
            for yy in range(32):
                for xx in range(32):
                    r, g, b, a = q[xx, yy]
                    if a:
                        q[xx, yy] = (r * col[0] // 255, g * col[1] // 255, b * col[2] // 255, a)
        out.append(t)
    return out


def person(race, sex, skin, *worn, hair=None, beard=None, child=False):
    out = [Image.new("RGBA", (32, 32), (0, 0, 0, 0)) for _ in range(4)]

    def on(parts):
        for d in range(4):
            out[d].alpha_composite(parts[d])

    for part in (f"chest_{sex}", f"head_{sex}", "l_arm", "r_arm", "l_leg", "r_leg", "l_hand", "r_hand"):
        on(look("human_parts_greyscale", f"{race}_{part}", skin))
    if race != "ethereal":
        on(look("human_face", "eyes", "#2a2a2a"))
    for low in (True, False):
        if not low and beard:
            on(look("human_face", *beard))
        for w in worn:
            if (w[0] in ("uniform", "feet")) == low and w[0] != "head":
                on(look(*w))
    if hair:
        on(look("human_face", *hair))
    for w in worn:
        if w[0] == "head":
            on(look(*w))
    if child:
        for d in range(4):
            im = out[d].crop(out[d].getbbox())
            im = im.resize((max(1, round(im.width * 0.8)), max(1, round(im.height * 0.76))), Image.NEAREST)
            out[d] = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
            out[d].paste(im, ((32 - im.width) // 2, 32 - im.height))
    return out


def folk():
    U = lambda s, t=None: ("uniform", s, t)  # noqa: E731
    boots, shoes = ("feet", "workboots"), ("feet", "brown")
    P = {
        "speaker": person("human", "f", "#7a4a30", U("teal_suit_skirt"), ("feet", "laceups"), ("neck", "scarf", "#f0c860"), hair=("hair_bun", "#d8d4cc")),
        "baker": person("human", "m", "#d8a47c", U("tan_suit"), shoes, ("suit", "apronchef"), hair=("hair_thinningfront", "#6a4a30"), beard=("facial_fullbeard", "#7a5a3c")),
        "taverner": person("lizard", "f", "#6a9a4a", U("barman_skirt"), ("feet", "laceups"), ("suit", "apron", "#d8c8a8")),
        "teacher": person("ethereal", "f", "#c8b0f0", U("plaid_purple"), ("feet", "laceups"), ("eyes", "circle_glasses")),
        "smith": person("human", "f", "#5c3a26", U("overalls"), boots, ("suit", "apron", "#8a6a50"), ("eyes", "welding-gup"), hair=("hair_buzzcut", "#1c1410")),
        "storekeeper": person("human", "m", "#e6bd9c", U("green_suit"), shoes, ("suit", "suspenders"), hair=("hair_combover", "#a89c88"), beard=("facial_walrus", "#a89c88")),
        "doctor": person("squid", "f", "#8fb0d8", U("scrubsblue"), ("feet", "white"), ("suit", "labcoat"), ("neck", "stethoscope")),
        "miller": person("human", "m", "#eabf9c", U("plaid_blue"), boots, ("suit", "apronchef"), hair=("hair_curls", "#e8e4d8")),
        "shepherd": person("human", "f", "#a8714c", U("brown"), boots, ("suit", "classicponcho"), hair=("hair_braidtail", "#3a2418")),
        "beekeeper": person("human", "m", "#54341f", U("khaki"), boots, ("suit", "beekeeper") if "beekeeper" in _suits() else ("suit", "overalls"), ("head", "rice_hat")),
        "sexton": person("human", "m", "#c98d63", U("charcoal_suit"), boots, ("suit", "leathercoat"), beard=("facial_longbeard", "#c8c4b8"), hair=("hair_long2", "#c8c4b8")),
        "fiddler": person("lizard", "m", "#c87a4a", U("plaid_red"), shoes, ("neck", "scarf", "#58b0a0")),
        "weaver": person("human", "f", "#efc9a8", U("purpleskirt"), shoes, ("neck", "scarf", "#e08a5a"), hair=("hair_updo", "#b8562a")),
        "lampwright": person("ethereal", "m", "#f0d880", U("engine"), boots, ("suit", "hazard"), ("head", "hardhat0_white")),
        "warden": person("lizard", "f", "#4a86a0", U("chemistrywhite"), ("feet", "winterboots") if "winterboots" in _feet() else boots, ("suit", "coatwinter")),
        "child_a": person("human", "f", "#8a5a3c", U("overalls"), shoes, hair=("hair_pigtails", "#2a1c14"), child=True),
        "child_b": person("human", "m", "#eabf9c", U("plaid_green"), shoes, ("neck", "scarf", "#4fa0c0"), hair=("hair_bowlcut", "#c8903c"), child=True),
    }
    return write("dandelion_folk", 32, [(k, 4, f, None, 0) for k, f in P.items()])


def _suits():
    return json.load(open(os.path.join(ICONS, "mob", "suit.json")))["states"]


def _feet():
    return json.load(open(os.path.join(ICONS, "mob", "feet.json")))["states"]


def main():
    names = [ground(), emblem(), small(), tall(), large(), trees(), folk()]
    path = os.path.join(ICONS, "_index.json")
    index = json.load(open(path))
    new = [n for n in names if n not in index]
    if new:
        json.dump(sorted(set(index) | set(new)), open(path, "w"), indent=0)
    print("indexed", new)


if __name__ == "__main__":
    main()
