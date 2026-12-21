#!/usr/bin/env python3
"""Draws what the Free Colonies wear and use in the frontier (docs/2026-12-21-frontier.md) into
client/public/assets/icons/vm/space/. The garments take their cut and folds from the original's white jumpsuit, as
make_space_icons.py's do; every colour and pattern, and all the rest, is drawn here.

  fr_settlers.png        32x32  the specimen cabinet, the charter in its frame, the hull patches, the tender's crates and trinkets
  fr_settlers_big.png    64x64  the Burdock's crane, folded over her flatbed
  fr_settlers_items.png  32x32  the pilot's, naturalist's, storekeeper's and chief engineer's uniforms, folded
  fr_settlers_worn.png   32x32  the same, worn, in four directions

Run it from anywhere: python3 tools/scripts/art/make_frontier_settlers_icons.py
"""
import json
import math
import os
import random
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import make_space_icons as base  # noqa: E402
from make_space_seedship_icons import C, H, mix  # noqa: E402

TEAL, TEAL_D, WHITE, NAVY, GOLD = H("#1f9d94"), H("#17494a"), H("#e9eef2"), H("#1c2e55"), H("#f2c230")
INK = H("#15181f")


# ================= clothes =================
def pilot(x, y, d):
    """A quilted flight suit in rust, with a teal harness and a sheepskin collar"""
    if y <= 11:
        return WHITE if base.speck(x, y, 3) else H("#cfd4d8")
    if y == 20:
        return TEAL_D
    if d == 0 and x in (13, 18) and 12 <= y <= 19:
        return TEAL
    if d == 1 and (x - 13 == y - 12 or 18 - x == y - 12) and y <= 18:
        return TEAL
    if d in (2, 3) and base.front(x, d) == 17 and y >= 12 and y < 20:
        return TEAL
    if d in (0, 1) and x in (12, 19) and y in (23, 24):
        return H("#6e2f16")
    return H("#b8562a") if (x + y) % 4 else H("#9c4521")


def naturalist(x, y, d):
    """Khaki, all pockets, with green at the cuffs and knees"""
    if base.sleeve(x, d) and y >= 16:
        return H("#4f7a3a")
    if y == 20:
        return H("#5a4326")
    if d == 0 and y in (14, 15) and x in (12, 13, 18, 19):
        return H("#8d7c4c") if y == 14 else H("#a08f5c")
    if d in (0, 1) and y in (24, 25) and x in (12, 13, 18, 19):
        return H("#4f7a3a")
    if y <= 11:
        return TEAL
    return H("#c2b07a")


def storekeeper(x, y, d):
    """A teal shirt under a long canvas apron with a pencil in it"""
    apron = H("#b08a5a")
    if d == 0:
        if 12 <= x <= 19 and y >= 14 and y <= 26:
            if (x, y) in ((17, 15), (17, 14)):
                return GOLD
            if y == 22 and 13 <= x <= 18:
                return H("#7d5d36")
            return apron
        if x in (13, 18) and y < 14:
            return apron
    if d == 1 and (y == 20 or (x == 15 and y < 20)):
        return apron
    if d in (2, 3) and base.front(x, d) >= 17 and 14 <= y <= 26:
        return apron
    if y >= 21:
        return H("#4a4f58")
    return TEAL if not (base.sleeve(x, d) and y >= 16) else WHITE


def chief(x, y, d):
    """Navy overalls with bright bands: the Colonies' command colours, made to be seen in smoke"""
    if y in (15, 25) or (base.sleeve(x, d) and y in (15, 16)):
        return H("#e8f04a")
    if y in (16, 26):
        return H("#d8dde2")
    if y == 20:
        return H("#7a5a2a")
    if d == 0 and (x, y) in ((18, 13), (18, 12), (17, 12)):
        return GOLD
    if y <= 11:
        return H("#2fd6c0")
    return NAVY


