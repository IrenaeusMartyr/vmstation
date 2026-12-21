#!/usr/bin/env python3
"""Draws what the frontier's ships are fitted with (docs/2026-12-21-frontier.md, server/src/game/frontier/parts.ts) into
two sheets in client/public/assets/icons/vm/space. Every pixel is drawn here, but for the side and back views of the
console screens (the original's generic screen, tinted) and the flags on the markers, which are the claim flags of
make_space_icons.py.

  ship_parts.png  32x32  console screens, the chart of the Reach, the sensor array, the cargo pad, shells and their
                         rack, the field scanner, the survey markers, hull patches, impacts and the supply drop
  ship_big.png    64x64  the reactor, the shield generator, the guns and the boarding pod: each stands on the middle
                         tile, and the guns and the pod point the way they face (south, north, east, west)

Run it from anywhere: python3 tools/scripts/art/make_frontier_ship_icons.py
It rewrites both sheets and adds them to the icon index.
"""
import json
import math
import os
import random
import sys

from PIL import Image, ImageOps

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_space_icons import C, H, ICONS, darken, flag_planted, lighten, mix, sheet_frame, tinted, write  # noqa: E402

INK = H("#15131a")
STEEL = H("#8b95a3")
IRON = H("#555d6b")
DARK = H("#2c313b")
DEEP = H("#181b22")
WHITE = H("#ffffff")
YELLOW = H("#e8b52c")
RED = H("#c8352c")
BRASS = H("#c79a3a")
BLACK = (0, 0, 0, 255)


def shade(col, v):
    """v from -1 (its darkest) to 1 (its lightest), in five steps, as pixel art has it"""
    v = max(-1.0, min(1.0, round(v * 2.5) / 2.5))
    return lighten(col, v * 0.55) if v > 0 else darken(col, -v * 0.6)


def glow(c, cx, cy, r, col, strength=0.8, over=True):
    """Light round a point, fading out: laid over what is there, and faint where nothing is"""
    for y in range(int(cy - r), int(cy + r) + 1):
        for x in range(int(cx - r), int(cx + r) + 1):
            if not (0 <= x < c.w and 0 <= y < c.h):
                continue
            d = math.hypot(x - cx, y - cy) / r
            if d >= 1:
                continue
            a = strength * (1 - d) ** 1.6
            o = c.im.getpixel((x, y))
            if o[3]:
                if over:
                    c.im.putpixel((x, y), mix(o, col, a))
            elif a > 0.06:
                c.im.putpixel((x, y), col[:3] + (int(255 * a),))


def hcyl(c, x0, x1, cy, r, col, shine=-0.35):
    """A cylinder lying east and west"""
    for y in range(math.ceil(cy - r), math.floor(cy + r) + 1):
        n = (y - cy) / (r + 0.01)
        v = 0.9 - abs(n - shine) * 1.35
        for x in range(int(x0), int(x1) + 1):
            c.p(x, y, shade(col, v))


def vcyl(c, y0, y1, cx, r, col, shine=-0.35):
    """A cylinder lying north and south"""
    for x in range(math.ceil(cx - r), math.floor(cx + r) + 1):
        n = (x - cx) / (r + 0.01)
        v = 0.9 - abs(n - shine) * 1.35
        for y in range(int(y0), int(y1) + 1):
            c.p(x, y, shade(col, v))


def box(c, x0, y0, x1, y1, lip, col):
    """A block seen from above and in front: its top is the rows from y0 down to `lip`, its face the rest"""
    c.rect(x0, y0, x1, lip, lighten(col, 0.18))
    c.rect(x0, lip + 1, x1, y1, darken(col, 0.22))
    c.line(x0, y0, x1, y0, lighten(col, 0.42))
    c.line(x0, y0, x0, lip, lighten(col, 0.32))
    c.line(x0, lip, x1, lip, lighten(col, 0.3))
    c.line(x1, y0, x1, lip, col)
    c.line(x0, y1, x1, y1, darken(col, 0.5))
    c.line(x1, lip + 1, x1, y1, darken(col, 0.42))


def ring(c, cx, cy, rx, ry, col, a0=0, a1=360, w=1.0):
    n = int(max(rx, ry) * 8)
    for i in range(n + 1):
        a = math.radians(a0 + (a1 - a0) * i / n)
        x, y = cx + rx * math.cos(a), cy + ry * math.sin(a)
        c.p(x, y, col)
        if w > 1:
            c.p(cx + (rx - 1) * math.cos(a), cy + (ry - 1) * math.sin(a), col)


def bolts(c, pts, col=STEEL):
    for x, y in pts:
        c.p(x, y, lighten(col, 0.5)), c.p(x, y + 1, darken(col, 0.5))


def hazard(c, x0, y0, x1, y1, phase=0):
    """Yellow and black, on a slant"""
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            c.p(x, y, YELLOW if (x + y + phase) % 6 < 3 else H("#231f1a"))


def shadow(c, cx, cy, rx, ry):
    """What it throws on the floor: under everything drawn so far"""
    s = C(c.w, c.h)
    for y in range(c.h):
        for x in range(c.w):
            if ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 0.97:
                s.p(x, y, (0, 0, 0, 90))
    s.im.alpha_composite(c.im)
    c.im = s.im
    c.d = s.d


def shifted(im, dx, dy):
    out = Image.new("RGBA", im.size, (0, 0, 0, 0))
    out.paste(im, (dx, dy))
    return out


def mirrored(c):
    out = C(c.w, c.h)
    out.im = ImageOps.mirror(c.im)
    return out


def crack(c, pts, col=INK):
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        n = max(abs(bx - ax), abs(by - ay), 1)
        for i in range(n + 1):
            x, y = round(ax + (bx - ax) * i / n), round(ay + (by - ay) * i / n)
            if c.solid(x, y):
                c.p(x, y, col)
                if c.solid(x + 1, y + 1):
                    c.blend(x + 1, y + 1, WHITE, 0.18)


def scorch(c, cx, cy, r, seed):
    rnd = random.Random(seed)
    for y in range(int(cy - r), int(cy + r) + 1):
        for x in range(int(cx - r), int(cx + r) + 1):
            d = math.hypot(x - cx, y - cy) / r
            if d < 1 and rnd.random() > d * 0.8:
                c.blend(x, y, H("#0c0a0c"), 0.75 * (1 - d) + 0.15)


def spark(c, x, y, big=False):
    c.p(x, y, WHITE)
    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        c.p(x + dx, y + dy, H("#ffd86a"))
        if big:
            c.p(x + 2 * dx, y + 2 * dy, H("#ff9a2e"))


# ================= the reactor =================
def reactor(kind, t, frames=8):
    """A star the size of a fist between two magnets, and the cage that turns round it"""
    c = C(64, 64)
    cx, cy = 32, 28
    live = kind in ("on", "low")
    core = {"on": H("#8fe8ff"), "low": H("#ff9a4a")}.get(kind, H("#3a4654"))
    # The plinth: a drum on the deck, with vents that are lit from inside
    for y in range(44, 56):
        rx = 19 if y > 46 else 17
        for x in range(cx - rx, cx + rx + 1):
            n = (x - cx) / rx
            edge = 3.4 * (1 - math.sqrt(max(0, 1 - n * n)))
            if y <= 55 - edge:
                c.p(x, y, shade(IRON, 0.75 - abs(n + 0.35) * 1.25))
    c.ellipse(cx, 44, 18, 5, shade(IRON, 0.6))
    c.ellipse(cx, 44, 16, 4, shade(IRON, 0.1))
    c.ellipse(cx, 44, 12, 3, DARK)
    for i, x in enumerate((-13, -8, -3, 3, 8, 13)):
        h = 5 if abs(x) < 10 else 4
        lit = core if live and (i + t) % 3 else (mix(core, DARK, 0.55) if live else DEEP)
        c.rect(cx + x - 1, 49, cx + x, 49 + h - (1 if abs(x) > 10 else 0), lit)
        c.line(cx + x + 1, 49, cx + x + 1, 52, darken(IRON, 0.5))
    hazard(c, cx - 15, 47, cx + 15, 47)
    # The two claws that stand up either side of it, and the cap that hangs between them
    for s in (-1, 1):
        for y in range(9, 46):
            bow = 13 + 4.5 * math.sin((y - 8) / 38 * math.pi)
            for k in range(5):
                x = cx + s * (bow + k - 1)
                lightside = (0.75 - k * 0.32) if s < 0 else (-0.55 + (4 - k) * 0.2)
                c.p(x, y, shade(STEEL if 13 < y < 41 else IRON, lightside))
            if y % 7 == 2:
                c.p(cx + s * (bow + 1), y, core if live else DARK)
    # The cap: a magnet, with its windings
    for y in range(4, 13):
        rx = (9, 12, 14, 15, 15, 14, 12, 9, 6)[y - 4]
        for x in range(cx - rx, cx + rx + 1):
            c.p(x, y, shade(STEEL if y < 7 or y > 10 else BRASS, 0.85 - abs((x - cx) / rx + 0.35) * 1.3 - (0.3 if y > 9 else 0)))
    for x in range(cx - 13, cx + 14, 3):
        c.line(x, 7, x, 10, darken(BRASS, 0.45))
    # The lower magnet
    for y in range(40, 45):
        rx = (6, 9, 11, 11, 10)[y - 40]
        for x in range(cx - rx, cx + rx + 1):
            c.p(x, y, shade(BRASS if y in (42, 43) else STEEL, 0.8 - abs((x - cx) / rx + 0.35) * 1.3))
    if kind == "broken":
        scorch(c, cx - 8, 46, 11, 4)
        scorch(c, cx + 13, 16, 10, 5)
        crack(c, [(cx + 14, 8), (cx + 17, 16), (cx + 15, 21), (cx + 19, 28)])
        crack(c, [(cx - 12, 47), (cx - 6, 51), (cx - 8, 54)])
        # A claw sheared through, and what is left of the cage lying on the plinth
        for y in range(24, 31):
            for x in range(cx + 12, cx + 24):
                if (x * 3 + y * 5) % 11 < 8 or 25 < y < 29:
                    c.p(x, y, (0, 0, 0, 0))
        c.stroke([(cx - 9, 42), (cx + 1, 38), (cx + 10, 43)], 0.7, darken(BRASS, 0.2))
        c.stroke([(cx + 3, 42), (cx + 8, 36)], 0.7, darken(STEEL, 0.3))
        c.outline(INK)
        if t in (0, 1):
            spark(c, cx + 16, 23, t == 0)
        if t in (1, 2):
            spark(c, cx - 5, 37, t == 1)
        if t == 3:
            spark(c, cx + 7, 41)
        for i in range(5):
            y = 34 - i * 5 - t
            c.p(cx - 3 + round(2 * math.sin(i * 1.7 + t)), y, (120, 120, 130, 110 - i * 18))
            c.p(cx - 2 + round(2 * math.sin(i * 1.7 + t)), y, (90, 90, 100, 90 - i * 14))
        shadow(c, cx, 55, 21, 5)
        return c
    c.outline(INK)
    # The cage: three hoops, the far half of each behind the star and the near half in front
    hoops = [(t / frames * 180 + k * 60) % 180 for k in range(3)]

    def hoop(a, near):
        w = 13 * math.cos(math.radians(a))
        for deg in range(-90, 91, 4):
            y = cy + 13 * math.sin(math.radians(deg))
            x = w * math.cos(math.radians(deg))
            x = cx + (x if near else -x)
            depth = math.sin(math.radians(a))
            col = shade(BRASS, (0.55 if near else -0.5) + 0.3 * (1 - abs(depth)))
            c.p(x, y, col)
            if near:
                c.p(x + 1, y, darken(col, 0.35))

    for a in hoops:
        hoop(a, False)
    if live:
        beat = 0.5 + 0.5 * math.sin(t / frames * 2 * math.pi)
        r = (5.2 if kind == "on" else 3.2) + beat * 0.6
        # The beam it hangs in, from one magnet to the other
        for y in range(13, 40):
            wob = (y + t * 2) % 5 < 3
            c.p(cx, y, mix(core, WHITE, 0.5 if wob else 0.1))
            if kind == "on":
                c.p(cx - 1, y, core[:3] + (150,)), c.p(cx + 1, y, core[:3] + (150,))
        glow(c, cx, cy, 19 if kind == "on" else 12, core, 0.62 + 0.12 * beat)
        c.ellipse(cx, cy, r, r, mix(core, WHITE, 0.25))
        c.ellipse(cx, cy, r - 1.6, r - 1.6, mix(core, WHITE, 0.65))
        c.ellipse(cx - 0.5, cy - 0.5, r - 3.2, r - 3.2, WHITE)
        # Flares, thrown off as it turns
        for k in range(3 if kind == "on" else 1):
            a = math.radians(t / frames * 360 + k * 120)
            for q in range(3):
                c.p(cx + (r + 1 + q) * math.cos(a + q * 0.18), cy + (r + 1 + q) * math.sin(a + q * 0.18), mix(core, WHITE, 0.7 - q * 0.25))
    else:
        c.ellipse(cx, cy, 1.4, 1.4, H("#4b5563"))
        c.p(cx, cy, H("#7b8797"))
    for a in hoops:
        hoop(a, True)
    shadow(c, cx, 55, 21, 5)
    return c


