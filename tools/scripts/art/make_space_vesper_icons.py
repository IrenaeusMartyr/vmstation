#!/usr/bin/env python3
"""Draws the sprites of Vesper IX (docs/2026-12-20-space.md) into client/public/assets/icons/vm/space/vesper.png.

Everything here is drawn by this script, pixel by pixel. All of it is 32 by 32; what stands taller than a tile is two
sprites, the lower one and a `_top` that the game draws on the tile above (planet_vesper_parts.ts).

  the works   the trunk pipeline in every way it can run (pipe_ns, pipe_ew, the bends, tees, the cross and the four
              ends that go into the ground), a wellhead that nods and one that has seized, a pylon with a lamp that
              blinks, a floodlight mast lit and dead, a drill derrick, the pad's wind sock, a storage tank four tiles
              big whole and burst, a valve wheel, an outfall, a spoil heap, drill cores, a cable drum, drums
  the dust    crystal sprouts and crystal rime, a great crystal and a cluster
  the Halls   a crystal lamp, a column, a stele, a basin of liquid plasma, a glass bench, a bone urn, a wall relief

Run it from anywhere: python3 tools/scripts/art/make_space_vesper_icons.py
"""
import json
import math
import os
import random

from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..")
OUT = os.path.join(ROOT, "client", "public", "assets", "icons", "vm", "space")
S = 32


def H(s, a=255):
    s = s.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), a)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(4))


def new(w=S, h=S):
    return Image.new("RGBA", (w, h), (0, 0, 0, 0))


def px(im, x, y, c):
    if 0 <= x < im.width and 0 <= y < im.height:
        if len(c) == 4 and c[3] < 255:
            o = im.getpixel((x, y))
            a = c[3] / 255
            oa = o[3] / 255
            na = a + oa * (1 - a)
            if na <= 0:
                return
            im.putpixel((x, y), tuple(int(round((c[i] * a + o[i] * oa * (1 - a)) / na)) for i in range(3)) + (int(round(na * 255)),))
        else:
            im.putpixel((x, y), c)


def rect(im, x0, y0, x1, y1, c):
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            px(im, x, y, c)


def line(im, x0, y0, x1, y1, c):
    n = max(abs(x1 - x0), abs(y1 - y0), 1)
    for i in range(n + 1):
        px(im, int(round(x0 + (x1 - x0) * i / n)), int(round(y0 + (y1 - y0) * i / n)), c)


def outline(im, c=(24, 16, 32, 255)):
    """A dark edge round everything drawn so far, as the game's own sprites have"""
    src = im.copy()
    for y in range(im.height):
        for x in range(im.width):
            if src.getpixel((x, y))[3] > 0:
                continue
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                X, Y = x + dx, y + dy
                if 0 <= X < im.width and 0 <= Y < im.height and src.getpixel((X, Y))[3] > 200:
                    im.putpixel((x, y), c)
                    break
    return im


