#!/usr/bin/env python3
"""Draws what the Syndicate's survey vessel Long Division carries that nothing else does
(docs/2026-12-20-space.md) into client/public/assets/icons/vm/space/surveyor.png. Every pixel is drawn here.

  intercept_set  the listening post: tape reels turning, a green trace, a whip aerial (4 frames)
  sample_cage    a sealed lab cage with a bottle in it, and what is left in the bottle glowing orange (4 frames)
  claims_chart   a board on a wall: four worlds, pins, and red string between them
  burn_bin       a steel drum of embers, for whatever the court must never see (4 frames)

and, for the auditors in front and what is behind them (docs/2026-12-21-frontier.md):

  ledgers        a bookcase of black ledgers, every one the same
  casedoor       the bookcase that is a door, with one brass spine worn bright: shut, opening, open, closing
  panel          a bolted service panel that is another: shut, opening, open, closing
  mirror         a pane that is a mirror from one side: mostly shine, with a light going across it (6 frames)
  forms_press    a small press that stamps out official paper, and the same at work (4 frames)
  costume_rail   other people's uniforms on a rail, with their hats on the shelf over it
  mast_whips     the antenna farm: three whips, a dish on a post, and a ladder of dipoles, each with its lamp
  mast_dish
  mast_ladder
  firm_0..3      the firm's name on a brass board four tiles long: LONG DIVISION AND CO, CHARTERED AUDITORS
  poster_tells   notices for a waiting room
  poster_receipt
  poster_round
  certificate
  partner_0..2   portraits of the partners: Long, who is; Division, who is in two; and the Co, who isn't there
  inlay_0..3     the long division sign in brass, let into a floor, two tiles by two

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


# ---- the auditors in front, and what is behind them ----
WOOD, WOOD_HI, WOOD_LO = H("#6e3a1e"), H("#a8592c"), H("#3a1c0f")
BRASS, BRASS_HI, BRASS_LO = H("#c99a3e"), H("#ffe39a"), H("#7a5520")
PAPER = H("#ece8dc")

FONT = {
    "A": "010101111101101", "B": "110101110101110", "C": "011100100100011", "D": "110101101101110", "E": "111100110100111",
    "F": "111100110100100", "G": "011100101101011", "H": "101101111101101", "I": "111010010010111", "K": "101101110101101",
    "L": "100100100100111", "N": "110101101101101", "O": "010101101101010", "P": "110101110100100", "R": "110101110101101",
    "S": "011100010001110", "T": "111010010010010", "U": "101101101101011", "V": "101101101101010", "W": "101101101111101",
    "Y": "101101010010010", "M": "101111111101101", " ": "000000000000000", ".": "000000000000010",
}


def text(c, x, y, words, col):
    """Three by five letters, a pixel apart"""
    for ch in words:
        for i, b in enumerate(FONT[ch]):
            if b == "1":
                c.px(x + i % 3, y + i // 3, col)
        x += 4


def shelves(clue=False):
    """The library's own bookcase in shape, with the firm's ledgers in it"""
    c = C()
    for y in range(32):
        for x in range(32):
            c.px(x, y, mix(WOOD, WOOD_LO, abs(x - 13) / 26))
    c.rect(0, 0, 31, 3, WOOD_HI)
    c.rect(0, 0, 31, 0, H("#c9763f"))
    c.rect(0, 4, 31, 5, WOOD_LO)
    c.rect(4, 8, 27, 28, H("#0c0706"))
    for x in (0, 31):
        c.rect(x, 0, x, 31, WOOD_LO)
    c.rect(3, 7, 3, 28, WOOD_LO)
    c.rect(28, 7, 28, 28, WOOD_LO)
    for y in (17, 27):
        c.rect(4, y, 27, y, WOOD_HI)
        c.rect(4, y + 1, 27, y + 1, WOOD)
    rng = random.Random(12)
    for top, foot in ((10, 16), (20, 26)):
        x = 5
        while x < 26:
            w = 2 if rng.random() < 0.7 else 3
            tall = top + (1 if rng.random() < 0.25 else 0)
            cloth = rng.choice((H("#4a4d59"), H("#3b3d46"), H("#52434a")))
            for i in range(w):
                c.rect(x + i, tall, x + i, foot, mix(cloth, H("#1b1c21"), i / w))
            # A red label on each, not quite in line, and now and then one with nothing on it
            if rng.random() < 0.8:
                c.rect(x, tall + 2, x, tall + 3, RED)
            x += w + (1 if rng.random() < 0.2 else 0)
    if clue:
        # Volume seven has been pulled out a great many times
        c.rect(14, 19, 16, 26, BRASS_LO)
        c.rect(14, 19, 15, 26, BRASS)
        c.rect(14, 20, 14, 24, BRASS_HI)
        c.rect(14, 21, 16, 21, RED)
    c.rect(1, 29, 30, 31, WOOD_LO)
    c.rect(1, 29, 30, 29, WOOD)
    return c.im


def slid(im, k):
    """A door drawn shut, run k pixels along its rail into the wall"""
    o = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    if k < 26:
        d = C()
        d.im = o
        d.rect(32 - k, 0, 31, 31, H("#08090b", 150))
    o.paste(im.crop((k, 0, 32, 32)), (0, 0))
    c = C()
    c.im = o
    c.rect(31 - k, 0, 31 - k, 31, H("#0d0e11"))
    # The runner it goes on
    c.rect(32 - k, 30, 31, 30, H("#8a919d"))
    c.rect(32 - k, 31, 31, 31, H("#2b2e35"))
    return c.im


def panel():
    """A piece of the bulkhead that is bolted on, and not very"""
    c = C()
    c.rect(0, 0, 31, 31, HULL_LO)
    for y in range(1, 31):
        for x in range(1, 31):
            c.px(x, y, mix(H("#4c515b"), H("#33373f"), y / 31))
    c.rect(1, 1, 30, 1, HULL_HI)
    c.rect(1, 1, 1, 30, HULL_HI)
    c.rect(3, 3, 28, 28, H("#23262c"))
    for y in range(4, 28):
        c.rect(4, y, 27, y, mix(H("#565c67"), H("#3d424b"), y / 28))
    # Louvres, warm behind
    for y in range(8, 17, 2):
        c.rect(8, y, 23, y, H("#16181c"))
        c.rect(8, y + 1, 23, y + 1, H("#6d7480"))
    c.px(11, 10, H("#7a2a24"))
    c.px(12, 10, H("#b3463a"))
    c.px(13, 10, H("#7a2a24"))
    # Four bolts: three painted over, one bright, and a scuffed edge under it
    for x, y in ((6, 6), (25, 6), (6, 25)):
        c.rect(x, y, x + 1, y + 1, H("#2b2e35"))
    c.rect(24, 24, 26, 26, H("#c9ced6"))
    c.px(25, 25, H("#3d424b"))
    c.line(20, 27, 26, 21, H("#8a919d", 150))
    c.rect(9, 20, 18, 24, H("#e8c21a"))
    c.rect(10, 21, 17, 21, H("#2a2208"))
    c.rect(10, 23, 15, 23, H("#2a2208"))
    return c.im


def mirror(t):
    """Set in the bulkhead: from the lit side it is only ever yourself"""
    c = C()
    c.rect(0, 0, 31, 31, HULL_LO)
    c.rect(1, 1, 30, 30, HULL)
    c.rect(1, 1, 30, 1, HULL_HI)
    c.rect(3, 3, 28, 28, INK)
    for y in range(4, 28):
        for x in range(4, 28):
            u = (x + y - 8) / 46
            c.px(x, y, mix(H("#aebccb"), H("#4c5a6c"), u))
    # Bands of shine lying across it, and one that travels
    for k, a in ((14, 90), (15, 120), (16, 90), (24, 60), (25, 60)):
        for y in range(4, 28):
            x = k + 14 - y
            if 4 <= x <= 27:
                c.px(x, y, H("#ffffff", a))
    k = 6 + t * 9
    for y in range(4, 28):
        for d in (0, 1):
            x = k + d + 14 - y
            if 4 <= x <= 27:
                c.px(x, y, H("#ffffff", 110))
    # Somebody dim, behind the glass, if you know to look
    c.disc(20, 17, 2.6, 3, lambda nx, ny: H("#2e3947", 60))
    c.rect(16, 21, 24, 27, H("#2e3947", 55))
    for x, y in ((2, 2), (29, 2), (2, 29), (29, 29)):
        c.px(x, y, H("#8a919d"))
    return c.im


def forms_press(t, busy=False):
    c = C()
    # A cast stand on two feet
    c.rect(6, 27, 10, 28, HULL_LO)
    c.rect(21, 27, 25, 28, HULL_LO)
    for y in range(17, 27):
        for x in range(5, 27):
            c.px(x, y, mix(H("#4a4e57"), H("#26292f"), (x - 5) / 26 + (y - 17) / 30))
    c.rect(5, 17, 26, 17, H("#7d8592"))
    c.rect(5, 18, 26, 18, RED)
    # A drawer of blanks, and a brass plate
    c.rect(8, 21, 23, 25, H("#1b1d22"))
    c.rect(9, 22, 22, 24, H("#3a3e46"))
    c.rect(14, 23, 17, 23, BRASS)
    # The bed, with a sheet on it that comes out as it is stamped
    out = t if busy else 0
    c.rect(6, 14, 25, 16, H("#8a919d"))
    c.rect(6, 16, 25, 16, H("#565c67"))
    c.rect(9 + out, 12, 21 + out, 15, PAPER)
    c.rect(10 + out, 13, 16 + out, 13, H("#9a9484"))
    c.rect(10 + out, 14, 14 + out, 14, H("#9a9484"))
    if not busy or t > 1:
        c.rect(18 + out, 13, 20 + out, 14, RED)
    # The arch, the screw and the head that comes down
    c.rect(6, 4, 8, 14, H("#3d424b"))
    c.rect(6, 4, 6, 14, H("#7d8592"))
    c.rect(24, 4, 26, 14, H("#2b2e35"))
    c.rect(6, 2, 26, 5, H("#4a4e57"))
    c.rect(6, 2, 26, 2, H("#9aa2ae"))
    drop = (0, 3, 4, 2)[t % 4] if busy else 0
    c.rect(15, 5, 17, 6 + drop, H("#c9ced6"))
    c.rect(17, 5, 17, 6 + drop, H("#7d8592"))
    c.rect(11, 6 + drop, 21, 8 + drop, BRASS)
    c.rect(11, 6 + drop, 21, 6 + drop, BRASS_HI)
    c.rect(11, 9 + drop, 21, 9 + drop, BRASS_LO)
    # The wheel on top
    c.rect(11, 0, 21, 1, H("#8a1c20"))
    c.rect(11, 0, 21, 0, RED_HI if busy and t % 2 else RED)
    c.px(23, 19, H("#5dfc8a") if not busy or t % 2 else H("#ffd27a"))
    c.outline(INK)
    return c.im


def costume_rail():
    c = C()
    steel, steel_lo = H("#a9b0bb"), H("#5c636f")
    # Hats on the shelf: the company's cap, a straw one, a bronze helm
    c.rect(2, 6, 29, 7, steel)
    c.rect(2, 7, 29, 7, steel_lo)
    c.rect(4, 3, 9, 5, H("#3f6fc4"))
    c.rect(4, 3, 8, 3, H("#7ba6ea"))
    c.rect(9, 5, 11, 5, H("#28488a"))
    c.rect(13, 5, 20, 5, H("#d8b865"))
    c.rect(15, 3, 18, 4, H("#efd58a"))
    c.rect(15, 4, 18, 4, H("#3f9a8c"))
    c.rect(23, 2, 27, 5, H("#b87a2e"))
    c.rect(23, 2, 26, 2, H("#f0bf6a"))
    c.rect(24, 1, 26, 1, RED)
    c.rect(24, 4, 26, 4, H("#4a2c10"))
    # The rail, its posts and its castors
    for x in (2, 28):
        c.rect(x, 8, x + 1, 27, steel_lo)
        c.rect(x, 8, x, 27, steel)
        c.rect(x, 28, x + 1, 29, INK)
    c.rect(4, 9, 27, 9, steel)
    c.rect(4, 26, 27, 26, steel_lo)
    # Five coats, shoulder to shoulder: company blue, imperial green, teal homespun, cargo brown, a white coat
    coats = [("#3f6fc4", "#e8e4d4"), ("#3f7a3a", "#e0b04a"), ("#3f9a8c", "#d8b865"), ("#8a6238", "#e8c21a"), ("#e4e6ea", "#b3262a")]
    for i, (base, trim) in enumerate(coats):
        x = 4 + i * 5
        b = H(base)
        c.px(x + 2, 10, steel)
        c.rect(x + 1, 11, x + 3, 11, b)
        for y in range(12, 24 - (i % 2)):
            for k in range(5):
                c.px(x + k, y, mix(mix(b, H("#ffffff"), 0.25), mix(b, H("#000000"), 0.45), k / 4))
        c.rect(x + 2, 12, x + 2, 22 - (i % 2), H(trim))
        c.rect(x, 17, x + 4, 17, mix(b, H("#000000"), 0.4))
        # A paper tag on every one
        c.rect(x + 3, 14, x + 4, 15, PAPER)
    c.outline(INK)
    return c.im


def mast_foot(c, x):
    c.rect(x - 4, 28, x + 5, 30, HULL)
    c.rect(x - 4, 28, x + 5, 28, HULL_HI)
    c.rect(x - 4, 30, x + 5, 30, HULL_LO)


def lamp(c, x, y, on):
    c.px(x, y, RED_HI if on else H("#5a1416"))
    if on:
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            c.px(x + dx, y + dy, H("#ee5a55", 110))


def mast_whips(t):
    c = C()
    mast_foot(c, 15)
    c.rect(9, 24, 22, 27, HULL)
    c.rect(9, 24, 22, 24, H("#8a919d"))
    for x, top, lean in ((11, 9, -3), (15, 2, 0), (20, 6, 3)):
        c.rect(x - 1, 20, x + 2, 23, H("#8a5a2b"))
        c.rect(x - 1, 21, x + 2, 21, H("#d08a4a"))
    c.outline(INK)
    # The whips themselves are too thin for an edge of their own
    for x, top, lean in ((11, 8, -4), (15, 2, 0), (20, 5, 4)):
        c.line(x + 1, 19, x + 1 + lean, top + 5, H("#4c525d"))
        c.line(x, 19, x + lean, top, H("#dfe3e9"))
        c.px(x + lean, top, BRASS_HI)
        c.rect(x + round(lean * 0.4) - 1, 14, x + round(lean * 0.4) + 1, 14, H("#8d949f"))
    lamp(c, 15, 2, t == 0)
    return c.im


def mast_dish(t):
    c = C()
    mast_foot(c, 15)
    c.rect(14, 16, 17, 27, H("#5c636f"))
    c.rect(14, 16, 14, 27, H("#a9b0bb"))
    c.line(11, 27, 14, 21, H("#5c636f"))
    c.line(20, 27, 17, 21, H("#5c636f"))
    c.disc(14, 11, 10, 9, lambda nx, ny: mix(H("#d6dbe3"), H("#4c525d"), (nx * 0.7 + ny + 1.2) / 2.4))
    c.disc(15, 10, 7, 6, lambda nx, ny: mix(H("#4c525d"), H("#a9b0bb"), (nx * 0.6 + ny + 1.2) / 2.4))
    c.line(10, 14, 21, 4, H("#e4e8ee"))
    c.rect(20, 3, 22, 5, BRASS)
    c.px(21, 3, BRASS_HI)
    c.outline(INK)
    lamp(c, 21, 2, t == 1)
    return c.im


def mast_ladder(t):
    c = C()
    mast_foot(c, 15)
    c.rect(15, 3, 16, 27, H("#8a919d"))
    c.rect(16, 3, 16, 27, H("#4c525d"))
    for i, y in enumerate(range(5, 24, 4)):
        w = 5 + i
        c.rect(15 - w, y, 16 + w, y, H("#c9ced6"))
        c.rect(15 - w, y + 1, 16 + w, y + 1, H("#4c525d"))
        c.px(15 - w, y, BRASS_HI)
        c.px(16 + w, y, BRASS_HI)
    c.outline(INK)
    lamp(c, 15, 2, t == 2)
    return c.im


def firm(i):
    """Black, brass and very respectable, across four pieces of wall"""
    c = C()
    c.rect(0, 8, 31, 24, H("#15161a"))
    c.rect(0, 8, 31, 8, BRASS_HI)
    c.rect(0, 9, 31, 9, BRASS)
    c.rect(0, 24, 31, 24, BRASS_LO)
    c.rect(0, 23, 31, 23, BRASS)
    if i == 0:
        c.rect(0, 8, 0, 24, BRASS)
    if i == 3:
        c.rect(31, 8, 31, 24, BRASS_LO)
    wide = "LONG DIVISION AND CO"
    x0 = (128 - len(wide) * 6 + 2) // 2 - i * 32
    for n, ch in enumerate(wide):
        for k, b in enumerate(FONT[ch]):
            if b == "1":
                x = x0 + n * 6 + (k % 3)
                y = 11 + (k // 3)
                c.px(x, y, BRASS_HI if k < 9 else BRASS)
                if k % 3 == 0:
                    c.px(x - 1, y, BRASS)
    small = "CHARTERED AUDITORS"
    x = (128 - len(small) * 4) // 2 - i * 32
    text(c, x, 17, small, H("#a9b0bb"))
    return c.im


def notice(ground, words, draw):
    c = C()
    c.rect(4, 2, 27, 29, INK)
    c.rect(5, 3, 26, 28, ground)
    draw(c)
    c.rect(5, 21, 26, 28, H("#17181c"))
    text(c, 16 - len(words) * 2, 23, words, PAPER)
    return c.im


def poster_tells():
    def d(c):
        # A lens over a column of figures: one of them is red
        for y in range(5, 20, 3):
            c.rect(8, y, 18, y, H("#8f8a7c"))
        c.disc(17, 12, 5.5, 5.5, lambda nx, ny: H("#2b2e35") if nx * nx + ny * ny > 0.68 else H("#dff1fa"))
        c.rect(14, 11, 20, 11, H("#8f8a7c"))
        c.rect(14, 13, 19, 13, RED)
        c.line(21, 16, 24, 19, BRASS_LO)
        c.line(22, 16, 25, 19, BRASS)
    return notice(H("#d9cfae"), "TELL", d)


def poster_receipt():
    def d(c):
        for y in range(4, 20):
            c.rect(11, y, 20, y, H("#f6f3ea") if y % 5 else H("#d5d0c0"))
        for y in range(6, 17, 2):
            c.rect(12, y, 12 + (y * 7) % 5 + 2, y, H("#6b675c"))
        c.rect(15, 17, 19, 18, RED)
        for x in range(11, 21, 2):
            c.px(x, 20, H("#2f6f86"))
    return notice(H("#2f6f86"), "KEEP", d)


def poster_round():
    def d(c):
        # A whole pie, less the slice that is ours
        c.disc(15.5, 12, 7.5, 7.5, lambda nx, ny: RED if nx > 0 and ny < 0 and nx > -ny * 0.35 else H("#e8c98a") if nx + ny > -0.4 else H("#fff0c4"))
        c.line(15, 12, 23, 12, INK)
        c.line(15, 12, 18, 5, INK)
    return notice(H("#4c5a3c"), "FAIR", d)


def certificate():
    c = C()
    c.rect(4, 7, 27, 25, BRASS_LO)
    c.rect(4, 7, 27, 7, BRASS_HI)
    c.rect(4, 7, 4, 25, BRASS)
    c.rect(6, 9, 25, 23, H("#f3ecd2"))
    text(c, 10, 10, "FIT", H("#3a2a1c"))
    for y in (17, 19):
        c.rect(8, y, 23, y, H("#b9b096"))
    c.rect(8, 21, 15, 21, H("#5b5f9a"))
    c.disc(21, 20, 2.6, 2.6, lambda nx, ny: RED if nx * nx + ny * ny < 0.5 else H("#8a1c20"))
    c.outline(INK)
    return c.im


def partner(i):
    c = C()
    c.rect(7, 3, 24, 28, BRASS_LO)
    c.rect(7, 3, 24, 3, BRASS_HI)
    c.rect(7, 3, 7, 28, BRASS)
    for y in range(5, 27):
        c.rect(9, y, 22, y, mix(H("#4a3426"), H("#1d1512"), (y - 5) / 21))
    skin, dark, shirt = H("#c79a78"), H("#17181c"), H("#dcd7c8")
    if i == 0:
        # Mr. Long: the painter ran out of canvas
        c.rect(14, 5, 17, 17, skin)
        c.rect(17, 5, 17, 17, H("#96694c"))
        c.rect(14, 5, 17, 5, H("#8d949f"))
        c.px(14, 9, dark)
        c.px(16, 9, dark)
        c.rect(15, 14, 16, 14, H("#7a4a34"))
        c.rect(11, 19, 20, 26, dark)
        c.rect(14, 18, 17, 21, shirt)
        c.rect(15, 19, 16, 25, RED)
    elif i == 1:
        # Ms. Division: hung in halves, and not quite level
        for dx, x0, x1, dy in ((0, 10, 15, 0), (1, 16, 21, 2)):
            for x in range(x0, x1 + 1):
                hx = abs(x - 15.5)
                for y in range(8, 27):
                    col = None
                    if y < 18 and hx < 4.2:
                        col = H("#6b2f1c") if y < 11 or hx > 2.8 else skin
                    elif y >= 18 and hx < 5.6 - max(0, 20 - y):
                        col = H("#5d1a1e") if hx > 1.2 else shirt
                    if col and 5 <= y + dy - 1 <= 26:
                        c.px(min(22, x + dx), y + dy - 1, col)
        c.px(13, 12, dark)
        c.px(19, 14, dark)
        c.rect(16, 4, 16, 27, H("#0d0e11"))
    else:
        # The Co: an empty chair
        c.rect(12, 9, 19, 20, H("#6e1f22"))
        c.rect(12, 9, 19, 9, H("#a83a3a"))
        c.rect(13, 11, 18, 18, H("#571719"))
        for x, y in ((14, 13), (17, 13), (14, 16), (17, 16)):
            c.px(x, y, H("#a83a3a"))
        c.rect(10, 17, 11, 24, H("#7a4a2a"))
        c.rect(20, 17, 21, 24, H("#7a4a2a"))
        c.rect(12, 21, 19, 23, H("#8a2a2c"))
    c.rect(12, 27, 19, 27, BRASS_HI)
    c.outline(INK)
    return c.im


def inlay(i):
    """One corner of the sign: a curved stroke, and a bar over what is being divided"""
    big = Image.new("RGBA", (64, 64), (0, 0, 0, 0))

    def dot(x, y, col):
        if 0 <= x < 64 and 0 <= y < 64:
            big.putpixel((x, y), col)
    # A dark disc let into the floor, with a brass rim
    for y in range(64):
        for x in range(64):
            r = math.hypot(x - 31.5, y - 31.5)
            if r <= 30:
                dot(x, y, H("#1d1f25") if r < 27 else (BRASS if (x + y) < 58 else BRASS_LO) if r < 29 else INK)
                if 27 <= r < 28 and (x + y) < 50:
                    dot(x, y, BRASS_HI)
    # The bracket
    for y in range(17, 48):
        bow = 5 * math.sin((y - 17) / 30 * math.pi)
        for k in range(3):
            dot(int(round(20 + bow)) + k, y, (BRASS_HI, BRASS, BRASS_LO)[k])
    for x in range(20, 50):
        dot(x, 15, BRASS_HI)
        dot(x, 16, BRASS)
        dot(x, 17, BRASS_LO)
    # What is being divided is a world; what is left over is one red square
    for y in range(22, 44):
        for x in range(27, 50):
            nx, ny = (x - 38) / 9.5, (y - 32.5) / 9.5
            r = nx * nx + ny * ny
            if r <= 1:
                dot(x, y, mix(H("#e2e6ec"), H("#5c636f"), (nx + ny + 1.3) / 2.4))
                if abs(nx) < 0.06 or abs(ny) < 0.06:
                    dot(x, y, H("#1d1f25"))
                if nx > 0.06 and ny > 0.06:
                    dot(x, y, mix(RED_HI, RED, (nx + ny) / 1.4))
    return big.crop(((i % 2) * 32, (i // 2) * 32, (i % 2) * 32 + 32, (i // 2) * 32 + 32))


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


def sliding(name, shut):
    """The four states of a door that runs into the wall, named as the game's mineral doors are"""
    steps = [slid(shut, k) for k in (5, 11, 18, 24)]
    return [(name, 1, [shut], None), (name + "opening", 1, steps, 2), (name + "open", 1, [slid(shut, 27)], None), (name + "closing", 1, steps[::-1], 2)]