# ================= the shield generator =================
def shield(kind, t):
    c = C(64, 64)
    cx = 32
    live = kind == "on"
    blue, pale = H("#4f8dff"), H("#bfe0ff")
    # Its foot: eight-sided, bolted to the deck, with a cable run into each side
    for s in (-1, 1):
        c.stroke([(cx + s * 13, 50), (cx + s * 18, 52), (cx + s * 20, 50)], 1.3, DARK)
        c.stroke([(cx + s * 13, 49.5), (cx + s * 18, 51.5)], 0.3, IRON)
    c.poly([(cx - 10, 41), (cx + 10, 41), (cx + 15, 45), (cx + 15, 50), (cx + 10, 55), (cx - 10, 55), (cx - 15, 50), (cx - 15, 45)], darken(STEEL, 0.35))
    c.poly([(cx - 10, 40), (cx + 10, 40), (cx + 15, 44), (cx + 15, 45), (cx + 10, 49), (cx - 10, 49), (cx - 15, 45), (cx - 15, 44)], lighten(STEEL, 0.12))
    c.poly([(cx - 8, 41), (cx + 8, 41), (cx + 12, 44), (cx + 8, 47), (cx - 8, 47), (cx - 12, 44)], IRON)
    c.line(cx - 10, 49, cx + 10, 49, lighten(STEEL, 0.4))
    # The gauge on its face
    c.rect(cx - 6, 51, cx + 6, 53, DEEP)
    for i in range(6):
        on = live and i <= (3 + (t + 1) // 2)
        c.p(cx - 5 + i * 2, 52, pale if on else H("#26344a"))
    bolts(c, [(cx - 12, 47), (cx + 12, 47), (cx - 9, 51), (cx + 9, 51)])
    # The mast, and three plates on it, smaller as they rise
    vcyl(c, 10, 43, cx, 2.5, IRON)
    for i, (y, rx) in enumerate(((37, 11), (27, 8.5), (18, 6))):
        c.ellipse(cx, y + 2, rx, rx * 0.36, darken(STEEL, 0.5))
        c.ellipse(cx, y, rx, rx * 0.36, lighten(STEEL, 0.2))
        lit = live and (t // 2) % 3 == i
        c.ellipse(cx, y, rx - 2, max(1, rx * 0.36 - 1), pale if lit else (blue if live else H("#2a3550")))
        vcyl(c, y - 7, y, cx, 2.5, STEEL if i % 2 else IRON)
        for s in (-1, 1):
            c.p(cx + s * rx, y, lighten(STEEL, 0.5) if s < 0 else darken(STEEL, 0.4))
    # The emitter on top: a glass drop in a brass collar
    c.rect(cx - 3, 10, cx + 3, 12, BRASS)
    c.line(cx - 3, 10, cx + 3, 10, lighten(BRASS, 0.5))
    if kind != "broken":
        c.ellipse(cx, 6.5, 3, 3.4, blue if live else H("#33405c"))
        c.p(cx, 2, blue if live else H("#33405c"))
        c.ellipse(cx - 0.5, 6, 1.3, 1.6, WHITE if live else H("#5b6b8c"))
    if kind == "broken":
        scorch(c, cx + 6, 30, 9, 9), scorch(c, cx - 6, 46, 9, 2)
        crack(c, [(cx - 9, 27), (cx - 3, 28), (cx + 1, 25), (cx + 8, 28)])
        crack(c, [(cx - 11, 44), (cx - 4, 46), (cx - 6, 50), (cx, 53)])
        # The top plate hangs by a wire, and the glass has gone
        c.rect(cx + 4, 15, cx + 8, 22, (0, 0, 0, 0))
        c.stroke([(cx + 3, 19), (cx + 9, 23), (cx + 10, 28)], 0.6, darken(STEEL, 0.2))
        for x, y in ((cx - 2, 8), (cx + 2, 7), (cx + 3, 9), (cx - 13, 56), (cx + 17, 55)):
            c.p(x, y, H("#7fb0ff"))
        c.outline(INK)
        if t < 2:
            spark(c, cx + 10, 28, t == 0)
        elif t == 2:
            spark(c, cx - 1, 9)
    else:
        c.outline(INK)
    if live:
        glow(c, cx, 7, 9, blue, 0.7)
        # What it throws up: a shell of light over the machine, with a wave going down it
        for deg in range(-90, 91, 2):
            a = math.radians(deg)
            for k, (rx, ry) in enumerate(((24, 26), (19, 21))):
                x, y = cx + rx * math.sin(a), 32 - ry * math.cos(a) + 2
                front = ((90 - abs(deg)) / 90 + t / 6) % 1
                al = int((150 if k == 0 else 90) * (0.35 + 0.65 * (front ** 3)))
                if not c.solid(round(x), round(y)):
                    c.p(x, y, (pale if front > 0.85 else blue)[:3] + (al,))
        for s in (-1, 1):
            c.p(cx + s * 24, 35, blue[:3] + (90,)), c.p(cx + s * 24, 37, blue[:3] + (50,))
    shadow(c, cx, 54, 20, 5)
    return c


# ================= the guns =================
# Each is drawn facing south, north and east; west is east seen in a mirror. The breech stands on the middle tile, 16 to
# 47 across and down, and the barrel runs out over the next one, through the hull.
GUNMETAL = H("#5d6675")


def carriage(c, d, col=IRON):
    """What the gun stands on: a turntable, nearer under those that lie across, and the post it turns on"""
    if d == "E":
        t = C(64, 64)
        carriage(t, "S", col)
        c.im.alpha_composite(shifted(t.im, 0, -4))
        vcyl(c, 34, 43, 32, 7, darken(STEEL, 0.15))
        c.ellipse(32, 43, 7, 2, darken(STEEL, 0.35))
        return
    c.ellipse(32, 47, 16, 7, darken(col, 0.45))
    c.ellipse(32, 45, 16, 7, darken(col, 0.05))
    c.ellipse(32, 45, 14, 5.6, darken(col, 0.25))
    ring(c, 32, 45, 14, 5.6, lighten(col, 0.25), 180, 360)
    for a in range(15, 180, 30):
        c.p(32 + 15 * math.cos(math.radians(a)), 46 + 6.4 * math.sin(math.radians(a)), lighten(col, 0.55))


def flash(c, x, y, d, k, col, hot=WHITE, size=1.0):
    """What comes out of the end: k from 0 to 2 as it goes"""
    if k > 2:
        return
    dx, dy = {"S": (0, 1), "N": (0, -1), "E": (1, 0)}[d]
    r = (7, 9, 6)[k] * size
    a = (1.0, 0.8, 0.45)[k]
    glow(c, x, y, r * 1.7, col, a)
    for i in range(-2, 3):
        L = r * (1.5 - abs(i) * 0.45)
        ang = math.atan2(dy, dx) + i * 0.62
        for q in range(int(L * 2)):
            px, py = x + q / 2 * math.cos(ang), y + q / 2 * math.sin(ang)
            c.p(px, py, mix(hot, col, q / (L * 2))[:3] + (int(255 * a),))
    if k < 2:
        c.ellipse(x, y, 3.2 * size, 3.2 * size, hot)


def cannon(d, mode="idle", k=3):
    """mode: idle, open, fire. When it fires the barrel runs back and the flash goes from k 0 on"""
    c = C(64, 64)
    kick = {0: 3, 1: 4, 2: 2, 3: 1}.get(k, 0) if mode == "fire" else 0
    col = GUNMETAL
    if d == "E":
        carriage(c, d)
        # The recoil cylinder under the barrel, and the barrel in its sleeve, in steps
        hcyl(c, 30, 52, 37, 2, BRASS)
        c.rect(50, 34, 52, 39, darken(col, 0.2))
        hcyl(c, 36 - kick, 63 - kick, 29, 4, col)
        hcyl(c, 32, 45, 29, 5.6, lighten(col, 0.05))
        for x in (34, 44):
            hcyl(c, x, x + 1, 29, 6.2, BRASS)
        hcyl(c, 59 - kick, 63 - kick, 29, 5.2, darken(col, 0.1))
        c.line(61 - kick, 25, 61 - kick, 34, darken(col, 0.6))
        # The cheek that holds it up
        c.poly([(24, 44), (28, 33), (38, 33), (43, 44)], darken(col, 0.15))
        c.line(28, 33, 38, 33, lighten(col, 0.35)), c.line(24, 44, 28, 33, lighten(col, 0.25))
        c.ellipse(33, 38, 2.4, 2.4, BRASS), c.p(32, 37, lighten(BRASS, 0.6))
        # The breech block
        box(c, 15, 20, 32, 38, 26, darken(col, 0.05))
        hazard(c, 17, 35, 30, 36)
        c.rect(20, 28, 28, 32, DEEP)
        c.p(22, 30, H("#ff5a3c") if mode == "open" else H("#5cff7a")), c.p(25, 30, H("#ffcf5a")), c.line(21, 29, 27, 29, H("#39414e"))
        bolts(c, [(17, 22), (30, 22)], col)
        if mode == "open":
            # The door has swung out toward us, and the bore stands open on a tray
            c.rect(11, 22, 15, 36, DEEP)
            ring(c, 14, 29, 3, 6, lighten(STEEL, 0.3), 90, 270)
            hcyl(c, 7, 15, 34, 1.6, STEEL)
            c.poly([(8, 36), (14, 37), (14, 46), (8, 44)], darken(col, 0.05))
            c.line(8, 36, 8, 44, lighten(col, 0.4)), c.line(8, 36, 14, 37, lighten(col, 0.3))
            c.ellipse(11, 41, 1.6, 2.4, BRASS)
        else:
            c.rect(12, 22, 14, 36, STEEL)
            c.line(12, 22, 12, 36, lighten(STEEL, 0.5)), c.line(14, 22, 14, 36, darken(STEEL, 0.4))
            c.rect(9, 27, 11, 31, BRASS), c.line(9, 27, 11, 27, lighten(BRASS, 0.5))
            c.stroke([(10, 24), (10, 34)], 0.4, darken(BRASS, 0.15))
        c.outline(INK)
        if mode == "fire":
            flash(c, 57, 29, d, k, H("#ff9a2e"), H("#fff6d0"))
    elif d == "N":
        # The barrel goes away from us, over the hull, and we look at the breech door
        hcol = darken(col, 0.05)
        vcyl(c, 0 + kick, 24 + kick, 32, 4, hcol)
        vcyl(c, 0 + kick, 4 + kick, 32, 5.2, darken(col, 0.15))
        c.ellipse(32, 0.5 + kick, 3, 1, DEEP)
        vcyl(c, 14, 25, 32, 5.8, lighten(col, 0.05))
        for y in (13, 22):
            vcyl(c, y, y + 1, 32, 6.3, BRASS)
        carriage(c, d)
        for s in (-1, 1):
            vcyl(c, 16, 30, 32 + s * 9, 1.6, BRASS)
            c.rect(32 + s * 9 - 2, 14, 32 + s * 9 + 2, 16, darken(col, 0.2))
        box(c, 20, 24, 44, 47, 29, darken(col, 0.05))
        hazard(c, 22, 45, 42, 46)
        bolts(c, [(21, 25), (43, 25), (21, 42), (43, 42)], col)
        cx, cy = 32, 37
        if mode == "open":
            c.ellipse(cx, cy, 6.5, 6.5, STEEL)
            ring(c, cx, cy, 6.7, 6.7, lighten(STEEL, 0.45), 160, 300)
            c.ellipse(cx, cy, 4.8, 4.8, DEEP)
            c.ellipse(cx, cy + 1, 3, 2.6, BLACK)
            for a in range(0, 360, 60):
                c.p(cx + 5 * math.cos(math.radians(a)), cy + 5 * math.sin(math.radians(a)), darken(STEEL, 0.5))
            # Its door, swung round on the right on its hinge
            c.rect(45, 34, 47, 40, IRON)
            c.poly([(47, 31), (52, 33), (52, 43), (47, 44)], STEEL)
            c.line(47, 31, 47, 44, lighten(STEEL, 0.5)), c.line(52, 33, 52, 43, darken(STEEL, 0.4))
            c.ellipse(50, 38, 1.2, 2.6, BRASS)
            c.rect(28, 44, 36, 48, darken(STEEL, 0.15)), c.line(28, 44, 36, 44, lighten(STEEL, 0.5))
            c.p(23, 32, H("#ff5a3c"))
        else:
            c.ellipse(cx, cy, 6.5, 6.5, STEEL)
            ring(c, cx, cy, 6.7, 6.7, lighten(STEEL, 0.45), 160, 300), ring(c, cx, cy, 6.7, 6.7, darken(STEEL, 0.45), -20, 120)
            # The wheel that locks it
            ring(c, cx, cy, 4, 4, BRASS)
            for a in (45, 135, 225, 315):
                c.stroke([(cx, cy), (cx + 5 * math.cos(math.radians(a)), cy + 5 * math.sin(math.radians(a)))], 0.3, BRASS)
            c.ellipse(cx, cy, 1.2, 1.2, lighten(BRASS, 0.45))
            c.p(23, 32, H("#5cff7a"))
        c.outline(INK)
        if mode == "fire":
            flash(c, 32, 7, d, k, H("#ff9a2e"), H("#fff6d0"))
    else:
        carriage(c, d)
        # We look over the breech at the barrel coming toward us
        box(c, 20, 13, 44, 33, 24, darken(col, 0.05))
        bolts(c, [(22, 15), (42, 15), (22, 21), (42, 21)], col)
        hazard(c, 22, 31, 42, 32)
        if mode == "open":
            c.rect(26, 10, 38, 19, DEEP)
            c.rect(27, 5, 37, 11, STEEL), c.line(27, 5, 37, 5, lighten(STEEL, 0.5)), c.rect(30, 7, 34, 8, BRASS)
            c.line(26, 19, 38, 19, lighten(STEEL, 0.35))
            c.p(41, 27, H("#ff5a3c"))
        else:
            c.rect(26, 11, 38, 14, STEEL), c.line(26, 11, 38, 11, lighten(STEEL, 0.5))
            c.rect(30, 8, 34, 11, BRASS), c.line(30, 8, 34, 8, lighten(BRASS, 0.5))
            c.rect(25, 17, 39, 21, darken(col, 0.3)), c.line(25, 17, 39, 17, darken(col, 0.55))
            c.p(41, 27, H("#5cff7a"))
        for s in (-1, 1):
            vcyl(c, 30, 45, 32 + s * 9, 1.6, BRASS)
            c.rect(32 + s * 9 - 2, 44, 32 + s * 9 + 2, 46, darken(col, 0.2))
        vcyl(c, 28 - kick, 61 - kick, 32, 4, col)
        vcyl(c, 27, 40, 32, 5.8, lighten(col, 0.05))
        for y in (28, 38):
            vcyl(c, y, y + 1, 32, 6.3, BRASS)
        vcyl(c, 55 - kick, 60 - kick, 32, 5.2, darken(col, 0.05))
        c.ellipse(32, 61 - kick, 5, 2, lighten(col, 0.25)), c.ellipse(32, 61 - kick, 3, 1, DEEP)
        c.outline(INK)
        if mode == "fire":
            flash(c, 32, 57, d, k, H("#ff9a2e"), H("#fff6d0"))
    shadow(c, 32, 45 if d == "E" else 49, 18, 6)
    return c


def laser(d, t=0, fire=-1):
    """t: 0 to 3, the light running up its coils. fire: 0 to 4 as it charges, throws and dies away"""
    c = C(64, 64)
    hot, body = H("#ff5a4a"), H("#4d5670")
    pale = H("#ffd0c0")
    level = (0.45, 1.0, 1.0, 0.7, 0.35)[fire] if fire >= 0 else 0
    white = H("#d5dbe4")

    def coil(i):
        """How bright the i-th coil is, counting from the breech"""
        if fire >= 0:
            return mix(hot, WHITE, level * 0.8)
        return lighten(hot, 0.35) if i == t else darken(hot, 0.35)

    if d == "E":
        carriage(c, d)
        c.poly([(22, 45), (27, 34), (39, 34), (44, 45)], darken(body, 0.1))
        c.line(27, 34, 39, 34, lighten(body, 0.35))
        hcyl(c, 30, 60, 28, 3, body)
        for i, x in enumerate((35, 41, 47, 53)):
            hcyl(c, x, x + 3, 28, 6.4 - i * 0.7, white)
            hcyl(c, x + 1, x + 2, 28, 6.4 - i * 0.7, coil(i))
        hcyl(c, 58, 62, 28, 3.6, BRASS)
        c.rect(61, 26, 63, 30, coil(3))
        box(c, 14, 19, 33, 38, 25, white)
        # The prism, under glass
        c.rect(18, 28, 29, 34, DEEP)
        c.poly([(20, 33), (23, 29), (26, 33)], coil(0)), c.p(23, 30, pale)
        c.line(26, 31, 29, 31, coil(1)), c.line(18, 31, 20, 32, pale)
        for i in range(4):
            c.p(17 + i * 4, 22, coil(i)), c.p(18 + i * 4, 22, coil(i))
        c.rect(11, 24, 14, 34, body), c.line(11, 24, 14, 24, lighten(body, 0.4))
        c.stroke([(12, 34), (11, 40), (17, 45)], 1.1, DARK)
        c.outline(INK)
        if fire >= 0:
            beam = {1: 3, 2: 3, 3: 1}.get(fire, 0)
            glow(c, 61, 28, 12, hot, level)
            if beam:
                c.rect(56, 28 - beam // 2, 63, 28 + beam // 2, WHITE)
                c.ellipse(59, 28, 3, 3, WHITE)
    elif d == "N":
        vcyl(c, 2, 26, 32, 3, body)
        for i, y in enumerate((21, 15, 9, 3)):
            vcyl(c, y - 1, y + 2, 32, 6.4 - i * 0.7, white)
            vcyl(c, y, y + 1, 32, 6.4 - i * 0.7, coil(i))
        c.rect(30, 0, 34, 2, coil(3))
        carriage(c, d)
        box(c, 19, 23, 45, 47, 29, white)
        c.rect(23, 32, 41, 43, body), c.line(23, 32, 41, 32, lighten(body, 0.35))
        c.rect(25, 34, 39, 41, DEEP)
        c.poly([(28, 40), (32, 34), (36, 40)], coil(0)), c.poly([(30, 39), (32, 36), (34, 39)], pale if fire >= 0 else lighten(hot, 0.2))
        c.line(25, 38, 28, 39, pale), c.line(36, 39, 39, 37, coil(1))
        for i in range(4):
            c.rect(22 + i * 6, 25, 23 + i * 6, 26, coil(i))
        for s in (-1, 1):
            c.rect(32 + s * 13 - 1, 33, 32 + s * 13 + 1, 42, DARK), c.line(32 + s * 13 - 1, 33, 32 + s * 13 + 1, 33, IRON)
        c.outline(INK)
        if fire >= 0:
            glow(c, 32, 3, 12, hot, level)
            if fire in (1, 2):
                c.rect(31, 0, 33, 7, WHITE), c.ellipse(32, 4, 3, 3, WHITE)
            elif fire == 3:
                c.line(32, 0, 32, 6, WHITE)
    else:
        carriage(c, d)
        box(c, 19, 12, 45, 32, 24, white)
        c.rect(24, 14, 40, 21, DEEP), c.line(24, 21, 40, 21, darken(white, 0.35))
        c.poly([(28, 20), (32, 15), (36, 20)], coil(0)), c.p(32, 17, pale), c.line(24, 18, 28, 19, pale)
        for i in range(4):
            c.rect(22 + i * 6, 27, 23 + i * 6, 28, coil(i))
        for s in (-1, 1):
            c.rect(32 + s * 13 - 1, 16, 32 + s * 13 + 1, 26, DARK), c.line(32 + s * 13 - 1, 16, 32 + s * 13 + 1, 16, IRON)
        vcyl(c, 28, 60, 32, 3, body)
        for i, y in enumerate((34, 40, 46, 52)):
            vcyl(c, y, y + 3, 32, 6.4 - i * 0.7, white)
            vcyl(c, y + 1, y + 2, 32, 6.4 - i * 0.7, coil(i))
        vcyl(c, 57, 60, 32, 3.6, BRASS)
        c.ellipse(32, 61, 3.6, 1.5, lighten(BRASS, 0.3)), c.ellipse(32, 61, 2, 0.8, coil(3))
        c.outline(INK)
        if fire >= 0:
            glow(c, 32, 60, 12, hot, level)
            if fire in (1, 2):
                c.rect(31, 56, 33, 63, WHITE), c.ellipse(32, 59, 3, 3, WHITE)
            elif fire == 3:
                c.line(32, 57, 32, 63, WHITE)
    shadow(c, 32, 45 if d == "E" else 49, 18, 6)
    return c


OLIVE = H("#6d7560")


def missile_h(c, x0, x1, cy, r=2):
    hcyl(c, x0, x1 - 3, cy, r, H("#dfe3e8"))
    for i in range(4):
        hcyl(c, x1 - 3 + i, x1 - 3 + i, cy, max(0, r - i * 0.6), RED)
    hcyl(c, x0 + 3, x0 + 4, cy, r, YELLOW)
    c.rect(x0 - 1, cy - r - 1, x0 + 1, cy + r + 1, darken(RED, 0.2))


def missile_v(c, y0, y1, cx, r=2, up=True):
    """Nose at y0 when it points up, at y1 when it points down"""
    tail, nose, s = (y1, y0, -1) if up else (y0, y1, 1)
    vcyl(c, min(tail, nose - 3 * s), max(tail, nose - 3 * s), cx, r, H("#dfe3e8"))
    for i in range(4):
        y = nose - 3 * s + i * s
        vcyl(c, y, y, cx, max(0, r - i * 0.6), RED)
    vcyl(c, min(tail + 3 * s, tail + 4 * s), max(tail + 3 * s, tail + 4 * s), cx, r, YELLOW)
    c.rect(cx - r - 1, min(tail - s, tail + s), cx + r + 1, max(tail - s, tail + s), darken(RED, 0.2))


def missile(d, mode="idle", k=5):
    """A box with two rails in it. Open, its lid is up and the loading arm is out; firing, one goes"""
    c = C(64, 64)
    col = OLIVE
    if d == "E":
        carriage(c, d)
        c.poly([(23, 45), (27, 37), (39, 37), (43, 45)], darken(IRON, 0.1)), c.line(27, 37, 39, 37, lighten(IRON, 0.4))
        if mode == "open":
            # The lid stands up behind, and we see down into the box
            c.rect(16, 9, 55, 17, darken(col, 0.3)), c.line(16, 9, 55, 9, lighten(col, 0.35))
            for x in (22, 35, 48):
                c.line(x, 10, x, 17, darken(col, 0.5))
            c.rect(14, 18, 58, 38, col)
            c.rect(16, 19, 57, 30, DEEP)
            for y in (22, 27):
                c.line(17, y + 2, 56, y + 2, STEEL)
            missile_h(c, 20, 44, 22)
            c.rect(14, 31, 58, 38, darken(col, 0.2)), c.line(14, 31, 58, 31, lighten(col, 0.35)), c.line(14, 38, 58, 38, darken(col, 0.5))
            # The loading arm, waiting
            c.stroke([(10, 40), (9, 30), (16, 27)], 1.2, YELLOW), c.stroke([(16, 25), (20, 25)], 0.6, STEEL), c.stroke([(16, 29), (20, 29)], 0.6, STEEL)
            c.ellipse(9, 30, 1.7, 1.7, DARK)
        else:
            box(c, 14, 18, 58, 38, 29, col)
            c.line(14, 23, 58, 23, darken(col, 0.4)), c.line(14, 24, 58, 24, lighten(col, 0.35))
            for x in (24, 36, 48):
                c.line(x, 18, x, 29, darken(col, 0.12))
            for x in (20, 32, 44):
                c.rect(x, 20, x + 2, 21, darken(col, 0.35)), c.rect(x, 26, x + 2, 27, darken(col, 0.35))
            # The caps over the two tubes, seen from the side
            for y in (20, 26):
                c.rect(57, y - 1, 60, y + 3, RED if mode == "idle" or y == 26 else DEEP), c.line(57, y - 1, 60, y - 1, lighten(RED, 0.35) if mode == "idle" or y == 26 else DARK)
            c.stroke([(12, 38), (11, 26)], 1.2, YELLOW), c.ellipse(11, 26, 1.7, 1.7, DARK)
        hazard(c, 16, 35, 30, 36)
        c.rect(45, 32, 54, 35, DEEP), c.p(47, 33, H("#ff5a3c") if mode == "open" else H("#5cff7a")), c.p(50, 33, H("#ffcf5a")), c.p(52, 33, H("#ffcf5a"))
        c.outline(INK)
        if mode == "fire":
            if k == 0:
                missile_h(c, 44, 62, 21), glow(c, 44, 21, 8, H("#ffb040"), 0.9)
            elif k == 1:
                missile_h(c, 55, 72, 21), glow(c, 54, 21, 10, H("#ffb040"), 1.0), c.ellipse(52, 21, 3, 2, WHITE)
            elif k < 5:
                for i in range(9):
                    a = max(0, 170 - (k - 2) * 50 - i * 8)
                    c.ellipse(62 - i * 2 - k, 20 - (k - 2) + 2 * math.sin(i * 2.1), 3 - i * 0.2, 2.6 - i * 0.2, (205, 205, 210, a))
    elif d == "N":
        carriage(c, d)
        if mode == "open":
            for s in (-1, 1):
                c.rect(32 + s * 15 - 2, 5, 32 + s * 15 + 2, 41, darken(col, 0.25)), c.line(32 + s * 15 - 2, 5, 32 + s * 15 - 2, 41, lighten(col, 0.3))
            c.rect(20, 4, 44, 46, col)
            c.rect(21, 5, 43, 37, DEEP)
            for x in (27, 37):
                c.line(x - 2, 6, x - 2, 37, darken(STEEL, 0.2)), c.line(x + 2, 6, x + 2, 37, STEEL)
            missile_v(c, 9, 34, 27)
            c.rect(20, 38, 44, 46, darken(col, 0.2)), c.line(20, 38, 44, 38, lighten(col, 0.35)), c.line(20, 46, 44, 46, darken(col, 0.5))
            c.stroke([(49, 48), (50, 40), (40, 36)], 1.2, YELLOW), c.ellipse(50, 40, 1.7, 1.7, DARK), c.stroke([(35, 33), (35, 36)], 0.5, STEEL), c.stroke([(39, 33), (39, 36)], 0.5, STEEL)
        else:
            box(c, 19, 4, 45, 46, 37, col)
            c.line(31, 4, 31, 37, lighten(col, 0.35)), c.line(32, 4, 32, 37, darken(col, 0.4))
            for y in (13, 24):
                c.line(19, y, 45, y, darken(col, 0.12))
            for y in (8, 18, 30):
                c.rect(22, y, 23, y + 2, darken(col, 0.35)), c.rect(41, y, 42, y + 2, darken(col, 0.35))
            for x in (26, 38):
                gone = mode == "fire" and x == 26
                c.rect(x - 3, 2, x + 3, 5, DEEP if gone else RED), c.line(x - 3, 2, x + 3, 2, DARK if gone else lighten(RED, 0.35))
            c.stroke([(48, 48), (49, 38)], 1.2, YELLOW), c.ellipse(49, 38, 1.7, 1.7, DARK)
        hazard(c, 21, 43, 31, 44)
        c.rect(34, 40, 42, 43, DEEP), c.p(36, 41, H("#ff5a3c") if mode == "open" else H("#5cff7a")), c.p(38, 41, H("#ffcf5a")), c.p(40, 41, H("#ffcf5a"))
        c.outline(INK)
        if mode == "fire":
            if k == 0:
                missile_v(c, 1, 18, 26), glow(c, 26, 19, 8, H("#ffb040"), 0.9)
            elif k == 1:
                missile_v(c, -9, 8, 26), glow(c, 26, 9, 10, H("#ffb040"), 1.0), c.ellipse(26, 11, 2, 3, WHITE)
            elif k < 5:
                for i in range(9):
                    a = max(0, 170 - (k - 2) * 50 - i * 8)
                    c.ellipse(26 + 2 * math.sin(i * 2.1), 2 + i * 2 + k, 3 - i * 0.2, 2.6 - i * 0.2, (205, 205, 210, a))
    else:
        carriage(c, d)
        if mode == "open":
            for s in (-1, 1):
                c.rect(32 + s * 15 - 2, 13, 32 + s * 15 + 2, 49, darken(col, 0.25)), c.line(32 + s * 15 - 2, 13, 32 + s * 15 - 2, 49, lighten(col, 0.3))
            c.rect(19, 12, 45, 58, col)
            c.rect(21, 14, 43, 49, DEEP)
            for x in (27, 37):
                c.line(x - 2, 14, x - 2, 49, darken(STEEL, 0.2)), c.line(x + 2, 14, x + 2, 49, STEEL)
            missile_v(c, 18, 44, 27, up=False)
            c.stroke([(49, 28), (50, 18), (40, 16)], 1.2, YELLOW), c.ellipse(50, 18, 1.7, 1.7, DARK)
        else:
            box(c, 19, 12, 45, 58, 49, col)
            c.line(31, 12, 31, 49, lighten(col, 0.35)), c.line(32, 12, 32, 49, darken(col, 0.4))
            for y in (22, 34):
                c.line(19, y, 45, y, darken(col, 0.12))
            for y in (16, 28, 42):
                c.rect(22, y, 23, y + 2, darken(col, 0.35)), c.rect(41, y, 42, y + 2, darken(col, 0.35))
            c.stroke([(48, 28), (49, 16)], 1.2, YELLOW), c.ellipse(49, 16, 1.7, 1.7, DARK)
        c.rect(19, 50, 45, 58, darken(col, 0.22)), c.line(19, 50, 45, 50, lighten(col, 0.35)), c.line(19, 58, 45, 58, darken(col, 0.5))
        for x in (26, 38):
            c.ellipse(x, 54, 3.4, 3.4, darken(col, 0.5))
            gone = mode == "open" or (mode == "fire" and x == 26)
            c.ellipse(x, 54, 2.5, 2.5, DEEP if gone else RED)
            if not gone:
                c.p(x - 1, 53, lighten(RED, 0.5))
        c.outline(INK)
        if mode == "fire":
            if k == 0:
                missile_v(c, 40, 61, 26, up=False), glow(c, 26, 47, 8, H("#ffb040"), 0.9)
            elif k == 1:
                missile_v(c, 52, 70, 26, up=False), glow(c, 26, 53, 10, H("#ffb040"), 1.0), c.ellipse(26, 53, 2, 3, WHITE)
            elif k < 5:
                for i in range(9):
                    a = max(0, 170 - (k - 2) * 50 - i * 8)
                    c.ellipse(26 + 2 * math.sin(i * 2.1), 61 - i * 2 - k, 3 - i * 0.2, 2.6 - i * 0.2, (205, 205, 210, a))
    shadow(c, 32, 45 if d == "E" else 49, 18, 6)
    return c


def gun_broken(d):
    """What is left of any of them: the mount, a split barrel and a breech blown open"""
    c = C(64, 64)
    col = darken(GUNMETAL, 0.2)
    carriage(c, d, darken(IRON, 0.2))
    if d == "E":
        hcyl(c, 30, 45, 31, 4, col)
        for i, y in enumerate((26, 29, 32, 35)):
            c.stroke([(44, y + 1), (49 + i % 2 * 3, y - 1 + (i - 1) * 2)], 1.4 - i % 2 * 0.5, darken(col, 0.1 * (i % 2)))
        box(c, 16, 23, 32, 39, 28, col)
        c.poly([(20, 27), (28, 25), (31, 32), (25, 36), (18, 33)], DEEP)
        c.stroke([(12, 44), (8, 47), (11, 50)], 1.0, STEEL)
    elif d == "N":
        vcyl(c, 13, 26, 31, 4, col)
        for i, x in enumerate((26, 29, 32, 35)):
            c.stroke([(x + 1, 14), (x - 2 + i * 2, 8 + i % 2 * 3)], 1.4 - i % 2 * 0.5, darken(col, 0.1 * (i % 2)))
        box(c, 20, 26, 44, 47, 31, col)
        c.poly([(24, 34), (33, 31), (40, 36), (37, 44), (27, 43)], DEEP)
        c.stroke([(47, 48), (51, 45), (52, 50)], 1.0, STEEL)
    else:
        box(c, 20, 15, 44, 35, 26, col)
        c.poly([(25, 20), (33, 16), (40, 21), (36, 29), (27, 28)], DEEP)
        vcyl(c, 32, 48, 32, 4, col)
        for i, x in enumerate((27, 30, 33, 36)):
            c.stroke([(x + 1, 47), (x - 2 + i * 2, 52 + i % 2 * 3)], 1.4 - i % 2 * 0.5, darken(col, 0.1 * (i % 2)))
        c.stroke([(47, 42), (52, 44), (50, 48)], 1.0, STEEL)
    c.stroke([(27, 34), (29, 31), (28, 28)], 0.4, H("#d07a2a")), c.stroke([(30, 34), (32, 30)], 0.4, H("#3a7ac8"))
    scorch(c, 30, 32, 14, ord(d))
    c.outline(INK)
    c.p(28, 28, H("#ffb040")), c.p(33, 31, H("#ff7a2e")), c.p(25, 32, H("#ff7a2e"))
    shadow(c, 32, 45 if d == "E" else 49, 18, 6)
    return c


# ================= the boarding pod =================
def pod(d, gone=False):
    """A tube through the hull. The pod in it has a hatch at our end and a cutting ring at the other"""
    c = C(64, 64)
    hull, trim = H("#a7afba"), RED
    if d == "E":
        # The cradle it slides in, whichever: two rails and the collar in the hull
        for y in (20, 43):
            c.rect(12, y, 56, y + 3, IRON), c.line(12, y, 56, y, lighten(IRON, 0.45)), c.line(12, y + 3, 56, y + 3, darken(IRON, 0.45))
            for x in range(16, 56, 8):
                c.p(x, y + 1, DEEP)
        if gone:
            for y in range(24, 43):
                c.line(14, y, 50, y, DEEP if y % 4 else H("#232833"))
            for x in range(14, 50, 6):
                c.rect(x, 32, x + 3, 34, DARK), c.line(x, 32, x + 3, 32, IRON)
            c.stroke([(14, 27), (20, 30), (17, 36)], 0.8, H("#3a414e"))
            # The iris behind it, shut
            c.rect(50, 21, 57, 45, STEEL), c.line(50, 21, 50, 45, lighten(STEEL, 0.4))
            hazard(c, 52, 22, 55, 44)
        else:
            hcyl(c, 12, 52, 33, 11.5, hull)
            hcyl(c, 26, 28, 33, 11.5, trim), hcyl(c, 44, 46, 33, 11.5, trim)
            for x in (20, 36):
                c.line(x, 23, x, 43, darken(hull, 0.35)), c.line(x + 1, 23, x + 1, 43, lighten(hull, 0.2))
            # A small window in its side
            c.ellipse(32, 31, 3.4, 3.4, IRON), c.ellipse(32, 31, 2.2, 2.2, H("#2f6f8f")), c.p(31, 30, H("#bfeaff"))
            # Its hatch, seen edge on, and the grab rail
            c.rect(10, 25, 12, 41, darken(hull, 0.15)), c.line(10, 25, 10, 41, lighten(hull, 0.35))
            c.rect(7, 30, 9, 36, YELLOW), c.line(7, 30, 9, 30, lighten(YELLOW, 0.5))
            hcyl(c, 50, 57, 33, 12.5, IRON)
            hazard(c, 51, 21, 56, 23), hazard(c, 51, 43, 56, 45)
            # The ring that does the cutting
            hcyl(c, 58, 60, 33, 9.5, darken(STEEL, 0.2))
            for i, y in enumerate(range(24, 43, 3)):
                c.poly([(60, y), (63, y + 1), (60, y + 2)], H("#e9eef2") if i % 2 else STEEL)
        c.outline(INK)
    elif d == "N":
        for x in (18, 43):
            c.rect(x, 8, x + 3, 50, IRON), c.line(x, 8, x, 50, lighten(IRON, 0.45)), c.line(x + 3, 8, x + 3, 50, darken(IRON, 0.45))
        if gone:
            c.rect(22, 10, 42, 50, DEEP)
            for y in range(14, 50, 5):
                c.line(22, y, 42, y, DARK), c.line(22, y + 1, 42, y + 1, BLACK)
            c.rect(20, 3, 44, 11, STEEL), c.line(20, 3, 44, 3, lighten(STEEL, 0.4)), hazard(c, 21, 6, 43, 9)
            c.stroke([(26, 50), (29, 42), (36, 45)], 0.8, H("#3a414e"))
        else:
            hcyl_y = 33
            for i, x in enumerate(range(23, 43, 3)):
                c.poly([(x, 4), (x + 1, 0), (x + 2, 4)], H("#e9eef2") if i % 2 else STEEL)
            vcyl(c, 4, 7, 32, 9.5, darken(STEEL, 0.2))
            vcyl(c, 7, 13, 32, 12.5, IRON), hazard(c, 21, 9, 43, 11)
            vcyl(c, 13, 38, 32, 11.5, hull)
            vcyl(c, 17, 19, 32, 11.5, trim)
            c.line(21, 26, 43, 26, darken(hull, 0.35)), c.line(21, 27, 43, 27, lighten(hull, 0.2))
            # The hatch, facing us
            c.ellipse(32, hcyl_y + 7, 12, 12, darken(hull, 0.1))
            ring(c, 32, 40, 12, 12, lighten(hull, 0.4), 170, 300), ring(c, 32, 40, 12, 12, darken(hull, 0.45), -10, 120)
            c.ellipse(32, 40, 9, 9, lighten(hull, 0.12))
            ring(c, 32, 40, 9, 9, darken(hull, 0.4))
            ring(c, 32, 40, 10.5, 10.5, trim, 0, 360)
            c.ellipse(32, 36.5, 3.6, 3, IRON), c.ellipse(32, 36.5, 2.5, 1.9, H("#2f6f8f")), c.p(31, 36, H("#bfeaff")), c.p(30, 36, H("#bfeaff"))
            c.rect(27, 43, 37, 44, YELLOW), c.line(27, 43, 37, 43, lighten(YELLOW, 0.5)), c.p(27, 45, IRON), c.p(37, 45, IRON)
            for a in range(20, 360, 40):
                c.p(32 + 10.5 * math.cos(math.radians(a)), 40 + 10.5 * math.sin(math.radians(a)), lighten(trim, 0.55))
        c.outline(INK)
    else:
        for x in (18, 43):
            c.rect(x, 12, x + 3, 56, IRON), c.line(x, 12, x, 56, lighten(IRON, 0.45)), c.line(x + 3, 12, x + 3, 56, darken(IRON, 0.45))
        if gone:
            c.rect(22, 14, 42, 52, DEEP)
            for y in range(17, 52, 5):
                c.line(22, y, 42, y, DARK), c.line(22, y + 1, 42, y + 1, BLACK)
            c.rect(20, 51, 44, 60, STEEL), c.line(20, 51, 44, 51, lighten(STEEL, 0.4)), hazard(c, 21, 54, 43, 58)
            c.stroke([(27, 14), (30, 22), (37, 19)], 0.8, H("#3a414e"))
        else:
            # The hatch is at the far end: we see its rim and the grab rail over it
            c.ellipse(32, 14, 11, 4, darken(hull, 0.05)), ring(c, 32, 14, 11, 4, lighten(hull, 0.4), 180, 360)
            c.rect(27, 8, 37, 10, YELLOW), c.line(27, 8, 37, 8, lighten(YELLOW, 0.5))
            vcyl(c, 14, 46, 32, 11.5, hull)
            vcyl(c, 22, 24, 32, 11.5, trim), vcyl(c, 40, 42, 32, 11.5, trim)
            c.line(21, 18, 43, 18, darken(hull, 0.35)), c.line(21, 19, 43, 19, lighten(hull, 0.2))
            c.ellipse(32, 31, 3.4, 3.4, IRON), c.ellipse(32, 31, 2.2, 2.2, H("#2f6f8f")), c.p(31, 30, H("#bfeaff"))
            vcyl(c, 45, 51, 32, 12.5, IRON), hazard(c, 21, 47, 43, 49)
            # And the ring at the near one, with teeth
            vcyl(c, 52, 56, 32, 10, darken(STEEL, 0.15))
            c.ellipse(32, 56, 10, 4, STEEL), c.ellipse(32, 56.5, 7.5, 2.6, DEEP)
            for i in range(12):
                a = math.radians(i * 30 + 10)
                c.p(32 + 9 * math.cos(a), 56.5 + 3.8 * math.sin(a), WHITE), c.p(32 + 9 * math.cos(a), 57.5 + 3.8 * math.sin(a), H("#cfd6de"))
        c.outline(INK)
    shadow(c, 32, 48 if d == "E" else 50, 20 if d == "E" else 17, 5)
    return c


def four(make):
    """South, north, east and west, the last a mirror of the third"""
    e = make("E")
    return [make("S"), make("N"), e, mirrored(e)]


def frames4(make, n):
    out = []
    for f in range(n):
        out += four(lambda d, f=f: make(d, f))
    return out


def big_states():
    return [
        ("reactor", 1, [reactor("on", t) for t in range(8)], 1.5, 0),
        ("reactor_low", 1, [reactor("low", t) for t in range(8)], 3, 0),
        ("reactor_off", 1, [reactor("off", 1)], None, 0),
        ("reactor_broken", 1, [reactor("broken", t) for t in range(6)], 3, 0),
        ("shield", 1, [shield("on", t) for t in range(6)], 1.5, 0),
        ("shield_off", 1, [shield("off", 0)], None, 0),
        ("shield_broken", 1, [shield("broken", t) for t in range(5)], 3, 0),
        ("gun_laser", 4, frames4(lambda d, f: laser(d, f), 4), 3, 0),
        ("gun_laser_firing", 4, frames4(lambda d, f: laser(d, 0, f), 5), 1, 0),
        ("gun_cannon", 4, four(cannon), None, 0),
        ("gun_cannon_open", 4, four(lambda d: cannon(d, "open")), None, 0),
        ("gun_cannon_firing", 4, frames4(lambda d, f: cannon(d, "fire", f), 5), 1, 0),
        ("gun_missile", 4, four(missile), None, 0),
        ("gun_missile_open", 4, four(lambda d: missile(d, "open")), None, 0),
        ("gun_missile_firing", 4, frames4(lambda d, f: missile(d, "fire", f), 6), 1.2, 0),
        ("gun_broken", 4, four(gun_broken), None, 0),
        ("pod_tube", 4, four(pod), None, 0),
        ("pod_tube_gone", 4, four(lambda d: pod(d, True)), None, 0),
    ]


# ================= console screens =================
SCREEN = {"sensors": "#3ff2a0", "tactical": "#ff6a4a", "tactical_alert": "#ff2a2a", "engineering": "#ffb52e", "requisitions": "#d9a878", "contracts": "#ffcf4a"}


def screen(kind, t):
    """The 22 by 8 pixels of a console's screen, seen from the front"""
    c = C()
    x0, y0, x1, y1 = 5, 8, 26, 15
    if kind == "sensors":
        c.rect(x0, y0, x1, y1, H("#03140c"))
        for r in (4, 9):
            ring(c, 12, 12, r, r * 0.62, H("#0f4a30"))
        c.line(5, 12, 19, 12, H("#0b3a25")), c.line(12, 8, 12, 15, H("#0b3a25"))
        a = math.radians(t * 60 + 20)
        for i in range(1, 9):
            for back in range(3):
                c.p(12 + i * math.cos(a - back * 0.25), 12 + i * 0.6 * math.sin(a - back * 0.25), mix(H("#7dffb8"), H("#03140c"), back * 0.38))
        for (x, y, col, k) in ((8, 10, "#ff7a5a", 3), (16, 11, "#ffe07a", 0), (14, 14, "#7fd6ff", 1)):
            d = (t - k) % 6
            c.p(x, y, mix(H(col), H("#03140c"), d * 0.13))
        for y in range(32):
            for x in range(32):
                if not (x0 <= x <= 19 and y0 <= y <= y1):
                    c.p(x, y, (0, 0, 0, 0))
        # What it hears, to the right of what it sees
        c.rect(20, 8, 26, 15, H("#03140c"))
        c.rect(20, 8, 20, 15, H("#0f4a30"))
        for y in range(8, 16):
            n = (3, 1, 5, 2, 4, 1, 3, 2)[(y + t) % 8]
            c.line(21, y, 21 + n, y, H("#3ff2a0") if n > 3 else H("#1b8a58"))
    elif kind.startswith("tactical"):
        alert = kind.endswith("alert")
        c.rect(x0, y0, x1, y1, H("#3a0606") if alert and t % 2 == 0 else H("#170606"))
        # A ship in the cross hairs, with its shield round it
        ring(c, 11, 11.5, 5, 3.4, H("#4f8dff") if not alert else H("#ff6a4a"), 200 + t * 20, 470 + t * 20)
        for x, y in ((9, 12), (10, 11), (11, 11), (12, 11), (13, 11), (14, 12), (10, 12), (11, 12), (12, 12), (13, 12), (8, 13)):
            c.p(x, y, H("#ffb0a0"))
        q = 1 if t % 2 else 0
        for sx in (-1, 1):
            for sy in (-1, 1):
                c.p(11 + sx * (5 + q), 11.5 + sy * 3.5, WHITE)
        # Three guns: how far each has charged
        for i in range(3):
            y = 9 + i * 2
            n = min(7, (t * 2 + i * 3) % 10)
            c.line(18, y, 25, y, H("#4a1510"))
            c.line(18, y, 18 + n, y, H("#ffe07a") if n == 7 else H("#ff6a4a"))
        if alert:
            c.line(x0, y0, x1, y0, H("#ff3030") if t % 2 else H("#7a1010")), c.line(x0, y1, x1, y1, H("#ff3030") if t % 2 else H("#7a1010"))
    elif kind == "engineering":
        c.rect(x0, y0, x1, y1, H("#140d02"))
        # The reactor, and the four it feeds
        c.ellipse(8, 11.5, 2, 2, H("#8fe8ff")), c.p(8, 11, WHITE), c.p(7, 12, WHITE if t % 2 else H("#8fe8ff"))
        c.line(11, 11, 13, 11, H("#ffb52e")), c.line(13, 9, 13, 14, H("#8a5a10"))
        c.p(11 + t % 3, 11, WHITE)
        for i, (n, col) in enumerate(((8, "#ffb52e"), (5, "#4f8dff"), (9, "#ff6a4a"), (3, "#3ff2a0"))):
            y = 8 + i * 2
            n += (1 if (t + i) % 4 == 0 else 0)
            c.line(15, y, 25, y, H("#3a2706"))
            for x in range(15, 15 + n):
                if (x - 15) % 3 != 2:
                    c.p(x, y, H(col))
    elif kind == "requisitions":
        c.rect(x0, y0, x1, y1, H("#130d08"))
        # A crate coming down on the pad, and the bill
        y = 8 + (t % 4)
        c.line(6, 15, 14, 15, H("#ffcf5a")), c.p(6, 14, H("#8a6a2a")), c.p(14, 14, H("#8a6a2a"))
        c.rect(8, y, 12, y + 3, H("#a8743c")), c.line(8, y, 12, y, H("#d9a878")), c.line(10, y, 10, y + 3, H("#6a4520"))
        for i, n in enumerate((8, 6, 9, 4)):
            yy = 8 + i * 2
            c.line(17, yy, 17 + n - 3, yy, H("#d9a878") if i == t % 4 else H("#7a5c3c"))
            c.p(25, yy, H("#7dff8a") if i <= t % 4 else H("#3a5a3c"))
    else:
        c.rect(x0, y0, x1, y1, H("#120e02"))
        # Notices, pinned: one is new
        for i, (x, col) in enumerate(((6, "#e9e2c8"), (12, "#d9cfa8"), (18, "#e9e2c8"))):
            new = i == 1 and t % 2 == 0
            c.rect(x, 9, x + 4, 14, H("#ffe07a") if new else H(col))
            c.p(x + 2, 9, RED)
            for y, n in ((11, 2), (12, 3), (13, 1 + i)):
                c.line(x + 1, y, x + n, y, H("#6a5a30"))
        c.p(24, 9, H("#ffcf4a")), c.p(25, 9, H("#ffcf4a"))
        for y in range(8, 16, 2):
            c.p(25, y, H("#ffcf4a") if (y // 2 + t) % 4 else H("#6a5010"))
    return c


def screens4(kind, n):
    out = []
    for f in range(n):
        out.append(screen(kind, f).im)
        for d in (1, 2, 3):
            _, st = sheet_frame("obj/computer", "generic", 0)
            src, _ = sheet_frame("obj/computer", "generic", (f % st["frames"]) * st["dirs"] + d)
            im = tinted(src, SCREEN[kind])
            if kind == "tactical_alert" and f % 2 == 0:
                im = Image.blend(im, Image.composite(Image.new("RGBA", im.size, (90, 8, 8, 255)), im, im.getchannel("A")), 0.5)
                im.putalpha(src.getchannel("A"))
            out.append(im)
    return out


# ================= the chart of the Reach =================
def reach_table(t):
    c = C()
    # A round table of dark glass with a brass rim, on a drum
    vcyl(c, 21, 28, 16, 8, DARK), c.ellipse(16, 28, 8, 2, darken(DARK, 0.2))
    c.ellipse(16, 20.5, 14, 6, darken(BRASS, 0.5)), c.ellipse(16, 19, 14, 6, BRASS)
    ring(c, 16, 19, 14, 6, lighten(BRASS, 0.5), 180, 330)
    c.ellipse(16, 19, 12, 4.8, H("#07101f"))
    for r in (5, 9):
        for deg in range(360):
            c.p(round(16 + r * math.cos(math.radians(deg))), round(19 + r * 0.4 * math.sin(math.radians(deg))), H("#1f4a78"))
    for x, y in ((9, 18), (21, 21), (24, 18), (12, 21), (18, 16)):
        c.p(x, y, H("#7fb0dd"))
    for x in (10, 16, 22):
        c.p(x, 26, H("#9fd8ff") if (x // 6 + t) % 3 == 0 else H("#2c4a66"))
    c.outline(INK)
    # What stands in the air over it: the Lantern, and worlds going round, each in its holder's colour
    glow(c, 16, 10, 7, H("#ffb04a"), 0.75)
    for y in range(12, 19):
        if (y + t) % 2:
            c.p(16, y, H("#9fd8ff", 110))
    worlds = ((6, 0, "#4f8fe6", 1), (9.5, 130, "#d9a520", 1), (9.5, 300, "#d23b3b", 0), (13, 70, "#35c0b0", 1), (13, 215, "#c9d2dc", 0))
    for r in (6, 9.5, 13):
        for deg in range(0, 360, 3):
            x, y = 16 + r * math.cos(math.radians(deg)), 10 + r * 0.38 * math.sin(math.radians(deg))
            if not c.solid(round(x), round(y)):
                c.p(round(x), round(y), H("#6fb8ff", 85))
    c.ellipse(16, 10, 2, 2, H("#ff9a2e")), c.ellipse(15.6, 9.6, 1, 1, H("#ffe9a0"))
    for r, a0, col, big in worlds:
        a = math.radians(a0 + t * 360 / 8 * (6 / r) * (1 if r != 9.5 else 1.5789))
        x, y = 16 + r * math.cos(a), 10 + r * 0.38 * math.sin(a)
        if math.sin(a) < -0.2 and abs(x - 16) < 3:
            continue
        c.p(x, y, lighten(H(col), 0.25)), c.p(x + 1, y, H(col))
        if big:
            c.p(x, y + 1, H(col)), c.p(x + 1, y + 1, darken(H(col), 0.35))
    return c


# ================= the sensor array =================
def sensor_array(kind, t=0):
    c = C()
    green = H("#7dffb0")
    box(c, 6, 20, 25, 29, 23, IRON)
    c.rect(8, 25, 16, 27, DEEP)
    if kind == "on":
        for x in range(9, 16):
            c.p(x, 26 + round(math.sin(x * 1.3 + t * 1.57)), green)
    for i, x in enumerate((19, 21, 23)):
        c.p(x, 26, {"on": (green if (t + i) % 4 else H("#ffe07a")), "off": H("#38423c"), "broken": H("#5a1a14") if i else H("#ff5a3c")}[kind])
    vcyl(c, 13, 21, 15.5, 1.6, STEEL)
    c.rect(12, 19, 19, 20, DARK), c.line(12, 19, 19, 19, STEEL)
    # A dish on a gimbal, looking up and to the left; it swings a little as it works
    sw = (0, 1, 1, 0)[t] if kind == "on" else 0
    if kind == "broken":
        c.stroke([(16, 14), (21, 17)], 0.8, STEEL)
        for y in range(9, 20):
            for x in range(16, 29):
                n = ((x - 23) / 5.2) ** 2 + ((y - 14.5) / 4.2) ** 2
                if n <= 1 and not (x > 24 and y < 13):
                    c.p(x, y, shade(STEEL, 0.4 - (x - 19) * 0.13))
        crack(c, [(18, 13), (22, 15), (21, 18)])
        c.stroke([(14, 13), (11, 9), (8, 10)], 0.4, H("#d07a2a"))
    else:
        cx, cy = 14 + sw, 9
        for y in range(1, 18):
            for x in range(4, 26):
                n = ((x - cx) / 7.5) ** 2 + ((y - cy) / 7) ** 2
                if n <= 1:
                    m = ((x - cx + 1.4) / 6.1) ** 2 + ((y - cy + 1) / 5.7) ** 2
                    c.p(x, y, shade(STEEL, 0.55 - m * 0.2 - (0.9 if m > 1 else 0)) if m > 1 else shade(H("#aab4c0"), -0.55 + ((x - cx) + (y - cy)) * 0.075 + 0.35))
        # Its ribs, and the horn in front of it on a tripod
        for a in (20, 140, 260):
            c.stroke([(cx - 1 + 5 * math.cos(math.radians(a)), cy - 1 + 5 * math.sin(math.radians(a))), (cx - 3, cy - 3)], 0.2, darken(STEEL, 0.4))
        c.ellipse(cx - 3, cy - 3, 1.3, 1.3, green if kind == "on" else H("#4a5a50"))
        if kind == "on":
            c.p(cx - 3, cy - 3, WHITE)
    c.outline(INK)
    if kind == "on" and t < 3:
        cx = 14 + sw - 3
        for deg in range(195, 256, 6):
            c.p(cx + (4 + t * 2) * math.cos(math.radians(deg)), 6 + (4 + t * 2) * math.sin(math.radians(deg)), green[:3] + (170 - t * 45,))
    if kind == "broken":
        if t < 2:
            spark(c, 8, 9, t == 0)
        scorch(c, 13, 23, 5, 3)
    return c


# ================= the cargo pad =================
def cargo_pad(t=-1):
    """Flat on the deck. t from 0 is the light going round it while something comes down"""
    c = C()
    live = t >= 0
    c.rect(1, 1, 30, 30, darken(STEEL, 0.4))
    c.line(1, 1, 30, 1, lighten(STEEL, 0.05)), c.line(1, 1, 1, 30, darken(STEEL, 0.1)), c.line(1, 30, 30, 30, darken(STEEL, 0.7)), c.line(30, 1, 30, 30, darken(STEEL, 0.65))
    hazard(c, 2, 2, 29, 29)
    c.rect(5, 5, 26, 26, H("#3a414d"))
    c.line(5, 5, 26, 5, darken(IRON, 0.65)), c.line(5, 5, 5, 26, darken(IRON, 0.6)), c.line(5, 26, 26, 26, lighten(IRON, 0.15)), c.line(26, 5, 26, 26, lighten(IRON, 0.1))
    for y in range(7, 26, 3):
        for x in range(7 + (y // 3 % 2), 26, 3):
            c.p(x, y, H("#4c5563"))
    # The ring things land in, and an arrow at each quarter
    lamp, dim = H("#ffcf5a"), H("#7a6636")
    for deg in range(0, 360, 4):
        k = (deg // 45 - t) % 8 if live else 9
        c.p(15.5 + 8 * math.cos(math.radians(deg)), 15.5 + 8 * math.sin(math.radians(deg)), (mix(WHITE, lamp, min(1, k * 0.5)) if k < 3 else mix(lamp, dim, 0.4)) if live else dim)
    on = lamp if live and (t // 2) % 2 == 0 else mix(lamp, dim, 0.5)
    for k in range(3):
        for w in range(-k, k + 2):
            for x, y in ((15 + w, 13 - 2 + k), (15 + w, 20 - k), (11 + k, 15 + w), (20 - k, 15 + w)):
                if (k == 2 and w in (-1, 0, 1, 2)) or (k == 1 and w in (0, 1)):
                    continue
                c.p(x, y, on)
    for x, y in ((3, 3), (28, 3), (3, 28), (28, 28)):
        c.ellipse(x, y, 1, 1, H("#7dff8a") if live else H("#2f6a3a"))
        c.p(x, y, WHITE if live else H("#59b06a"))
    if live:
        glow(c, 15.5, 15.5, 13, lamp, 0.3 + 0.12 * (t % 2))
    return c


# ================= shells =================
def shell(kind):
    """Lying on the deck, point to the upper right"""
    c = C()
    ax, ay, bx, by = 6, 25, 25, 6
    L = math.hypot(bx - ax, by - ay)
    ux, uy = (bx - ax) / L, (by - ay) / L

    def body(u0, u1, r, col, taper=False):
        for y in range(32):
            for x in range(32):
                u = (x - ax) * ux + (y - ay) * uy
                v = (x - ax) * -uy + (y - ay) * ux
                if u0 <= u <= u1:
                    rr = r * math.sqrt(max(0, 1 - ((u - u0) / (u1 - u0)) ** 2)) if taper else r
                    if abs(v) <= rr:
                        c.p(x, y, shade(col, 0.75 - abs(v / r + 0.35) * 1.25))

    if kind == "slug":
        body(0, 3, 4.8, BRASS), body(3, 16, 4.2, H("#6a7280")), body(16, 26, 4.2, H("#878f9c"), True), body(14, 16, 4.6, BRASS)
    elif kind == "breacher":
        body(0, 3, 4.8, BRASS), body(3, 15, 4.2, H("#8a2f22")), body(7, 9, 4.3, YELLOW), body(15, 23, 4.2, DARK, True), body(21, 27, 1.7, STEEL), body(13, 15, 4.6, BRASS)
    elif kind == "ion":
        body(0, 3, 4.8, BRASS), body(3, 6, 4.4, H("#dfe5ec")), body(6, 15, 3.6, H("#3f7bff")), body(15, 17, 4.4, H("#dfe5ec")), body(17, 26, 4.2, H("#cfd8e4"), True)
        for u in (7.5, 10, 12.5):
            c.p(ax + ux * u - 1, ay + uy * u - 1, WHITE), c.p(ax + ux * u, ay + uy * u + 1, H("#aee4ff"))
    else:
        body(0, 2, 2.2, DARK)
        for s in (-1, 1):
            for k in range(5):
                c.line(ax + ux * (2 + k) - uy * s * 2, ay + uy * (2 + k) + ux * s * 2, ax + ux * (1 + k * 0.7) - uy * s * (6.5 - k), ay + uy * (1 + k * 0.7) + ux * s * (6.5 - k), darken(RED, 0.1 + 0.2 * (s > 0)))
        body(1, 20, 3, H("#dfe3e8")), body(8, 9.5, 3.1, H("#3a4654")), body(12, 13.5, 3.1, YELLOW), body(20, 28, 3, RED, True)
    c.outline(INK)
    return c


SHELL_COLS = {"slug": (H("#878f9c"), H("#6a7280")), "breacher": (DARK, H("#8a2f22")), "ion": (H("#cfd8e4"), H("#3f7bff")), "missile": (RED, H("#dfe3e8"))}


def rack_slot(i):
    """Four across on each of two shelves, filled from the left of the upper one"""
    return 5 + (i % 4) * 6, 6 if i < 4 else 18


def shell_rack():
    c = C()
    c.rect(2, 2, 29, 29, darken(IRON, 0.55))
    for y in (3, 15):
        c.rect(4, y, 27, y + 10, DEEP)
    for x in (2, 28):
        c.rect(x, 1, x + 1, 30, IRON), c.line(x, 1, x, 30, lighten(IRON, 0.4))
    c.rect(2, 1, 29, 2, IRON), c.line(2, 1, 29, 1, lighten(IRON, 0.5))
    for y in (13, 25):
        c.rect(2, y, 29, y + 2, IRON), c.line(2, y, 29, y, lighten(IRON, 0.45)), c.line(2, y + 2, 29, y + 2, darken(IRON, 0.5))
        for x in range(6, 27, 6):
            c.rect(x, y + 1, x + 1, y + 1, H("#e8b52c"))
    c.rect(2, 28, 29, 30, darken(IRON, 0.25)), hazard(c, 4, 29, 27, 30)
    for i in range(8):
        x, y = rack_slot(i)
        c.rect(x, y + 5, x + 3, y + 6, darken(IRON, 0.3))
    c.outline(INK)
    return c


def rack_fill(kind, n):
    c = C()
    nose, body = SHELL_COLS[kind]
    for i in range(n):
        x, y = rack_slot(i)
        for dy in range(8):
            y1 = y - 1 + dy
            half = (1, 2, 4, 4, 4, 4, 4, 4)[dy]
            off = (4 - half) // 2 + (1 if dy == 0 else 0)
            for k in range(half):
                col = nose if dy < 3 else body
                if dy == 4 and kind in ("breacher", "missile"):
                    col = YELLOW
                if dy == 7:
                    col = BRASS if kind != "missile" else DARK
                c.p(x + off + k, y1, shade(col, (0.45, 0.8, 0.0, -0.6)[k + off if half == 4 else k + 1]))
    # The chain that holds each shelf in
    for row in range(2):
        if n > row * 4:
            y = 9 + row * 12
            for x in range(4, 28):
                c.p(x, y + (1 if x % 6 in (1, 2, 3) else 0), H("#c9ced6") if x % 2 else H("#6b7380"))
    return c


# ================= the field scanner =================
def field_scanner(kind, t=0):
    c = C()
    col = {"idle": H("#3f9f86"), "near": H("#ffcf4a"), "hot": H("#ff5a3c")}[kind]
    # A hand grip, a body with a screen, and a hoop at the front that does the listening
    for k in range(3):
        c.stroke([(10, 21), (7, 27)], 2.2 - k * 0.6, (DARK, IRON, lighten(IRON, 0.12))[k])
    c.poly([(8, 14), (18, 10), (22, 19), (12, 23)], H("#d8cfb4"))
    c.bevel(0.4, 0.35)
    c.poly([(10, 15), (16, 13), (18, 18), (12, 20)], DEEP)
    pts = {"idle": [(11, 17), (13, 17), (15, 16), (17, 16)], "near": [(11, 17), (13, 15 + t), (14, 18), (17, 15)], "hot": [(11, 18), (12, 14 + t), (14, 19 - t), (15, 14), (17, 17 - t)]}[kind]
    for p, q in zip(pts, pts[1:]):
        c.line(*p, *q, col)
    c.p(19, 18, RED), c.p(20, 17, H("#4f8fe6"))
    c.stroke([(19, 13), (22, 10)], 0.8, STEEL)
    ring(c, 25, 7, 3.6, 3.6, BRASS, w=2), ring(c, 25, 7, 3.6, 3.6, lighten(BRASS, 0.5), 170, 290)
    c.outline(INK)
    lit = kind == "hot" or (kind == "near" and t == 0)
    c.ellipse(25, 7, 2, 2, DEEP)
    c.ellipse(25, 7, 1, 1, col if kind != "idle" else H("#2f6a5c"))
    if lit:
        c.p(25, 7, WHITE)
        glow(c, 25, 7, 7 if kind == "hot" else 5, col, 0.55)
        if kind == "hot":
            for deg in range(-80, 11, 18):
                c.p(25 + (5 + t) * math.cos(math.radians(deg)), 7 + (5 + t) * math.sin(math.radians(deg)), col[:3] + (220,))
    return c


# ================= survey markers =================
def marker(side=None, t=0):
    """A steel post driven into a stone foot, with a socket. A side's flag flies from it: the claim flag's own cloth"""
    c = C()
    if side == "contested":
        c = marker(None)
        # Nobody's, and calling for whoever wants it
        amber = H("#ffb52e")
        for s in (-1, 1):
            for k in range(3):
                if k <= t:
                    for deg in range(-38, 39, 12):
                        c.p(10 + s * (4 + k * 3) * math.cos(math.radians(deg)), 11 + (4 + k * 3) * math.sin(math.radians(deg)), (RED if k == t else amber)[:3] + (255 - (t - k) * 80,))
        c.ellipse(10, 11, 1, 1, H("#ff3030") if t % 2 == 0 else H("#8a1818"))
        c.p(9, 10, WHITE if t % 2 == 0 else H("#ff8a7a"))
        return c
    if side:
        flag = flag_planted(side, t % 3).im
        # The cloth and the pole above the post: the earth it was heaped in stays behind
        c.im.alpha_composite(flag.crop((0, 0, 32, 20)), (0, 0))
    # The foot: a slab of whatever they poured, long since weathered
    c.ellipse(10, 29, 7, 2.2, H("#4a4c50")), c.ellipse(10, 28, 7, 2.2, H("#8a8c8e")), c.ellipse(9.5, 27.6, 5, 1.3, H("#a5a7a8"))
    c.p(5, 28, H("#5d6a4a")), c.p(6, 29, H("#5d6a4a")), c.p(14, 28, H("#5d6a4a"))
    vcyl(c, 14, 27, 9.5, 2.4, STEEL)
    c.rect(7, 13, 12, 15, IRON), c.line(7, 13, 12, 13, lighten(IRON, 0.55)), c.line(12, 14, 12, 15, darken(IRON, 0.4))
    c.rect(7, 24, 12, 26, IRON), c.line(7, 24, 12, 24, lighten(IRON, 0.4))
    if not side:
        c.rect(9, 12, 10, 13, DEEP)
        c.p(8, 12, STEEL), c.p(11, 12, darken(STEEL, 0.4))
    # Its plate, with a number nobody can read any more, and the lamp that says whose it is
    c.rect(8, 17, 11, 21, H("#d8c98a")), c.line(8, 18, 10, 18, H("#6a5a30")), c.line(8, 20, 11, 20, H("#6a5a30"))
    lamp = {None: "#e8ecf0", "nanotrasen": "#6fa8ff", "lizard": "#ffd24a", "syndicate": "#ff4a3a", "settlers": "#4ff0dc"}[side]
    c.p(9, 23, H(lamp)), c.p(10, 23, H(lamp) if t != 1 else darken(H(lamp), 0.5))
    c.outline(INK)
    return c


# ================= the hull: patches and hits =================
def hull_patch():
    """A plate welded over a hole in a hurry"""
    c = C()
    c.poly([(6, 7), (24, 5), (27, 23), (9, 27), (4, 18)], H("#7d8793"))
    c.bevel(0.45, 0.45)
    c.poly([(8, 9), (22, 7), (25, 21), (10, 25), (7, 17)], H("#8b95a1"))
    for (ax, ay), (bx, by) in zip([(6, 7), (24, 5), (27, 23), (9, 27), (4, 18)], [(24, 5), (27, 23), (9, 27), (4, 18), (6, 7)]):
        n = max(abs(bx - ax), abs(by - ay))
        for i in range(n + 1):
            x, y = round(ax + (bx - ax) * i / n), round(ay + (by - ay) * i / n)
            c.p(x, y, H("#c9a27a") if i % 3 == 0 else (H("#5a4636") if i % 3 == 1 else H("#8a6a4c")))
    for x, y in ((9, 11), (21, 9), (23, 20), (11, 23), (15, 10), (17, 21)):
        c.p(x, y, H("#d5dbe2")), c.p(x + 1, y + 1, H("#4a525d"))
    c.line(12, 13, 20, 18, H("#a9b3bf")), c.line(13, 12, 21, 17, H("#6d7682"))
    c.rect(10, 18, 14, 20, YELLOW), c.p(11, 19, INK), c.p(13, 19, INK)
    c.outline(H("#2a2622"))
    return c


def shield_ripple(t):
    """Where something stopped short of the ship: rings going out over the shell of light, in cells"""
    c = C()
    blue, pale = H("#4f8dff"), H("#d8f0ff")
    r = 3 + t * 2.8
    for y in range(32):
        for x in range(32):
            d = math.hypot(x - 15.5, y - 15.5)
            row = y // 4
            cell = (y % 4 == 0 and (x + (2 if row % 2 else 0)) % 5 < 3) or (x + (2 if row % 2 else 0)) % 5 == (3 if y % 4 < 2 else 4)
            e = 1 - abs(d - r) / 3.2
            wake = max(0, 1 - d / (r + 1)) * 0.55 if d < r else 0
            a = max(e, wake if cell else wake * 0.35) * (1 - t / 6.5)
            if a > 0.06 and d < 15.6:
                c.p(x, y, mix(blue, pale, max(0, e) * 0.9 if e > 0 else 0)[:3] + (int(255 * min(1, a)),))
    if t < 2:
        c.ellipse(15.5, 15.5, 2.4 - t, 2.4 - t, WHITE)
    return c


def hull_spark(t):
    c = C()
    rnd = random.Random(77)
    if t < 2:
        glow(c, 16, 16, 11 - t * 3, H("#ff9a2e"), 0.95)
        c.ellipse(16, 16, 3.6 - t * 1.6, 3.6 - t * 1.6, WHITE)
    for i in range(16):
        a, v = rnd.uniform(0, 2 * math.pi), rnd.uniform(1.6, 3.4)
        life = rnd.randint(3, 6)
        if t >= life:
            continue
        for q in range(3):
            d = v * (t + 1) - q * 1.1
            if d < 1:
                continue
            x, y = 16 + d * math.cos(a), 16 + d * math.sin(a) + 0.22 * t * t
            c.p(x, y, (H("#fff3c0"), H("#ffb52e"), H("#c8451c"))[min(2, q + (t > 3))][:3] + (255 - q * 60,))
    return c


# ================= the supply drop =================
def supply_drop(opened=False):
    """A squat pod, scorched underneath, that has come a long way down"""
    c = C()
    cream, band = H("#d8d2c0"), H("#c8702c")
    for s in (-1, 1):
        c.stroke([(16 + s * 9, 21), (16 + s * 12, 28)], 0.9, IRON), c.rect(16 + s * 12 - 1, 28, 16 + s * 12 + 1, 29, DARK)
    for y in range(6, 28):
        r = 10.4 if 11 <= y <= 24 else (5 + (y - 6) * 1.15 if y < 11 else 10.4 - (y - 24) * 1.1)
        for x in range(math.ceil(15.5 - r), math.floor(15.5 + r) + 1):
            col = cream if y not in (11, 12, 23) else band
            if y > 24:
                col = H("#4a3f38")
            c.p(x, y, shade(col, 0.75 - abs((x - 15.5) / r + 0.35) * 1.3))
    # A folded drogue on its crown
    c.ellipse(15.5, 5.5, 3.5, 1.8, RED), c.line(13, 4, 17, 4, lighten(RED, 0.4)), c.rect(14, 7, 17, 7, DARK)
    if opened:
        c.rect(9, 13, 22, 24, INK)
        c.rect(10, 14, 21, 23, H("#241c16"))
        c.rect(10, 18, 15, 23, H("#a8743c")), c.line(10, 18, 15, 18, H("#d9a878")), c.line(12, 18, 12, 23, H("#6a4520"))
        c.rect(16, 16, 21, 23, H("#8b95a3")), c.line(16, 16, 21, 16, H("#d0d8e0")), c.rect(17, 19, 20, 20, H("#35c0b0"))
        # Its door is the ramp
        c.poly([(8, 25), (23, 25), (25, 30), (6, 30)], lighten(cream, 0.05)), c.line(8, 25, 23, 25, darken(cream, 0.45)), c.line(6, 30, 25, 30, darken(cream, 0.4))
        for y in (27, 28):
            c.line(9, y, 22, y, darken(cream, 0.25 if y == 27 else 0.05))
    else:
        c.line(10, 14, 21, 14, darken(cream, 0.4)), c.line(10, 14, 10, 22, darken(cream, 0.4)), c.line(21, 14, 21, 22, darken(cream, 0.5)), c.line(10, 22, 21, 22, darken(cream, 0.45))
        c.rect(14, 16, 17, 20, band), c.line(14, 16, 17, 16, lighten(band, 0.4)), c.p(15, 18, WHITE), c.p(16, 18, WHITE)
        c.p(12, 18, H("#5cff7a")), c.p(19, 18, DARK), c.p(19, 19, DARK)
    c.outline(INK)
    s = C()
    for y in range(26, 32):
        for x in range(32):
            if ((x - 15.5) / 14) ** 2 + ((y - 28.5) / 2.6) ** 2 <= 0.97:
                s.p(x, y, (0, 0, 0, 90))
    s.im.alpha_composite(c.im)
    c.im = s.im
    return c


def part_states():
    out = [(k, 4, screens4(k, n), d, 0) for k, n, d in (("sensors", 6, 3), ("tactical", 4, 4), ("tactical_alert", 4, 2), ("engineering", 4, 4), ("requisitions", 4, 5), ("contracts", 4, 5))]
    out += [
        ("reach_table", 1, [reach_table(t) for t in range(8)], 4, 0),
        ("sensor_array", 1, [sensor_array("on", t) for t in range(4)], 4, 0),
        ("sensor_array_off", 1, [sensor_array("off")], None, 0),
        ("sensor_array_broken", 1, [sensor_array("broken", t) for t in range(5)], 3, 0),
        ("cargo_pad", 1, [cargo_pad()], None, 0),
        ("cargo_pad_active", 1, [cargo_pad(t) for t in range(8)], 1.5, 0),
    ]
    out += [("shell_" + k, 1, [shell(k)], None, 0) for k in SHELL_COLS]
    out += [("shell_rack", 1, [shell_rack()], None, 0)]
    out += [("rack_%s_%d" % (k, n), 1, [rack_fill(k, n)], None, 0) for k in SHELL_COLS for n in range(1, 9)]
    out += [
        ("field_scanner", 1, [field_scanner("idle")], None, 0),
        ("field_scanner_near", 1, [field_scanner("near", t) for t in range(2)], 4, 0),
        ("field_scanner_hot", 1, [field_scanner("hot", t) for t in range(2)], 1.5, 0),
        ("marker", 1, [marker()], None, 0),
    ]
    out += [("marker_" + s, 1, [marker(s, t) for t in range(3)], 3, 0) for s in ("nanotrasen", "lizard", "syndicate", "settlers")]
    out += [
        ("marker_contested", 1, [marker("contested", t) for t in range(4)], 2.5, 0),
        ("hull_patch", 1, [hull_patch()], None, 0),
        ("shield_ripple", 1, [shield_ripple(t) for t in range(6)], 1, 0),
        ("hull_spark", 1, [hull_spark(t) for t in range(6)], 1, 0),
        ("supply_drop", 1, [supply_drop()], None, 0),
        ("supply_drop_open", 1, [supply_drop(True)], None, 0),
    ]
    return out


def main():
    made = [write("ship_big", 64, big_states()), write("ship_parts", 32, part_states())]
    index_path = os.path.join(ICONS, "_index.json")
    index = json.load(open(index_path))
    merged = sorted(set(index) | set(made))
    if merged != index:
        json.dump(merged, open(index_path, "w"), indent=0)
        print("added to the icon index")


if __name__ == "__main__":
    main()
