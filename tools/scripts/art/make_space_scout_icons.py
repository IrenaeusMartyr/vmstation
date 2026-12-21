#!/usr/bin/env python3
"""Draws what the Lizard Empire's scout ship is furnished with (docs/2026-12-20-space.md, row 24) into
client/public/assets/icons/vm/space/scout.png. Every pixel is drawn here.

  sun_banner    the Empire's banner on a wall: green cloth, a gold sun and a talon across it
  basking_lamp  a heat lamp on a bronze stand, its element glowing (3 frames)
  brazier       a bronze bowl of coals on three legs (4 frames)
  wall_skull    a horned skull on a wooden plaque
  hide_rug      a goliath's hide, laid flat
  war_drum      a hide drum in a bronze frame
  orrery        a brass orrery: a lit sun and the sector's four worlds on their rings (8 frames)

Run it from anywhere: python3 tools/scripts/art/make_space_scout_icons.py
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


BRONZE = H("#b9822f")
BRONZE_HI = H("#e9c26a")
BRONZE_LO = H("#6f4a17")
GOLD = H("#f2cf4a")
GOLD_LO = H("#b8891f")
INK = H("#1c140c")


def sun_banner():
    c = C()
    green, green_lo, green_hi = H("#2f7d4a"), H("#1f5a35"), H("#48a065")
    # The cloth, with a swallow tail and three soft folds
    for y in range(6, 30):
        for x in range(8, 24):
            tail = y - 24
            if tail > 0 and abs(x - 15.5) < tail * 1.2:
                continue
            fold = math.sin((x - 8) / 15 * math.pi * 3 + 0.6)
            col = mix(green, green_hi, fold * 0.5) if fold > 0 else mix(green, green_lo, -fold * 0.6)
            if y > 26:
                col = mix(col, green_lo, 0.4)
            c.px(x, y, col)
    # Gold edging down both sides and along the top
    for y in range(6, 30):
        for x in (8, 23):
            if c.im.getpixel((x, y))[3]:
                c.px(x, y, GOLD_LO)
    c.rect(8, 6, 23, 6, GOLD_LO)
    # The sun: a disc with eight rays
    for k in range(8):
        a = k * math.pi / 4
        c.line(round(15.5 + math.cos(a) * 3), round(15 + math.sin(a) * 3), round(15.5 + math.cos(a) * 6), round(15 + math.sin(a) * 6), GOLD_LO)
    c.disc(15.5, 15, 3.4, 3.4, lambda nx, ny: mix(GOLD, BRONZE_HI, 0.5) if nx + ny < -0.5 else GOLD)
    # The talon across it
    c.line(10, 21, 20, 10, H("#f7efe0"))
    c.line(11, 21, 21, 10, H("#c9bfa8"))
    c.px(21, 9, H("#f7efe0"))
    # The rod it hangs from
    c.rect(6, 4, 25, 5, BRONZE)
    c.rect(6, 4, 25, 4, BRONZE_HI)
    for x in (5, 26):
        c.rect(x, 3, x, 6, BRONZE_LO)
    c.outline(INK)
    return c.im


def basking_lamp(t):
    c = C()
    glow = [0.55, 0.8, 1.0][t]
    # The light it throws, under everything else
    for y in range(11, 30):
        for x in range(4, 28):
            d = abs(x - 15.5) / (3 + (y - 11) * 0.62)
            if d < 1:
                c.px(x, y, (255, 150, 40, int(70 * glow * (1 - d) * (1 - (y - 11) / 22))))
    # The foot, the pole and the hood
    c.rect(11, 28, 20, 29, BRONZE_LO)
    c.rect(12, 27, 19, 27, BRONZE)
    c.rect(15, 11, 16, 27, BRONZE)
    c.rect(15, 11, 15, 27, BRONZE_HI)
    for y in range(4, 10):
        w = 3 + (y - 4)
        for x in range(16 - w, 16 + w):
            c.px(x, y, mix(BRONZE_HI, BRONZE_LO, (x - (16 - w)) / (2 * w)))
    c.rect(8, 9, 23, 9, BRONZE_LO)
    # The element
    c.rect(10, 10, 21, 10, mix(H("#ff6a1a"), H("#fff2a8"), glow))
    c.rect(12, 11, 19, 11, mix(H("#c2410c"), H("#ffb347"), glow))
    c.outline(INK)
    return c.im


def brazier(t):
    c = C()
    rnd = random.Random(40 + t)
    # The glow
    for y in range(2, 18):
        for x in range(6, 26):
            d = math.hypot((x - 15.5) / 9, (y - 12) / 9)
            if d < 1:
                c.px(x, y, (255, 140, 30, int(55 * (1 - d))))
    # Flames
    for k in range(5):
        fx = 11 + k * 2 + rnd.randint(-1, 1)
        fh = rnd.randint(3, 7)
        for i in range(fh):
            col = mix(H("#fff2a8"), H("#ff6a1a"), i / fh)
            c.px(fx, 13 - i, col)
            if i < fh - 2:
                c.px(fx + 1, 13 - i, mix(col, H("#c2410c"), 0.4))
    # Coals
    for x in range(9, 23):
        c.px(x, 14, rnd.choice([H("#ff8a1f"), H("#c2410c"), H("#5a1a0a"), H("#ffcf5a")]))
        c.px(x, 15, rnd.choice([H("#7a2408"), H("#3a1206"), H("#c2410c")]))
    # The bowl and its legs
    c.disc(15.5, 18.5, 9, 4.5, lambda nx, ny: mix(BRONZE_HI, BRONZE_LO, (nx + 1) / 2 * 0.8 + max(0, ny) * 0.3))
    c.rect(7, 15, 24, 16, BRONZE)
    c.rect(7, 15, 24, 15, BRONZE_HI)
    for x0, lean in ((9, -1), (15, 0), (22, 1)):
        for y in range(22, 30):
            c.px(x0 + (lean if y > 26 else 0), y, BRONZE_LO if x0 != 15 else BRONZE)
    c.outline(INK)
    return c.im


def wall_skull():
    c = C()
    wood, wood_lo = H("#7a4a22"), H("#4f2d12")
    # The plaque: a shield of dark wood
    for y in range(5, 29):
        half = 9 if y < 20 else max(1, 9 - (y - 20))
        for x in range(16 - half, 16 + half):
            c.px(x, y, wood if (x + y) % 5 else wood_lo)
    bone, bone_lo = H("#efe6cf"), H("#b7aa8a")
    # Horns sweeping up and out
    for side in (-1, 1):
        for i in range(8):
            c.px(15 + side * (4 + i) + (1 if side > 0 else 0), 11 - int(i * i / 9), bone if i < 6 else bone_lo)
            c.px(15 + side * (4 + i) + (1 if side > 0 else 0), 12 - int(i * i / 9), bone_lo)
    # The skull, long in the muzzle
    c.disc(15.5, 13, 4.5, 4, lambda nx, ny: bone if nx < 0.4 else bone_lo)
    for y in range(16, 24):
        w = 3 - (y - 16) // 3
        c.rect(16 - w, y, 15 + w, y, bone if y % 2 else mix(bone, bone_lo, 0.5))
    for x in (13, 18):
        c.rect(x - 1, 12, x, 14, INK)
    c.px(15, 21, INK)
    c.px(16, 21, INK)
    for x in range(14, 18):
        c.px(x, 23, bone_lo if x % 2 else INK)
    c.outline(INK)
    return c.im


def hide_rug():
    c = C()
    rnd = random.Random(7)
    plate, plate_lo, plate_hi = H("#6b5a52"), H("#463a35"), H("#8c7a70")
    # A pelt: a long body, four legs splayed, a ragged edge
    for y in range(3, 30):
        for x in range(3, 29):
            body = ((x - 15.5) / 7.5) ** 2 + ((y - 16) / 12.5) ** 2 < 1
            legs = any(((x - lx) / 4.2) ** 2 + ((y - ly) / 3.2) ** 2 < 1 for lx, ly in ((6, 8), (25, 8), (6, 24), (25, 24)))
            if (body or legs) and rnd.random() > 0.04:
                col = plate
                if (x // 3 + y // 4) % 2 == 0:
                    col = plate_hi
                if abs(x - 15.5) < 1:
                    col = plate_lo
                c.px(x, y, col)
    # Rows of the plates across the back
    for y in range(6, 27, 4):
        for x in range(10, 22):
            if c.im.getpixel((x, y))[3]:
                c.px(x, y, plate_lo)
    c.outline(H("#2a211d"))
    return c.im


def war_drum():
    c = C()
    hide, hide_lo = H("#d9c39a"), H("#a88f66")
    # The shell: a barrel in bronze bands
    for y in range(10, 28):
        bulge = 1 - ((y - 19) / 10) ** 2
        half = int(8 + 2 * bulge)
        for x in range(16 - half, 16 + half):
            band = y in (12, 13, 24, 25)
            base = BRONZE if band else H("#7a3b1d")
            c.px(x, y, mix(mix(base, BRONZE_HI if band else H("#a8532a"), 0.5), mix(base, INK, 0.5), (x - (16 - half)) / (2 * half)))
    # Lacing between the bands
    for k in range(5):
        x = 8 + k * 4
        c.line(x, 14, x + 2, 23, hide_lo)
        c.line(x + 2, 14, x, 23, hide_lo)
    # The head
    c.disc(15.5, 9.5, 8.5, 3.5, lambda nx, ny: hide if nx * nx + ny * ny < 0.7 else hide_lo)
    c.disc(15.5, 9.5, 3, 1.2, lambda nx, ny: mix(hide, hide_lo, 0.5))
    # Two sticks laid across it
    c.line(9, 6, 20, 10, H("#5a3a1a"))
    c.line(22, 5, 12, 10, H("#5a3a1a"))
    c.px(20, 10, H("#efe6cf"))
    c.px(12, 10, H("#efe6cf"))
    c.outline(INK)
    return c.im


def orrery(t, frames=8):
    """A brass orrery: a gold sun on a stand and the sector's four worlds going round it, on two rings"""
    cx, cy = 15.5, 12.0
    rings = ((8.0, 3.2), (13.5, 5.6))
    # Green Verdance and white Isenmark on the inner ring, purple Vesper and orange Saffra on the outer
    worlds = ((H("#5fb85a"), 0, 0.10), (H("#e8f1f6"), 0, 0.60), (H("#b06ad8"), 1, 0.85), (H("#f0a23c"), 1, 0.35))
    turns = (2, 1)

    def half(front):
        c = C()
        for rx, ry in rings:
            for i in range(120):
                a = i / 120 * math.tau
                if (math.sin(a) > 0) == front:
                    c.px(round(cx + math.cos(a) * rx), round(cy + math.sin(a) * ry), BRONZE_HI if front else BRONZE_LO)
        for col, r, start in worlds:
            rx, ry = rings[r]
            a = (start + t / frames * turns[r]) * math.tau
            if (math.sin(a) > 0) != front:
                continue
            x, y = round(cx + math.cos(a) * rx), round(cy + math.sin(a) * ry)
            c.rect(x, y - 2, x + 1, y + 1, INK)
            c.rect(x - 1, y - 1, x + 2, y, INK)
            c.px(x, y - 1, mix(col, H("#ffffff"), 0.45))
            c.px(x + 1, y - 1, col)
            c.px(x, y, col)
            c.px(x + 1, y, mix(col, INK, 0.35))
        return c.im

    # The stand: three feet, a turned column and the cup the sun sits in
    c = C()
    c.line(15, 20, 9, 29, BRONZE_LO)
    c.line(16, 20, 22, 29, BRONZE_LO)
    c.rect(15, 15, 16, 28, BRONZE)
    c.rect(15, 15, 15, 28, BRONZE_HI)
    c.rect(13, 28, 18, 29, BRONZE_LO)
    c.rect(8, 29, 10, 30, BRONZE)
    c.rect(21, 29, 23, 30, BRONZE)
    c.rect(14, 21, 17, 22, BRONZE_HI)
    c.rect(13, 16, 18, 16, BRONZE_LO)
    # The sun, which is lit from inside
    glow = 0.5 + 0.5 * math.sin(t / frames * math.tau * 2)
    c.disc(cx, cy, 3.4, 3.4, lambda nx, ny: mix(mix(GOLD, H("#fff6c8"), 0.45 + 0.35 * glow), GOLD_LO, max(0.0, nx * 0.5 + ny * 0.7)))
    c.outline(INK)
    out = half(False)
    out.alpha_composite(c.im)
    out.alpha_composite(half(True))
    return out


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
    write("scout", S, [
        ("sun_banner", 1, [sun_banner()], None),
        ("basking_lamp", 1, [basking_lamp(t) for t in (0, 1, 2, 1)], 4),
        ("brazier", 1, [brazier(t) for t in range(4)], 2),
        ("wall_skull", 1, [wall_skull()], None),
        ("hide_rug", 1, [hide_rug()], None),
        ("war_drum", 1, [war_drum()], None),
        ("orrery", 1, [orrery(t) for t in range(8)], 3),
    ])