if __name__ == "__main__":
    write("surveyor", S, [
        ("intercept_set", 1, [intercept_set(t) for t in range(4)], 3),
        ("sample_cage", 1, [sample_cage(t) for t in range(4)], 4),
        ("claims_chart", 1, [claims_chart()], None),
        ("burn_bin", 1, [burn_bin(t) for t in range(4)], 2),
        ("ledgers", 1, [shelves()], None),
        *sliding("casedoor", shelves(True)),
        *sliding("panel", panel()),
        ("mirror", 1, [mirror(t) for t in range(6)], 6),
        ("forms_press", 1, [forms_press(0)], None),
        ("forms_press_work", 1, [forms_press(t, True) for t in range(4)], 3),
        ("costume_rail", 1, [costume_rail()], None),
        ("mast_whips", 1, [mast_whips(t) for t in range(4)], 6),
        ("mast_dish", 1, [mast_dish(t) for t in range(4)], 6),
        ("mast_ladder", 1, [mast_ladder(t) for t in range(4)], 6),
        *[(f"firm_{i}", 1, [firm(i)], None) for i in range(4)],
        ("poster_tells", 1, [poster_tells()], None),
        ("poster_receipt", 1, [poster_receipt()], None),
        ("poster_round", 1, [poster_round()], None),
        ("certificate", 1, [certificate()], None),
        *[(f"partner_{i}", 1, [partner(i)], None) for i in range(3)],
        *[(f"inlay_{i}", 1, [inlay(i)], None) for i in range(4)],
    ])