CLOTHES = [("colony_pilot", pilot), ("colony_naturalist", naturalist), ("colony_storekeeper", storekeeper), ("colony_chief", chief)]


def clothes():
    worn, items = [], []
    for state, painter in CLOTHES:
        worn.append((state, 4, [base.cut_cloth(base.sheet_frame("mob/uniform", "white", d)[0], painter, d) for d in range(4)], None))
        items.append((state, 1, [base.cut_cloth(base.sheet_frame("obj/clothing/uniforms", "white", 0)[0], painter, 0, 2)], None))
    return worn, items


# ================= furniture and fittings =================
def cabinet(which):
    """A closet draws itself in layers: the body, then its door or its open inside over it"""
    c = C()
    wood, dark, light = H("#7a5330"), H("#4a301a"), H("#a87a48")
    if which == "body":
        c.rect(6, 3, 25, 30, dark)
        c.rect(7, 4, 24, 29, wood)
        c.rect(7, 4, 24, 5, light)
        c.rect(8, 7, 23, 28, H("#2a1c12"))
        c.rect(5, 2, 26, 3, light)
        c.rect(5, 4, 26, 4, dark)
        c.outline(INK)
    elif which == "door":
        rows = [(7, "flower"), (12, "beetle"), (17, "stone"), (22, "bone")]
        for y, k in rows:
            c.rect(8, y, 23, y + 3, H("#d8e8e4"))
            c.rect(8, y, 23, y, H("#ffffff"))
            c.rect(8, y + 4, 23, y + 4, dark)
            for i, x in enumerate((10, 14, 18, 22)):
                if k == "flower":
                    c.px(x, y + 2, H("#3f8a3a")); c.px(x, y + 1, [H("#d85a8a"), H("#f2c230"), H("#7a6af0"), H("#ffffff")][i])
                elif k == "beetle":
                    c.rect(x - 1, y + 1, x, y + 2, [H("#1f6d5a"), H("#23305a"), H("#6a2a1a"), H("#1f6d5a")][i])
                elif k == "stone" and i < 3:
                    c.px(x, y + 2, [H("#b05ae0"), H("#e08a3a"), H("#5ab0e0")][i]); c.px(x - 1, y + 2, H("#5a5f68"))
                elif k == "bone" and i < 1:
                    c.rect(x - 1, y + 2, x + 1, y + 2, H("#efe6cc"))
        c.rect(15, 27, 16, 28, GOLD)
        c.line(9, 8, 13, 25, H("#ffffff", 60))
        c.line(10, 8, 14, 25, H("#ffffff", 60))
    else:
        for y in (11, 16, 21, 26):
            c.rect(8, y, 23, y, light)
        c.rect(3, 5, 6, 28, wood)
        c.rect(4, 7, 5, 26, H("#bcd6d2"))
        c.px(10, 25, H("#efe6cc")); c.px(11, 25, H("#efe6cc")); c.px(20, 15, H("#d85a8a"))
    return c.im


def charter():
    c = C()
    c.rect(4, 6, 27, 25, H("#6a4522"))
    c.rect(5, 7, 26, 24, GOLD)
    c.rect(6, 8, 25, 23, H("#f3ead2"))
    c.rect(11, 9, 20, 10, TEAL_D)
    for y in (12, 14, 16):
        for x in range(8, 24):
            if base.speck(x, y, 5):
                c.px(x, y, H("#8a8068"))
    rng = random.Random(4)
    for r in range(2):
        for x in range(8, 22, 3):
            col = rng.choice([H("#1c2e55"), H("#7a1f1a"), H("#1f6d3a"), INK])
            c.px(x, 19 + r * 2, col); c.px(x + 1, 18 + r * 2 + rng.randint(0, 1), col)
    c.disc(23, 21, 1.6, 1.6, lambda nx, ny: H("#c0342a"))
    c.outline(INK)
    return c.im


