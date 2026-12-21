#!/usr/bin/env python3
"""Draws what the seed ship FCV Dandelion is furnished with (docs/2026-12-20-space.md) into
client/public/assets/icons/vm/space/seedship.png. Every pixel is drawn here.

  seal_0 .. seal_8  the Free Colonies' seal let into the deck of the muster hall, three tiles by three: a dandelion
                    clock in a ring, some of its seeds already away (seal_0 is the top left tile, seal_8 the bottom right)
  holo_table        the bridge's chart table: a world and whatever orbits it, in light (4 frames)
  coolant_pylon     a column of cryogenic coolant between the sleepers, bubbles rising (4 frames)
  seed_bank         the gene bank: drawers of frozen seed and embryo behind frosted glass (2 frames)
  algae_tank        a tank of green algae that makes a little of the ship's air (4 frames)
  colony_banner     the Free Colonies' banner on a wall: a white dandelion clock on blue
  plaque            the ship's dedication plaque, in bronze
  memorial          a slate to the three seed ships sent before her: three seeds in gold, and their names
  voyage_clock      a wall screen that counted the voyage, stopped at arrival (2 frames)
  frost_1 .. 3      rime on a cold deck

Run it from anywhere: python3 tools/scripts/art/make_space_seedship_icons.py
"""
import json
import math
import os
import random

from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..")
OUT = os.path.join(ROOT, "client", "public", "assets", "icons", "vm", "space")
S = 32


def H(s, a=255):
    s = s.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), a)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(4))


class C:
    def __init__(self):
        self.im = Image.new("RGBA", (S, S), (0, 0, 0, 0))

    def px(self, x, y, c):
        if 0 <= x < S and 0 <= y < S:
            if c[3] < 255:
                base = self.im.getpixel((x, y))
                a = c[3] / 255
                if base[3] == 0:
                    self.im.putpixel((x, y), c)
                else:
                    self.im.putpixel((x, y), (int(base[0] * (1 - a) + c[0] * a), int(base[1] * (1 - a) + c[1] * a), int(base[2] * (1 - a) + c[2] * a), max(base[3], c[3])))
            else:
                self.im.putpixel((x, y), c)

    def rect(self, x0, y0, x1, y1, c):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                self.px(x, y, c)

    def line(self, x0, y0, x1, y1, c):
        n = max(abs(x1 - x0), abs(y1 - y0), 1)
        for i in range(n + 1):
            self.px(round(x0 + (x1 - x0) * i / n), round(y0 + (y1 - y0) * i / n), c)

    def disc(self, cx, cy, rx, ry, shade):
        """shade(nx, ny) gives the colour, nx and ny from -1 to 1 across the ellipse"""
        for y in range(int(cy - ry) - 1, int(cy + ry) + 2):
            for x in range(int(cx - rx) - 1, int(cx + rx) + 2):
                nx, ny = (x - cx) / rx, (y - cy) / ry
                if nx * nx + ny * ny <= 1.0:
                    self.px(x, y, shade(nx, ny))

    def outline(self, c):
        """A dark edge round everything drawn so far"""
        src = self.im.copy()
        for y in range(S):
            for x in range(S):
                if src.getpixel((x, y))[3] > 0:
                    continue
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < S and 0 <= ny < S and src.getpixel((nx, ny))[3] > 200:
                        self.im.putpixel((x, y), c)
                        break



STEEL = H("#8f99a6")
STEEL_HI = H("#cfd8e2")
STEEL_LO = H("#4b535e")
DARK = H("#262b33")
INK = H("#12161c")
CYAN = H("#59e0f0")
CYAN_HI = H("#c8fbff")
BLUE = H("#2f62a8")
BLUE_LO = H("#1d4179")
BLUE_HI = H("#5f93d8")
GOLD = H("#e8c24a")
GOLD_LO = H("#a8821f")
WHITE = H("#f4f7fb")


