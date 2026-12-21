#!/usr/bin/env python3
"""Draws what the Syndicate's survey vessel Long Division carries that nothing else does
(docs/2026-12-20-space.md) into client/public/assets/icons/vm/space/surveyor.png. Every pixel is drawn here.

  intercept_set  the listening post: tape reels turning, a green trace, a whip aerial (4 frames)
  sample_cage    a sealed lab cage with a bottle in it, and what is left in the bottle glowing orange (4 frames)
  claims_chart   a board on a wall: four worlds, pins, and red string between them
  burn_bin       a steel drum of embers, for whatever the court must never see (4 frames)

Run it from anywhere: python3 tools/scripts/art/make_space_surveyor_icons.py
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
        """A dark edge round everything solid drawn so far"""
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


# Plastitanium, and the Syndicate's red
HULL = H("#3d4149")
HULL_HI = H("#646b77")
HULL_LO = H("#24272d")
RED = H("#b3262a")
RED_HI = H("#ee5a55")
INK = H("#0d0e11")
ORANGE = H("#ff8a1f")
ORANGE_HI = H("#ffd27a")


def intercept_set(t):
    c = C()
    # The whip aerial, and the lamp on its tip
    c.line(24, 9, 27, 2, H("#8d949f"))
    c.px(27, 1, RED_HI if t % 2 == 0 else H("#5a1416"))
    # The cabinet: a lit top edge and a front that darkens to the right
    c.rect(4, 8, 27, 10, HULL_HI)
    c.rect(4, 8, 27, 8, H("#8a919d"))
    for x in range(4, 28):
        for y in range(11, 28):
            c.px(x, y, mix(HULL, HULL_LO, (x - 4) / 30 + (y - 11) / 40))
    c.rect(4, 11, 27, 11, RED)
    c.rect(4, 27, 27, 27, HULL_LO)
    # Two reels, and the tape run between them
    c.line(8, 13, 19, 13, H("#6b4a2f"))
    for cx in (9.5, 18.5):
        c.disc(cx, 16.5, 3.6, 3.6, lambda nx, ny: H("#6b4a2f") if nx * nx + ny * ny > 0.45 else H("#1b1c20"))
        c.disc(cx, 16.5, 1.1, 1.1, lambda nx, ny: H("#c9ced6"))
        a = t * math.pi / 4 + (0 if cx < 12 else 0.6)
        for k in range(3):
            b = a + k * 2 * math.pi / 3
            c.px(round(cx + 2.2 * math.cos(b)), round(16.5 + 2.2 * math.sin(b)), H("#c9ced6"))
    # Three lamps down the right: one is always the one that is listening
    for k, y in enumerate((14, 16, 18)):
        c.px(24, y, H("#5dfc8a") if k == t % 3 else H("#1f4a2c"))
        c.px(25, y, HULL_LO)
    # The scope, and the carrier on it
    c.rect(6, 21, 17, 26, H("#06140b"))
    c.rect(6, 21, 17, 21, H("#0f2a18"))
    for x in range(7, 17):
        y = 23.5 + 1.6 * math.sin((x + t * 2.5) * 0.9) * (0.4 + 0.6 * math.sin((x - 7) / 9 * math.pi))
        c.px(x, round(y), H("#5dfc8a"))
    # The speaker
    for y in (21, 23, 25):
        c.rect(20, y, 25, y, H("#15171b"))
    c.px(19, 26, RED_HI)
    c.outline(INK)
    return c.im


def sample_cage(t):
    c = C()
    pulse = (0.0, 0.5, 1.0, 0.5)[t % 4]
    # Cap and base, the base in hazard stripes with the tag hung on it
    c.rect(6, 4, 25, 6, HULL)
    c.rect(6, 4, 25, 4, HULL_HI)
    c.rect(6, 24, 25, 28, HULL)
    for x in range(6, 26):
        for y in range(25, 28):
            c.px(x, y, H("#e8c21a") if ((x + y) // 2) % 2 == 0 else H("#1a1a1a"))
    c.rect(6, 28, 25, 28, HULL_LO)
    c.rect(9, 24, 12, 26, H("#ece8dc"))
    c.rect(10, 25, 11, 25, RED)
    # The glass, and the corner posts that hold it
    c.rect(7, 7, 24, 23, H("#9fd0e8", 56))
    c.rect(7, 7, 7, 23, H("#5c6470"))
    c.rect(24, 7, 24, 23, H("#5c6470"))
    # What is left of sample 3: a stoppered bottle, mostly empty, and brighter than it should be
    c.disc(15.5, 18.5, 7.5, 6.5, lambda nx, ny: (ORANGE[0], ORANGE[1], ORANGE[2], int((1 - (nx * nx + ny * ny)) * (50 + 70 * pulse))))
    c.rect(13, 15, 18, 22, H("#dcefff", 150))
    c.rect(13, 15, 13, 22, H("#f4fbff", 220))
    c.rect(18, 15, 18, 22, H("#8fb4cc", 220))
    c.rect(15, 12, 16, 14, H("#dcefff", 190))
    c.rect(15, 10, 16, 11, H("#8a5a2b"))
    c.rect(14, 20, 17, 22, mix(ORANGE, ORANGE_HI, pulse * 0.7))
    c.rect(14, 20, 17, 20, mix(ORANGE_HI, H("#ffffff"), pulse * 0.5))
    c.px(15, 18 - (t % 4), mix(ORANGE, ORANGE_HI, 0.6))
    # Light across the pane
    c.line(9, 16, 13, 9, H("#ffffff", 120))
    c.line(10, 19, 12, 16, H("#ffffff", 70))
    c.line(21, 22, 23, 18, H("#ffffff", 60))
    c.outline(INK)
    return c.im


def claims_chart():
    c = C()
    rng = random.Random(7)
    # A cork frame round a chart of the dark
    c.rect(3, 6, 28, 25, H("#5b4630"))
    c.rect(3, 6, 28, 6, H("#7d6344"))
    c.rect(4, 7, 27, 24, H("#121826"))
    for _ in range(16):
        c.px(rng.randint(5, 26), rng.randint(8, 23), H("#4b5670"))
    worlds = [((8, 11), H("#4fae4a"), H("#9be08a")), ((22, 10), H("#cfe2ee"), H("#ffffff")), ((9, 20), H("#8d4fc0"), H("#c79af0")), ((23, 20), H("#d98a2b"), H("#ffcf7a"))]
    # String first, so the worlds sit on it
    pins = [w[0] for w in worlds]
    for a, b in ((0, 1), (1, 3), (3, 2), (2, 0)):
        c.line(pins[a][0], pins[a][1], pins[b][0], pins[b][1], RED)
    for (x, y), base, hi in worlds:
        c.disc(x, y, 2.4, 2.4, lambda nx, ny, base=base, hi=hi: mix(hi, base, (nx + ny + 1.2) / 1.6))
        c.px(x, y, H("#f4f4f4"))
    # The station, ringed, and a note pinned under it; one world has its marker already
    c.rect(15, 14, 16, 15, H("#58c7e8"))
    for k in range(16):
        a = k * math.pi / 8
        c.px(round(15.5 + 3.4 * math.cos(a)), round(14.5 + 3.4 * math.sin(a)), RED_HI)
    c.line(18, 17, 22, 19, RED)
    c.rect(13, 20, 18, 22, H("#ece8dc"))
    c.rect(14, 21, 17, 21, H("#7a7468"))
    c.px(15, 20, RED)
    c.line(24, 16, 24, 18, H("#c9ced6"))
    c.rect(25, 16, 26, 17, RED)
    c.outline(INK)
    return c.im


def burn_bin(t):
    c = C()
    rng = random.Random(40 + t)
    steel, steel_hi, steel_lo = H("#5b5f66"), H("#9aa0aa"), H("#2c2e33")
    # The drum, scorched toward its top, with draught holes that show the fire
    for y in range(11, 28):
        for x in range(9, 23):
            u = (x - 9) / 13
            col = mix(steel_hi, steel, abs(u - 0.3) * 3.2) if abs(u - 0.3) < 0.3 else mix(steel, steel_lo, (abs(u - 0.3) - 0.3) * 2.4)
            c.px(x, y, mix(col, H("#1a1410"), max(0, (15 - y) / 6)))
    for y in (17, 23):
        c.rect(9, y, 22, y, steel_lo)
    for x in (12, 16, 20):
        c.px(x, 20, mix(ORANGE, ORANGE_HI, rng.random()))
        c.px(x, 21, H("#7a2a0a"))
    # The mouth: embers, and a page that has not caught yet
    c.disc(15.5, 10.5, 7, 2.6, lambda nx, ny: H("#1a0f0a") if nx * nx + ny * ny < 0.72 else steel_lo)
    for _ in range(11):
        x, y = rng.randint(11, 20), rng.randint(9, 11)
        c.px(x, y, mix(H("#c63a0c"), ORANGE_HI, rng.random()))
    c.rect(11, 6, 14, 9, H("#ece8dc"))
    c.line(11, 9, 14, 9, H("#3a2a1c"))
    c.px(14, 6, H("#3a2a1c"))
    c.rect(12, 7, 13, 7, H("#7a7468"))
    # Two tongues of flame, never the same twice, and what goes up from them
    for cx, h in ((17, 4 + (t % 2)), (19, 3 + ((t + 1) % 3))):
        for k in range(h):
            c.px(cx + (1 if (k + t) % 3 == 0 else 0), 9 - k, mix(ORANGE_HI, H("#d6400c"), k / max(1, h - 1)))
        c.px(cx, 9, H("#fff3c4"))
    for k in range(3):
        c.px(16 + ((t + k) % 3), 3 - k + (t % 2), H("#8a8a8a", 120 - k * 30))
    c.outline(INK)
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
    write("surveyor", S, [
        ("intercept_set", 1, [intercept_set(t) for t in range(4)], 3),
        ("sample_cage", 1, [sample_cage(t) for t in range(4)], 4),
        ("claims_chart", 1, [claims_chart()], None),
        ("burn_bin", 1, [burn_bin(t) for t in range(4)], 2),
    ])