def patch(k):
    """A plate riveted over a hole: flat steel, a road sign, a bit of someone else's ship"""
    c = C()
    rng = random.Random(k)
    if k == 1:
        c.rect(5, 8, 24, 22, H("#8c949c"))
        c.rect(5, 8, 24, 8, H("#b4bcc4")); c.rect(5, 22, 24, 22, H("#5c636b"))
        for i in range(14):
            c.px(rng.randint(6, 23), rng.randint(9, 21), H("#a86a3a"))
        pts = [(6, 9), (23, 9), (6, 21), (23, 21), (14, 9), (14, 21)]
    elif k == 2:
        for y in range(6, 25):
            w = 9 - abs(15 - y)
            c.rect(16 - max(1, w), y, 15 + max(1, w), y, GOLD if abs(w) > 1 else H("#8a6a10"))
        c.rect(15, 11, 16, 16, INK); c.rect(15, 18, 16, 19, INK)
        pts = [(16, 7), (16, 23), (8, 15), (23, 15)]
    else:
        c.rect(7, 5, 21, 25, H("#7a1f1a"))
        c.rect(7, 5, 21, 5, H("#a83a30")); c.rect(7, 25, 21, 25, H("#4a120e"))
        c.line(8, 20, 20, 8, H("#d8d0c0")); c.line(8, 21, 20, 9, H("#d8d0c0"))
        pts = [(8, 6), (20, 6), (8, 24), (20, 24)]
    for x, y in pts:
        c.px(x, y, H("#e8edf2")); c.px(x + 1, y + 1, H("#3a4048"))
    return c.im


def bur(sign):
    """The tender's own mark: a burr, stuck to whatever it touched"""
    c = C()
    if sign:
        c.rect(3, 7, 28, 24, H("#4a301a")); c.rect(4, 8, 27, 23, H("#8a6038"))
        for y in (12, 17, 21):
            c.rect(4, y, 27, y, H("#75502c"))
    cx, cy, rr = (10, 15.5, 4) if sign else (16, 16, 6)
    for i in range(16):
        a = i * math.pi / 8
        c.line(round(cx), round(cy), round(cx + math.cos(a) * (rr + 3)), round(cy + math.sin(a) * (rr + 3)), H("#7a8a3a"))
    c.disc(cx, cy, rr, rr, lambda nx, ny: mix(H("#9a4a9a"), H("#5a2a62"), (nx + ny + 1) / 2))
    if sign:
        for i, w in enumerate((8, 6, 8)):
            c.rect(17, 12 + i * 3, 17 + w, 12 + i * 3, WHITE)
    c.outline(INK)
    return c.im


def dash(t):
    """What rides on the tender's dashboard: a plastic hen that nods"""
    c = C()
    y = 14 + (t % 2)
    c.rect(11, 25, 21, 27, H("#3a4048"))
    c.disc(16, 22, 5, 4, lambda nx, ny: mix(WHITE, H("#b8bec4"), (ny + 1) / 2))
    c.disc(19, y + 2, 2.4, 2.4, lambda nx, ny: WHITE)
    c.px(20, y + 1, INK); c.px(22, y + 2, GOLD); c.px(23, y + 2, GOLD)
    c.px(19, y - 1, H("#d8342a")); c.px(18, y - 1, H("#d8342a"))
    c.rect(10, 19, 11, 20, H("#d8dde2"))
    c.outline(INK)
    return c.im


def lashed():
    """A load under a tarpaulin, roped down to the flatbed"""
    c = C()
    tarp, fold = H("#3f7f78"), H("#2c5b57")
    for y in range(8, 28):
        inset = max(0, 11 - y)
        for x in range(3 + inset, 29 - inset):
            c.px(x, y, mix(tarp, fold, 0.25 + 0.55 * ((x * 7 + y * 3) % 9 > 6) + (y - 8) / 40))
    for x in (9, 16, 23):
        c.line(x, 8, x, 27, H("#e0cfa0"))
    c.line(3, 18, 28, 18, H("#e0cfa0"))
    for x in (4, 16, 27):
        c.rect(x, 27, x + 1, 29, H("#8c949c"))
    c.outline(INK)
    return c.im