def seal():
    """The seal, 96 pixels square, cut into nine tiles"""
    N = 96
    im = Image.new("RGBA", (N, N), (0, 0, 0, 0))

    def px(x, y, c):
        x, y = int(round(x)), int(round(y))
        if 0 <= x < N and 0 <= y < N:
            base = im.getpixel((x, y))
            a = c[3] / 255
            if base[3] == 0 or c[3] == 255:
                im.putpixel((x, y), c)
            else:
                im.putpixel((x, y), (int(base[0] * (1 - a) + c[0] * a), int(base[1] * (1 - a) + c[1] * a), int(base[2] * (1 - a) + c[2] * a), max(base[3], c[3])))

    def line(x0, y0, x1, y1, c):
        n = int(max(abs(x1 - x0), abs(y1 - y0), 1))
        for i in range(n + 1):
            px(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, c)

    cx = cy = 47.5
    # The ring: a broad blue band between two gold lines, and a pale field inside it
    for y in range(N):
        for x in range(N):
            d = math.hypot(x - cx, y - cy)
            if d <= 46:
                if d > 44.6:
                    px(x, y, GOLD_LO)
                elif d > 39.5:
                    px(x, y, mix(BLUE, BLUE_HI, (cy - y) / 60 + 0.3))
                elif d > 38.2:
                    px(x, y, GOLD)
                else:
                    px(x, y, H("#dfe9f5", 150))
    # Twelve gold studs round the band, one for each of the Colonies
    for k in range(12):
        a = k * math.pi / 6 + math.pi / 12
        sx, sy = cx + math.cos(a) * 42.2, cy + math.sin(a) * 42.2
        for dx, dy in ((0, 0), (1, 0), (0, 1), (1, 1)):
            px(sx + dx - 0.5, sy + dy - 0.5, GOLD)
    # The stem, bent a little, and two leaves at its foot
    stem = H("#3f8a4c")
    stem_lo = H("#2a6236")
    hx, hy = 44.0, 38.0
    for i in range(0, 37):
        t = i / 36
        x = 50 - 6 * math.sin(t * math.pi / 2)
        y = 82 - i * (82 - hy) / 36
        px(x, y, stem)
        px(x + 1, y, stem_lo)
    for s in (-1, 1):
        for i in range(12):
            lx = 50 + s * i * 1.3
            ly = 82 - math.sin(i / 11 * math.pi) * 5 - i * 0.3
            px(lx, ly, stem)
            px(lx, ly + 1, stem_lo)
            if 2 < i < 10:
                px(lx, ly - 1, stem)
    # The clock: filaments out of the head, each ending in a tuft
    rnd = random.Random(7)
    gone = {2, 3, 4}
    for k in range(22):
        a = k * 2 * math.pi / 22 + 0.1
        if k in gone:
            continue
        r = 17 + rnd.random() * 3
        ex, ey = hx + math.cos(a) * r, hy + math.sin(a) * r
        line(hx, hy, ex, ey, BLUE_LO)
        for da in (-0.5, 0, 0.5):
            line(ex, ey, ex + math.cos(a + da) * 3, ey + math.sin(a + da) * 3, BLUE)
        px(ex, ey, GOLD)
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            if dx * dx + dy * dy <= 5:
                px(hx + dx, hy + dy, GOLD if dx + dy < 1 else GOLD_LO)
    # Three seeds away on the wind, toward the upper right
    for sx, sy, tilt in ((66, 26, -0.5), (74, 36, -0.2), (62, 14, -0.8)):
        line(sx, sy, sx - math.cos(tilt) * 6, sy - math.sin(tilt) * 6 + 4, BLUE_LO)
        for da in (-0.7, -0.2, 0.3, 0.8):
            line(sx, sy, sx + math.cos(tilt - 1.2 + da) * 4, sy + math.sin(tilt - 1.2 + da) * 4, BLUE)
        px(sx - math.cos(tilt) * 6, sy - math.sin(tilt) * 6 + 4, GOLD)
    return [im.crop((tx * 32, ty * 32, tx * 32 + 32, ty * 32 + 32)) for ty in range(3) for tx in range(3)]


