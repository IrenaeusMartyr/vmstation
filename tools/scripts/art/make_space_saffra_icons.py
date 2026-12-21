#!/usr/bin/env python3
"""Draws Saffra's own sprites (docs/2026-12-20-space.md) into client/public/assets/icons/vm/space/saffra.png.

Everything here is drawn by this script, pixel by pixel. One sheet, 32 by 32:

  ground   pan (cracked hardpan), salt (salt flat), slick (the red rock of the shield), shallow (thin sand over
           rock), sinter (sand fused to glass by landing jets), gravel (the bed of the dry river)
  rock     mesa_0 to mesa_15, each with a second drawing (mesa_0b...) and two more of mesa_15: the caprock of a
           mesa, with a cliff down each side that has no rock beyond it (1 north, 2 south, 4 east, 8 west)
  marks    crest, crest_l, crest_r (the line of a dune's crest), ripple (wind ripples), drift (sand blown over the
           edge of harder ground, four directions), streak (spice on the wind), mark (a painted line, four
           directions), mark_x (a painted cross)
  things   thumper, thumper_on; dew (a dew collector); cairn; stake (a survey stake); rover_l, rover_r (a rover the
           sand has half taken); beacon, beacon_top; eye (the sign over the shrine's door); tent_l, tent_r
  the rig  track, track_l, track_r (crawler tracks); scoop_t, scoop_m, scoop_b (the intake); stack, stack_top (an
           exhaust stack); lug (a lifting lug); cable (a snapped lifting cable); sieve (a sifting screen)
  the worm rib_l, rib_l_top, rib_r, rib_r_top; vertebra, vertebra_s; skull_00 to skull_22 (three tiles by three)
  wreck    thopter_00 to thopter_12 (an ornithopter, three tiles by two)

Run it from anywhere: python3 tools/scripts/art/make_space_saffra_icons.py
"""
import json
import math
import os
import random

from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..")
OUT = os.path.join(ROOT, "client", "public", "assets", "icons", "vm", "space")
T = 32


def H(s, a=255):
    s = s.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), a)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(4))


def shade(c, f):
    return (max(0, min(255, int(c[0] * f))), max(0, min(255, int(c[1] * f))), max(0, min(255, int(c[2] * f))), c[3])


def blank(w=T, h=T):
    return Image.new("RGBA", (w, h), (0, 0, 0, 0))


def px(im, x, y, c):
    if 0 <= x < im.width and 0 <= y < im.height:
        if c[3] == 255:
            im.putpixel((x, y), c)
        else:
            o = im.getpixel((x, y))
            a = c[3] / 255
            na = o[3] + (255 - o[3]) * a
            if na <= 0:
                return
            im.putpixel((x, y), tuple(int(round((c[i] * a * 255 + o[i] * o[3] * (1 - a)) / max(1, na))) for i in range(3)) + (int(na),))


