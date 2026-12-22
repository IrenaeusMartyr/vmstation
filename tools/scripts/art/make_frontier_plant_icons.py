#!/usr/bin/env python3
"""Draws what keeps a frontier ship running and what goes wrong with it (docs/2026-12-21-frontier.md; plant.ts, faults.ts
and lab.ts in server/src/game/frontier) into client/public/assets/icons/vm/space:

  ship_plant.png   32x48  the coolant tank, the rod rack and the rods in it, the assay bench, the signal rack
  ship_faults.png  32x32  the eight faults, each as it starts and as it is once it has been left
  ship_stores.png  32x32  fuel rods, coolant, and what samples come back in

Every pixel is drawn here. Run it from anywhere: python3 tools/scripts/art/make_frontier_plant_icons.py
"""
import json
import math
import os
import random
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_frontier_ship_icons import BRASS, DARK, DEEP, INK, IRON, RED, STEEL, WHITE, YELLOW, box, crack, glow, hazard, hcyl, scorch, shade, spark, vcyl  # noqa: E402
from make_space_icons import C, H, ICONS, OUT, darken, lighten, mix, write  # noqa: E402

COLD = H("#58c8f2")
GREEN = H("#7dffb0")
AMBER = H("#ffbf55")


def write_tall(name, w, h, states):
    """As write(), for frames that aren't square"""
    total = sum(len(f) for _, f, _ in states)
    cols = min(total, 8)
    sheet = Image.new("RGBA", (cols * w, (total + cols - 1) // cols * h), (0, 0, 0, 0))
    meta, i = {"width": w, "height": h, "columns": cols, "states": {}}, 0
    for state, frames, delay in states:
        meta["states"][state] = {"offset": i, "dirs": 1, "frames": len(frames), **({"delay": [float(delay)] * len(frames)} if delay else {})}
        for f in frames:
            sheet.paste(f.im, ((i % cols) * w, (i // cols) * h))
            i += 1
    sheet.save(os.path.join(OUT, name + ".png"))
    json.dump(meta, open(os.path.join(OUT, name + ".json"), "w"), indent=1)
    print("wrote", name, list(meta["states"]))
    return "icons/vm/space/" + name


# ================= the coolant tank =================
def tank(kind, t=0):
    c = C(32, 48)
    # The foot, bolted down, with a pump on its left and the pipe that goes away under the deck
    box(c, 5, 38, 26, 45, 40, IRON)
    hazard(c, 6, 43, 25, 44)
    # The glass, and what is in it
    top = {"on": 13, "low": 30, "broken": 35}[kind]
    for x in range(8, 24):
        n = (x - 15.5) / 8
        for y in range(10, 38):
            wet = y >= top + (1 if (x + t * 2) % 7 < 3 and kind != "broken" else 0)
            base = COLD if wet else H("#26404c")
            v = 0.75 - abs(n + 0.35) * 1.3
            col = shade(base, v)
            if wet and kind != "broken":
                col = mix(col, WHITE, max(0, 0.35 - (y - top) * 0.06))
            c.p(x, y, col)
    if kind != "broken":
        rnd = random.Random(7)
        for k in range(7 if kind == "on" else 2):
            bx, by = rnd.randint(10, 21), rnd.randint(0, 24)
            y = 37 - (by + t * 3) % (37 - top)
            if y > top + 1:
                c.p(bx, y, mix(COLD, WHITE, 0.75))
        c.line(10, 12, 10, 35, mix(COLD, WHITE, 0.6 if kind == "on" else 0.15))
    # Staves of steel round the glass
    for x in (8, 15, 23):
        c.line(x, 10, x, 37, shade(STEEL, 0.4 if x < 15 else -0.2))
    for y in (17, 27):
        c.line(8, y, 23, y, shade(STEEL, 0.3)), c.line(8, y + 1, 23, y + 1, shade(STEEL, -0.6))
    # Caps, with rime along the lower edge of the top one
    vcyl(c, 5, 10, 15.5, 9, STEEL), c.line(7, 10, 24, 10, darken(STEEL, 0.5))
    vcyl(c, 36, 39, 15.5, 9.5, STEEL)
    if kind != "broken":
        for x in range(7, 25):
            for y in range((x * 5) % 3 + 1):
                c.p(x, 11 + y, mix(WHITE, COLD, 0.25))
    c.rect(13, 2, 18, 5, IRON), c.rect(14, 1, 17, 2, RED)
    # The gauge: a needle on a white face
    c.ellipse(26, 33, 3.4, 3.4, IRON), c.ellipse(26, 33, 2.4, 2.4, H("#e8ecf0"))
    a = {"on": -40, "low": -165, "broken": -200}[kind]
    c.line(26, 33, 26 + round(2 * math.cos(math.radians(a))), 33 + round(2 * math.sin(math.radians(a))), RED)
    # The return pipe
    c.stroke([(5, 41), (3, 38), (3, 14), (7, 9)], 1.1, IRON), c.stroke([(4.4, 40), (2.6, 38), (2.6, 14), (6, 9)], 0.2, lighten(IRON, 0.35))
    if kind == "broken":
        crack(c, [(12, 14), (16, 19), (13, 24), (18, 29), (15, 34)])
        crack(c, [(16, 19), (21, 16)])
        for x, y in ((13, 20), (14, 21), (15, 20), (14, 22)):
            c.p(x, y, DEEP)
        for x in range(2, 30):
            if (x * 7) % 5 < 3:
                c.p(x, 46, mix(COLD, WHITE, 0.4)), c.p(x, 45, COLD)
    c.outline(INK)
    if kind == "low" and t % 2:
        glow(c, 15.5, 2, 4, RED, 0.8)
    if kind == "on":
        glow(c, 15.5, 24, 9, COLD, 0.25)
    return c


# ================= the rod rack =================
def rack():
    c = C(32, 48)
    box(c, 2, 10, 29, 45, 13, H("#6a6f58"))
    c.rect(3, 13, 28, 14, YELLOW)
    for x in range(3, 29, 4):
        c.rect(x, 13, x + 1, 14, INK)
    for r in range(2):
        y = 16 + r * 13
        c.rect(3, y, 28, y + 11, DEEP)
        for i in range(4):
            x = 4 + i * 6
            c.rect(x, y, x + 5, y + 11, H("#1f2620")), c.line(x, y, x, y + 11, H("#3b4436")), c.line(x + 5, y, x + 5, y + 11, INK)
            c.line(x, y + 11, x + 5, y + 11, H("#4a523f"))
    # The press along the bottom, with a mouth
    box(c, 4, 42, 27, 46, 43, IRON), c.rect(10, 44, 21, 45, DEEP), c.p(24, 44, GREEN)
    # The trefoil, small, on the lip
    c.ellipse(15.5, 11.5, 2, 1.5, YELLOW), c.p(15, 11, INK), c.p(16, 12, INK)
    return c.outline(INK) or c


def slot_rod(spent):
    """One in the first place: the others are moved over from it"""
    c = C(32, 48)
    core = H("#4b5560") if spent else H("#7ff3ff")
    c.rect(6, 17, 7, 26, core), c.line(8, 17, 8, 26, darken(core, 0.35))
    c.rect(5, 16, 9, 17, STEEL), c.rect(5, 25, 9, 26, darken(STEEL, 0.3))
    if not spent:
        c.line(6, 18, 6, 24, WHITE)
        glow(c, 7, 21, 4, H("#7ff3ff"), 0.4)
    return c


# ================= the assay bench =================
def bench(kind, t=0):
    c = C(32, 48)
    wood = H("#4e5f74")
    # Cabinet, two drawers and the slot a sample goes in
    box(c, 2, 30, 29, 45, 33, wood)
    c.rect(4, 35, 13, 43, darken(wood, 0.25)), c.rect(5, 36, 12, 38, wood), c.rect(5, 40, 12, 42, wood), c.rect(8, 37, 9, 37, BRASS), c.rect(8, 41, 9, 41, BRASS)
    c.rect(16, 35, 27, 43, DEEP), c.rect(17, 36, 26, 37, H("#101a16"))
    lit = kind == "on"
    c.rect(18, 40, 25, 41, GREEN if lit else H("#2b3a32"))
    # Worktop
    for y in range(28, 34):
        c.line(1, y, 30, y, shade(H("#c4ccd6"), 0.7 - (y - 28) * 0.2))
    c.line(1, 34, 30, 34, darken(wood, 0.6))
    # The instrument: a pillar, an arm, three lenses that turn, and a lit stage under them
    vcyl(c, 9, 29, 23.5, 1.6, STEEL)
    c.stroke([(23, 11), (15, 9)], 1.3, STEEL), c.stroke([(23, 10.4), (15, 8.4)], 0.2, WHITE)
    for k in range(3):
        a = math.radians((t * 30 if lit else 15) + k * 120)
        x = 13 + 3.6 * math.cos(a)
        y = 14 + 1.4 * math.sin(a)
        c.rect(round(x) - 1, round(y) - 2, round(x) + 1, round(y) + 2, BRASS if k else lighten(BRASS, 0.35)), c.rect(round(x) - 1, round(y) + 3, round(x) + 1, round(y) + 3, H("#bfe9ff"))
    c.ellipse(13, 11, 5, 2, IRON), c.ellipse(13, 10.4, 4, 1.4, STEEL)
    c.ellipse(13, 27, 7, 2.4, DARK), c.ellipse(13, 26.4, 6, 1.8, mix(GREEN, WHITE, 0.4) if lit else H("#33463c"))
    if kind == "broken":
        c.stroke([(12, 26), (17, 23)], 0.6, H("#9fb4bc"))
    else:
        c.rect(12, 24, 14, 26, H("#a96fd0")), c.p(12, 23, H("#d8a8ff"))
    # Reagents in a rack on the right, and a screen on a stalk behind
    for i, col in enumerate((H("#e05a5a"), H("#e8c04a"), H("#5aa0f0"))):
        x = 24 + i * 2
        c.rect(x, 24, x, 28, col), c.p(x, 23, H("#dfe8ee"))
    c.rect(22, 27, 30, 28, darken(BRASS, 0.2))
    box(c, 2, 13, 9, 21, 14, IRON), c.rect(3, 15, 8, 20, DEEP), c.rect(5, 22, 6, 28, IRON)
    if lit:
        for i, x in enumerate(range(3, 9)):
            h = (2, 4, 1, 3, 5, 2)[(i + t) % 6]
            c.rect(x, 20 - h, x, 20, GREEN if i % 2 else H("#58d8f2"))
    c.outline(INK)
    if lit:
        for y in range(17, 26):
            for x in range(9, 18):
                if abs(x - 13) < (y - 14) * 0.42:
                    c.blend(x, y, GREEN, 0.35) if c.solid(x, y) else c.p(x, y, GREEN[:3] + (70,))
        glow(c, 13, 26, 6, GREEN, 0.4)
    if kind == "broken":
        scorch(c, 12, 27, 6, 3), crack(c, [(3, 15), (6, 18), (5, 20)])
        if t < 2:
            spark(c, 14, 14, t == 0)
    return c


# ================= the signal rack =================
def radio(kind, t=0):
    c = C(32, 48)
    skin = H("#5b5148")
    box(c, 4, 9, 27, 45, 12, skin)
    on = kind == "on"
    c.rect(6, 13, 25, 43, DARK)
    # A round scope, with a trace that walks
    c.ellipse(12, 19, 5, 5, IRON), c.ellipse(12, 19, 4, 4, H("#0c1c14"))
    if on:
        for x in range(8, 17):
            y = 19 + round(2.2 * math.sin((x + t * 2) * 1.1) * math.sin((x - 8) / 8 * math.pi))
            c.p(x, y, GREEN)
    # Two tuning dials
    for i, (x, y) in enumerate(((21, 16), (21, 22))):
        c.ellipse(x, y, 2.4, 2.4, STEEL), c.ellipse(x, y, 1.4, 1.4, IRON)
        a = math.radians(-120 + i * 70 + (t * 8 if on else 0))
        c.line(x, y, x + round(2 * math.cos(a)), y + round(2 * math.sin(a)), WHITE)
    # Rows of relays with their lamps
    for r in range(3):
        y = 27 + r * 5
        c.rect(7, y, 24, y + 3, H("#3d3a3a")), c.line(7, y, 24, y, H("#5a5656"))
        for i in range(6):
            x = 8 + i * 3
            k = (i * 5 + r * 3 + t * (r + 1)) % 7
            c.rect(x, y + 1, x + 1, y + 2, (AMBER if k < 3 else GREEN if k == 4 else H("#5c4a2c")) if on else H("#2d2a26"))
    # The aerial, and a handset on its hook
    c.line(8, 1, 8, 9, STEEL), c.line(5, 3, 11, 3, STEEL), c.line(6, 6, 10, 6, STEEL)
    c.rect(22, 5, 23, 9, IRON)
    c.stroke([(27, 20), (29, 21), (29, 30), (27, 31)], 0.9, H("#2a2624")), c.stroke([(28, 31), (26, 36), (28, 40)], 0.2, INK)
    if kind == "broken":
        scorch(c, 15, 30, 8, 5), crack(c, [(9, 16), (12, 20), (11, 23)])
        c.stroke([(12, 32), (8, 37), (11, 41)], 0.3, H("#d07a2a"))
    c.outline(INK)
    if on:
        glow(c, 8, 1, 3.5, AMBER, 0.8 if t % 2 else 0.3), glow(c, 12, 19, 6, GREEN, 0.2)
    if kind == "broken" and t < 2:
        spark(c, 17, 26, t == 0)
    return c


# ================= faults: each hangs on a wall above its tile =================
def puffs(c, x, y, t, col, n=5, up=3.2, drift=1.0, big=False):
    """Something getting out: puffs that rise and thin"""
    for i in range(n):
        k = (i + t / 4) % n
        px = x + math.sin(k * 1.9) * (1.2 + k * 0.5) + drift * k
        py = y - k * up
        r = 1.2 + k * (0.75 if big else 0.5)
        for yy in range(int(py - r), int(py + r) + 1):
            for xx in range(int(px - r), int(px + r) + 1):
                if 0 <= xx < c.w and 0 <= yy < c.h and math.hypot(xx - px, yy - py) <= r:
                    a = max(0, 1 - k / n) * (0.75 if big else 0.6)
                    c.blend(xx, yy, col, a) if c.solid(xx, yy) else c.p(xx, yy, col[:3] + (int(230 * a),))


def plate(c, x0=6, y0=9, x1=25, y1=24, col=IRON):
    box(c, x0, y0, x1, y1, y0 + 2, col)
    for x, y in ((x0 + 1, y0 + 1), (x1 - 1, y0 + 1), (x0 + 1, y1 - 1), (x1 - 1, y1 - 1)):
        c.p(x, y, lighten(STEEL, 0.4))


def fault(kind, worse, t):
    c = C()
    if kind == "coolant":
        hcyl(c, 1, 30, 16, 3, STEEL)
        for x in (12, 19):
            c.rect(x, 11, x + 1, 21, IRON), c.line(x, 11, x, 21, lighten(IRON, 0.4))
        c.rect(14, 12, 18, 20, darken(STEEL, 0.25))
        for x in range(9, 24):
            for y in range(14, 22 + (x * 7) % 5 + (3 if worse else 0)):
                if (x * 3 + y * 5) % 7 < (6 if worse else 4):
                    c.p(x, y, mix(COLD, WHITE, 0.35 + 0.1 * ((x + y) % 4)))
        c.outline(INK)
        for k in range(4 if worse else 2):
            y = 22 + (t * 3 + k * 5) % 9
            c.p(12 + k * 3, y, mix(COLD, WHITE, 0.5)), c.p(12 + k * 3, y + 1, COLD)
        puffs(c, 18, 13, t, H("#d8f4ff"), 5 if worse else 3, 2.6, 1.4, worse)
    elif kind == "short":
        plate(c, 7, 8, 21, 25, H("#6d7a4c"))
        c.rect(9, 11, 19, 23, DEEP)
        for i, col in enumerate((H("#c8352c"), H("#e8c04a"), H("#4f8fe6"))):
            c.stroke([(10 + i * 3, 11), (11 + i * 3 + (i - 1), 16), (10 + i * 3, 19 if i == 1 else 23)], 0.4, col)
        # Its door, hanging by one hinge
        c.poly([(21, 9), (28, 12), (28, 27), (21, 24)], H("#7f8d5a")), c.line(28, 12, 28, 27, darken(H("#6d7a4c"), 0.4)), c.p(24, 18, INK)
        scorch(c, 14, 17, 5, 2)
        c.outline(INK)
        if t != 2:
            spark(c, 13 + t, 18 - (t % 2) * 3, t % 2 == 0)
        if worse:
            spark(c, 17 - t, 13, t % 2 == 1)
            for k in range(6):
                x = 11 + k * 1.6
                f = 4 + (k * 5 + t * 3) % 5
                for y in range(f):
                    c.p(x, 23 - y, mix(H("#ff7a1a"), H("#ffe27a"), 1 - y / f))
            puffs(c, 14, 9, t, H("#3a3638"), 3, 2.8, 0.4)
    elif kind == "bearing":
        plate(c)
        c.ellipse(15.5, 17, 6, 6, DARK), c.ellipse(15.5, 17, 5, 5, mix(STEEL, H("#ff5a1a"), 0.65 if worse else 0.3))
        hot = H("#ffb45a") if worse else H("#c86a3a")
        for k in range(6):
            a = math.radians(k * 60 + t * 18)
            c.ellipse(15.5 + 3.6 * math.cos(a), 17 + 3.6 * math.sin(a), 0.9, 0.9, hot)
        c.ellipse(15.5, 17, 1.8, 1.8, IRON), c.p(15, 16, WHITE)
        c.outline(INK)
        glow(c, 15.5, 17, 9 if worse else 7, H("#ff6a2a"), 0.55 if worse else 0.3)
        puffs(c, 15, 9, t, H("#6a6468"), 4 if worse else 2, 2.4, 0.6, worse)
    elif kind == "breaker":
        plate(c, 4, 9, 27, 23, H("#54606e"))
        c.rect(6, 12, 25, 21, DEEP)
        for i in range(5):
            x = 7 + i * 4
            if i == 3 or (worse and i == 1):
                c.rect(x, 17, x + 2, 20, H("#2a2020")), c.stroke([(x + 1, 19), (x + 2, 24), (x + (1 if t % 2 else 3), 27)], 0.3, STEEL), c.rect(x + (0 if t % 2 else 2), 26, x + (2 if t % 2 else 4), 29, RED)
            else:
                c.rect(x, 13, x + 2, 19, STEEL), c.rect(x, 13, x + 2, 15, H("#e4e8ec")), c.p(x + 1, 20, GREEN)
        c.outline(INK)
        if t % 2:
            glow(c, 20, 19, 4, RED, 0.7)
        if worse and t < 2:
            spark(c, 12, 18, t == 0)
    elif kind == "relay":
        plate(c, 6, 9, 25, 24, H("#4f5a55"))
        c.rect(8, 12, 23, 22, DEEP)
        for k in range(4):
            c.rect(9, 13 + k * 2, 13, 13 + k * 2, BRASS)
        up = t % 2
        c.stroke([(14, 17), (21, 14 if up else 19)], 0.6, STEEL), c.rect(21, 13, 22, 14, BRASS), c.rect(21, 20, 22, 21, BRASS)
        c.outline(INK)
        glow(c, 21, 14 if up else 20, 4 if worse else 2.6, H("#9fe8ff"), 0.9)
        if worse:
            puffs(c, 13, 10, t, H("#5a5560"), 3, 2.6, 0.3)
    elif kind == "emitter":
        lean = 5 if worse else 3
        plate(c, 8, 20, 23, 27, IRON)
        c.poly([(12, 21), (19, 21), (18 + lean, 9), (13 + lean, 9)], STEEL), c.line(12, 21, 13 + lean, 9, lighten(STEEL, 0.5)), c.line(19, 21, 18 + lean, 9, darken(STEEL, 0.4))
        c.ellipse(15.5 + lean, 8, 4, 2.6, IRON), c.ellipse(15.5 + lean, 7.4, 2.8, 1.6, H("#6fa8ff"))
        c.outline(INK)
        glow(c, 15.5 + lean, 7, 6 + t % 2 * 2, H("#6fa8ff"), 0.6)
        for k in range(2 + 2 * worse):
            a = math.radians(-150 + k * 40 + t * 23)
            x, y = 15.5 + lean, 7
            pts = [(x + r * math.cos(a) + (r % 3 - 1), y + r * math.sin(a) + ((r + t) % 3 - 1)) for r in range(2, 11, 2)]
            c.stroke(pts, 0.1, H("#cfe4ff"))
    elif kind == "seal":
        crackline = [(5, 12), (11, 15), (15, 13), (20, 18), (27, 17)]
        c.stroke(crackline, 1.9 if worse else 1.3, H("#4a3b2c")), c.stroke(crackline, 0.7 if worse else 0.2, INK)
        for x, y in ((8, 14), (17, 15), (24, 18)):
            c.stroke([(x, y), (x - 1, y + 4), (x + 1, y + 7)], 0.5, H("#6b553e"))
        # Everything loose goes to it
        rnd = random.Random(3)
        for k in range(10 if worse else 6):
            x0, y0 = rnd.randint(2, 29), rnd.randint(21, 31)
            f = ((k * 0.37 + t / 4) % 1)
            x, y = x0 + (16 - x0) * f, y0 + (16 - y0) * f
            c.line(x, y, x + (x0 - 16) * 0.12, y + (y0 - 16) * 0.12, H("#e4f0f8", 210))
    elif kind == "vermin":
        plate(c, 6, 10, 25, 25, H("#79818c"))
        c.rect(8, 13, 23, 23, DEEP)
        for k, col in enumerate((H("#d07a8a"), H("#c9b06a"), H("#8a9aa8"), H("#b0604a"), H("#c9b06a"))):
            c.stroke([(9 + k * 2.6, 23), (11 + k * 2.4, 19 + k % 2), (14 + k * 1.8, 22)], 0.6, col)
        blink = t == 3
        for x in ((12, 18) if worse else (15,)):
            if not blink:
                c.p(x, 16, H("#ffdf6a")), c.p(x + 2, 16, H("#ffdf6a"))
        # The grille, hanging
        c.stroke([(8, 24), (13, 29)], 0.5, STEEL)
        for k in range(4):
            c.stroke([(9 + k * 4, 25), (11 + k * 4, 30)], 0.4, STEEL if k % 2 else IRON)
        c.stroke([(8, 25), (24, 26)], 0.4, STEEL)
        c.outline(INK)
    return c


# ================= stores =================
def rod(spent):
    c = C()
    core = H("#4b5560") if spent else H("#7ff3ff")
    pts = [(8, 24), (24, 8)]
    c.stroke(pts, 2.4, darken(core, 0.35)), c.stroke([(7.6, 23.2), (23.2, 7.6)], 1.4, core)
    if not spent:
        c.stroke([(8.4, 22.6), (22.6, 8.4)], 0.4, WHITE)
    for x, y in ((8, 24), (24, 8)):
        c.ellipse(x, y, 3.2, 3.2, STEEL), c.ellipse(x - 0.6, y - 0.6, 1.8, 1.8, lighten(STEEL, 0.4)), c.p(x, y, DARK)
    c.stroke([(14, 14), (18, 18)], 0.4, YELLOW)
    c.outline(INK)
    if not spent:
        glow(c, 16, 16, 9, core, 0.4)
    return c


def drum():
    c = C()
    vcyl(c, 8, 27, 15.5, 7, H("#3f7fc0"))
    c.ellipse(15.5, 8, 7, 2.4, H("#7fb4e4")), c.ellipse(15.5, 8, 5, 1.5, H("#4f8fcc")), c.rect(17, 5, 19, 8, STEEL)
    for y in (13, 21):
        c.line(9, y, 22, y, H("#1d4a78")), c.line(9, y - 1, 22, y - 1, H("#8fc4f0"))
    c.poly([(15, 14.5), (18, 19), (13, 19)], WHITE), c.p(15, 17, H("#3f7fc0")), c.p(15, 18, H("#3f7fc0"))
    for x in range(9, 23):
        if (x * 5) % 3:
            c.p(x, 26, mix(COLD, WHITE, 0.6))
    c.outline(INK)
    return c


def machine_crate():
    """A slatted crate with straw showing, a cog stencilled on it and Candlewick's lamp on a tag"""
    c = C()
    wood, gap, straw = H("#a9793f"), H("#3a2612"), H("#d9b45a")
    c.rect(2, 7, 29, 29, gap)
    for i, x in enumerate(range(3, 28, 5)):
        tone = shade(wood, 0.45 + ((i * 37) % 11) / 30)
        c.rect(x, 7, x + 3, 29, tone), c.line(x, 7, x, 29, lighten(tone, 0.2)), c.line(x + 3, 7, x + 3, 29, darken(tone, 0.25))
        for y in range(9 + i * 3 % 5, 29, 7):
            c.p(x + 1, y, darken(tone, 0.2)), c.p(x + 2, y + 1, darken(tone, 0.2))
    for x, y in ((7, 11), (12, 13), (17, 10), (22, 12), (7, 25), (12, 24), (17, 26), (22, 25)):
        c.p(x, y, straw), c.p(x, y - 1, lighten(straw, 0.2))
    # The lid, seen a little from above, and the two bands
    c.rect(1, 3, 30, 8, lighten(wood, 0.12)), c.line(1, 3, 30, 3, lighten(wood, 0.35)), c.line(1, 8, 30, 8, darken(wood, 0.4))
    for x in range(6, 30, 6):
        c.line(x, 4, x, 7, darken(wood, 0.2))
    for y in (11, 26):
        c.rect(2, y, 29, y + 1, IRON), c.line(2, y, 29, y, lighten(IRON, 0.3))
        for x in (4, 27):
            c.p(x, y, STEEL)
    # The cog
    for a in range(8):
        c.ellipse(15.5 + 5.2 * math.cos(a * math.pi / 4), 18.8 + 5.2 * math.sin(a * math.pi / 4), 1, 1, DEEP)
    c.ellipse(15.5, 18.8, 4.6, 4.6, DEEP), c.ellipse(15.5, 18.8, 1.9, 1.9, wood)
    c.rect(23, 14, 27, 20, H("#efe3c2")), c.line(25, 12, 25, 14, INK), c.p(25, 16, AMBER), c.p(25, 17, AMBER), c.p(24, 18, H("#8a6a3a")), c.p(26, 18, H("#8a6a3a"))
    c.outline(INK)
    return c


def chit():
    """A stiff card with a cog on it, punched, with a red seal"""
    c = C()
    paper = H("#efe0b4")
    c.poly([(6, 9), (25, 7), (27, 22), (8, 24)], paper), c.line(6, 9, 25, 7, lighten(paper, 0.4)), c.line(8, 24, 27, 22, darken(paper, 0.3))
    c.ellipse(9.5, 11.5, 1, 1, H("#5a4a2a"))
    for a in range(6):
        c.ellipse(14.5 + 3.4 * math.cos(a * math.pi / 3), 15.3 + 3.4 * math.sin(a * math.pi / 3), 0.8, 0.8, H("#6a5a38"))
    c.ellipse(14.5, 15.3, 3, 3, H("#6a5a38")), c.ellipse(14.5, 15.3, 1.2, 1.2, paper)
    for y in (11, 13, 15):
        c.line(19, y, 24, y - 0.4, H("#a8925a"))
    c.ellipse(22.5, 19.5, 2.6, 2.6, RED), c.ellipse(22, 19, 1.2, 1.2, lighten(RED, 0.3)), c.p(23, 20, AMBER)
    c.outline(INK)
    return c


def notebook():
    """Black, pocket sized, an elastic round it and a pencil down the side"""
    c = C()
    black = H("#23232b")
    c.poly([(9, 7), (22, 6), (24, 24), (11, 26)], black), c.line(9, 7, 22, 6, lighten(black, 0.35)), c.line(9, 7, 11, 26, lighten(black, 0.2))
    c.line(23, 8, 25, 23, H("#e9e2cc")), c.line(12, 26, 24, 24.5, H("#cfc6a8"))
    c.line(19, 6, 21, 25, RED), c.line(20, 6, 22, 25, darken(RED, 0.4))
    c.line(6, 10, 8, 24, AMBER), c.line(7, 10, 9, 24, darken(AMBER, 0.35)), c.p(6, 9, H("#e9c9a0")), c.p(6, 8, INK), c.p(8, 25, H("#e08a8a"))
    c.rect(12, 11, 16, 13, H("#e9e2cc")), c.line(12, 12, 15, 12, H("#8a8470"))
    c.outline(INK)
    return c


def jar(kind):
    """A sample as it comes back: a stoppered jar, but for what is too big or too old for one"""
    c = C()
    if kind == "relic":
        box(c, 5, 12, 26, 26, 15, H("#8a6a3c")), c.rect(7, 17, 24, 24, H("#2e2418"))
        c.stroke([(10, 23), (13, 18), (18, 18), (21, 23)], 1.1, H("#9ad8c8")), c.ellipse(15.5, 20, 1.4, 1.4, H("#dffcf2"))
        c.rect(14, 12, 17, 15, BRASS)
        for x in range(8, 24, 3):
            c.p(x, 24, H("#c9b06a"))
        c.outline(INK), glow(c, 15.5, 20, 6, H("#9ad8c8"), 0.35)
        return c
    glass = H("#b8d4dc")
    vcyl(c, 10, 26, 15.5, 7, darken(glass, 0.35))
    c.rect(10, 11, 21, 25, H("#22343c"))
    if kind == "life":
        c.stroke([(15, 25), (14, 20), (17, 16), (15, 12)], 0.8, H("#5fb04a"))
        for x, y in ((12, 18), (19, 15), (12, 14), (19, 20)):
            c.ellipse(x, y, 1.9, 1.1, H("#86d266")), c.p(x, y, H("#c8f0a0"))
        c.rect(10, 24, 21, 25, H("#5c4632"))
    elif kind == "mineral":
        for x, h, col in ((11, 5, "#8f6fd0"), (14, 9, "#b08ff0"), (17, 7, "#9a78dc"), (20, 4, "#7d5fc0")):
            c.poly([(x - 1, 25), (x + 1.6, 25), (x + 1, 25 - h), (x, 23 - h)], H(col)), c.line(x - 1, 24, x, 25 - h, lighten(H(col), 0.45))
        c.rect(10, 25, 21, 25, H("#4a4650"))
    elif kind == "air":
        for k in range(3):
            c.stroke([(11 + i * 1.7, 14 + k * 4 + 1.4 * math.sin(i * 1.1 + k * 2)) for i in range(7)], 0.5, (H("#f0b8e0"), H("#d88fd0"), H("#b070c0"))[k])
    c.line(10, 12, 10, 24, mix(glass, WHITE, 0.6)), c.line(11, 12, 11, 17, H("#ffffff", 120))
    c.rect(10, 7, 21, 10, {"life": H("#b88a50"), "mineral": STEEL, "air": BRASS}[kind]), c.line(10, 7, 21, 7, WHITE), c.line(10, 10, 21, 10, INK)
    c.rect(12, 19, 19, 23, H("#efe6cc")) if kind == "air" else c.rect(11, 22, 14, 24, H("#efe6cc"))
    c.outline(INK)
    return c


def case(opened=False):
    c = C()
    box(c, 3, 13, 28, 27, 16, H("#c8ccd2"))
    c.rect(3, 19, 28, 20, H("#7d8894")), c.rect(13, 18, 18, 22, H("#4a5560")), c.rect(14, 19, 17, 20, BRASS)
    c.stroke([(12, 13), (12, 9), (19, 9), (19, 13)], 0.8, H("#4a5560"))
    c.rect(5, 23, 10, 25, GREEN), c.rect(6, 24, 9, 24, darken(GREEN, 0.4))
    c.outline(INK)
    return c


def slate():
    c = C()
    c.poly([(8, 6), (25, 9), (22, 27), (5, 24)], H("#38424e")), c.poly([(10, 8), (23, 10.4), (20.6, 24.6), (7.6, 22)], H("#0e1c1c"))
    for k in range(5):
        x = 11.5 - k * 0.5
        c.line(x, 11 + k * 2.6, x + 5 + (k * 7) % 5, 12 + k * 2.6, GREEN if k % 2 else H("#58d8f2"))
    c.line(8, 6, 25, 9, lighten(H("#38424e"), 0.5))
    c.outline(INK)
    glow(c, 15, 16, 8, GREEN, 0.2)
    return c


def moss():
    """Wound moss (lab.ts): a pad of it, on the gauze it was grown on"""
    c = C()
    r = random.Random(41)
    c.poly([(5, 17), (17, 12), (28, 17), (16, 25)], H("#d8d2c0")), c.poly([(5, 17), (16, 25), (16, 27), (5, 19)], H("#a8a08c")), c.poly([(16, 25), (28, 17), (28, 19), (16, 27)], H("#8c8472"))
    for x in range(7, 27, 2):
        c.p(x, 18 + (x % 4) // 2, H("#b8b09a"))
    for _ in range(46):
        x, y = r.uniform(8, 25), r.uniform(12, 21)
        if abs(x - 16.5) / 10 + abs(y - 17) / 6 < 1:
            g = r.choice(("#5f8a62", "#7fae7a", "#476c50", "#97c08a"))
            c.ellipse(x, y - 2, 1.7, 1.3, H(g)), c.p(x, y - 3, lighten(H(g), 0.35))
    for x, y in ((12, 11), (18, 9), (22, 13), (15, 14)):
        c.line(x, y, x, y + 2, H("#c8e0a8")), c.p(x, y - 1, H("#f0c0a0"))
    c.outline(INK)
    return c


def stiller():
    """The stilling horn (lab.ts): a curl of black shell, silver at the lip"""
    c = C()
    pts = []
    for i in range(26):
        a = -0.6 + i * 0.235
        rr = 9.5 - i * 0.27
        pts.append((15.5 + rr * math.cos(a), 16.5 + rr * math.sin(a) * 0.95))
    for i in range(len(pts) - 1):
        w = 3.4 - i * 0.1
        c.ellipse(pts[i][0], pts[i][1], w, w, H("#2a2634"))
    for i in range(0, len(pts) - 1):
        w = 3.4 - i * 0.1
        c.p(int(pts[i][0] - w * 0.35), int(pts[i][1] - w * 0.5), H("#7a6f9a") if i % 3 else H("#a99fce"))
        if i % 4 == 0:
            c.p(int(pts[i][0] + w * 0.4), int(pts[i][1] + w * 0.4), H("#15121c"))
    x, y = pts[0]
    c.ellipse(x + 0.6, y - 1, 4.2, 3.2, STEEL), c.ellipse(x + 0.6, y - 1, 2.8, 2.0, H("#0c0a12")), c.line(int(x - 2), int(y - 4), int(x + 2), int(y - 4), WHITE)
    c.rect(14, 15, 17, 17, STEEL), c.p(14, 15, WHITE)
    c.outline(INK)
    return c


FAULT_KINDS = ("coolant", "short", "bearing", "breaker", "relay", "emitter", "seal", "vermin")


def main():
    names = [
        write_tall("ship_plant", 32, 48, [
            ("coolant_tank", [tank("on", t) for t in range(4)], 3), ("coolant_tank_low", [tank("low", t) for t in range(4)], 3), ("coolant_tank_broken", [tank("broken")], None),
            ("rod_rack", [rack()], None), ("rack_rod", [slot_rod(False)], None), ("rack_rod_spent", [slot_rod(True)], None),
            ("assay_bench", [bench("on", t) for t in range(4)], 3), ("assay_bench_broken", [bench("broken", t) for t in range(4)], 3),
            ("signal_rack", [radio("on", t) for t in range(6)], 3), ("signal_rack_off", [radio("off")], None), ("signal_rack_broken", [radio("broken", t) for t in range(4)], 3),
        ]),
        write("ship_faults", 32, [(k + ("_worse" if w else ""), 1, [fault(k, w, t) for t in range(4)], 2, 0) for k in FAULT_KINDS for w in (False, True)]),
        write("ship_stores", 32, [
            ("fuel_rod", 1, [rod(False)], None, 0), ("fuel_rod_spent", 1, [rod(True)], None, 0), ("coolant_drum", 1, [drum()], None, 0),
            *((f"sample_{k}", 1, [jar(k)], None, 0) for k in ("life", "mineral", "relic", "air")), ("sample_case", 1, [case()], None, 0), ("survey_slate", 1, [slate()], None, 0),
            ("wound_moss", 1, [moss()], None, 0), ("stilling_horn", 1, [stiller()], None, 0),
            ("machine_crate", 1, [machine_crate()], None, 0), ("chit", 1, [chit()], None, 0), ("notebook", 1, [notebook()], None, 0),
        ]),
    ]
    path = os.path.join(ICONS, "_index.json")
    index = json.load(open(path))
    new = [n for n in names if n not in index]
    if new:
        json.dump(sorted(set(index) | set(new)), open(path, "w"), indent=0)
    print("indexed", new)


if __name__ == "__main__":
    main()