def holo_table(t):
    c = C()
    # The table: a dark slab on a pedestal, seen from a little above
    c.rect(3, 15, 28, 25, DARK)
    c.rect(3, 15, 28, 16, STEEL_LO)
    c.rect(4, 26, 27, 29, INK)
    c.rect(4, 26, 27, 26, STEEL_LO)
    c.rect(7, 30, 24, 30, INK)
    # The emitter ring let into the top
    for a in range(0, 360, 6):
        x, y = 15.5 + math.cos(math.radians(a)) * 9, 20.5 + math.sin(math.radians(a)) * 3.6
        c.px(round(x), round(y), CYAN if (a // 6 + t) % 4 else CYAN_HI)
    for x in (5, 26):
        c.px(x, 24, H("#ff6b4a") if (t + x) % 2 else H("#7dff7d"))
    c.outline(INK)
    # The light above it: a world, banded, and its moon going round
    glow = [0.55, 0.7, 0.6, 0.75][t]
    for y in range(2, 18):
        for x in range(8, 24):
            d = math.hypot(x - 15.5, y - 9.5)
            if d <= 6.2:
                band = math.sin((y + t * 0.7) * 1.4) * 0.25
                lit = 0.5 - (x - 15.5) / 14 - (y - 9.5) / 14 + band
                col = mix(H("#1e8aa0"), CYAN_HI, lit)
                c.px(x, y, (col[0], col[1], col[2], int(255 * glow)))
    for a in range(0, 360, 8):
        x, y = 15.5 + math.cos(math.radians(a)) * 11, 9.5 + math.sin(math.radians(a)) * 3
        if math.sin(math.radians(a)) > -0.2 or abs(x - 15.5) > 6.4:
            c.px(round(x), round(y), (CYAN[0], CYAN[1], CYAN[2], 150))
    a = math.radians(t * 90 + 20)
    mx, my = 15.5 + math.cos(a) * 11, 9.5 + math.sin(a) * 3
    if math.sin(a) > -0.2 or abs(mx - 15.5) > 6.4:
        c.rect(round(mx), round(my), round(mx) + 1, round(my) + 1, WHITE)
    # The beam that holds it up
    for y in range(16, 20):
        for x in range(13, 19):
            if (x + y + t) % 2 == 0:
                c.px(x, y, (CYAN[0], CYAN[1], CYAN[2], 90))
    return c.im


def cylinder(c, x0, x1, y0, y1, liquid, liquid_hi, level, t, bubbles):
    """A glass column between two steel caps, with something in it up to a level"""
    w = x1 - x0
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            u = (x - x0) / w
            shade = 1 - abs(u - 0.35) * 1.6
            if y < level:
                col = mix(H("#3a4756"), H("#9fb4c8"), shade * 0.7)
                col = (col[0], col[1], col[2], 200)
            else:
                col = mix(liquid, liquid_hi, shade)
            c.px(x, y, col)
    for bx, by in bubbles:
        y = y1 - ((by + t * 5) % (y1 - level))
        c.px(x0 + bx, y, WHITE)
        c.px(x0 + bx, y - 1, mix(liquid_hi, WHITE, 0.5))
    c.rect(x0 + 2, y0, x0 + 2, y1, mix(liquid_hi, WHITE, 0.7))


def coolant_pylon(t):
    c = C()
    cylinder(c, 11, 20, 7, 24, H("#1b5fae"), H("#6fd0ff"), 8, t, [(3, 1), (6, 8), (4, 13), (7, 4)])
    # Caps: a collar above and a base below, with a ring of light on each
    c.rect(9, 3, 22, 6, STEEL)
    c.rect(9, 3, 22, 3, STEEL_HI)
    c.rect(11, 1, 20, 2, STEEL_LO)
    c.rect(9, 6, 22, 6, CYAN if t % 2 else CYAN_HI)
    c.rect(8, 25, 23, 29, STEEL)
    c.rect(8, 25, 23, 25, CYAN_HI if t % 2 else CYAN)
    c.rect(8, 29, 23, 29, STEEL_LO)
    c.rect(10, 27, 12, 27, H("#7dff7d"))
    c.px(20, 27, H("#ffb347") if t in (1, 2) else STEEL_LO)
    c.outline(INK)
    # Rime at its foot
    for x, y in ((7, 30), (9, 30), (12, 31), (16, 30), (20, 31), (23, 30), (24, 29), (6, 29)):
        c.px(x, y, H("#e8f6ff", 220))
    return c.im


def algae_tank(t):
    c = C()
    cylinder(c, 8, 23, 6, 25, H("#2c7a33"), H("#9be35a"), 9, t, [(3, 2), (7, 9), (11, 5), (13, 12), (5, 14)])
    # Strands of the stuff, swaying
    for k, x in enumerate((11, 15, 19)):
        for y in range(12, 25):
            sx = x + round(math.sin((y + t * 2 + k * 3) / 3.0))
            c.px(sx, y, H("#1c5a24"))
    c.rect(6, 2, 25, 5, STEEL)
    c.rect(6, 2, 25, 2, STEEL_HI)
    c.rect(13, 0, 18, 1, STEEL_LO)
    c.rect(6, 26, 25, 30, STEEL)
    c.rect(6, 26, 25, 26, STEEL_HI)
    c.rect(6, 30, 25, 30, STEEL_LO)
    c.rect(9, 28, 14, 28, H("#7dff7d"))
    c.px(22, 28, CYAN if t % 2 else STEEL_LO)
    c.outline(INK)
    return c.im


def seed_bank(t):
    c = C()
    c.rect(3, 2, 28, 29, STEEL)
    c.rect(3, 2, 28, 2, STEEL_HI)
    c.rect(3, 2, 3, 29, STEEL_HI)
    c.rect(28, 2, 28, 29, STEEL_LO)
    c.rect(3, 29, 28, 29, STEEL_LO)
    # A screen along the top: the count of what is kept
    c.rect(6, 4, 25, 7, INK)
    for i, x in enumerate(range(7, 25, 2)):
        c.px(x, 5 + (i * 7 + t) % 2, H("#7dff7d"))
    # Three rows of four drawers behind frosted glass, each with its light
    rnd = random.Random(3)
    for row in range(3):
        for col in range(4):
            x0, y0 = 5 + col * 6, 9 + row * 7
            c.rect(x0, y0, x0 + 4, y0 + 5, H("#b7dcea"))
            c.rect(x0, y0, x0 + 4, y0, H("#e9f8ff"))
            c.rect(x0 + 1, y0 + 2, x0 + 3, y0 + 4, mix(H("#4fa35a"), H("#c9a24a"), rnd.random()))
            lamp = H("#7dff7d") if (row * 4 + col + t) % 5 else H("#ffd34a")
            c.px(x0 + 4, y0 + 5, lamp)
            c.px(x0 + 1, y0 + 1, WHITE)
    c.outline(INK)
    for x, y in ((4, 30), (8, 30), (15, 30), (22, 30), (27, 30)):
        c.px(x, y, H("#e8f6ff", 200))
    return c.im


def colony_banner():
    c = C()
    for y in range(6, 30):
        for x in range(8, 24):
            tail = y - 24
            if tail > 0 and abs(x - 15.5) < tail * 1.2:
                continue
            fold = math.sin((x - 8) / 15 * math.pi * 3 + 0.6)
            col = mix(BLUE, BLUE_HI, fold * 0.5) if fold > 0 else mix(BLUE, BLUE_LO, -fold * 0.7)
            c.px(x, y, col)
    for y in range(6, 30):
        for x in (8, 23):
            if c.im.getpixel((x, y))[3]:
                c.px(x, y, WHITE)
    # The dandelion clock in white, and its stem
    for k in range(12):
        a = k * math.pi / 6
        c.line(round(15.5 + math.cos(a) * 1), round(13 + math.sin(a) * 1), round(15.5 + math.cos(a) * 5), round(13 + math.sin(a) * 5), WHITE)
    c.line(15, 18, 16, 24, H("#cfe0f5"))
    c.rect(15, 12, 16, 13, GOLD)
    # One seed away
    c.px(21, 8, WHITE)
    c.px(20, 9, WHITE)
    c.px(22, 7, GOLD)
    c.rect(6, 4, 25, 5, STEEL)
    c.rect(6, 4, 25, 4, STEEL_HI)
    for x in (5, 26):
        c.rect(x, 3, x, 6, STEEL_LO)
    return c.im


def plaque():
    c = C()
    bronze, hi, lo = H("#b9822f"), H("#e9c26a"), H("#6f4a17")
    c.rect(5, 9, 26, 23, bronze)
    c.rect(5, 9, 26, 9, hi)
    c.rect(5, 9, 5, 23, hi)
    c.rect(26, 9, 26, 23, lo)
    c.rect(5, 23, 26, 23, lo)
    for x, y in ((6, 10), (25, 10), (6, 22), (25, 22)):
        c.px(x, y, lo)
    # The name, large, and four lines under it
    c.rect(9, 12, 22, 13, lo)
    for y, x0, x1 in ((16, 8, 23), (18, 10, 21), (20, 8, 19)):
        for x in range(x0, x1 + 1):
            if (x * 3 + y) % 5:
                c.px(x, y, lo)
    # A small dandelion in the corner
    c.px(23, 20, hi)
    c.px(22, 19, hi)
    c.px(24, 19, hi)
    c.px(23, 21, lo)
    c.outline(INK)
    return c.im


def memorial():
    c = C()
    slate, hi, lo = H("#3d4654"), H("#5a6677"), H("#262d38")
    c.rect(6, 5, 25, 26, slate)
    c.rect(6, 5, 25, 5, hi)
    c.rect(6, 5, 6, 26, hi)
    c.rect(25, 5, 25, 26, lo)
    c.rect(6, 26, 25, 26, lo)
    # Three seeds, each with its tuft, one for each ship that was never heard from
    for i, x in enumerate((10, 15, 20)):
        y = 9 + (1 if i == 1 else 0)
        for dx, dy in ((-2, -1), (-1, -2), (0, -2), (1, -2), (2, -1)):
            c.px(x + dx, y + dy, H("#dfe9f5"))
        c.line(x, y - 1, x, y + 3, H("#b9c6d6"))
        c.px(x, y + 4, GOLD)
        c.px(x, y + 5, GOLD_LO)
    # Their names, cut small
    for y, x0, x1 in ((17, 9, 22), (20, 9, 20), (23, 9, 23)):
        for x in range(x0, x1 + 1):
            if (x * 5 + y) % 7 > 1:
                c.px(x, y, H("#c9d3e0"))
    c.outline(INK)
    return c.im


SEG = {"0": "abcdef", "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc", "5": "afgcd", "6": "afgedc", "7": "abc", "8": "abcdefg", "9": "abfgcd"}


def digit(c, x, y, ch, col):
    """A seven-segment digit three pixels wide and five tall"""
    on = SEG[ch]
    if "a" in on:
        c.rect(x, y, x + 2, y, col)
    if "g" in on:
        c.rect(x, y + 2, x + 2, y + 2, col)
    if "d" in on:
        c.rect(x, y + 4, x + 2, y + 4, col)
    if "f" in on:
        c.rect(x, y, x, y + 2, col)
    if "b" in on:
        c.rect(x + 2, y, x + 2, y + 2, col)
    if "e" in on:
        c.rect(x, y + 2, x, y + 4, col)
    if "c" in on:
        c.rect(x + 2, y + 2, x + 2, y + 4, col)


def voyage_clock(t):
    c = C()
    c.rect(3, 8, 28, 23, STEEL_LO)
    c.rect(3, 8, 28, 8, STEEL)
    c.rect(4, 9, 27, 22, INK)
    for i, ch in enumerate("0000"):
        digit(c, 6 + i * 5 + (1 if i > 1 else 0), 11, ch, CYAN)
    if t == 0:
        c.px(16, 12, CYAN_HI)
        c.px(16, 14, CYAN_HI)
    # The voyage, as a bar, all of it run
    c.rect(6, 19, 25, 20, H("#1f5a35"))
    c.rect(6, 19, 25, 19, H("#7dff7d"))
    c.px(25, 19, WHITE if t else H("#7dff7d"))
    c.px(25, 20, WHITE if t else H("#1f5a35"))
    c.outline(INK)
    return c.im


def frost(seed):
    c = C()
    rnd = random.Random(seed)
    # Rime creeping in from two edges
    edges = rnd.sample(["n", "s", "e", "w"], 2)
    for _ in range(170):
        e = rnd.choice(edges)
        d = abs(rnd.gauss(0, 4.5))
        along = rnd.randrange(S)
        x, y = {"n": (along, d), "s": (along, S - 1 - d), "w": (d, along), "e": (S - 1 - d, along)}[e]
        a = int(max(40, 190 - d * 16))
        c.px(int(x), int(y), (232, 246, 255, a))
    for _ in range(5):
        x, y = rnd.randrange(4, 28), rnd.randrange(4, 28)
        for dx, dy in ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)):
            c.px(x + dx, y + dy, (232, 246, 255, 90 if dx or dy else 170))
    return c.im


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
    print("wrote", name, list(meta["states"]))


if __name__ == "__main__":
    write("seedship", S, [
        *[("seal_%d" % i, 1, [tile], None) for i, tile in enumerate(seal())],
        ("holo_table", 1, [holo_table(t) for t in range(4)], 3),
        ("coolant_pylon", 1, [coolant_pylon(t) for t in range(4)], 4),
        ("seed_bank", 1, [seed_bank(t) for t in range(2)], 8),
        ("algae_tank", 1, [algae_tank(t) for t in range(4)], 4),
        ("colony_banner", 1, [colony_banner()], None),
        ("plaque", 1, [plaque()], None),
        ("memorial", 1, [memorial()], None),
        ("voyage_clock", 1, [voyage_clock(t) for t in range(2)], 6),
        ("frost_1", 1, [frost(1)], None),
        ("frost_2", 1, [frost(2)], None),
        ("frost_3", 1, [frost(5)], None),
    ])