def vnoise(rng, w, h, cell):
    """Smooth value noise that tiles, 0 to 1"""
    gw, gh = max(1, w // cell), max(1, h // cell)
    g = [[rng.random() for _ in range(gw)] for _ in range(gh)]
    out = [[0.0] * w for _ in range(h)]
    for y in range(h):
        for x in range(w):
            fx, fy = x / cell, y / cell
            x0, y0 = int(fx) % gw, int(fy) % gh
            x1, y1 = (x0 + 1) % gw, (y0 + 1) % gh
            tx, ty = fx - int(fx), fy - int(fy)
            tx, ty = tx * tx * (3 - 2 * tx), ty * ty * (3 - 2 * ty)
            a = g[y0][x0] + (g[y0][x1] - g[y0][x0]) * tx
            b = g[y1][x0] + (g[y1][x1] - g[y1][x0]) * tx
            out[y][x] = a + (b - a) * ty
    return out


# ================= ground =================
def cracks(rng, im, colour, n, wander=0.9, length=(8, 22)):
    """Crack lines that wander across the tile and wrap at its edges"""
    for _ in range(n):
        x, y = rng.uniform(0, T), rng.uniform(0, T)
        ang = rng.uniform(0, math.tau)
        for _ in range(rng.randint(*length)):
            px(im, int(x) % T, int(y) % T, colour)
            ang += rng.uniform(-wander, wander)
            x += math.cos(ang)
            y += math.sin(ang)


def pan(seed):
    rng = random.Random(seed)
    im = blank()
    n = vnoise(rng, T, T, 8)
    base = H("#b08a58")
    for y in range(T):
        for x in range(T):
            c = shade(base, 0.92 + n[y][x] * 0.16)
            if rng.random() < 0.05:
                c = shade(c, rng.choice([0.93, 1.06]))
            im.putpixel((x, y), c)
    # Plates of dried clay: cells, each with a dark seam and a lit lip
    pts = [(rng.uniform(0, T), rng.uniform(0, T)) for _ in range(7)]
    for y in range(T):
        for x in range(T):
            ds = sorted(min(math.hypot((x - qx + dx), (y - qy + dy)) for dx in (-T, 0, T) for dy in (-T, 0, T)) for qx, qy in pts)
            edge = ds[1] - ds[0]
            if edge < 0.9:
                im.putpixel((x, y), shade(H("#6d4f2e"), 0.9 + rng.random() * 0.2))
            elif edge < 1.9:
                im.putpixel((x, y), shade(im.getpixel((x, y)), 1.09))
    return im


def salt(seed):
    rng = random.Random(seed)
    im = blank()
    n = vnoise(rng, T, T, 8)
    base = H("#ece5d6")
    for y in range(T):
        for x in range(T):
            c = shade(base, 0.95 + n[y][x] * 0.08)
            if rng.random() < 0.04:
                c = H("#fffdf6")
            im.putpixel((x, y), c)
    pts = [(rng.uniform(0, T), rng.uniform(0, T)) for _ in range(4)]
    for y in range(T):
        for x in range(T):
            ds = sorted(min(math.hypot((x - qx + dx), (y - qy + dy)) for dx in (-T, 0, T) for dy in (-T, 0, T)) for qx, qy in pts)
            edge = ds[1] - ds[0]
            if edge < 1.0:
                im.putpixel((x, y), mix(H("#fffefa"), H("#cfc6b4"), rng.random() * 0.5))
            elif edge < 2.0:
                im.putpixel((x, y), shade(im.getpixel((x, y)), 0.95))
    return im


def slick(seed):
    rng = random.Random(seed)
    im = blank()
    n = vnoise(rng, T, T, 16)
    m = vnoise(rng, T, T, 4)
    for y in range(T):
        for x in range(T):
            # Strata: bands that bend with the low noise
            band = math.sin((y + n[y][x] * 14) * 0.9) * 0.5 + 0.5
            c = mix(H("#9c5f3a"), H("#b87748"), band)
            c = shade(c, 0.93 + m[y][x] * 0.14)
            im.putpixel((x, y), c)
    cracks(rng, im, H("#6b3d24"), 2, 0.5)
    for _ in range(10):
        x, y = rng.randrange(T), rng.randrange(T)
        px(im, x, y, H("#c98a58"))
        px(im, x + 1, y, H("#7a4a2c"))
    return im


def shallow(seed):
    rng = random.Random(seed)
    im = blank()
    n = vnoise(rng, T, T, 8)
    for y in range(T):
        for x in range(T):
            c = mix(H("#d9c79a"), H("#e6d6aa"), n[y][x])
            if rng.random() < 0.06:
                c = shade(c, rng.choice([0.9, 1.05]))
            im.putpixel((x, y), c)
    # Rock showing through, and pebbles with a shadow under each
    for _ in range(rng.randint(1, 2)):
        cx, cy, r = rng.uniform(4, 28), rng.uniform(4, 28), rng.uniform(2.0, 4.0)
        for y in range(T):
            for x in range(T):
                d = math.hypot(x - cx, (y - cy) * 1.5)
                if d < r + n[y][x] * 2 - 1:
                    im.putpixel((x, y), mix(H("#a8683f"), H("#bb7b4c"), rng.random()))
    for _ in range(rng.randint(5, 9)):
        x, y = rng.randrange(1, T - 2), rng.randrange(1, T - 2)
        c = rng.choice([H("#8d7858"), H("#a08a66"), H("#77634a")])
        px(im, x, y, c)
        if rng.random() < 0.5:
            px(im, x + 1, y, shade(c, 1.1))
        px(im, x, y + 1, H("#b9a57c"))
    return im


def sinter(seed):
    """Sand fused by drive flame: dark, glassy, crazed, with a sheen where the light catches it"""
    rng = random.Random(seed)
    im = blank()
    n = vnoise(rng, T, T, 8)
    m = vnoise(rng, T, T, 16)
    for y in range(T):
        for x in range(T):
            c = mix(H("#6e4230"), H("#99603f"), n[y][x] * 0.65 + m[y][x] * 0.35)
            im.putpixel((x, y), c)
    cracks(rng, im, H("#4a2a1e"), 4, 0.35, (6, 16))
    for _ in range(5):
        x, y = rng.randrange(T), rng.randrange(T)
        for k in range(rng.randrange(3, 7)):
            px(im, x + k, y - k // 2, H("#c98a5e", 150))
    for _ in range(7):
        x, y = rng.randrange(T), rng.randrange(T)
        px(im, x, y, H("#f0c79a"))
    return im


def mesa(mask, seed):
    """The top of a mesa, seen from above and a little from the south, as the game sees walls: pale caprock, lit
    along its windward (west) edge, shadowed along its east, and where there is no rock to the south of it the
    cliff face going down. mask says where there is more rock: 1 north, 2 south, 4 east, 8 west"""
    rng = random.Random(seed)
    im = blank()
    n = vnoise(rng, T, T, 8)
    m = vnoise(rng, T, T, 3)
    north, south, east, west = mask & 1, mask & 2, mask & 4, mask & 8
    top = [[mix(H("#c98556"), H("#e0a470"), n[y][x] * 0.65 + m[y][x] * 0.35) for x in range(T)] for y in range(T)]
    for y in range(T):
        for x in range(T):
            im.putpixel((x, y), top[y][x])
    cracks(rng, im, H("#a8663e"), 1 + (seed % 2), 0.6, (5, 13))
    for _ in range(7):
        x, y = rng.randrange(T), rng.randrange(T)
        px(im, x, y, H("#f0bf8e"))
        px(im, x + 1, y + 1, H("#b0703f"))
    if not west:
        for y in range(T):
            w = 2 + int(1.2 * math.sin(y * 0.55 + seed) + rng.random() * 1.3)
            for k in range(max(1, w)):
                px(im, k, y, mix(H("#fbd9ae"), top[y][k], k / max(1, w)))
            px(im, 0, y, H("#8a5234"))
    if not north:
        for x in range(T):
            h = 2 + int(1.2 * math.sin(x * 0.6 + seed * 2) + rng.random() * 1.3)
            for k in range(max(1, h)):
                px(im, x, k, mix(H("#b27246"), top[k][x], k / max(1, h)))
            px(im, x, 0, H("#7c482e"))
    if not east:
        for y in range(T):
            w = 3 + int(1.3 * math.sin(y * 0.5 + seed * 3) + rng.random() * 1.4)
            for k in range(max(2, w)):
                px(im, T - 1 - k, y, mix(H("#6a3a26"), H("#a8663e"), k / max(2, w)))
            px(im, T - 1, y, H("#4a2718"))
    if not south:
        streak = [0.86 + rng.random() * 0.26 for _ in range(T)]
        for x in range(T):
            fh = 12 + int(1.4 * math.sin(x * 0.45 + seed) + rng.random() * 1.2)
            y0 = T - fh
            px(im, x, y0 - 1, H("#f6cfa0"))
            px(im, x, y0, H("#e9b888"))
            for y in range(y0 + 1, T):
                d = (y - y0) / fh
                c = shade(mix(H("#9a573b"), H("#5c3122"), d), streak[x] * (0.92 + 0.16 * ((x * 7 + y * 3) % 5 == 0)))
                if not west and x < 2:
                    c = shade(c, 1.25)
                if not east and x > T - 4:
                    c = shade(c, 0.72)
                im.putpixel((x, y), c)
            im.putpixel((x, T - 1), H("#3d2014"))
        # Ledges across the face, where a harder bed stands out
        for _ in range(2):
            ly = T - rng.randrange(3, 9)
            lx = rng.randrange(0, 20)
            for x in range(lx, min(T, lx + rng.randrange(6, 14))):
                px(im, x, ly, H("#b87048"))
                px(im, x, ly + 1, H("#4a2718"))
    return im


def gravel(seed):
    rng = random.Random(seed)
    im = blank()
    n = vnoise(rng, T, T, 8)
    for y in range(T):
        for x in range(T):
            im.putpixel((x, y), mix(H("#c2ae86"), H("#d2c19a"), n[y][x]))
    for _ in range(46):
        x, y = rng.randrange(T), rng.randrange(T)
        c = rng.choice([H("#9a8a6e"), H("#b3a184"), H("#857359"), H("#ddd0b0"), H("#a0795a")])
        w = rng.choice([1, 1, 2, 2, 3])
        for dx in range(w):
            for dy in range(1 if w < 3 else 2):
                px(im, (x + dx) % T, (y + dy) % T, shade(c, 1.08 if dy == 0 else 0.94))
        px(im, (x + w // 2) % T, (y + (1 if w < 3 else 2)) % T, H("#8f7c5c", 150))
    return im


# ================= marks on the ground =================
def crest(lean):
    """A dune's crest running up the tile: lit on the windward side, shadowed down the slip face. lean is how far
    it moves east from the bottom of the tile to the top"""
    im = blank()
    for y in range(T):
        t = 1 - y / (T - 1)
        cx = 15.5 + lean * (t - 0.5) * T + math.sin(y * 0.5) * 0.6
        for x in range(T):
            d = x - cx
            if -5 <= d < 0:
                px(im, x, y, H("#fff9e6", int(150 * (1 + d / 5) ** 1.4)))
            elif 0 <= d < 7:
                px(im, x, y, H("#8a6a3c", int(115 * (1 - d / 7) ** 1.2)))
    return im


def ripple(seed):
    rng = random.Random(seed)
    im = blank()
    for k in range(rng.randint(3, 4)):
        x0 = rng.randrange(2, 26)
        y0 = 3 + k * 8 + rng.randrange(-2, 3)
        ln = rng.randrange(7, 14)
        for i in range(ln):
            y = y0 + int(round(math.sin(i * 0.7 + k) * 1.2))
            px(im, x0 + i, y, H("#9a7a48", 60))
            px(im, x0 + i, y - 1, H("#fffbe8", 70))
    return im


def drift(d):
    """Sand blown in over one edge of harder ground: d is 0 south, 1 north, 2 east, 3 west (the edge it lies on)"""
    rng = random.Random(40 + d)
    im = blank()
    depth = [5 + int(4 * math.sin(i * 0.45 + d) + rng.random() * 3) for i in range(T)]
    for i in range(T):
        for k in range(max(0, depth[i])):
            a = int(255 * (1 - k / max(1, depth[i])) ** 0.7)
            c = mix(H("#e3d3a6"), H("#f0e2b8"), rng.random())
            c = (c[0], c[1], c[2], a)
            x, y = {0: (i, T - 1 - k), 1: (i, k), 2: (T - 1 - k, i), 3: (k, i)}[d]
            px(im, x, y, c)
    return im


def streak(seed):
    rng = random.Random(seed)
    im = blank()
    n = vnoise(rng, T, T, 8)
    for y in range(T):
        for x in range(T):
            v = n[y][x] + math.sin((y + seed * 5) * 0.55 + x * 0.08) * 0.25
            if v > 0.62:
                px(im, x, y, H("#e8842c", int(min(1, (v - 0.62) * 4) * 150)))
            if v > 0.8 and rng.random() < 0.25:
                px(im, x, y, H("#ffb04a", 220))
    return im


def mark(d):
    """A painted line along one edge of a tile, worn through in places"""
    rng = random.Random(70 + d)
    im = blank()
    for i in range(T):
        for k in (2, 3, 4):
            if rng.random() < 0.16:
                continue
            c = H("#f2e9cf", 235 if k == 3 else 190)
            x, y = {0: (i, T - 1 - k), 1: (i, k), 2: (T - 1 - k, i), 3: (k, i)}[d]
            px(im, x, y, c)
    return im


def mark_x():
    rng = random.Random(77)
    im = blank()
    for i in range(6, 26):
        for w in (-1, 0, 1):
            if rng.random() < 0.15:
                continue
            px(im, i + w, i, H("#f2e9cf", 225))
            px(im, T - 1 - i + w, i, H("#f2e9cf", 225))
    return im


# ================= things =================
def rect(im, x0, y0, x1, y1, c):
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            px(im, x, y, c)


def outline(im, c=(30, 22, 14, 255)):
    """A dark line round whatever is drawn, as the game's own sprites have"""
    out = im.copy()
    for y in range(im.height):
        for x in range(im.width):
            if im.getpixel((x, y))[3] > 40:
                continue
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                xx, yy = x + dx, y + dy
                if 0 <= xx < im.width and 0 <= yy < im.height and im.getpixel((xx, yy))[3] > 200:
                    out.putpixel((x, y), c)
                    break
    return out


def ground_shadow(im, y, x0, x1, a=70):
    for x in range(x0, x1 + 1):
        px(im, x, y, (40, 28, 12, a))
        px(im, x, y + 1, (40, 28, 12, a // 2))


def thumper(stage):
    """A post driven into the sand with a weight on a spring: stage 0 is at rest, 1 and 2 are the stroke"""
    im = blank()
    drop = [0, 3, 6][stage]
    steel, dark, lit = H("#8c8577"), H("#4d483f"), H("#c9c2b0")
    rect(im, 14, 6, 17, 27, steel)  # the post
    rect(im, 14, 6, 14, 27, lit)
    rect(im, 17, 6, 17, 27, dark)
    rect(im, 10, 26, 21, 28, dark)  # its foot
    rect(im, 10, 26, 21, 26, steel)
    # The weight, striped for warning
    for y in range(8 + drop, 15 + drop):
        for x in range(11, 21):
            im.putpixel((x, y), H("#d98a1e") if ((x + y) // 2) % 2 else H("#2e2a24"))
    rect(im, 11, 8 + drop, 20, 8 + drop, H("#f2b34a"))
    # The spring above it
    for k, y in enumerate(range(3, 8 + drop)):
        px(im, 13 + (k % 2) * 4, y, lit)
        px(im, 15, y, dark)
    rect(im, 13, 2, 18, 3, dark)
    px(im, 15, 1, H("#ff5a36") if stage else H("#7a2a1e"))
    px(im, 16, 1, H("#ff5a36") if stage else H("#7a2a1e"))
    im = outline(im)
    ground_shadow(im, 29, 9, 23)
    if stage:
        for x in (6, 7, 24, 25):
            px(im, x, 29, H("#fff6d8", 200))
            px(im, x + (1 if x > 16 else -1), 28, H("#fff6d8", 140))
    return im


def dew():
    """A dew collector: a cone of cloth on three legs over a jar"""
    im = blank()
    cloth, fold, pole = H("#d8cdb0"), H("#a99d80"), H("#6b5238")
    for y in range(5, 19):
        half = 2 + (y - 5) * 11 // 14
        for x in range(16 - half, 16 + half + 1):
            c = mix(cloth, fold, abs(x - 16) / max(1, half) * 0.7)
            if (x - 16) % 4 == 0:
                c = shade(c, 0.9)
            im.putpixel((x, y), c)
    rect(im, 15, 3, 16, 5, pole)
    for k in range(9):  # the legs
        px(im, 6 + k // 3, 19 + k, pole)
        px(im, 25 - k // 3, 19 + k, pole)
    rect(im, 13, 20, 18, 27, H("#7fb7c9", 220))  # the jar, a third full
    rect(im, 13, 24, 18, 27, H("#3f8fb0"))
    rect(im, 13, 20, 18, 20, H("#d7eef5"))
    rect(im, 13, 20, 13, 27, H("#cfe9f1", 200))
    im = outline(im)
    ground_shadow(im, 29, 5, 26)
    return im


def cairn():
    im = blank()
    rng = random.Random(5)
    stones = [(7, 22, 18, 7), (10, 16, 12, 6), (12, 11, 9, 5), (14, 7, 5, 4)]
    for x, y, w, h in stones:
        base = rng.choice([H("#a8683f"), H("#b87748"), H("#96603a")])
        for yy in range(h):
            inset = 1 if yy in (0, h - 1) else 0
            for xx in range(inset, w - inset):
                c = shade(base, 1.15 - yy / h * 0.35)
                if rng.random() < 0.1:
                    c = shade(c, 0.9)
                im.putpixel((x + xx, y + yy), c)
    im = outline(im)
    ground_shadow(im, 29, 6, 26)
    return im


def stake():
    im = blank()
    rect(im, 15, 8, 16, 28, H("#7a5b3a"))
    rect(im, 15, 8, 15, 28, H("#9c7a52"))
    for k in range(11):  # a ribbon, faded, in the wind
        y = 9 + int(round(math.sin(k * 0.8) * 1.5))
        c = H("#e2572f") if k < 7 else H("#c77a5d")
        px(im, 17 + k, y, c)
        px(im, 17 + k, y + 1, shade(c, 0.8))
        if k < 9:
            px(im, 17 + k, y + 2, shade(c, 0.7))
    rect(im, 13, 13, 18, 16, H("#e9e1c8"))  # the tag
    px(im, 14, 14, H("#3a3a3a"))
    px(im, 16, 14, H("#3a3a3a"))
    px(im, 15, 15, H("#3a3a3a"))
    im = outline(im)
    ground_shadow(im, 29, 12, 19)
    return im


def rover():
    """A rover the sand has half taken, two tiles long, nose down to the left"""
    im = blank(64, 32)
    rng = random.Random(11)
    body, dark, glass = H("#b9a23a"), H("#6e5f22"), H("#39505a")
    # The body, tilted: the left end is under the sand
    for x in range(10, 58):
        top = 12 + (58 - x) // 8
        for y in range(top, 24):
            c = shade(body, 1.1 - (y - top) / 14 * 0.4)
            if rng.random() < 0.08:
                c = mix(c, H("#8a4a22"), 0.6)  # rust
            im.putpixel((x, y), c)
    for x in range(30, 46):  # the cab
        for y in range(6, 14):
            im.putpixel((x, y), glass if 32 <= x < 44 and 8 <= y < 13 else dark)
    for x in range(33, 37):
        px(im, x, 9, H("#8fb3c2"))
    rect(im, 48, 8, 50, 14, dark)  # a roll bar
    rect(im, 44, 8, 50, 9, dark)
    for cx in (22, 48):  # wheels, sunk
        for y in range(20, 29):
            for x in range(cx - 5, cx + 6):
                if math.hypot(x - cx, y - 23) < 5.2:
                    im.putpixel((x, y), H("#2b2722") if math.hypot(x - cx, y - 23) > 2.2 else H("#77705f"))
    im = outline(im)
    # The drift over its nose and round its wheels
    n = vnoise(rng, 64, 32, 8)
    for x in range(64):
        h = int(26 - max(0, (30 - x)) * 0.55 - n[10][x] * 4)
        for y in range(max(0, h), 32):
            px(im, x, y, mix(H("#e3d3a6"), H("#f0e2b8"), n[y][x]) if y > h else H("#fff6d8"))
    return im.crop((0, 0, 32, 32)), im.crop((32, 0, 64, 32))


def beacon(lit, top):
    """A mast with a lamp, two tiles tall"""
    im = blank(32, 64)
    steel, dark = H("#8c8577"), H("#4d483f")
    for y in range(14, 60):  # a lattice mast
        px(im, 13, y, steel)
        px(im, 18, y, dark)
        if y % 6 < 3:
            px(im, 14 + (y % 6), y, steel)
        else:
            px(im, 17 - (y % 6 - 3), y, dark)
    rect(im, 10, 58, 21, 61, dark)
    rect(im, 10, 58, 21, 58, steel)
    rect(im, 11, 8, 20, 14, H("#3a352e"))
    lamp = H("#ffd24a") if lit else H("#8a6a1e")
    rect(im, 12, 3, 19, 8, lamp)
    rect(im, 13, 4, 15, 5, H("#fff6c8") if lit else H("#b08c3a"))
    rect(im, 11, 2, 20, 2, dark)
    im = outline(im)
    if lit:
        for r in range(1, 6):
            for a in range(0, 360, 12):
                px(im, int(15.5 + math.cos(math.radians(a)) * (5 + r)), int(5.5 + math.sin(math.radians(a)) * (4 + r)), H("#ffd24a", 60 - r * 10))
    ground_shadow(im, 62, 8, 23)
    return im.crop((0, 0, 32, 32)) if top else im.crop((0, 32, 32, 64))


def eye():
    im = blank()
    rect(im, 5, 9, 26, 22, H("#c9a56f"))
    rect(im, 5, 9, 26, 9, H("#e3c58f"))
    rect(im, 5, 22, 26, 22, H("#9a7a4a"))
    for x in range(8, 24):
        half = int(round(4.5 * math.sin((x - 8) / 15 * math.pi)))
        for y in range(16 - half, 16 + half + 1):
            im.putpixel((x, y), H("#6b4a26") if abs(y - 16) == half else H("#f6efdc"))
    for y in range(13, 20):
        for x in range(13, 19):
            if math.hypot(x - 15.5, y - 15.5) < 3.2:
                im.putpixel((x, y), H("#2f7fd6") if math.hypot(x - 15.5, y - 15.5) > 1.4 else H("#0e2a55"))
    px(im, 14, 14, H("#bfe2ff"))
    return outline(im)


def tent():
    """The hermit's still-tent, two tiles wide: faded cloth over a ridge pole"""
    im = blank(64, 32)
    rng = random.Random(21)
    cloth, fold = H("#b79a6c"), H("#8a6f46")
    for x in range(6, 58):
        peak = 6 + abs(x - 32) * 0.28
        for y in range(int(peak), 27):
            t = (y - peak) / (27 - peak)
            c = mix(shade(cloth, 1.12), fold, t * 0.8)
            if (x - 32) % 9 == 0:
                c = shade(c, 0.85)
            if rng.random() < 0.04:
                c = shade(c, 0.9)
            im.putpixel((x, y), c)
    for y in range(14, 27):  # the way in
        for x in range(28, 37):
            if abs(x - 32) < (y - 12) * 0.35:
                im.putpixel((x, y), H("#2a1f14"))
    rect(im, 12, 20, 18, 21, H("#7b3f2a"))  # a patch, and its stitches
    for x in range(12, 19, 2):
        px(im, x, 19, H("#e9e1c8"))
    im = outline(im)
    for x, dx in ((4, -1), (59, 1)):  # guy ropes and pegs
        for k in range(6):
            px(im, x + dx * (k // 3) - dx * 2, 20 + k, H("#d8cdb0"))
        px(im, x, 27, H("#4d3a26"))
    ground_shadow(im, 28, 6, 58)
    return im.crop((0, 0, 32, 32)), im.crop((32, 0, 64, 32))


# ================= the rig =================
def track(kind):
    """Crawler track seen from above: m runs on, l and r are its rounded ends"""
    im = blank()
    rubber, lug, steel = H("#3a352e"), H("#57503f"), H("#8c8577")
    for y in range(3, 29):
        for x in range(T):
            if kind == "l" and math.hypot(max(0, 13 - x), (y - 15.5) * 1.0) > 13:
                continue
            if kind == "r" and math.hypot(max(0, x - 18), (y - 15.5) * 1.0) > 13:
                continue
            c = lug if x % 4 < 2 else rubber
            if y in (3, 4, 27, 28):
                c = shade(c, 0.75)
            if 10 <= y <= 21:  # the bogie between the two runs of tread
                c = shade(H("#a8793a"), 1.0 - abs(y - 15.5) / 14)
                if y in (10, 21):
                    c = H("#4d3a1e")
                if x % 16 in (7, 8) and 14 <= y <= 17:
                    c = steel
            im.putpixel((x, y), c)
    rng = random.Random(3 + len(kind))
    for _ in range(26):  # sand in the links
        x, y = rng.randrange(T), rng.choice([5, 6, 7, 24, 25, 26])
        if im.getpixel((x, y))[3]:
            px(im, x, y, H("#e3d3a6", 190))
    return outline(im)


def scoop(part):
    """The intake at the rig's bow: a toothed bucket the height of three tiles, open to the east"""
    im = blank(32, 96)
    steel, dark, worn = H("#9a6a2e"), H("#4d3415"), H("#d6a04a")
    for y in range(4, 92):
        edge = min(y - 4, 91 - y)
        reach = 22 + min(8, edge // 3)
        for x in range(0, reach):
            c = shade(steel, 1.1 - x / 40)
            if x > reach - 3:
                c = worn
            if y % 12 < 2:
                c = dark
            im.putpixel((x, y), c)
        if y % 8 < 5 and edge > 4:  # the teeth
            for x in range(reach, reach + 4 - abs(y % 8 - 2)):
                px(im, x, y, H("#d9d2c0"))
    for y in range(10, 86):  # the throat
        for x in range(3, 13):
            im.putpixel((x, y), shade(H("#241a10"), 1.0 + (x - 3) / 20))
    im = outline(im)
    return im.crop((0, {"t": 0, "m": 32, "b": 64}[part], 32, {"t": 32, "m": 64, "b": 96}[part]))


def stack(top):
    im = blank(32, 64)
    for y in range(6, 60):
        w = 5 if y > 14 else 6
        for x in range(16 - w, 16 + w):
            c = mix(H("#b0843e"), H("#5a3e1a"), (x - (16 - w)) / (2 * w))
            if y % 14 == 0:
                c = shade(c, 0.6)
            im.putpixel((x, y), c)
    for y in range(4, 8):
        for x in range(9, 23):
            im.putpixel((x, y), H("#2a2018"))
    rect(im, 8, 58, 23, 61, H("#4d3415"))
    im = outline(im)
    rng = random.Random(9)
    for _ in range(14):  # soot down its lee side
        px(im, rng.randrange(17, 21), rng.randrange(8, 30), H("#1c1612", 120))
    return im.crop((0, 0, 32, 32)) if top else im.crop((0, 32, 32, 64))


def lug():
    """A lifting lug: the ring a carryall's hook takes"""
    im = blank()
    rect(im, 8, 20, 23, 26, H("#7a5a26"))
    rect(im, 8, 20, 23, 20, H("#c99a4a"))
    for b in (10, 21):
        px(im, b, 23, H("#2a2018"))
    for y in range(4, 22):
        for x in range(7, 25):
            d = math.hypot(x - 15.5, y - 13)
            if 5.0 < d < 8.4:
                im.putpixel((x, y), mix(H("#d9d2c0"), H("#6f685a"), (x - 7) / 18))
    im = outline(im)
    for k in range(3):  # hazard paint on the plate
        rect(im, 10 + k * 5, 24, 11 + k * 5, 25, H("#f2b34a"))
    return im


def cable(seed):
    rng = random.Random(seed)
    im = blank()
    y = 16 + rng.uniform(-4, 4)
    for x in range(T):
        y += math.sin(x * 0.35 + seed) * 0.7
        for w in (0, 1):
            px(im, x, int(y) + w, H("#6f685a") if (x // 2) % 2 else H("#3a352e"))
        px(im, x, int(y) + 2, (40, 28, 12, 70))
    if seed % 2:
        for k in range(5):  # a frayed end
            px(im, 27 + k, int(y) - k // 2 - 1, H("#b9b2a0"))
            px(im, 27 + k, int(y) + 2 + k // 2, H("#b9b2a0"))
    return im


def sieve():
    """A sifting screen on a frame: what the spice was shaken through"""
    im = blank()
    rect(im, 4, 7, 27, 25, H("#6b5238"))
    rect(im, 6, 9, 25, 23, H("#2a2018"))
    for y in range(9, 24):
        for x in range(6, 26):
            if (x + y) % 3 == 0 or (x - y) % 3 == 0:
                im.putpixel((x, y), H("#9a8f78"))
    rng = random.Random(13)
    for _ in range(40):
        x, y = rng.randrange(8, 24), rng.randrange(11, 22)
        if math.hypot(x - 14, y - 17) < 6:
            px(im, x, y, H("#e8842c"))
    rect(im, 4, 26, 6, 28, H("#4d3a26"))
    rect(im, 25, 26, 27, 28, H("#4d3a26"))
    return outline(im)


# ================= the worm =================
BONE, BONE_D, BONE_L = H("#e6dcc0"), H("#a8997a"), H("#fbf6e6")


def rib(mirror, top):
    """A rib standing out of the sand, two tiles tall, its tip curling over"""
    im = blank(32, 64)
    for k in range(120):
        t = k / 119
        # From the ground up, leaning as it goes
        x = 9 + 16 * (t ** 1.6) + math.sin(t * 3.0) * 1.5
        y = 60 - 54 * t + 10 * t * t
        w = 3.4 * (1 - t) + 1.0
        for dx in range(-4, 5):
            if abs(dx) <= w:
                c = mix(BONE_L, BONE_D, (dx + w) / (2 * w))
                px(im, int(x + dx), int(y), c)
    rng = random.Random(31)
    for _ in range(10):
        x, y = rng.randrange(6, 26), rng.randrange(10, 58)
        if im.getpixel((x, y))[3] > 200:
            px(im, x, y, BONE_D)
    im = outline(im, (70, 58, 40, 255))
    for x in range(4, 18):  # sand banked at its foot
        for y in range(58, 64):
            if y - 58 > abs(x - 10) * 0.5:
                px(im, x, y, H("#f0e2b8"))
    if mirror:
        im = im.transpose(Image.FLIP_LEFT_RIGHT)
    return im.crop((0, 0, 32, 32)) if top else im.crop((0, 32, 32, 64))


def vertebra(small=False):
    """A knuckle of the spine, seen from above with the spine running east and west: the drum of it, the canal
    through it, a wing of bone to each side, and the gristle that joined it to the next"""
    im = blank()
    rx, ry = (7, 5.5) if small else (10.5, 8)
    for y in range(T):
        for x in range(T):
            d = math.hypot((x - 15.5) / rx, (y - 16) / ry)
            if d < 1:
                c = mix(BONE_L, BONE_D, d * 0.75 + (y - 16) / 40)
                im.putpixel((x, y), c)
            if d < 0.3:
                im.putpixel((x, y), H("#5c4f3a"))
    wing = 3 if small else 6
    for k in range(wing):  # the wings: one up, one down, tapering
        half = max(1, (wing - k) // 2 + 1)
        rect(im, 15 - half, int(16 - ry) - k, 16 + half, int(16 - ry) - k, mix(BONE_L, BONE, k / wing))
        rect(im, 15 - half, int(16 + ry) + k, 16 + half, int(16 + ry) + k, mix(BONE, BONE_D, k / wing))
    for x in list(range(0, int(15.5 - rx) + 1)) + list(range(int(15.5 + rx), T)):  # the joint to the next
        rect(im, x, 14, x, 18, mix(BONE_D, H("#8c7c5c"), 0.5))
    im = outline(im, (70, 58, 40, 255))
    ground_shadow(im, int(16 + ry + wing) + 1, 8, 24, 50)
    return im


def skull():
    """The skull of a great worm lying on its side, three tiles square: a ring of bone set round with tooth sockets"""
    S = 96
    im = blank(S, S)
    rng = random.Random(17)
    n = vnoise(rng, S, S, 16)
    cx, cy = 48, 46
    for y in range(S):
        for x in range(S):
            d = math.hypot(x - cx, (y - cy) * 1.08)
            if 24 < d < 42:
                t = (d - 24) / 18
                c = mix(BONE_L, BONE_D, t * 0.7 + (y - cy) / 160 + n[y][x] * 0.25)
                im.putpixel((x, y), c)
            elif d <= 24:
                im.putpixel((x, y), mix(H("#1e1710"), H("#4a3a26"), d / 24 * 0.9))
    # Sockets round the inside of the ring, and the few teeth still in them
    for k in range(18):
        a = k / 18 * math.tau
        sx, sy = cx + math.cos(a) * 28, cy + math.sin(a) * 28 / 1.08
        for yy in range(-3, 4):
            for xx in range(-3, 4):
                if math.hypot(xx, yy) < 2.6:
                    px(im, int(sx + xx), int(sy + yy), H("#5c4f3a"))
        if k % 3 == 1:
            for j in range(11):
                tx, ty = cx + math.cos(a) * (27 - j), cy + math.sin(a) * (27 - j) / 1.08
                w = 2.2 * (1 - j / 11) + 0.4
                for yy in range(-2, 3):
                    for xx in range(-2, 3):
                        if math.hypot(xx, yy) <= w:
                            px(im, int(tx + xx), int(ty + yy), mix(H("#fffdf2"), H("#cdbf9c"), j / 11))
    cracks(rng, im, BONE_D, 0)
    for _ in range(5):  # cracks in the ring
        a = rng.uniform(0, math.tau)
        for j in range(24, 42):
            px(im, int(cx + math.cos(a + (j - 24) * 0.01) * j), int(cy + math.sin(a + (j - 24) * 0.01) * j / 1.08), BONE_D)
    im = outline(im, (70, 58, 40, 255))
    for x in range(S):  # the sand has it to the knees
        h = int(84 - n[5][x] * 8 - math.sin(x * 0.11) * 3)
        for y in range(h, S):
            px(im, x, y, mix(H("#e3d3a6"), H("#f0e2b8"), n[y][x]) if y > h else H("#fff6d8"))
    return [[im.crop((c * 32, r * 32, c * 32 + 32, r * 32 + 32)) for c in range(3)] for r in range(3)]


# ================= the ornithopter =================
def thopter():
    """A scout ornithopter that came down hard, three tiles by two, seen from above: nose to the east, the port wing
    folded back along the hull with its skin in ribbons, the starboard one gone at the root, the canopy starred"""
    from PIL import ImageDraw
    W, Hh = 96, 64
    im = blank(W, Hh)
    rng = random.Random(23)
    d = ImageDraw.Draw(im)
    hull, lit, dark, glass = H("#8a8f5e"), H("#b3b57c"), H("#3f4430"), H("#27404e")
    # The port wing first, so the hull lies over its root: spars fanned back from the shoulder, skin between them
    root = (52, 26)
    tips = [(18, 4), (26, 2), (36, 3), (46, 6), (56, 10)]
    for a, b in zip(tips, tips[1:]):
        if rng.random() < 0.75:
            d.polygon([root, a, b], fill=H("#c9bf96", 215))
    for k in range(26):  # holes torn in the skin
        x, y = rng.randrange(20, 56), rng.randrange(3, 24)
        d.ellipse([x, y, x + rng.randrange(1, 4), y + rng.randrange(1, 3)], fill=(0, 0, 0, 0))
    for t in tips:
        d.line([root, t], fill=dark, width=1)
    # The tail boom and its fins
    d.polygon([(30, 33), (30, 39), (5, 38), (5, 35)], fill=hull)
    d.line([(30, 33), (5, 35)], fill=lit)
    d.polygon([(10, 36), (2, 27), (6, 36)], fill=dark)
    d.polygon([(10, 37), (1, 46), (6, 38)], fill=dark)
    # The hull: a pod, lighter along its back
    d.ellipse([26, 26, 84, 46], fill=hull)
    d.ellipse([32, 28, 78, 36], fill=lit)
    d.ellipse([27, 27, 83, 45], outline=dark)
    for _ in range(40):  # sand-blasting and rust
        x, y = rng.randrange(30, 80), rng.randrange(28, 45)
        if im.getpixel((x, y))[3] > 200:
            px(im, x, y, mix(im.getpixel((x, y)), H("#8a4a22"), 0.55))
    # The drive housing behind the canopy, and the stub where the starboard wing was
    d.rectangle([44, 31, 55, 41], fill=dark)
    d.rectangle([46, 33, 53, 39], fill=H("#5d6348"))
    d.polygon([(48, 45), (56, 45), (54, 52), (51, 55), (49, 51)], fill=H("#c9bf96"))
    d.line([(50, 45), (51, 55)], fill=dark)
    d.line([(55, 45), (54, 52)], fill=dark)
    # The canopy, starred from the inside
    d.ellipse([60, 29, 80, 43], fill=glass)
    d.arc([62, 30, 78, 41], 200, 300, fill=H("#9cc0cf"))
    for ang in range(0, 360, 40):
        r = rng.randrange(3, 8)
        d.line([(70, 36), (70 + int(math.cos(math.radians(ang)) * r), 36 + int(math.sin(math.radians(ang)) * r * 0.7))], fill=H("#d7e6ec"))
    # A skid, sprung out from under her
    d.line([(34, 50), (72, 49)], fill=dark, width=2)
    d.line([(40, 46), (38, 50)], fill=dark)
    d.line([(66, 45), (68, 49)], fill=dark)
    im = outline(im)
    # The furrow she ploughed coming in, banked up against her nose
    for x in range(78, 96):
        h = 6 - abs(x - 86) // 2
        for y in range(40 - h, 46 + h // 2):
            px(im, x, y, mix(H("#e3d3a6"), H("#f0e2b8"), rng.random()) if y > 40 - h else H("#fff6d8"))
    return [[im.crop((c * 32, r * 32, c * 32 + 32, r * 32 + 32)) for c in range(3)] for r in range(2)]


# ================= the sheet =================
def write(name, size, states):
    """states: (name, dirs, [frames in order], delay or None)"""
    total = sum(len(f) for _, _, f, _ in states)
    cols = min(total, 8)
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


def main():
    states = []
    for k in range(4):
        states.append((f"pan{k}", 1, [pan(100 + k)], None))
    for k in range(3):
        states.append((f"salt{k}", 1, [salt(200 + k)], None))
    for k in range(4):
        states.append((f"slick{k}", 1, [slick(300 + k)], None))
    for k in range(3):
        states.append((f"shallow{k}", 1, [shallow(400 + k)], None))
    for k in range(2):
        states.append((f"sinter{k}", 1, [sinter(500 + k)], None))
    for k in range(2):
        states.append((f"gravel{k}", 1, [gravel(600 + k)], None))
    for mask in range(16):
        states.append((f"mesa_{mask}", 1, [mesa(mask, 900 + mask)], None))
        states.append((f"mesa_{mask}b", 1, [mesa(mask, 940 + mask)], None))
    states += [("mesa_15c", 1, [mesa(15, 990)], None), ("mesa_15d", 1, [mesa(15, 991)], None)]
    states += [("crest", 1, [crest(0)], None), ("crest_l", 1, [crest(-1)], None), ("crest_r", 1, [crest(1)], None)]
    states += [(f"ripple{k}", 1, [ripple(700 + k)], None) for k in range(2)]
    # Four directions, in the order the game reads them: south, north, east, west
    states.append(("drift", 4, [drift(d) for d in range(4)], None))
    states += [(f"streak{k}", 1, [streak(800 + k)], None) for k in range(3)]
    states.append(("mark", 4, [mark(d) for d in range(4)], None))
    states.append(("mark_x", 1, [mark_x()], None))
    states += [("thumper", 1, [thumper(0)], None), ("thumper_on", 1, [thumper(0), thumper(1), thumper(2), thumper(1)], 1.5)]
    states += [("dew", 1, [dew()], None), ("cairn", 1, [cairn()], None), ("stake", 1, [stake()], None)]
    rl, rr = rover()
    states += [("rover_l", 1, [rl], None), ("rover_r", 1, [rr], None)]
    states += [("beacon", 1, [beacon(True, False), beacon(False, False)], 8), ("beacon_top", 1, [beacon(True, True), beacon(False, True)], 8)]
    states.append(("eye", 1, [eye()], None))
    tl, tr = tent()
    states += [("tent_l", 1, [tl], None), ("tent_r", 1, [tr], None)]
    states += [("track", 1, [track("m")], None), ("track_l", 1, [track("l")], None), ("track_r", 1, [track("r")], None)]
    states += [(f"scoop_{p}", 1, [scoop(p)], None) for p in "tmb"]
    states += [("stack", 1, [stack(False)], None), ("stack_top", 1, [stack(True)], None), ("lug", 1, [lug()], None)]
    states += [(f"cable{k}", 1, [cable(k)], None) for k in range(2)]
    states.append(("sieve", 1, [sieve()], None))
    states += [("rib_l", 1, [rib(False, False)], None), ("rib_l_top", 1, [rib(False, True)], None), ("rib_r", 1, [rib(True, False)], None), ("rib_r_top", 1, [rib(True, True)], None)]
    states.append(("vertebra", 1, [vertebra()], None))
    states.append(("vertebra_s", 1, [vertebra(True)], None))
    sk = skull()
    states += [(f"skull_{r}{c}", 1, [sk[r][c]], None) for r in range(3) for c in range(3)]
    th = thopter()
    states += [(f"thopter_{r}{c}", 1, [th[r][c]], None) for r in range(2) for c in range(3)]
    write("saffra", T, states)


if __name__ == "__main__":
    main()