def shadow(im, y, x0, x1, a=70):
    for x in range(x0, x1 + 1):
        px(im, x, y, (10, 0, 20, a))
        px(im, x, y + 1, (10, 0, 20, a // 2))


# ---- palettes ----
STEEL = [H("#3b4150"), H("#596173"), H("#7d8797"), H("#a7b0bf"), H("#d3d9e2")]
RUST = [H("#4a2a1e"), H("#7a4630"), H("#a2603c")]
VIOLET = [H("#3a1560"), H("#6a2bb0"), H("#9a4fe0"), H("#c58bff"), H("#ecd6ff")]
PINK = [H("#8a1e7a"), H("#d83ab8"), H("#ff7ae6"), H("#ffc4f4")]
BRONZE = [H("#3e2a12"), H("#6e4a1c"), H("#a3742c"), H("#d2a24a"), H("#f1d78a")]
YELLOW = [H("#8a6a10"), H("#d8a818"), H("#ffd84a")]
ORANGE = [H("#8a3a10"), H("#d8641c"), H("#ff9a4a")]
DARKGLASS = [H("#150a26"), H("#24123e"), H("#38205c"), H("#57358a")]
WOOD = [H("#4a3220"), H("#70502e"), H("#96703e")]


def shade(pal, t):
    """A colour along a palette, t from 0 (dark) to 1 (light)"""
    t = max(0.0, min(1.0, t)) * (len(pal) - 1)
    i = min(int(t), len(pal) - 2)
    return mix(pal[i], pal[i + 1], t - i)


def tube_profile(i, n):
    """How light row i of n is on a tube lit from above: 0 to 1"""
    u = i / (n - 1)
    return max(0.0, 1 - abs(u - 0.28) * 1.9) ** 0.8


# ================= the pipeline =================
PW = 10  # how thick the trunk line is
P0 = (S - PW) // 2


def pipe_arm(im, side, rnd):
    """Half a tile of pipe from the middle out to one side"""
    for i in range(PW):
        t = tube_profile(i, PW)
        c = shade(STEEL, 0.15 + t * 0.8)
        for j in range(16):
            if side == "w":
                x, y = j, P0 + i
            elif side == "e":
                x, y = 31 - j, P0 + i
            elif side == "n":
                x, y = P0 + i, j
            else:
                x, y = P0 + i, 31 - j
            cc = c
            # a flange where it meets the next tile, and a weld seam
            if j in (0, 1):
                cc = shade(STEEL, 0.05 + t * 0.55)
            elif j == 2:
                cc = shade(STEEL, 0.3 + t * 0.7)
            elif j == 9:
                cc = mix(c, STEEL[0], 0.25)
            px(im, x, y, cc)
    # the flange stands a pixel proud
    for j in (0, 1):
        for i in (-1, PW):
            c = STEEL[1] if i < 0 else STEEL[0]
            if side == "w":
                px(im, j, P0 + i, c)
            elif side == "e":
                px(im, 31 - j, P0 + i, c)
            elif side == "n":
                px(im, P0 + i, j, c)
            else:
                px(im, P0 + i, 31 - j, c)
    # stains
    for _ in range(5):
        j = rnd.randint(3, 15)
        i = rnd.randint(1, PW - 1)
        c = rnd.choice([RUST[1], RUST[2], VIOLET[1], VIOLET[2]])
        c = c[:3] + (120,)
        if side == "w":
            px(im, j, P0 + i, c)
        elif side == "e":
            px(im, 31 - j, P0 + i, c)
        elif side == "n":
            px(im, P0 + i, j, c)
        else:
            px(im, P0 + i, 31 - j, c)


def pipe(sides):
    rnd = random.Random("pipe" + sides)
    im = new()
    # the sleeper it lies on
    if sides in ("ew", "ns"):
        if sides == "ew":
            rect(im, 13, P0 + PW - 1, 18, P0 + PW + 3, STEEL[0])
            rect(im, 14, P0 + PW, 17, P0 + PW + 2, STEEL[1])
        else:
            rect(im, P0 - 3, 13, P0 + PW + 2, 18, STEEL[0])
            rect(im, P0 - 2, 14, P0 + PW + 1, 17, STEEL[1])
    for s in sides:
        pipe_arm(im, s, rnd)
    if len(sides) == 1:
        # an end: an elbow down into a collar in the ground
        rect(im, P0 - 2, P0 - 2, P0 + PW + 1, P0 + PW + 1, STEEL[0])
        rect(im, P0 - 1, P0 - 1, P0 + PW, P0 + PW, STEEL[2])
        rect(im, P0 + 1, P0 + 1, P0 + PW - 2, P0 + PW - 2, STEEL[1])
        rect(im, P0 + 2, P0 + 2, P0 + PW - 3, P0 + PW - 3, H("#1a1026"))
        for bx, by in ((P0 - 1, P0 - 1), (P0 + PW, P0 - 1), (P0 - 1, P0 + PW), (P0 + PW, P0 + PW)):
            px(im, bx, by, STEEL[4])
    elif sides not in ("ew", "ns"):
        # a joint: a cast block with bolts, and on tees and crosses a wheel
        rect(im, P0 - 1, P0 - 1, P0 + PW, P0 + PW, STEEL[1])
        rect(im, P0, P0, P0 + PW - 1, P0 + PW - 1, STEEL[2])
        rect(im, P0, P0, P0 + PW - 1, P0 + 1, STEEL[3])
        rect(im, P0, P0 + PW - 2, P0 + PW - 1, P0 + PW - 1, STEEL[1])
        for bx, by in ((P0, P0), (P0 + PW - 1, P0), (P0, P0 + PW - 1), (P0 + PW - 1, P0 + PW - 1)):
            px(im, bx, by, STEEL[4])
        if len(sides) >= 3:
            cx = cy = 15
            for a in range(0, 360, 15):
                px(im, int(round(cx + 0.5 + 3.4 * math.cos(math.radians(a)))), int(round(cy + 0.5 + 3.4 * math.sin(math.radians(a)))), H("#b32a2a"))
            line(im, 13, 15, 18, 15, H("#7a1818"))
            line(im, 15, 13, 15, 18, H("#7a1818"))
            px(im, 15, 15, H("#e0e0e0"))
            px(im, 16, 15, H("#e0e0e0"))
    outline(im)
    return im


# ================= tall things: drawn 32 by 64, cut in two =================
def cut(im):
    return im.crop((0, 32, 32, 64)), im.crop((0, 0, 32, 32))


def lattice(im, xl0, xr0, y0, xl1, xr1, y1, pal, step=7):
    """A tapering lattice mast from the bottom (y0) to the top (y1)"""
    n = y0 - y1
    for i in range(n + 1):
        t = i / n
        y = y0 - i
        xl = int(round(xl0 + (xl1 - xl0) * t))
        xr = int(round(xr0 + (xr1 - xr0) * t))
        px(im, xl, y, pal[3])
        px(im, xl + 1, y, pal[1])
        px(im, xr, y, pal[1])
        px(im, xr - 1, y, pal[2])
    y = y0
    flip = False
    while y - step > y1:
        t0 = (y0 - y) / n
        t1 = (y0 - (y - step)) / n
        a = (xl0 + (xl1 - xl0) * t0, xr0 + (xr1 - xr0) * t0)
        b = (xl0 + (xl1 - xl0) * t1, xr0 + (xr1 - xr0) * t1)
        line(im, int(a[0]) + 1, y, int(b[1]) - 1, y - step, pal[1] if flip else pal[2])
        line(im, int(a[1]) - 1, y, int(b[0]) + 1, y - step, pal[2] if flip else pal[1])
        line(im, int(b[0]) + 1, y - step, int(b[1]) - 1, y - step, pal[2])
        y -= step
        flip = not flip


def pylon(frame):
    im = new(32, 64)
    shadow(im, 60, 6, 26)
    rect(im, 8, 58, 12, 60, STEEL[1])
    rect(im, 19, 58, 23, 60, STEEL[1])
    lattice(im, 9, 22, 58, 14, 17, 10, STEEL, 8)
    # cross arms with insulators
    for y, w in ((20, 11), (30, 13)):
        rect(im, 16 - w, y, 15 + w, y, STEEL[3])
        rect(im, 16 - w, y + 1, 15 + w, y + 1, STEEL[1])
        for x in (16 - w, 15 + w, 16 - w + 4, 15 + w - 4):
            rect(im, x, y + 2, x, y + 5, H("#d9e6ee"))
            px(im, x, y + 3, H("#8fa8b8"))
            px(im, x, y + 5, H("#8fa8b8"))
    # the lamp
    rect(im, 14, 6, 17, 9, STEEL[1])
    lit = frame == 0
    rect(im, 14, 3, 17, 6, H("#ff4a3a") if lit else H("#6a1a16"))
    px(im, 15, 4, H("#ffd0c8") if lit else H("#8a2a22"))
    outline(im)
    if lit:
        for dx, dy, a in ((-1, 0, 110), (2, 0, 110), (0, -1, 110), (1, -1, 110), (-2, 0, 50), (3, 0, 50), (0, -2, 50), (1, -2, 50)):
            px(im, 15 + dx, 4 + dy if dy else 4, (255, 90, 70, a)) if False else None
        for x, y, a in ((12, 4, 90), (19, 4, 90), (12, 5, 90), (19, 5, 90), (15, 1, 90), (16, 1, 90), (11, 4, 40), (20, 4, 40)):
            px(im, x, y, (255, 90, 70, a))
    return im


def floodlight(lit):
    im = new(32, 64)
    shadow(im, 60, 9, 23)
    rect(im, 11, 55, 20, 60, STEEL[1])
    rect(im, 12, 56, 19, 59, STEEL[2])
    rect(im, 12, 56, 19, 56, STEEL[3])
    px(im, 14, 58, H("#40ff70") if lit else H("#303a34"))
    for y in range(14, 56):
        px(im, 15, y, STEEL[3])
        px(im, 16, y, STEEL[1])
    for y in (30, 44):
        rect(im, 14, y, 17, y + 1, STEEL[2])
    # the lamp bank, tipped forward
    rect(im, 7, 5, 24, 15, STEEL[0])
    rect(im, 8, 6, 23, 14, STEEL[1])
    for i, x in enumerate((9, 16)):
        for j, y in enumerate((7, 11)):
            if lit:
                rect(im, x, y, x + 6, y + 2, H("#fff6c8"))
                rect(im, x + 1, y, x + 5, y, H("#ffffff"))
                px(im, x, y + 2, H("#ffd878"))
                px(im, x + 6, y + 2, H("#ffd878"))
            else:
                rect(im, x, y, x + 6, y + 2, H("#c9ccd6") if (i + j) % 2 else H("#5a6070"))
                px(im, x + 2, y + 1, H("#2a2e3a"))
                px(im, x + 4, y + 2, H("#2a2e3a"))
    outline(im)
    if lit:
        for y in range(16, 30):
            w = (y - 16) // 2 + 6
            for x in range(16 - w, 16 + w):
                px(im, x, y, (255, 240, 180, max(0, 46 - (y - 16) * 3)))
    return im


def derrick():
    im = new(32, 64)
    shadow(im, 61, 3, 29)
    rect(im, 3, 56, 28, 60, STEEL[0])
    rect(im, 4, 56, 27, 57, STEEL[2])
    for x in range(5, 27, 4):
        px(im, x, 59, YELLOW[1])
        px(im, x + 1, 59, H("#202020"))
    lattice(im, 5, 26, 56, 13, 18, 6, STEEL, 7)
    # crown block and the string down the middle
    rect(im, 12, 3, 19, 6, STEEL[1])
    rect(im, 13, 3, 18, 3, STEEL[3])
    for y in range(7, 56):
        px(im, 15, y, RUST[2] if y % 9 else STEEL[4])
        px(im, 16, y, RUST[0])
    rect(im, 13, 50, 18, 55, STEEL[2])
    rect(im, 13, 50, 18, 50, STEEL[4])
    outline(im)
    return im


def windsock(frame):
    im = new(32, 64)
    shadow(im, 61, 12, 20)
    rect(im, 13, 58, 18, 60, STEEL[1])
    for y in range(8, 58):
        px(im, 15, y, STEEL[3])
        px(im, 16, y, STEEL[1])
    # the sleeve, in bands, eaten ragged
    rnd = random.Random("sock")
    for i in range(14):
        x = 17 + i
        droop = int(round(math.sin((i + frame * 2.1) * 0.7) * 1.5 + i * 0.25))
        hgt = max(1, 6 - i // 3)
        for j in range(hgt):
            if rnd.random() < 0.12 + i * 0.02:
                continue
            c = ORANGE[1] if (i // 3) % 2 == 0 else H("#e8e0d8")
            if j == 0:
                c = mix(c, H("#ffffff"), 0.3)
            px(im, x, 9 + droop + j, c)
    rect(im, 14, 7, 17, 8, STEEL[2])
    outline(im)
    return im


def wellhead(frame, dead=False):
    """A pump jack: a skid, a post, and a beam that nods"""
    im = new(32, 64)
    shadow(im, 61, 2, 29)
    rect(im, 2, 57, 29, 60, STEEL[0])
    rect(im, 3, 57, 28, 58, STEEL[2])
    # the bore, with its collar
    rect(im, 4, 50, 9, 57, STEEL[1])
    rect(im, 5, 50, 8, 50, STEEL[3])
    rect(im, 5, 53, 8, 53, VIOLET[2] if not dead else VIOLET[0])
    # the motor housing and crank at the back
    rect(im, 20, 47, 28, 57, YELLOW[0] if not dead else RUST[0])
    rect(im, 21, 48, 27, 56, YELLOW[1] if not dead else RUST[1])
    rect(im, 21, 48, 27, 49, YELLOW[2] if not dead else RUST[2])
    for x in range(22, 27, 2):
        px(im, x, 53, H("#303030"))
        px(im, x, 55, H("#303030"))
    # the samson post
    line(im, 12, 57, 15, 34, STEEL[3])
    line(im, 13, 57, 16, 34, STEEL[2])
    line(im, 19, 57, 16, 34, STEEL[1])
    line(im, 18, 57, 15, 34, STEEL[2])
    line(im, 13, 48, 18, 48, STEEL[2])
    # the walking beam
    ang = (-0.28, 0.0, 0.28)[frame] if not dead else 0.42
    px0, py0 = 15.3, 33.0
    for t in range(-13, 13):
        x = px0 + t * math.cos(ang)
        y = py0 + t * math.sin(ang)
        for k in range(3):
            c = (YELLOW[2], YELLOW[1], YELLOW[0])[k] if not dead else (RUST[2], RUST[1], RUST[0])[k]
            px(im, int(round(x)), int(round(y)) + k, c)
    # the horse head, over the bore
    hx = px0 - 13 * math.cos(ang)
    hy = py0 - 13 * math.sin(ang)
    for k in range(-3, 6):
        w = 2 if k < 4 else 1
        for j in range(w + 1):
            px(im, int(round(hx)) - j, int(round(hy)) + k, YELLOW[1] if not dead else RUST[1])
    # the rod down to the collar
    line(im, int(round(hx)) - 1, int(round(hy)) + 6, 6, 50, STEEL[4])
    # the pitman arm back to the crank
    bx = px0 + 11 * math.cos(ang)
    by = py0 + 11 * math.sin(ang)
    line(im, int(round(bx)), int(round(by)) + 2, 24, 47, STEEL[1])
    rect(im, 15, 32, 16, 34, STEEL[4])
    if dead:
        # crystal has grown up the bore
        for (x, y, hgt) in ((5, 50, 9), (8, 52, 6), (3, 55, 5), (11, 56, 4)):
            for k in range(hgt):
                px(im, x, y - k + 6, VIOLET[2 if k % 2 else 3])
                px(im, x + 1, y - k + 6, VIOLET[1])
            px(im, x, y - hgt + 6, VIOLET[4])
    outline(im)
    return im


# ================= the storage tank: 64 by 64, cut in four =================
def tank(burst=False):
    im = new(64, 64)
    rnd = random.Random("tank" + str(burst))
    for x in range(8, 56):
        px(im, x, 60, (10, 0, 20, 80))
        px(im, x, 61, (10, 0, 20, 40))
    cx, rx, ry = 31.5, 26.0, 9.0
    top, bot = 14, 50
    # the wall
    for y in range(top, bot + 9):
        for x in range(64):
            u = (x - cx) / rx
            if abs(u) > 1:
                continue
            edge = math.sqrt(1 - u * u) * ry
            if y > bot + edge:
                continue
            lightv = max(0.0, 1 - abs(u + 0.35) * 1.15)
            c = shade(STEEL, 0.12 + lightv * 0.75)
            # the band the stencil is on, and the weld rings
            yy = y - math.sqrt(max(0.0, 1 - u * u)) * ry
            if 16 <= yy <= 21:
                c = mix(c, VIOLET[2], 0.75)
            elif int(yy) in (8, 9, 30):
                c = mix(c, STEEL[0], 0.35)
            px(im, x, y, c)
    # the roof
    for y in range(int(top - ry) - 1, int(top + ry) + 2):
        for x in range(64):
            u = (x - cx) / rx
            v = (y - top) / ry
            d = u * u + v * v
            if d > 1:
                continue
            c = shade(STEEL, 0.55 + (-u * 0.25 - v * 0.3))
            if d > 0.86:
                c = STEEL[3]
            elif 0.4 < d < 0.47:
                c = mix(c, STEEL[1], 0.5)
            px(im, x, y, c)
    # hatch, vent and the rail
    rect(im, 28, 10, 35, 15, STEEL[1])
    rect(im, 29, 11, 34, 14, STEEL[3])
    px(im, 31, 12, H("#b32a2a"))
    px(im, 32, 12, H("#b32a2a"))
    rect(im, 42, 12, 44, 16, STEEL[1])
    rect(im, 42, 11, 44, 11, STEEL[4])
    # the ladder
    for y in range(18, 58):
        px(im, 46, y, STEEL[4])
        px(im, 50, y, STEEL[3])
        if y % 3 == 0:
            rect(im, 47, y, 49, y, STEEL[2])
    # the stencil: three bars and a block, as lettering reads from this far
    for x0, w in ((12, 4), (18, 2), (22, 5), (29, 3), (34, 6)):
        rect(im, x0, 39, x0 + w - 1, 41, H("#f3eefc"))
    # stains running down from the seams
    for _ in range(26):
        x = rnd.randint(8, 54)
        y0 = rnd.randint(22, 44)
        c = rnd.choice([VIOLET[1], VIOLET[2], RUST[1], RUST[2]])
        for k in range(rnd.randint(3, 10)):
            px(im, x, y0 + k, c[:3] + (max(30, 150 - k * 14),))
    if burst:
        # the split, and what came out of it
        pts = [(20, 24), (18, 30), (21, 36), (17, 42), (20, 48), (18, 56)]
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            for w in range(-2, 3):
                line(im, ax + w, ay, bx + w, by, H("#120818") if abs(w) < 2 else STEEL[0])
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            line(im, ax, ay, bx, by, PINK[1])
        for _ in range(60):
            x = rnd.randint(6, 34)
            y = rnd.randint(52, 61)
            px(im, x, y, rnd.choice([PINK[1], PINK[2], VIOLET[2]]))
        for (x, y, hgt) in ((10, 58, 8), (15, 60, 6), (26, 59, 9), (31, 61, 5)):
            for k in range(hgt):
                px(im, x, y - k, VIOLET[3 if k % 2 else 2])
                px(im, x + 1, y - k, VIOLET[1])
            px(im, x, y - hgt, VIOLET[4])
    outline(im)
    return {"nw": im.crop((0, 0, 32, 32)), "ne": im.crop((32, 0, 64, 32)), "sw": im.crop((0, 32, 32, 64)), "se": im.crop((32, 32, 64, 64))}


# ================= small things of the works =================
def valve():
    im = new()
    shadow(im, 28, 8, 23)
    rect(im, 11, 16, 20, 27, STEEL[1])
    rect(im, 12, 16, 19, 26, STEEL[2])
    rect(im, 12, 16, 13, 26, STEEL[3])
    rect(im, 9, 22, 22, 24, STEEL[0])
    for a in range(0, 360, 10):
        x = 15.5 + 7 * math.cos(math.radians(a))
        y = 10 + 3.2 * math.sin(math.radians(a))
        px(im, int(round(x)), int(round(y)), H("#c23030"))
        px(im, int(round(x)), int(round(y)) + 1, H("#7a1818"))
    line(im, 9, 10, 22, 10, H("#a02626"))
    line(im, 15, 7, 15, 13, H("#a02626"))
    rect(im, 15, 10, 16, 16, STEEL[4])
    outline(im)
    return im


def outfall():
    im = new()
    for y in range(8, 20):
        t = tube_profile(y - 8, 12)
        for x in range(0, 14):
            px(im, x, y, shade(STEEL, 0.15 + t * 0.8))
    rect(im, 12, 7, 15, 20, STEEL[1])
    rect(im, 13, 9, 15, 18, H("#160a22"))
    rnd = random.Random("outfall")
    # what ran out, set hard
    for y in range(14, 30):
        w = (y - 14) // 2 + 2
        for x in range(15 - w // 3, 15 + w):
            if rnd.random() < 0.8:
                px(im, x, y, rnd.choice([PINK[0], PINK[1], VIOLET[1], VIOLET[2]]))
    for (x, y, hgt) in ((20, 26, 5), (24, 29, 4)):
        for k in range(hgt):
            px(im, x, y - k, VIOLET[3])
        px(im, x, y - hgt, VIOLET[4])
    outline(im)
    return im


def spoil_heap():
    im = new()
    rnd = random.Random("spoil")
    shadow(im, 28, 3, 28)
    for x in range(2, 30):
        hgt = int(18 * math.exp(-((x - 15) / 8.5) ** 2) + rnd.random() * 2)
        for k in range(hgt):
            y = 28 - k
            t = k / max(1, hgt)
            c = shade([H("#3c3050"), H("#5e4c78"), H("#8a76a6"), H("#b3a2cc")], 0.2 + t * 0.5 + (0.25 if x < 14 else 0) + rnd.random() * 0.15)
            if rnd.random() < 0.04:
                c = VIOLET[3]
            px(im, x, y, c)
    outline(im)
    return im


def cores():
    im = new()
    shadow(im, 27, 4, 27)
    rect(im, 4, 12, 27, 26, WOOD[0])
    rect(im, 5, 13, 26, 25, WOOD[1])
    for i, y in enumerate((14, 17, 20, 23)):
        for x in range(6, 26):
            seg = (x - 6) // 4
            c = [H("#8d8598"), H("#6f667c"), H("#a39ab0"), H("#7c5aa8"), H("#b07be8")][min(4, (seg + i) % 3 + (2 if i == 3 and seg > 2 else 0))]
            px(im, x, y, c)
            px(im, x, y + 1, mix(c, H("#000000"), 0.3))
        px(im, 6 + i * 5, y, H("#fff2a0"))
    outline(im)
    return im


def cable_drum():
    im = new()
    shadow(im, 28, 5, 26)
    for y in range(6, 28):
        for x in range(4, 28):
            d = ((x - 15.5) / 11.5) ** 2 + ((y - 16.5) / 11) ** 2
            if d <= 1:
                c = shade(WOOD, 0.75 - d * 0.5 + (0.12 if (x + y) % 5 == 0 else 0))
                if 0.2 < d < 0.3:
                    c = WOOD[0]
                if d < 0.06:
                    c = STEEL[1]
                px(im, x, y, c)
    for y in range(20, 27):
        px(im, 26, y, H("#202428"))
        px(im, 27, y + 1, H("#202428"))
    line(im, 27, 27, 31, 29, H("#202428"))
    outline(im)
    return im


def barrel(im, x0, y0, pal, band):
    for y in range(13):
        for x in range(9):
            t = max(0.0, 1 - abs((x / 8) - 0.3) * 1.6)
            c = shade(pal, 0.15 + t * 0.8)
            if y in (0, 4, 8, 12):
                c = mix(c, H("#000000"), 0.3)
            if y in (5, 6, 7) and band:
                c = mix(c, band, 0.8)
            px(im, x0 + x, y0 + y, c)
    rect(im, x0 + 1, y0 - 1, x0 + 7, y0 - 1, pal[-1])


def barrels(n):
    im = new()
    shadow(im, 28, 3, 28)
    blue = [H("#1e2c4a"), H("#2f4a78"), H("#4a6ea8"), H("#7d9fd0")]
    rusty = [RUST[0], RUST[1], RUST[2], H("#c88a5a")]
    if n == 1:
        barrel(im, 11, 14, blue, YELLOW[1])
    else:
        barrel(im, 3, 15, blue, YELLOW[1])
        barrel(im, 19, 15, rusty, None)
        barrel(im, 11, 16, blue, None)
        barrel(im, 7, 3, rusty, YELLOW[1])
        barrel(im, 16, 4, blue, None)
    outline(im)
    return im


# ================= crystal =================
def spar(im, x, base, hgt, w, lean=0.0, pal=VIOLET, glow=0.0):
    """One spar: a faceted prism with a point, lit from the left"""
    for k in range(hgt):
        y = base - k
        t = k / hgt
        cx = x + lean * k
        ww = w if k < hgt - w else max(0.5, (hgt - k) * 0.9)
        for i in range(int(-ww), int(ww) + 1):
            u = (i + ww) / (2 * ww + 0.001)
            c = shade(pal, 0.85 - u * 0.7 + glow + (0.12 if k % 5 == 0 else 0))
            px(im, int(round(cx + i)), y, c)
    px(im, int(round(x + lean * hgt)), base - hgt, pal[-1])


def shards(pale=False):
    im = new()
    rnd = random.Random("shards" + str(pale))
    if pale:
        for _ in range(46):
            x, y = rnd.randint(3, 28), rnd.randint(5, 28)
            px(im, x, y, rnd.choice([H("#f4e8ff", 230), H("#dcc0ff", 200), H("#ffffff", 255)]))
            if rnd.random() < 0.3:
                px(im, x, y - 1, H("#ffffff", 200))
        return im
    for (x, base, hgt) in ((7, 24, 6), (14, 27, 8), (21, 22, 5), (25, 28, 6), (10, 16, 4), (18, 14, 3)):
        spar(im, x, base, hgt, 1, rnd.uniform(-0.15, 0.15))
    outline(im, (40, 14, 70, 255))
    return im


def crystal_tall(frame):
    im = new()
    shadow(im, 29, 6, 26)
    g = (0.0, 0.08)[frame]
    spar(im, 21, 29, 14, 3, 0.12, VIOLET, g)
    spar(im, 9, 29, 12, 2, -0.18, VIOLET, g)
    spar(im, 15, 30, 28, 4, 0.02, VIOLET, g)
    spar(im, 25, 30, 7, 1, 0.3, VIOLET, g)
    spar(im, 5, 30, 6, 1, -0.3, VIOLET, g)
    outline(im, (40, 14, 70, 255))
    return im


def crystal_cluster(frame):
    im = new()
    shadow(im, 28, 4, 27)
    g = (0.0, 0.08)[frame]
    for (x, base, hgt, w, lean) in ((6, 27, 12, 2, -0.5), (25, 27, 13, 2, 0.5), (11, 28, 17, 2, -0.22), (20, 28, 18, 2, 0.2), (15, 29, 14, 3, 0.0), (9, 29, 6, 1, -0.8), (23, 29, 6, 1, 0.8)):
        spar(im, x, base, hgt, w, lean, VIOLET, g)
    outline(im, (40, 14, 70, 255))
    return im


# ================= the Halls =================
def hall_lamp(frame):
    im = new()
    shadow(im, 29, 9, 22)
    # a tripod of bronze
    line(im, 10, 29, 15, 15, BRONZE[2])
    line(im, 21, 29, 16, 15, BRONZE[1])
    line(im, 15, 29, 15, 16, BRONZE[3])
    rect(im, 12, 22, 19, 22, BRONZE[2])
    # the cage, and the spar in it
    g = (0.0, 0.1, 0.2)[frame]
    spar(im, 15, 15, 10, 2, 0.0, [VIOLET[1], VIOLET[2], VIOLET[3], VIOLET[4], H("#ffffff")], g)
    for y in (6, 10, 14):
        rect(im, 12, y, 19, y, BRONZE[3])
    for x in (12, 19):
        rect(im, x, 6, x, 15, BRONZE[2])
    rect(im, 14, 4, 17, 5, BRONZE[3])
    outline(im, (30, 16, 40, 255))
    for r, a in ((7, 26 + frame * 10), (10, 12 + frame * 6)):
        for ang in range(0, 360, 6):
            px(im, int(round(15.5 + r * math.cos(math.radians(ang)))), int(round(10 + r * 0.8 * math.sin(math.radians(ang)))), (200, 140, 255, a))
    return im


def hall_column():
    im = new(32, 64)
    shadow(im, 61, 7, 25)
    # plinth
    rect(im, 7, 54, 24, 60, BRONZE[1])
    rect(im, 8, 54, 23, 55, BRONZE[3])
    rect(im, 9, 50, 22, 53, BRONZE[2])
    rect(im, 9, 50, 22, 50, BRONZE[4])
    # the shaft: grown crystal, lit from inside
    for y in range(12, 50):
        for x in range(11, 21):
            u = (x - 11) / 9
            c = shade(VIOLET, 0.85 - abs(u - 0.3) * 1.2)
            if (y * 3 + x * 5) % 17 == 0:
                c = VIOLET[4]
            if y in (22, 23, 37, 38):
                c = shade(BRONZE, 0.9 - abs(u - 0.3) * 1.2)
            px(im, x, y, c)
    # capital
    rect(im, 9, 8, 22, 11, BRONZE[2])
    rect(im, 9, 8, 22, 8, BRONZE[4])
    rect(im, 7, 3, 24, 7, BRONZE[1])
    rect(im, 8, 3, 23, 4, BRONZE[3])
    for x in range(9, 23, 3):
        px(im, x, 6, VIOLET[3])
    outline(im, (30, 16, 40, 255))
    return im


def hall_stele():
    im = new(32, 64)
    rnd = random.Random("stele")
    shadow(im, 61, 6, 26)
    rect(im, 6, 56, 25, 60, DARKGLASS[1])
    rect(im, 7, 56, 24, 57, DARKGLASS[3])
    for y in range(8, 56):
        for x in range(8, 24):
            inset = max(0, 12 - y) // 2
            if x < 8 + inset or x > 23 - inset:
                continue
            c = shade(DARKGLASS, 0.75 - (x - 8) / 16 * 0.6)
            px(im, x, y, c)
    # four circles round a fifth, and under them columns of short strokes
    for (cx, cy) in ((15, 14), (11, 18), (20, 18), (13, 23), (18, 23)):
        for ang in range(0, 360, 45):
            px(im, int(round(cx + 1.6 * math.cos(math.radians(ang)))), int(round(cy + 1.6 * math.sin(math.radians(ang)))), VIOLET[4] if (cx, cy) == (15, 14) else VIOLET[3])
    for x in range(10, 23, 3):
        y = 28
        while y < 53:
            n = rnd.randint(1, 3)
            rect(im, x, y, x + rnd.randint(0, 1), y + n - 1, VIOLET[3] if rnd.random() < 0.8 else PINK[2])
            y += n + rnd.randint(1, 2)
    outline(im, (30, 16, 40, 255))
    return im


def hall_basin(frame):
    im = new()
    shadow(im, 28, 5, 26)
    rect(im, 13, 20, 18, 27, BRONZE[1])
    rect(im, 13, 20, 14, 27, BRONZE[3])
    rect(im, 10, 26, 21, 28, BRONZE[2])
    for y in range(9, 21):
        for x in range(3, 29):
            d = ((x - 15.5) / 12.5) ** 2 + ((y - 13) / 5.5) ** 2
            if d <= 1 and y >= 13:
                px(im, x, y, shade(BRONZE, 0.75 - (x - 3) / 26 * 0.6))
            if d <= 1 and y < 17:
                if d > 0.72:
                    px(im, x, y, BRONZE[4] if x < 15 else BRONZE[2])
                else:
                    r = ((x * 7 + y * 13 + frame * 5) % 11)
                    px(im, x, y, PINK[3] if r == 0 else PINK[2] if r < 4 else PINK[1])
    outline(im, (30, 16, 40, 255))
    return im


def hall_bench():
    im = new()
    shadow(im, 26, 3, 28)
    for x in (5, 24):
        rect(im, x, 18, x + 2, 25, DARKGLASS[2])
        rect(im, x, 18, x, 25, DARKGLASS[3])
    for y in range(13, 19):
        for x in range(3, 29):
            dip = 1 if 9 < x < 22 and y == 13 else 0
            if dip:
                continue
            c = shade([VIOLET[0], VIOLET[1], VIOLET[2], VIOLET[3]], 0.9 - (y - 13) / 6 * 0.8)
            px(im, x, y, c)
    rect(im, 4, 14, 27, 14, VIOLET[4])
    outline(im, (30, 16, 40, 255))
    return im


def hall_urn():
    im = new()
    shadow(im, 28, 8, 23)
    for y in range(8, 28):
        t = (y - 8) / 19
        w = 3 + 5.5 * math.sin(min(1.0, t * 1.25) * math.pi) ** 0.8
        if y > 25:
            w = 4
        for x in range(int(15.5 - w), int(15.5 + w) + 1):
            u = (x - (15.5 - w)) / (2 * w)
            c = shade(DARKGLASS + [VIOLET[2]], 0.85 - abs(u - 0.3) * 1.3)
            if y in (12, 13):
                c = shade(BRONZE, 0.9 - abs(u - 0.3) * 1.3)
            px(im, x, y, c)
    rect(im, 11, 6, 20, 7, BRONZE[2])
    rect(im, 11, 6, 20, 6, BRONZE[4])
    rect(im, 14, 3, 17, 5, BRONZE[3])
    for (x, y) in ((13, 18), (16, 20), (18, 17), (14, 22)):
        px(im, x, y, VIOLET[4])
    outline(im, (30, 16, 40, 255))
    return im


def hall_relief():
    im = new()
    rect(im, 2, 6, 29, 25, BRONZE[0])
    rect(im, 3, 7, 28, 24, DARKGLASS[1])
    rect(im, 3, 7, 28, 7, DARKGLASS[3])
    # thin figures in a line, each with a hand on the one in front, walking toward a light
    for i, x in enumerate((6, 10, 14, 18)):
        c = VIOLET[2 + (i > 1)]
        px(im, x, 12, c)
        px(im, x + 1, 12, c)
        rect(im, x, 14, x, 19, c)
        line(im, x, 15, x + 3, 14, c)
        line(im, x, 19, x - 1, 22, c)
        line(im, x, 19, x + 1, 22, c)
    for r, c in ((0, H("#ffffff")), (1, PINK[3]), (2, PINK[2]), (3, PINK[0])):
        for ang in range(0, 360, 20):
            px(im, int(round(24.5 + r * math.cos(math.radians(ang)))), int(round(15 + r * math.sin(math.radians(ang)))), c)
    for bx, by in ((2, 6), (29, 6), (2, 25), (29, 25)):
        px(im, bx, by, BRONZE[4])
    return im


# ================= the sheet =================
def write(name, size, states):
    """states: (name, dirs, [frames in order], delay or None)"""
    total = sum(len(f) for _, _, f, _ in states)
    cols = min(total, 12)
    rows = (total + cols - 1) // cols
    sheet = Image.new("RGBA", (cols * size, rows * size), (0, 0, 0, 0))
    meta = {"width": size, "height": size, "columns": cols, "states": {}}
    i = 0
    for state, dirs, frames, delay in states:
        entry = {"offset": i, "dirs": dirs, "frames": len(frames) // dirs}
        if delay:
            entry["delay"] = [float(delay)] * (len(frames) // dirs)
        meta["states"][state] = entry
        for f in frames:
            sheet.paste(f, ((i % cols) * size, (i // cols) * size))
            i += 1
    os.makedirs(OUT, exist_ok=True)
    sheet.save(os.path.join(OUT, name + ".png"))
    json.dump(meta, open(os.path.join(OUT, name + ".json"), "w"), indent=1)
    print("wrote", name, len(meta["states"]), "states")


def tall(name, frames, delay=None):
    """A thing two tiles high: its lower half under its own name, its upper as name_top"""
    halves = [cut(f) for f in frames]
    return [(name, 1, [h[0] for h in halves], delay), (name + "_top", 1, [h[1] for h in halves], delay)]


def main():
    states = []
    for s in ["ns", "ew", "ne", "nw", "se", "sw", "nse", "nsw", "new", "sew", "nsew", "n", "s", "e", "w"]:
        states.append(("pipe_" + s, 1, [pipe(s)], None))
    states += tall("wellhead", [wellhead(0), wellhead(1), wellhead(2), wellhead(1)], 6)
    states += tall("wellhead_dead", [wellhead(0, True)])
    states += tall("pylon", [pylon(0), pylon(1)], 12)
    states += tall("floodlight", [floodlight(True)])
    states += tall("floodlight_dead", [floodlight(False)])
    states += tall("derrick", [derrick()])
    states += tall("windsock", [windsock(0), windsock(1), windsock(2)], 3)
    for kind, burst in (("tank", False), ("tank_burst", True)):
        for q, im in tank(burst).items():
            states.append((f"{kind}_{q}", 1, [im], None))
    states += [
        ("valve", 1, [valve()], None),
        ("outfall", 1, [outfall()], None),
        ("spoil_heap", 1, [spoil_heap()], None),
        ("cores", 1, [cores()], None),
        ("cable_drum", 1, [cable_drum()], None),
        ("barrel", 1, [barrels(1)], None),
        ("barrels", 1, [barrels(5)], None),
        ("shards", 1, [shards()], None),
        ("shards_pale", 1, [shards(True)], None),
        ("crystal_tall", 1, [crystal_tall(0), crystal_tall(1)], 8),
        ("crystal_cluster", 1, [crystal_cluster(0), crystal_cluster(1)], 9),
        ("hall_lamp", 1, [hall_lamp(0), hall_lamp(1), hall_lamp(2), hall_lamp(1)], 5),
        ("hall_basin", 1, [hall_basin(0), hall_basin(1), hall_basin(2)], 4),
        ("hall_bench", 1, [hall_bench()], None),
        ("hall_urn", 1, [hall_urn()], None),
        ("hall_relief", 1, [hall_relief()], None),
    ]
    states += tall("hall_column", [hall_column()])
    states += tall("hall_stele", [hall_stele()])
    write("vesper", S, states)


if __name__ == "__main__":
    main()