def crane():
    """64 by 64: a farm crane, its jib folded over the bed, hook hanging"""
    im = Image.new("RGBA", (64, 64), (0, 0, 0, 0))

    def px(x, y, col):
        if 0 <= x < 64 and 0 <= y < 64:
            im.putpixel((int(x), int(y)), col)

    def bar(x0, y0, x1, y1, w, col, hi, lo):
        n = int(max(abs(x1 - x0), abs(y1 - y0)))
        for i in range(n + 1):
            x, y = x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n
            for k in range(-w, w + 1):
                vx, vy = (0, k) if abs(x1 - x0) > abs(y1 - y0) else (k, 0)
                px(x + vx, y + vy, hi if k == -w else lo if k == w else col)

    yel, hi, lo = H("#d8a020"), H("#f6cc58"), H("#8a5f10")
    for y in range(38, 50):
        for x in range(20, 44):
            edge = y in (38, 49) or x in (20, 43)
            px(x, y, INK if edge else H("#6a727a") if y < 42 else H("#4c535a"))
    for x in (22, 41):
        px(x, 40, H("#c0c8d0")); px(x, 47, H("#c0c8d0"))
    bar(32, 44, 32, 14, 3, yel, hi, lo)
    bar(32, 16, 58, 26, 2, yel, hi, lo)
    for x in range(34, 57, 4):
        px(x, 16 + (x - 32) * 10 // 26, lo); px(x + 1, 17 + (x - 32) * 10 // 26, lo)
    bar(33, 34, 45, 22, 1, H("#aab2ba"), H("#e0e6ec"), H("#5c646c"))
    for y in range(28, 42):
        px(57, y, H("#2a2f36") if y % 2 else H("#8a929a"))
    for x, y in ((56, 42), (57, 42), (58, 42), (58, 43), (59, 44), (58, 45), (57, 46), (56, 46), (55, 45)):
        px(x, y, H("#c0c8d0"))
    for y in range(26, 33):
        for x in range(23, 30):
            px(x, y, INK if x in (23, 29) or y in (26, 32) else TEAL if y < 29 else TEAL_D)
    for (x, y) in ((32, 24), (31, 25), (33, 25), (32, 26), (32, 28), (30, 24), (34, 24)):
        px(x, y, WHITE)
    src = im.copy()
    for y in range(64):
        for x in range(64):
            if src.getpixel((x, y))[3]:
                continue
            if any(0 <= x + a < 64 and 0 <= y + b < 64 and src.getpixel((x + a, y + b))[3] for a, b in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                im.putpixel((x, y), INK)
    return im


def write(name, size, states):
    base.write(name, size, [(s, d, f, delay, 0) for s, d, f, delay in states])
    return "icons/vm/space/" + name


def main():
    worn, items = clothes()
    made = [
        write("fr_settlers", 32, [
            ("specimen_cabinet", 1, [cabinet("body")], None), ("specimen_cabinet_door", 1, [cabinet("door")], None), ("specimen_cabinet_open", 1, [cabinet("open")], None),
            ("charter_frame", 1, [charter()], None),
            *[("patch_%d" % k, 1, [patch(k)], None) for k in (1, 2, 3)],
            ("burdock_sign", 1, [bur(True)], None), ("burr", 1, [bur(False)], None),
            ("dash_hen", 1, [dash(0), dash(1)], 6), ("lashed_load", 1, [lashed()], None),
        ]),
        write("fr_settlers_big", 64, [("crane", 1, [crane()], None)]),
        write("fr_settlers_items", 32, items),
        write("fr_settlers_worn", 32, worn),
    ]
    path = os.path.join(base.ICONS, "_index.json")
    index = json.load(open(path))
    merged = sorted(set(index) | set(made))
    if merged != index:
        json.dump(merged, open(path, "w"), indent=0)
        print("added to the icon index")


if __name__ == "__main__":
    main()
