#!/usr/bin/env python3
"""Draws Candlewick, the neutral port in the middle of the Reach (docs/2026-12-21-frontier.md), into
client/public/assets/icons/vm/space/fr_candlewick*.png.

  fr_candlewick        32 by 32: the shops' hanging signs, the banners by the berths, the stalls (with the off, broken
                       and open states a vending machine needs), awnings, the harbour doors, dock furniture, the chapel's
                       flame, the assay scales, the mine's leavings and the wax that gets everywhere
  fr_candlewick_floor  what is let into the floors, one state a tile: the brass rose round the lamp (rose_<col>_<row>,
                       31 tiles across) and the numbers on the great bays (n1_<col>_<row> .. n4_, 10 by 12 tiles)
  fr_candlewick_lamp   96 by 160: the great lamp (8 frames)
  fr_candlewick_folk   the people who live there, four directions each, dressed out of the game's own clothing sheets

Run it from anywhere: python3 tools/scripts/art/make_frontier_candlewick_icons.py
"""
import json
import math
import os
import random

from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..")
ICONS = os.path.join(ROOT, "client", "public", "assets", "icons")
OUT = os.path.join(ICONS, "vm", "space")


def H(s, a=255):
    s = s.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), a)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(4))


class C:
    def __init__(self, w=32, h=32):
        self.w, self.h = w, h
        self.im = Image.new("RGBA", (w, h), (0, 0, 0, 0))

    def px(self, x, y, c):
        x, y = int(x), int(y)
        if not (0 <= x < self.w and 0 <= y < self.h):
            return
        if c[3] < 255:
            b = self.im.getpixel((x, y))
            a = c[3] / 255
            if b[3]:
                c = tuple(int(b[i] * (1 - a) + c[i] * a) for i in range(3)) + (max(b[3], c[3]),)
        self.im.putpixel((x, y), c)

    def rect(self, x0, y0, x1, y1, c):
        for y in range(int(y0), int(y1) + 1):
            for x in range(int(x0), int(x1) + 1):
                self.px(x, y, c)

    def line(self, x0, y0, x1, y1, c):
        n = int(max(abs(x1 - x0), abs(y1 - y0), 1))
        for i in range(n + 1):
            self.px(round(x0 + (x1 - x0) * i / n), round(y0 + (y1 - y0) * i / n), c)

    def disc(self, cx, cy, rx, ry, shade):
        for y in range(int(cy - ry) - 1, int(cy + ry) + 2):
            for x in range(int(cx - rx) - 1, int(cx + rx) + 2):
                nx, ny = (x - cx) / rx, (y - cy) / ry
                if nx * nx + ny * ny <= 1.0:
                    self.px(x, y, shade(nx, ny) if callable(shade) else shade)

    def art(self, x0, y0, rows, pal):
        """Pixels typed out: a character a pixel, a dot or a space for none"""
        for y, row in enumerate(rows):
            for x, ch in enumerate(row):
                if ch in pal:
                    self.px(x0 + x, y0 + y, pal[ch])

    def outline(self, c):
        src = self.im.copy()
        for y in range(self.h):
            for x in range(self.w):
                if src.getpixel((x, y))[3] > 0:
                    continue
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < self.w and 0 <= ny < self.h and src.getpixel((nx, ny))[3] > 200:
                        self.im.putpixel((x, y), c)
                        break


def write(name, w, h, states, columns=16):
    """states: name -> (dirs, [frames of dirs images, all dirs of a frame together], delay or None)"""
    meta, cells = {}, []
    for k, (dirs, ims, delay) in states.items():
        meta[k] = {"offset": len(cells), "dirs": dirs, "frames": len(ims) // dirs}
        if delay:
            meta[k]["delay"] = delay
        cells += ims
    rows = (len(cells) + columns - 1) // columns
    sheet = Image.new("RGBA", (columns * w, rows * h), (0, 0, 0, 0))
    for i, im in enumerate(cells):
        sheet.paste(im, ((i % columns) * w, (i // columns) * h))
    os.makedirs(OUT, exist_ok=True)
    sheet.save(os.path.join(OUT, name + ".png"), optimize=True)
    with open(os.path.join(OUT, name + ".json"), "w") as f:
        json.dump({"width": w, "height": h, "columns": columns, "states": meta}, f)
    print(name, len(states), "states", sheet.size)


INK = H("#14110f")
WOOD, WOOD_HI, WOOD_LO = H("#6b4527"), H("#94643a"), H("#432a18")
BRASS, BRASS_HI, BRASS_LO = H("#c9973a"), H("#f6d67a"), H("#7d5517")
IRON, IRON_HI, IRON_LO = H("#59606b"), H("#8f9aa8"), H("#32373f")
STONE, STONE_HI, STONE_LO = H("#7c746a"), H("#a79d8f"), H("#4b453e")
WAX, WAX_HI, WAX_LO = H("#eadfc0"), H("#fffbe9"), H("#bfae84")
FLAME, FLAME_HI, FLAME_LO = H("#ffb02e"), H("#fff3b8"), H("#e8621c")
CREAM = H("#f3e6c4")
RED, BLUE, GREEN, TEAL, PLUM = H("#b8393a"), H("#3f6fb5"), H("#4d8f4a"), H("#35a093"), H("#80488f")

S32 = {}


def still(name, c):
    S32[name] = (1, [c.im], None)


def moving(name, frames, delay):
    S32[name] = (1, [c.im for c in frames], delay)


# ================= the shops' signs: a board on an iron bracket, and what is painted on it =================
SIGNS = {
    # A brass snuffer over a candle that is still smoking
    "snuffer": (WOOD, ["......bb......", ".....bBb......", ".....bBbb.....", "....bBBbb.oo..", "....bBBbbo..o.", "...bBBBbbb....", "......s.......", ".....s........", "......s.......", ".....ww.......", ".....wW.......", ".....wW.......", "....wwWW......"]),
    "outfitter": (H("#4d3159"), ["....pp..pp....", "...pPPooPPp...", "..pPPPooPPPp..", ".pPPpPooPpPPp.", ".pPp.PooP.pPp.", ".pp..PooP..pp.", ".....PooP.....", "....pPooPp....", "....pPooPp....", "....pPooPp....", "...pPPooPPp...", "...pppppppp..."]),
    "chandler": (H("#23424f"), ["......ww......", ".....w..w.....", "......ww......", "...wwwwwwww...", "......ww......", "......ww......", ".w....ww....w.", "ww....ww....ww", ".ww...ww...ww.", "..wwwwwwwwww..", "....wwwwww....", "......ww......"]),
    "gunsmith": (H("#3a2323"), ["..............", ".iiiiiiiiiiii.", ".iIIIIIIIIIIi.", ".iiiiiiiiiii..", "..bbbb.i.i....", "..bBBb.ii.....", "..bBb.........", ".bBBb.........", ".bBb..........", ".bbb..........", ".............."]),
    "assay": (H("#2f3a24"), ["......BB......", ".BBBBBBBBBBBB.", ".b....BB....b.", "b.b...BB...b.b", "b.b...BB...b.b", "BBB...BB...BBB", ".B....BB....B.", "......BB......", "......BB......", ".....BBBB.....", "...BBBBBBBB..."]),
    "clinic": (CREAM, ["....rrr.rrr...", "...rRRrrRRrr..", "..rRRRRRRRRrr.", "..rRRRWWRRRrr.", "..rRRRWWRRRrr.", "..rRWWWWWWRrr.", "...rRRWWRRrr..", "....rRWWRrr...", ".....rRRrr....", "......rrr.....", ".......r......"]),
    "chapel": (H("#2a2f4a"), ["......f.......", ".....ff.......", ".....fFf......", "....fFFf......", "....fFWFf.....", "...fFWWFf.....", "...fFWWFf.....", "....fFFf......", "..bbbbbbbbbb..", "...bBBBBBBb...", "....bbbbbb....", "......bb......"]),
    "bunkhouse": (H("#3d4a63"), ["..........w...", "........www...", ".......ww.....", "......www..w..", "b......ww.ww..", "b..........w..", "bWW...........", "bWWpppppppppb.", "bpppPPPPPPPpb.", "bbbbbbbbbbbbb.", "b...........b.", "b...........b."]),
    "harbourmaster": (H("#5b1f24"), ["......BB......", "..B...BB...B..", "...BBBBBBBB...", "...BB.BB.BB...", "...B.BBBB.B...", ".BBBBB..BBBBB.", ".BBBBB..BBBBB.", "...B.BBBB.B...", "...BB.BB.BB...", "...BBBBBBBB...", "..B...BB...B..", "......BB......"]),
    "contracts": (H("#3b2c1a"), ["..wwwwwwwww...", ".wWWWWWWWWWw..", ".wWkkkkkkWWw..", ".wWWWWWWWWWw..", ".wWkkkkkWWWw..", ".wWWWWWWWWWw..", ".wWkkkkWWWWw..", ".wWWWWWWrrWw..", ".wWWWWWrRRrw..", "..wwwwwwrrw...", ".......r..r..."]),
    "customs": (H("#26354f"), ["......bb......", ".....bBBb.....", ".....bBBb.....", "......bb......", "......bb......", ".....bbbb.....", "...bbBBBBbb...", "..bBBBBBBBBb..", "..bbbbbbbbbb..", "..............", "..rrrrrrrrrr..", "..r.rr.rr.rr.."]),
    "garden": (H("#243a22"), ["..........gg..", ".......ggGGg..", "......gGGGGg..", ".....gGGGgGg..", ".....gGGgGg...", "..gg.gGgGg....", ".gGGg.gg......", ".gGgGggg......", "..ggGgg.......", "....gg........", "....gg........", "...wwwww......"]),
    "gallery": (H("#141d38"), ["..............", "....wwwwww....", "..wwWWWWWWww..", ".wWWWffffWWWw.", "wWWWffFFffWWWw", "wWWWfFFFFfWWWw", ".wWWWffffWWWw.", "..wwWWWWWWww..", "....wwwwww....", "..............", "..w...w...w..."]),
    "works": (H("#40382a"), [".......FF.....", "......FF......", ".....FFF......", "....FFF.......", "...FFFFFFF....", "......FFF.....", ".....FFF......", ".....FF.......", "....FF........", "....F.........", ".............."]),
    "air": (H("#28454d"), ["...wwww.......", "..w....w......", ".......w......", "wwwwwwww......", "..............", "wwwwwwwwwww...", "...........w..", "........w..w..", ".........ww...", "wwwwwww.......", ".......w......", ".....ww......."]),
    "mine": (H("#3c3128"), ["...iiii.......", "..iIIIiii.....", ".iI...iIIi....", "........wIi...", ".......ww.Ii..", "......ww...i..", ".....ww....i..", "....ww........", "...ww.........", "..ww..........", ".ww..........."]),
    "tallow": (H("#5a3a22"), ["......kk......", ".....k..k.....", "....k....k....", "...k......k...", "..ww......ww..", "..wW......wW..", "..wW......wW..", "..wW......wW..", "..wW......wW..", "..wW......wW..", "..wW......wW..", "..ww......ww.."]),
    "store": (H("#40382a"), ["..wwwwwwwwww..", "..wWWWWWWWWw..", "..wwwwwwwwww..", "..wWkWWWWkWw..", "..wWWkWWkWWw..", "..wWWWkkWWWw..", "..wWWWkkWWWw..", "..wWWkWWkWWw..", "..wWkWWWWkWw..", "..wwwwwwwwww.."]),
}
PAL = {
    "b": BRASS_LO, "B": BRASS_HI, "w": H("#d9cfb8"), "W": H("#fff8e6"), "s": H("#b9b9c4", 200), "o": H("#c9c9d4", 160),
    "p": H("#a9729c"), "P": H("#cf9ac4"), "i": IRON_LO, "I": IRON_HI, "r": H("#a52a2a"), "R": H("#d9534f"), "f": FLAME_LO,
    "F": FLAME, "k": H("#5a4a34"), "g": H("#3f7a3a"), "G": H("#7cc46a"),
}
for name, (board, rows) in SIGNS.items():
    c = C()
    # The bracket, bolted to the wall over the board, and two links of chain
    c.rect(3, 3, 28, 4, IRON)
    c.rect(3, 3, 28, 3, IRON_HI)
    c.px(2, 4, IRON_LO)
    c.px(29, 4, IRON_LO)
    for x in (8, 23):
        c.px(x, 5, IRON_HI)
        c.px(x, 6, IRON_LO)
        c.px(x, 7, IRON_HI)
    # The board, a little proud at the corners
    lo, hi = mix(board, INK, 0.45), mix(board, CREAM, 0.35)
    c.rect(5, 8, 26, 28, board)
    c.rect(5, 8, 26, 8, hi)
    c.rect(5, 8, 5, 28, hi)
    c.rect(5, 28, 26, 28, lo)
    c.rect(26, 8, 26, 28, lo)
    for y in (13, 19, 24):
        for x in range(7, 25):
            if (x * 7 + y * 3) % 5:
                c.px(x, y, mix(board, INK, 0.12))
    c.art(9 + (14 - max(len(r) for r in rows)) // 2, 10 + (17 - len(rows)) // 2, rows, PAL)
    c.outline(INK)
    still("sign_" + name, c)

# ================= the banners by the berths: a cloth on a pole, a device on the cloth =================
DEVICES = []


def banner(cloth, device, pal, tail):
    DEVICES.append(device)
    frames = []
    for f in range(4):
        c = C()
        c.rect(5, 2, 26, 3, BRASS)
        c.rect(5, 2, 26, 2, BRASS_HI)
        c.disc(4, 2.5, 1.6, 1.6, BRASS_HI)
        c.disc(27, 2.5, 1.6, 1.6, BRASS_HI)
        for x in range(7, 25):
            sway = math.sin(x / 3.2 + f * math.pi / 2)
            end = 26 + (abs(x - 15.5) / 2.2 if tail == "point" else (3 - abs(x - 15.5) / 3 if tail == "swallow" else (x % 3 == 0)))
            end = 30 - (end - 26) if tail != "fringe" else 28 + (x % 2)
            for y in range(4, int(end) + 1):
                t = 0.10 * sway * (y / 28)
                col = mix(cloth, H("#ffffff"), t * 1.6) if t > 0 else mix(cloth, INK, -t * 2.4)
                if x in (7, 24):
                    col = mix(cloth, CREAM, 0.45)
                c.px(x, y, col)
        off = 9 + (14 - max(len(r) for r in device)) // 2
        c.art(off, 9, device, pal)
        c.outline(INK)
        frames.append(c)
    return frames


GOLD = {"b": H("#a8821f"), "B": H("#f2cf5a"), "w": H("#dfe6ee"), "W": H("#ffffff"), "r": H("#7d1717"), "R": H("#ff8a6a"), "k": INK, "t": H("#bff3ea")}
moving("banner_nanotrasen", banner(H("#2d5fb0"), ["WW...WW.WWWWWW", "WWW..WW.WWWWWW", "WWW..WW...WW..", "WWWW.WW...WW..", "WW.W.WW...WW..", "WW.WWWW...WW..", "WW..WWW...WW..", "WW...WW...WW..", "..............", "wwwwwwwwwwwwww", ".wwwwwwwwwwww."], GOLD, "point"), [3, 3, 3, 3])
moving("banner_lizard", banner(H("#2f6b38"), ["......B.......", ".B....B....B..", "..B.bBBb..B...", "...bBBBBb.....", "..bBBBBBBb....", "BBBBBBBBBBBBB.", "..bBBBBBBb....", "...bBBBBb.....", "..B.bBBb..B...", ".B....B....B..", "......B.......", "..w..w..w.....", "..W..W..W....."], GOLD, "fringe"), [3, 3, 3, 3])
moving("banner_syndicate", banner(H("#8f1d22"), ["....kkkkkk....", "..kkRRRRRRkk..", ".kRRkkkkkkRRk.", ".kRk.....kkk..", ".kRRkkkkk.....", "..kkRRRRRkk...", "....kkkkkRRk..", "..kkk.....kRk.", ".kRRkkkkkkRRk.", "..kkRRRRRRkk..", "....kkkkkk...."], GOLD, "swallow"), [3, 3, 3, 3])
moving("banner_settlers", banner(H("#1f7f78"), ["...W...W..W...", ".W..W.W.W...W.", "..W..WWW..W...", "W..W.WWW.W..W.", "..W.WWWWW.W...", ".....WWW......", "......t.......", "......t.......", ".....tt.......", "......t.tt....", "......ttt.....", "......t......."], GOLD, "point"), [3, 3, 3, 3])
moving("banner_candlewick", banner(H("#3b3346"), ["......f.......", ".....fF.......", ".....FWf......", "......F.......", ".....www......", ".....wWW......", ".....wWW......", "....wwWW......", ".....wWW......", ".....wWW......", "..bBBBBBBBBb..", "...bbbbbbbb..."], {**PAL, "w": WAX_LO, "W": WAX_HI}, "fringe"), [3, 3, 3, 3])

# ================= the stalls =================
def stall(cloth, cloth2, goods, off=False, broken=False):
    """A cart under a striped roof: posts, a counter, and the goods on it"""
    c = C()
    for x in (3, 28):
        c.rect(x, 9, x, 24, WOOD_LO if off else WOOD_HI)
    back = H("#1d1814") if off else H("#3a2b1c")
    c.rect(4, 9, 27, 19, back)
    if not off:
        c.disc(15.5, 11, 2.2, 1.8, FLAME_HI)
        for x in range(4, 28):
            for y in range(9, 19):
                d = math.hypot(x - 15.5, (y - 11) * 1.2)
                c.px(x, y, (*FLAME[:3], max(0, int(90 - d * 9))))
    goods(c, off)
    # The counter
    c.rect(2, 20, 29, 21, WOOD_HI)
    c.rect(2, 22, 29, 29, WOOD)
    for x in range(2, 30, 5):
        c.rect(x, 22, x, 29, WOOD_LO)
    c.rect(2, 29, 29, 29, WOOD_LO)
    # The roof: a valance in two colours, scalloped
    for x in range(1, 31):
        k = (x - 1) // 4
        col = cloth if k % 2 else cloth2
        if off:
            col = mix(col, INK, 0.35)
        c.rect(x, 2, x, 7, mix(col, CREAM, 0.18))
        c.rect(x, 5, x, 8 + (1 if (x - 1) % 4 in (1, 2) else 0), col)
        c.px(x, 2, mix(col, H("#ffffff"), 0.4))
    if broken:
        for x, y in ((6, 4), (7, 5), (8, 6), (9, 7), (10, 9), (11, 10), (20, 3), (19, 5), (21, 6)):
            c.px(x, y, INK)
        c.line(4, 12, 14, 19, WOOD_HI)
        c.line(4, 13, 14, 20, WOOD_LO)
        c.rect(18, 17, 24, 19, H("#5a4a3a"))
        c.rect(20, 25, 27, 29, INK)
    c.outline(INK)
    return c


def lit(c, off):
    return (lambda col: mix(col, INK, 0.5)) if off else (lambda col: col)


def noodles(c, off):
    L = lit(c, off)
    c.rect(6, 14, 14, 19, L(IRON))
    c.rect(5, 14, 15, 14, L(IRON_HI))
    for x in (7, 9, 11, 13):
        c.px(x, 13, L(H("#ecd9a0")))
        c.px(x + 1, 12 - x % 2, L(H("#ffffff", 150)))
    for i, x in enumerate((18, 23)):
        c.rect(x, 17, x + 4, 19, L(H("#c94a3a")))
        c.rect(x, 16, x + 4, 16, L(H("#f0dda4")))
        c.line(x + 3, 13, x + 1, 16, L(WOOD_HI))


def charts(c, off):
    L = lit(c, off)
    for x in (6, 9, 12):
        c.rect(x, 12 + x % 2, x + 1, 19, L(CREAM))
        c.px(x, 12 + x % 2, L(WAX_LO))
    c.rect(16, 11, 26, 18, L(H("#1e3557")))
    for x, y in ((18, 13), (21, 15), (24, 12), (23, 17), (19, 16)):
        c.px(x, y, L(H("#ffe9a0")))
    c.line(18, 13, 21, 15, L(H("#6fa3d8")))
    c.line(21, 15, 24, 12, L(H("#6fa3d8")))
    c.line(21, 15, 23, 17, L(H("#6fa3d8")))


def candles(c, off):
    L = lit(c, off)
    for x, top, col in ((5, 14, WAX), (8, 11, H("#d98a6a")), (11, 15, WAX), (14, 13, H("#8fb8c9")), (18, 12, WAX), (21, 15, H("#c9a0c4")), (24, 13, WAX)):
        c.rect(x, top, x + 1, 19, L(col))
        c.px(x + 1, top, L(mix(col, H("#ffffff"), 0.6)))
        if not off:
            c.px(x, top - 1, FLAME_LO)
            c.px(x, top - 2, FLAME_HI)


def fruit(c, off):
    L = lit(c, off)
    for x0, col in ((5, H("#cf3b32")), (12, H("#e59a2c")), (19, H("#6fae3a"))):
        c.rect(x0, 17, x0 + 6, 19, L(WOOD_LO))
        for i, (dx, dy) in enumerate(((1, 16), (3, 16), (5, 16), (2, 15), (4, 15), (3, 14))):
            c.px(x0 + dx, dy, L(col))
            c.px(x0 + dx, dy - 1 if i > 2 else dy, L(mix(col, H("#ffffff"), 0.35)))
            c.px(x0 + dx - 1, dy, L(mix(col, INK, 0.25)))


def relics(c, off):
    L = lit(c, off)
    c.disc(8, 16, 3, 3, L(H("#d8cdb4")))
    c.px(7, 16, INK)
    c.px(9, 16, INK)
    c.rect(13, 13, 16, 19, L(H("#3b7f7a")))
    c.rect(14, 12, 15, 12, L(H("#7fd0c4")))
    c.disc(21, 15.5, 2.4, 3.4, L(H("#8a5aa8")))
    c.px(20, 14, L(H("#e0b8ff")))
    c.line(25, 12, 25, 19, L(BRASS))
    c.px(24, 12, L(BRASS_HI))
    c.px(26, 12, L(BRASS_HI))


def rope(c, off):
    L = lit(c, off)
    for x in (8, 16):
        c.disc(x, 15.5, 3.6, 3.6, lambda nx, ny: L(H("#c9a86a") if int((nx * nx + ny * ny) * 6) % 2 else H("#8a6c3a")))
        c.disc(x, 15.5, 1.1, 1.1, INK)
    c.rect(22, 13, 26, 19, L(H("#c94a3a")))
    c.rect(23, 11, 25, 12, L(IRON_HI))
    c.rect(22, 15, 26, 16, L(CREAM))


STALLS = {"noodles": (RED, CREAM, noodles), "charts": (BLUE, CREAM, charts), "candles": (H("#c98a2c"), CREAM, candles), "fruit": (GREEN, CREAM, fruit), "relics": (PLUM, H("#e0cba4"), relics), "rope": (TEAL, CREAM, rope)}
for name, (a, b, goods) in STALLS.items():
    still("stall_" + name, stall(a, b, goods))
    still(f"stall_{name}-off", stall(a, b, goods, off=True))
    still(f"stall_{name}-broken", stall(a, b, goods, off=True, broken=True))
    c = C()
    c.rect(12, 23, 19, 28, IRON_LO)
    for x, col in ((13, RED), (15, GREEN), (17, BRASS_HI)):
        c.rect(x, 24, x, 27, col)
    still(f"stall_{name}-panel", c)
for col, name in ((RED, "red"), (BLUE, "blue"), (GREEN, "green"), (H("#c98a2c"), "gold"), (PLUM, "plum"), (TEAL, "teal")):
    for part in "lmr":
        c = C()
        for x in range(32):
            if (part == "l" and x < 2) or (part == "r" and x > 29):
                continue
            k = x // 4
            stripe = col if k % 2 else CREAM
            for y in range(9, 27):
                t = (y - 9) / 17
                c.px(x, y, mix(mix(stripe, H("#ffffff"), 0.22), mix(stripe, INK, 0.22), t))
            drop = 28 if x % 4 in (1, 2) else 27
            c.rect(x, 23, x, drop, mix(stripe, INK, 0.12))
            c.px(x, 22, mix(stripe, INK, 0.4))
            c.px(x, drop, mix(stripe, INK, 0.45))
        c.rect(0 if part != "l" else 1, 8, 31 if part != "r" else 30, 8, IRON_HI)
        if part == "l":
            c.rect(1, 8, 1, 26, IRON_LO)
        if part == "r":
            c.rect(30, 8, 30, 26, IRON_LO)
        still(f"awning_{name}_{part}", c)

# ================= the harbour =================
c = C()  # A plate of the great doors: it tiles in every direction
for y in range(32):
    for x in range(32):
        k = ((x + (y if y < 16 else 31 - y)) // 8) % 2
        col = H("#c79a2b") if k else H("#2e2a28")
        n = ((x * 13 + y * 29) % 17) / 17
        c.px(x, y, mix(col, INK, 0.10 + 0.12 * n))
for x in range(32):
    c.px(x, 0, H("#e4bd57"))
    c.px(x, 31, H("#191715"))
    c.px(x, 15, H("#191715"))
    c.px(x, 16, H("#8f8578"))
for x, y in ((3, 4), (28, 4), (3, 27), (28, 27)):
    c.rect(x, y, x + 1, y + 1, IRON_HI)
    c.px(x + 1, y + 1, IRON_LO)
still("harbour_door", c)
c = C()  # A pad's edge lamp
c.disc(15.5, 17, 6, 5, IRON_LO)
c.disc(15.5, 16, 5, 4, IRON)
c.disc(15.5, 15, 3.5, 3, lambda nx, ny: mix(FLAME_HI, FLAME_LO, math.hypot(nx, ny)))
c.outline(INK)
c2 = C()
c2.im = c.im.copy()
c2.disc(15.5, 15, 3.5, 3, lambda nx, ny: mix(H("#a8763a"), H("#5a3416"), math.hypot(nx, ny)))
moving("pad_lamp", [c, c2], [10, 5])
c = C()  # A fuel bollard: a hose coiled on a post, a gauge and a violet stripe
c.rect(10, 6, 21, 27, H("#b8502c"))
c.rect(10, 6, 11, 27, H("#e07a4c"))
c.rect(20, 6, 21, 27, H("#7a2f17"))
c.rect(10, 5, 21, 5, H("#f09a6c"))
c.rect(10, 21, 21, 23, H("#8f52c4"))
c.rect(12, 8, 19, 13, INK)
c.rect(13, 9, 18, 12, H("#c9a0ff"))
c.line(15, 12, 17, 10, INK)
for a in range(0, 360, 12):
    r = math.radians(a)
    c.px(round(23 + 5 * math.cos(r)), round(18 + 6 * math.sin(r)), H("#2a2a30"))
    c.px(round(23 + 4 * math.cos(r)), round(18 + 5 * math.sin(r)), H("#4a4a54"))
c.rect(8, 27, 23, 29, IRON_LO)
c.outline(INK)
still("bollard", c)
c = C()  # A mooring cleat with two turns of line on it
c.rect(8, 22, 23, 25, IRON_LO)
c.rect(13, 14, 18, 22, IRON)
c.rect(13, 14, 14, 22, IRON_HI)
c.rect(5, 12, 26, 15, IRON)
c.rect(5, 12, 26, 12, IRON_HI)
for y in (17, 19, 21):
    c.rect(11, y, 20, y, H("#d2b37a"))
    c.rect(11, y + 1, 20, y + 1, H("#8a6c3a"))
c.line(20, 21, 28, 27, H("#d2b37a"))
c.outline(INK)
still("cleat", c)
c = C()  # Rope, coiled the way somebody was taught to
for r in (12, 9.5, 7, 4.5):
    c.disc(15.5, 18, r, r * 0.75, lambda nx, ny: H("#8a6c3a"))
    c.disc(15.5, 17, r, r * 0.75, lambda nx, ny, r=r: H("#d2b37a") if int(math.atan2(ny, nx) * r) % 2 else H("#b8965a"))
c.disc(15.5, 17, 2, 1.4, H("#5a4422"))
c.outline(INK)
still("rope", c)
for part in ("l", "m", "r", "hook"):  # The travelling gantry, overhead
    c = C()
    c.rect(0, 10, 31, 11, H("#e4bd57"))
    c.rect(0, 12, 31, 18, H("#b58a28"))
    c.rect(0, 19, 31, 20, H("#6d5216"))
    for x in range(0, 32, 8):
        c.line(x, 18, x + 4, 12, H("#6d5216"))
        c.line(x + 4, 12, x + 8, 18, H("#6d5216"))
    if part in "lr":
        x0 = 2 if part == "l" else 22
        c.rect(x0, 4, x0 + 7, 27, H("#4a4f58"))
        c.rect(x0, 4, x0 + 1, 27, H("#8f9aa8"))
        c.rect(x0 + 2, 24, x0 + 5, 27, H("#c79a2b"))
    if part == "hook":
        c.rect(9, 7, 22, 21, H("#4a4f58"))
        c.rect(9, 7, 22, 8, H("#8f9aa8"))
        c.rect(12, 10, 19, 15, H("#d9534f"))
        c.rect(15, 21, 16, 27, IRON_HI)
        c.art(12, 27, [".iiIIi..", "ii...ii.", "i.....i.", "ii..ii..", ".iiii..."][:5], PAL)
    c.outline(H("#14110f", 220))
    still("gantry_" + part, c)
c = C()  # The port bell
c.rect(5, 3, 26, 5, WOOD)
c.rect(5, 3, 26, 3, WOOD_HI)
c.rect(5, 5, 7, 28, WOOD)
c.rect(24, 5, 26, 28, WOOD)
c.rect(3, 28, 9, 29, WOOD_LO)
c.rect(22, 28, 28, 29, WOOD_LO)
for y in range(7, 20):
    w = [2, 3, 4, 4, 5, 5, 5, 5, 6, 6, 7, 8, 8][y - 7]
    for x in range(16 - w, 16 + w):
        c.px(x, y, mix(BRASS_HI, BRASS_LO, (x - 16 + w) / (2 * w)))
c.rect(15, 20, 16, 22, IRON_LO)
c.rect(15, 23, 16, 26, H("#d2b37a"))
c.outline(INK)
still("bell", c)

# ================= inside =================
c = C()  # The rules of the port, on a board nobody can say they missed
c.rect(2, 3, 29, 28, WOOD)
c.rect(2, 3, 29, 3, WOOD_HI)
c.rect(2, 28, 29, 28, WOOD_LO)
c.rect(4, 5, 27, 26, H("#e9dcb8"))
c.rect(9, 7, 22, 8, H("#8f2323"))
for i, y in enumerate(range(11, 25, 2)):
    c.rect(6, y, 7, y, H("#8f2323"))
    c.rect(9, y, 24 - (i * 5) % 7, y, H("#6a5a40"))
c.disc(15.5, 4, 1, 1, BRASS_HI)
c.outline(INK)
still("rules", c)
c = C()  # Work: a cork board shingled with slips
rnd = random.Random(7)
c.rect(1, 3, 30, 28, WOOD)
c.rect(3, 5, 28, 26, H("#a97b4a"))
for _ in range(16):
    x, y = rnd.randint(3, 22), rnd.randint(5, 20)
    col = rnd.choice([CREAM, H("#f3d9a0"), H("#d8e6ea"), H("#f0c0b0"), H("#ffffff")])
    c.rect(x, y, x + 6, y + 6, col)
    c.rect(x, y + 6, x + 6, y + 6, mix(col, INK, 0.35))
    for k in (2, 4):
        c.rect(x + 1, y + k, x + rnd.randint(3, 5), y + k, mix(col, INK, 0.55))
    c.px(x + 3, y, RED)
c.outline(INK)
still("slips", c)
frames = []  # Lamps on a string, slung between the arcades
for f in range(2):
    c = C()
    for x in range(32):
        y = 6 + round(5 * math.sin(math.pi * x / 31))
        c.px(x, y, H("#3a2f28"))
    for i, (x, col) in enumerate(((5, FLAME), (12, H("#e06a4a")), (19, FLAME), (26, H("#6fc4b8")))):
        y = 7 + round(5 * math.sin(math.pi * x / 31))
        bright = 0.35 if (i + f) % 2 else 0.1
        c.rect(x - 1, y, x + 1, y, BRASS_LO)
        c.rect(x - 2, y + 1, x + 2, y + 5, mix(col, H("#ffffff"), bright))
        c.rect(x - 1, y + 6, x + 1, y + 6, BRASS_LO)
        c.px(x, y + 3, FLAME_HI)
    frames.append(c)
moving("lamp_string", frames, [8, 8])
for i in range(3):  # Candles that were left where they stood, and what ran off them
    fr = []
    for f in range(2):
        rnd = random.Random(20 + i)
        c = C()
        n = (3, 5, 4)[i]
        spots = sorted([(rnd.randint(6, 25), rnd.randint(16, 27), rnd.randint(3, 11)) for _ in range(n)], key=lambda s: s[1])
        for x, y, h in spots:
            c.disc(x, y, 3.6, 1.8, WAX_LO)
        for j, (x, y, h) in enumerate(spots):
            c.rect(x - 1, y - h, x + 1, y, WAX)
            c.rect(x + 1, y - h, x + 1, y, WAX_LO)
            c.px(x - 1, y - h, WAX_HI)
            c.px(x, y - h - 1, INK)
            c.px(x, y - h - 2, FLAME_LO)
            c.px(x + ((j + f) % 2) * (1 if f else 0), y - h - 3, FLAME)
            c.px(x, y - h - 4, FLAME_HI)
        fr.append(c)
    moving(f"candles_{i + 1}", fr, [4, 3])
for i in range(3):
    rnd = random.Random(40 + i)
    c = C()
    for _ in range(rnd.randint(4, 7)):
        x, y, r = rnd.randint(4, 27), rnd.randint(4, 27), rnd.uniform(1, 3.2)
        c.disc(x, y, r, r * 0.8, (*WAX_LO[:3], 200))
        c.disc(x - 0.5, y - 0.5, r * 0.7, r * 0.5, (*WAX[:3], 220))
    still(f"wax_{i + 1}", c)
c = C()  # The assayer's scales
c.rect(6, 24, 25, 27, WOOD)
c.rect(6, 24, 25, 24, WOOD_HI)
c.rect(15, 7, 16, 23, BRASS)
c.px(15, 6, BRASS_HI)
c.line(5, 10, 26, 8, BRASS_HI)
c.line(5, 11, 26, 9, BRASS_LO)
for x, y in ((5, 19), (26, 17)):
    c.line(x, y - 8, x - 3, y, BRASS_LO)
    c.line(x, y - 8, x + 3, y, BRASS_LO)
    c.rect(x - 4, y, x + 4, y, BRASS_HI)
    c.rect(x - 3, y + 1, x + 3, y + 1, BRASS_LO)
c.rect(3, 17, 6, 18, H("#8f5ad0"))
c.rect(25, 15, 27, 16, H("#c9b07a"))
c.outline(INK)
still("scales", c)
frames = []  # The chapel's flame, that was lit from the lamp and will light it again
for f in range(4):
    c = C()
    c.rect(13, 20, 18, 28, STONE)
    c.rect(13, 20, 14, 28, STONE_HI)
    c.rect(9, 28, 22, 30, STONE_LO)
    c.disc(15.5, 18.5, 10, 3.5, STONE_LO)
    c.disc(15.5, 17.5, 10, 3, STONE_HI)
    c.disc(15.5, 17.5, 8, 2.2, H("#3a1c0c"))
    for y in range(3, 18):
        w = (5.5 * math.sin(math.pi * min(1, (18 - y) / 17) ** 0.6)) if y > 3 else 0.5
        lean = math.sin(f * math.pi / 2 + y * 0.5) * (18 - y) / 8
        for x in range(int(15.5 + lean - w), int(15.5 + lean + w) + 1):
            d = abs(x - 15.5 - lean) / (w + 0.1)
            c.px(x, y, mix(FLAME_HI, FLAME_LO, d * 0.8 + (18 - y) / 40))
    c.outline(H("#14110f", 200))
    frames.append(c)
moving("spare_flame", frames, [2, 2, 2, 2])
c = C()  # A telescope on a tripod
c.line(16, 16, 8, 29, WOOD_HI)
c.line(17, 16, 17, 30, WOOD)
c.line(17, 16, 25, 29, WOOD_LO)
for i in range(18):
    x, y = 8 + i, 18 - i * 0.62
    w = 2 if i < 7 else 3
    for k in range(-w, w + 1):
        c.px(x, y + k, mix(BRASS_HI, BRASS_LO, (k + w) / (2 * w)))
c.line(25, 4, 27, 10, H("#a9d8ff"))
c.outline(INK)
still("telescope", c)
c = C()  # The figurehead's cousin: the first keeper, in tallow and bronze
c.rect(7, 24, 24, 30, STONE)
c.rect(7, 24, 24, 24, STONE_HI)
c.rect(10, 26, 21, 28, BRASS)
for y in range(10, 24):
    w = 4 + (y - 10) // 4
    for x in range(16 - w, 16 + w):
        c.px(x, y, mix(H("#8fae9a"), H("#3d5a4c"), (x - 16 + w) / (2 * w)))
c.disc(15.5, 7, 3, 3.4, lambda nx, ny: mix(H("#a9c8b4"), H("#4a6a5a"), (nx + 1) / 2))
c.line(20, 12, 24, 6, H("#6d8f7d"))
c.rect(23, 2, 26, 6, FLAME)
c.rect(24, 3, 25, 5, FLAME_HI)
c.outline(INK)
still("first_keeper", c)
c = C()  # A cask with a tap
c.disc(15.5, 17, 11, 11, lambda nx, ny: mix(WOOD_HI, WOOD_LO, (nx + ny + 1.4) / 2.8))
for r in (10.5, 6.5):
    for a in range(0, 360, 5):
        c.px(round(15.5 + r * math.cos(math.radians(a))), round(17 + r * math.sin(math.radians(a))), IRON)
for x in (9, 13, 18, 22):
    c.rect(x, 9, x, 25, mix(WOOD, INK, 0.3))
c.rect(14, 20, 17, 22, BRASS)
c.rect(15, 18, 16, 19, BRASS_HI)
c.rect(15, 23, 16, 24, BRASS_LO)
c.outline(INK)
still("cask", c)
c = C()  # Pigeonholes full of post for people who may never call
c.rect(1, 1, 30, 30, WOOD)
rnd = random.Random(3)
for gy in range(5):
    for gx in range(5):
        x, y = 3 + gx * 5 + gx // 2, 3 + gy * 5 + gy // 2
        c.rect(x, y, x + 3, y + 3, WOOD_LO)
        if rnd.random() < 0.7:
            c.rect(x, y + rnd.randint(1, 2), x + 3, y + 3, rnd.choice([CREAM, H("#d8e6ea"), H("#f0c0b0")]))
c.rect(1, 1, 30, 1, WOOD_HI)
c.outline(INK)
still("pigeonholes", c)
c = C()  # Timber holding up the mine
c.rect(1, 2, 30, 7, WOOD)
c.rect(1, 2, 30, 2, WOOD_HI)
c.rect(1, 7, 30, 7, WOOD_LO)
for x in (2, 25):
    c.rect(x, 8, x + 4, 31, WOOD)
    c.rect(x, 8, x, 31, WOOD_HI)
    c.rect(x + 4, 8, x + 4, 31, WOOD_LO)
c.line(7, 13, 12, 8, WOOD_HI)
c.line(24, 13, 19, 8, WOOD_LO)
c.outline(INK)
still("timbers", c)
for name, vert in (("rail_v", True), ("rail_h", False)):
    c = C()
    for k in range(3, 32, 8):
        if vert:
            c.rect(5, k, 26, k + 2, WOOD_LO)
            c.rect(5, k, 26, k, WOOD)
        else:
            c.rect(k, 5, k + 2, 26, WOOD_LO)
            c.rect(k, 5, k, 26, WOOD)
    for k in (9, 21):
        if vert:
            c.rect(k, 0, k + 1, 31, IRON)
            c.rect(k, 0, k, 31, IRON_HI)
        else:
            c.rect(0, k, 31, k + 1, IRON)
            c.rect(0, k, 31, k, IRON_HI)
    still(name, c)
c = C()  # A mine cart with the last load in it
c.rect(5, 13, 26, 24, IRON)
c.rect(5, 13, 26, 14, IRON_HI)
c.rect(5, 18, 26, 18, IRON_LO)
rnd = random.Random(5)
for _ in range(26):
    x = rnd.randint(6, 25)
    y = 12 - int(5 * math.sin(math.pi * (x - 5) / 21) * rnd.random())
    c.rect(x, y, x + 1, y + 1, rnd.choice([STONE, STONE_HI, STONE_LO, BRASS_HI, H("#9a63d8")]))
for x in (9, 22):
    c.disc(x, 26, 3, 3, IRON_LO)
    c.disc(x, 26, 1, 1, IRON_HI)
c.outline(INK)
still("mine_cart", c)
frames = []  # What the miners found at the bottom: a lens no hand ground, with the Lantern's light in it
for f in range(4):
    c = C()
    for y in range(18, 30):
        w = 6 + (y - 18) // 2
        for x in range(16 - w, 16 + w):
            c.px(x, y, mix(H("#4a4458"), H("#1c1826"), (x - 16 + w) / (2 * w)))
    c.disc(15.5, 12, 9, 10, lambda nx, ny, f=f: mix(H("#fff3c4"), H("#c9781e"), 0.5 + 0.5 * math.sin(7 * math.hypot(nx, ny) - f * math.pi / 2)))
    c.disc(12.5, 8, 2, 2.5, H("#ffffff", 190))
    c.outline(H("#2a1c30"))
    frames.append(c)
moving("found_lens", frames, [4, 4, 4, 4])
c = C()  # Marks the first miners cut: tallies, and a lamp
rnd = random.Random(11)
for gx in range(4):
    for k in range(4):
        x = 3 + gx * 7 + k
        c.rect(x, 5, x, 10 + rnd.randint(0, 1), H("#d8cdb4", 210))
    c.line(2 + gx * 7, 10, 7 + gx * 7, 5, H("#d8cdb4", 210))
c.art(11, 14, [".....f....", "....fF....", "....FF....", "..wwwwww..", "..w....w..", "..w.FF.w..", "..w.FF.w..", "..w....w..", "..wwwwww..", ".wwwwwwww."], PAL)
still("tallies", c)
rnd = random.Random(31)
c = C()  # What the stalls have beside them: apples in crates
for x0, y0, w, col in ((2, 18, 13, H("#cf3b32")), (16, 18, 14, H("#7fae3a")), (8, 8, 15, H("#e0a030"))):
    c.rect(x0, y0 + 3, x0 + w, y0 + 11, WOOD)
    for k in (3, 7, 11):
        c.rect(x0, y0 + k, x0 + w, y0 + k, WOOD_HI if k == 3 else WOOD_LO)
    for x in range(x0 + 1, x0 + w, 3):
        for dy in (0, 2):
            xx = x + (dy // 2)
            c.disc(xx + 0.5, y0 + 2 - dy, 1.6, 1.6, lambda nx, ny, col=col: mix(mix(col, H("#ffffff"), 0.4), mix(col, INK, 0.4), (nx + ny + 1) / 2))
c.outline(INK)
still("goods_fruit", c)
c = C()  # cloth, on rolls
for i, col in enumerate((RED, BLUE, H("#d9b13a"), GREEN, PLUM, TEAL)):
    x, y = 3 + (i % 3) * 9 + (i // 3) * 2, 20 - (i // 3) * 8
    c.rect(x, y - 3, x + 7, y + 8, mix(col, INK, 0.12))
    c.rect(x + 1, y - 3, x + 2, y + 8, mix(col, H("#ffffff"), 0.3))
    c.disc(x + 3.5, y - 3, 3.6, 2.2, mix(col, INK, 0.3))
    c.disc(x + 3.5, y - 3, 2.2, 1.2, mix(col, H("#ffffff"), 0.25))
    c.px(x + 3, y - 3, INK)
c.outline(INK)
still("goods_cloth", c)
c = C()  # charts, in a barrel
for x, y, a in ((9, 4, -2), (13, 2, -1), (17, 3, 1), (21, 5, 2), (15, 6, 0)):
    for k in range(14):
        xx = x + a * (13 - k) // 8
        c.rect(xx, y + k, xx + 2, y + k, CREAM)
        c.px(xx + 2, y + k, WAX_LO)
    c.rect(x + a * 13 // 8, y, x + a * 13 // 8 + 2, y, H("#8a7a5a"))
for y in range(14, 30):
    w = 8 + (1 if 18 < y < 26 else 0)
    for x in range(16 - w, 16 + w):
        c.px(x, y, mix(WOOD_HI, WOOD_LO, (x - 16 + w) / (2 * w)))
        if (x - 16) % 4 == 0:
            c.px(x, y, WOOD_LO)
for y in (16, 26):
    c.rect(8, y, 23, y + 1, IRON)
c.outline(INK)
still("goods_charts", c)
c = C()  # fish, on ice, in a tray on legs
c.rect(3, 26, 5, 30, WOOD_LO)
c.rect(26, 26, 28, 30, WOOD_LO)
c.rect(1, 14, 30, 26, WOOD)
c.rect(2, 13, 29, 24, H("#cfe6f0"))
for _ in range(60):
    c.px(rnd.randint(2, 29), rnd.randint(13, 24), rnd.choice([H("#ffffff"), H("#9fc4d8"), H("#e6f6ff")]))
for i in range(4):
    x, y = 4 + (i % 2) * 13, 15 + (i // 2) * 5
    for k in range(9):
        h = [1, 2, 2, 2, 2, 1, 1, 0, 1][k]
        for d in range(-h, h + 1):
            c.px(x + k, y + 1 + d, mix(H("#8fb0c4"), H("#3f5f78"), (d + h) / (2 * h + 0.1)))
    c.px(x + 1, y, INK)
    c.rect(x + 9, y - 1, x + 10, y + 3, H("#c9705a"))
c.outline(INK)
still("goods_fish", c)
c = C()  # pots, on a rail
c.rect(2, 3, 29, 4, WOOD)
c.rect(3, 4, 4, 30, WOOD_LO)
c.rect(27, 4, 28, 30, WOOD_LO)
for i, (r, col) in enumerate(((2.6, H("#c9773a")), (3.2, IRON), (4.0, H("#c9773a")))):
    x = 7.5 + i * 7.5
    c.line(x, 5, x, 9, IRON_LO)
    c.disc(x, 9 + r, r, r, lambda nx, ny, col=col: mix(mix(col, H("#ffffff"), 0.45), mix(col, INK, 0.5), (nx + ny + 1.3) / 2.6))
c.rect(3, 21, 28, 22, WOOD_HI)
for i, (r, col) in enumerate(((4.4, IRON), (3.6, H("#c9773a")), (3.2, H("#4f8f6a")))):
    x = 8 + i * 8
    c.rect(x - r, 24, x + r, 28, col)
    c.rect(x - r, 23, x + r, 24, mix(col, H("#ffffff"), 0.4))
    c.rect(x + r - 1, 25, x + r, 28, mix(col, INK, 0.4))
c.outline(INK)
still("goods_pots", c)
c = C()  # the Tallow Queen, a yard long, on her stand
c.rect(4, 24, 27, 29, WOOD)
c.rect(4, 24, 27, 24, WOOD_HI)
c.rect(11, 26, 20, 27, BRASS)
c.rect(10, 20, 11, 23, BRASS_LO)
c.rect(20, 20, 21, 23, BRASS_LO)
for y in range(11, 20):
    a, b = 4 + abs(y - 14) // 2, 28 - abs(y - 15) * 2
    for x in range(a, b):
        c.px(x, y, mix(H("#d8d2c0"), H("#6d675a"), (y - 11) / 9))
c.rect(8, 7, 14, 11, H("#a9493a"))
c.rect(8, 7, 14, 7, H("#d9765a"))
c.rect(11, 3, 11, 7, IRON_HI)
c.rect(2, 13, 4, 16, IRON_LO)
c.px(1, 14, FLAME)
c.px(1, 15, FLAME_LO)
for x in (12, 15, 18, 21):
    c.px(x, 14, FLAME_HI)
c.line(18, 17, 20, 18, IRON_LO)
c.outline(INK)
still("ship_model", c)
c = C()  # Heart of the hiding place: coins, a ledger, a knife in the lid
c.rect(4, 14, 27, 27, WOOD)
c.rect(4, 14, 27, 15, WOOD_HI)
c.rect(4, 6, 27, 13, WOOD_LO)
c.rect(5, 12, 26, 14, INK)
rnd = random.Random(9)
for _ in range(34):
    c.px(rnd.randint(6, 25), rnd.randint(11, 14), rnd.choice([BRASS_HI, BRASS, H("#ffe9a0")]))
c.rect(14, 17, 17, 21, BRASS)
for x in (7, 23):
    c.rect(x, 6, x + 1, 27, IRON)
c.outline(INK)
still("strongbox", c)
c = C()  # A neon in the alley window
frames = []
for f in range(2):
    c = C()
    c.rect(2, 7, 29, 24, H("#1a1420"))
    on = f == 0
    col = H("#ff5aa8") if on else H("#5a2a44")
    c.art(4, 10, ["###.#..#.#..#.###.###", "#...##.#.#..#.#...#..", "###.####.#..#.##..##.", "..#.#.##.#..#.#...#..", "###.#..#.####.#...#.."], {"#": col})
    c.rect(4, 18, 27, 18, H("#59e0f0") if on else H("#1f4a50"))
    c.line(20, 21, 26, 21, H("#59e0f0"))
    c.px(25, 20, H("#59e0f0"))
    c.px(25, 22, H("#59e0f0"))
    c.outline(INK)
    frames.append(c)
moving("neon", frames, [22, 2])
write("fr_candlewick", 32, 32, S32)

# ================= let into the floors =================
N = 31 * 32
rose = Image.new("RGBA", (N, N), (0, 0, 0, 0))
P = rose.load()
mid = (N - 1) / 2
wear = random.Random(77)
scuff = [[wear.random() for _ in range(125)] for _ in range(125)]
def tone(t, x, y):
    s = scuff[y // 8][x // 8]
    return mix(mix(BRASS_LO, BRASS_HI, t), H("#5a4a30"), 0.25 * s)
RINGS = ((92, 3), (176, 2), (182, 2), (300, 2), (404, 5), (418, 2), (470, 3))
for y in range(N):
    for x in range(N):
        dx, dy = x - mid, y - mid
        d = math.hypot(dx, dy)
        if d > 474 or d < 60:
            continue
        a = math.degrees(math.atan2(dx, -dy)) % 360
        col = None
        for r, w in RINGS:
            if abs(d - r) <= w / 2 + 0.5:
                col = tone(0.75 if dx + dy < 0 else 0.35, x, y)
        # The points of the rose: four long, four middling, eight short, each split light and dark down its spine
        for step, off, reach, half in ((90, 0, 398, 9.5), (90, 45, 296, 11), (45, 22.5, 172, 9)):
            k = (a - off + step / 2) % step - step / 2
            if 94 < d < reach:
                w = half * (1 - (d - 94) / (reach - 94)) * 1.0
                if abs(k) <= w:
                    light = k < 0
                    base = (H("#d8a94a") if light else H("#7a5420")) if step == 90 and off == 0 else ((H("#a9b4bf") if light else H("#59626e")) if off == 45 else (H("#b3763a") if light else H("#5f3a1a")))
                    edge = abs(abs(k) - w) * d * math.pi / 180 < 1.3 or abs(k) * d * math.pi / 180 < 0.8
                    s = scuff[y // 8][x // 8]
                    col = mix(mix(base, INK, 0.45 if edge else 0), H("#5a5048"), 0.22 * s)
                    break
        # A tick a degree round the rim, a long one every fifteen
        if col is None and 420 < d < 468:
            k5 = (a + 1.25) % 5 - 1.25
            k15 = (a + 7.5) % 15 - 7.5
            if abs(k15) * d * math.pi / 180 < 1.4 and d > 432:
                col = tone(0.6, x, y)
            elif abs(k5) * d * math.pi / 180 < 1 and d > 452:
                col = tone(0.4, x, y)
        # The worlds of the Reach, set in glass where their orbits cross the rings
        if col:
            P[x, y] = col
D = [(300, 24, H("#5aa0e8"), 11), (300, 113, H("#e8a03a"), 13), (300, 205, H("#d85a4a"), 10), (300, 294, H("#6fd0c0"), 12), (404, 68, H("#8fd06a"), 14), (404, 160, H("#c08ae0"), 12), (404, 248, H("#f0e0b0"), 11), (404, 338, H("#9fd8f0"), 13), (179, 68, H("#f0c040"), 8), (179, 248, H("#c0c8d8"), 8)]
for r, ang, col, size in D:
    cx, cy = mid + r * math.sin(math.radians(ang)), mid - r * math.cos(math.radians(ang))
    for y in range(int(cy - size) - 4, int(cy + size) + 5):
        for x in range(int(cx - size) - 4, int(cx + size) + 5):
            d = math.hypot(x - cx, y - cy)
            if d <= size:
                t = ((x - cx) + (y - cy)) / (2 * size) + 0.45
                P[x, y] = mix(mix(col, H("#ffffff"), 0.35), mix(col, INK, 0.5), t)
            elif d <= size + 3:
                P[x, y] = tone(0.9, x, y)
FLOOR = {}
def tiles(im, name, cols, rows, blanks=False):
    for r in range(rows):
        for c0 in range(cols):
            t = im.crop((c0 * 32, r * 32, c0 * 32 + 32, r * 32 + 32))
            if blanks or t.getbbox():
                FLOOR[f"{name}_{c0}_{r}"] = (1, [t], None)
tiles(rose, "rose", 31, 31)
# The bays' numbers, stencilled: 10 tiles by 12, with the bridges a stencil leaves and years of landing gear over them
GLYPHS = {
    1: [[(60, 0), (100, 0), (100, 160), (130, 160), (130, 192), (28, 192), (28, 160), (60, 160), (60, 50), (28, 64), (28, 30)]],
    2: [[(20, 0), (112, 0), (140, 28), (140, 86), (112, 112), (58, 130), (58, 160), (140, 160), (140, 192), (20, 192), (20, 112), (40, 98), (102, 78), (102, 34), (58, 34), (58, 60), (20, 60)]],
    3: [[(20, 0), (112, 0), (140, 28), (140, 78), (122, 96), (140, 114), (140, 164), (112, 192), (20, 192), (20, 158), (102, 158), (102, 112), (56, 112), (56, 80), (102, 80), (102, 34), (20, 34)]],
    4: [[(18, 0), (56, 0), (56, 84), (94, 84), (94, 0), (132, 0), (132, 192), (94, 192), (94, 118), (18, 118)]],
}
from PIL import ImageDraw
for n, polys in GLYPHS.items():
    im = Image.new("RGBA", (320, 384), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    for p in polys:
        d.polygon([(x * 2, y * 2) for x, y in p], fill=H("#e8c65a"))
    q = im.load()
    rnd = random.Random(n)
    noise = [[rnd.random() for _ in range(41)] for _ in range(49)]
    for y in range(384):
        for x in range(320):
            if not q[x, y][3]:
                continue
            if abs(y - 192) < 6 or (x + y * 3) % 197 < 2:
                q[x, y] = (0, 0, 0, 0)
            else:
                g = noise[y // 8][x // 8]
                q[x, y] = (*mix(H("#e8c65a"), H("#b0923e"), g)[:3], 150 if g > 0.9 else 205)
    tiles(im, f"n{n}", 10, 12, blanks=True)
# The four berths' pads carry their tenants' devices, off the banners, in one colour of deck paint
for name, device, colour in zip(("nanotrasen", "lizard", "syndicate", "settlers"), DEVICES, ("#6f9fe0", "#e0b23a", "#d0484a", "#48bfae")):
    im = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
    q = im.load()
    rnd = random.Random(name)
    noise = [[rnd.random() for _ in range(33)] for _ in range(33)]
    top = (256 - len(device) * 18) // 2
    for y in range(256):
        for x in range(256):
            r, c0 = (y - top) // 18, (x - 2) // 18
            if y < top or not (0 <= r < len(device)) or not (0 <= c0 < len(device[r])) or device[r][c0] in ". ":
                continue
            if (x + y * 3) % 211 < 2:
                continue
            g = noise[y // 8][x // 8]
            q[x, y] = (*mix(H(colour), INK, 0.3 * g)[:3], 120 if g > 0.9 else 185)
    tiles(im, f"berth_{name}", 8, 8, blanks=True)
write("fr_candlewick_floor", 32, 32, FLOOR, 32)

# ================= the great lamp =================
W, HH = 96, 160
lamp = []
for f in range(8):
    c = C(W, HH)
    cx = 47.5
    # Three steps of stone, worn hollow in the middle
    for i, (w, y0, y1) in enumerate(((46, 134, 158), (38, 120, 136), (30, 108, 122))):
        for y in range(y0, y1 + 1):
            for x in range(int(cx - w), int(cx + w) + 1):
                t = (x - cx + w) / (2 * w)
                top = y < y0 + 5
                col = mix(STONE_HI if top else STONE, STONE_LO, t * 0.8)
                if not top and ((y - y0) % 9 == 0 or (x + ((y - y0) // 9) * 11) % 22 == 0):
                    col = mix(col, INK, 0.35)
                c.px(x, y, col)
        c.line(int(cx - w), y0, int(cx + w), y0, mix(STONE_HI, H("#ffffff"), 0.3))
    # A century of wax down the steps
    rnd = random.Random(4)
    for _ in range(26):
        x = rnd.randint(20, 75)
        y0 = 108 if abs(x - cx) < 29 else 121
        for y in range(y0, y0 + rnd.randint(5, 24)):
            c.px(x, y, WAX if rnd.random() < 0.8 else WAX_LO)
            c.px(x + 1, y, WAX_LO)
    # The brass drum
    for y in range(92, 110):
        w = 27 - (3 if 95 < y < 106 else 0)
        for x in range(int(cx - w), int(cx + w) + 1):
            t = abs((x - cx) / w + 0.35)
            c.px(x, y, mix(BRASS_HI, BRASS_LO, t * 1.1 + (0.25 if y in (95, 106, 109) else 0)))
    for x in range(26, 72, 9):
        c.disc(x, 100.5, 2, 2, BRASS_LO)
        c.disc(x - 0.5, 100, 1, 1, BRASS_HI)
    # The lens: rings of glass round a light, and the light going round
    phase = f / 8 * 2 * math.pi
    for y in range(34, 93):
        ny = (y - 63) / 30
        w = 23 + 3 * math.cos(ny * math.pi / 2)
        for x in range(int(cx - w), int(cx + w) + 1):
            nx = (x - cx) / w
            d = math.hypot(nx * 0.9, ny)
            ring = 0.5 + 0.5 * math.sin(d * 19)
            beam = max(0.0, math.cos(math.asin(max(-1, min(1, nx))) - phase)) ** 6 + max(0.0, math.cos(math.asin(max(-1, min(1, nx))) - phase + math.pi)) ** 6 * 0.4
            heat = max(0, 1 - d * 1.05)
            col = mix(H("#b8651c"), H("#ffcf6a"), 0.25 + 0.35 * ring + heat * 0.6)
            col = mix(col, H("#fffbe6"), min(1, heat * 1.15 + beam * 0.6))
            if int(d * 19 / math.pi) != int((d + 0.02) * 19 / math.pi):
                col = mix(col, H("#7a3f10"), 0.35)
            c.px(x, y, col)
    # The flame's own heart
    c.disc(cx, 63, 8, 11 + (f % 2), lambda nx, ny: mix(H("#ffffff"), H("#fff0b0"), math.hypot(nx, ny)))
    # The cage
    for x in (-25, -13, 0, 13, 25):
        if x == 0:
            continue
        for y in range(33, 93):
            c.px(cx + x + 0.5, y, BRASS)
            c.px(cx + x + 1.5, y, BRASS_LO)
    for y in (33, 62, 91):
        c.rect(cx - 25, y, cx + 26, y, BRASS_HI)
        c.rect(cx - 25, y + 1, cx + 26, y + 1, BRASS_LO)
    # The copper roof, gone green, and the vane
    for y in range(10, 34):
        w = 3 + 27 * math.sin((y - 10) / 23 * math.pi / 2) ** 0.8
        for x in range(int(cx - w), int(cx + w) + 1):
            t = (x - cx + w) / (2 * w)
            col = mix(H("#8fd0b4"), H("#2c5f52"), t)
            if int(t * 9) != int((t + 0.02) * 9):
                col = mix(col, INK, 0.3)
            if (x * 7 + y * 5) % 23 == 0:
                col = H("#b3763a")
            c.px(x, y, col)
    c.rect(cx - 29, 32, cx + 30, 34, BRASS)
    c.rect(cx - 29, 32, cx + 30, 32, BRASS_HI)
    c.rect(cx, 1, cx + 1, 10, BRASS)
    c.disc(cx + 0.5, 5, 2.5, 2.5, BRASS_HI)
    c.outline(INK)
    # What it throws on the air
    for s in (-1, 1):
        for i in range(17):
            a = 34 - i * 2
            for k in range(-2 - i // 2, 3 + i // 2):
                c.px(cx + s * (30 + i), 62 + k, (*FLAME_HI[:3], int(a * (1.6 if (f + (s > 0) * 4) % 8 in (0, 1, 7) else 0.8))))
    lamp.append(c.im)
write("fr_candlewick_lamp", W, HH, {"lamp": (1, lamp, [2] * 8), "lamp_out": (1, [Image.eval(lamp[0].convert("L"), lambda v: v // 2).convert("RGBA")], None)}, 5)

# ================= a lamp post, for the market =================
posts = []
for f in range(4):
    c = C(32, 64)
    c.disc(15.5, 59, 7, 3.2, IRON_LO)
    c.disc(15.5, 57.5, 5.5, 2.4, IRON)
    c.rect(14, 16, 17, 57, IRON)
    c.rect(14, 16, 14, 57, IRON_HI)
    c.rect(17, 16, 17, 57, IRON_LO)
    for y in (24, 40, 52):
        c.rect(13, y, 18, y + 1, BRASS)
    for i, y in enumerate(range(26, 40)):
        c.rect(13 if (i // 2) % 2 else 15, y, 16 if (i // 2) % 2 else 18, y, RED)
    c.rect(5, 15, 26, 16, IRON)
    c.rect(5, 15, 26, 15, IRON_HI)
    for i, (x, y) in enumerate(((6, 17), (25, 17), (15, 4))):
        on = 0.25 if (i + f) % 4 == 0 else 0.0
        c.rect(x - 2, y, x + 3, y + 8, mix(FLAME, H("#ffffff"), 0.35 + on))
        c.rect(x, y + 2, x + 1, y + 6, H("#fffbe6"))
        c.rect(x - 3, y, x + 4, y, BRASS_LO)
        c.rect(x - 2, y - 1, x + 3, y - 1, BRASS)
        c.rect(x - 3, y + 9, x + 4, y + 9, BRASS_LO)
        c.rect(x - 2, y, x - 2, y + 8, BRASS_LO)
        c.rect(x + 3, y, x + 3, y + 8, BRASS_LO)
    c.outline(INK)
    posts.append(c.im)
write("fr_candlewick_post", 32, 64, {"lamp_post": (1, posts, [5, 5, 5, 5])}, 4)

# ================= the people =================
_sheets = {}


def look(sheet, state, tint=None):
    """The four directions of a state of one of the game's mob sheets, frame one"""
    if sheet not in _sheets:
        with open(os.path.join(ICONS, "mob", sheet + ".json")) as fh:
            _sheets[sheet] = (json.load(fh), Image.open(os.path.join(ICONS, "mob", sheet + ".png")).convert("RGBA"))
    meta, im = _sheets[sheet]
    s = meta["states"][state]
    out = []
    for d in range(4):
        i = s["offset"] + (d if s["dirs"] >= 4 else 0)
        x, y = (i % meta["columns"]) * 32, (i // meta["columns"]) * 32
        t = im.crop((x, y, x + 32, y + 32))
        if tint:
            col = H(tint)
            q = t.load()
            for yy in range(32):
                for xx in range(32):
                    r, g, b, a = q[xx, yy]
                    if a:
                        q[xx, yy] = (r * col[0] // 255, g * col[1] // 255, b * col[2] // 255, a)
        out.append(t)
    return out


def person(race, sex, skin, *worn, hair=None, beard=None, eyes="#2a2a2a"):
    out = [Image.new("RGBA", (32, 32), (0, 0, 0, 0)) for _ in range(4)]

    def on(parts):
        for d in range(4):
            out[d].alpha_composite(parts[d])

    for part in (f"chest_{sex}", f"head_{sex}", "l_arm", "r_arm", "l_leg", "r_leg", "l_hand", "r_hand"):
        on(look("human_parts_greyscale", f"{race}_{part}", skin))
    if race != "ethereal":
        on(look("human_face", "eyes", eyes))
    under = [w for w in worn if w[0] in ("uniform", "feet")]
    over = [w for w in worn if w not in under and w[0] != "head"]
    for sheet, state, *t in under:
        on(look(sheet, state, t[0] if t else None))
    if beard:
        on(look("human_face", beard[0], beard[1]))
    for sheet, state, *t in over:
        on(look(sheet, state, t[0] if t else None))
    if hair:
        on(look("human_face", hair[0], hair[1]))
    for w in worn:
        if w[0] == "head":
            on(look("head", w[1], w[2] if len(w) > 2 else None))
    return (4, out, None)


U = lambda s, t=None: ("uniform", s, t) if t else ("uniform", s)
B = ("feet", "jackboots")
FOLK = {
    "harbourmaster": person("human", "f", "#c98d63", U("navy_suit"), ("feet", "laceups"), ("suit", "coatcaptain"), hair=("hair_bun", "#c9c4bd")),
    "customs": person("lizard", "m", "#5f8a4a", U("officertanclothes"), B, ("belt", "utility"), ("head", "mailman")),
    "barkeep": person("human", "m", "#e0ac86", U("barman"), ("feet", "laceups"), ("suit", "apron", "#e8d8b8"), hair=("hair_thinningfront", "#8a4a22"), beard=("facial_walrus", "#8a4a22")),
    "outfitter": person("human", "f", "#7a4a30", U("burgundy_suit"), ("feet", "laceups"), ("neck", "scarf", "#f0c860"), ("eyes", "circle_glasses"), hair=("hair_beehive", "#2c1e2c")),
    "chandler": person("lizard", "f", "#4a86a0", U("overalls"), ("feet", "workboots"), ("head", "bandana")),
    "gunsmith": person("human", "f", "#eabf9c", U("overalls"), ("feet", "workboots"), ("suit", "leatherjacket"), ("belt", "utility"), ("eyes", "welding-gup"), hair=("hair_sidecut", "#d8d0c4")),
    "assayer": person("squid", "m", "#c98aa8", U("checkered_suit"), ("feet", "laceups"), ("eyes", "jamjar_glasses")),
    "doctor": person("ethereal", "f", "#8fe0c8", U("scrubsgreen"), ("feet", "white"), ("suit", "labcoat"), ("neck", "stethoscope")),
    "verger": person("human", "m", "#5c3a26", U("chapblack"), ("feet", "brown"), ("suit", "monkfrock"), hair=("hair_buzzcut", "#9a9a9a"), beard=("facial_fullbeard", "#b8b8b8")),
    "bunkkeeper": person("human", "f", "#d99c74", U("plaid_blue"), ("feet", "brown"), ("suit", "apron", "#f0e4d0"), hair=("hair_bobcurl", "#a8402a")),
    "fence": person("human", "m", "#b98a66", U("black"), B, ("suit", "leathercoat"), ("mask", "bandblack"), ("head", "fedora"), hair=("hair_long", "#1c1a1a")),
    "cook": person("squid", "f", "#8f9ad8", U("chef"), ("feet", "brown"), ("suit", "apronchef"), ("head", "chef")),
    "charts": person("human", "m", "#8a5a3c", U("tan_suit"), ("feet", "explorer"), ("suit", "explorer"), ("eyes", "monocle"), hair=("hair_dreads", "#241a16")),
    "lampkeeper": person("human", "m", "#e6bd9c", U("brown"), ("feet", "brown"), ("suit", "whiterobe", "#f0d8a0"), hair=("hair_long2", "#f0ece4"), beard=("facial_longbeard", "#f0ece4")),
    "docker": person("human", "m", "#6b4430", U("cargo"), ("feet", "workboots"), ("suit", "hazard"), ("head", "hardhat0_yellow")),
    "docker2": person("lizard", "m", "#a05a3a", U("engine"), ("feet", "workboots"), ("suit", "hazard"), ("head", "hardhat0_orange")),
    "spacer": person("human", "f", "#c9906a", U("jeans"), B, ("suit", "bomberjacket"), hair=("hair_ponytail", "#d8a040")),
    "drifter": person("human", "m", "#d8a47c", U("camopants"), ("feet", "cowboy_brown"), ("suit", "classicponcho"), ("head", "cowboy"), beard=("facial_7oclock", "#4a3020")),
    "gardener": person("pod", "f", "#8fc46a", U("hydroponics"), ("feet", "green"), ("suit", "overalls"), ("head", "rice_hat")),
    "engineer": person("human", "f", "#efc9a8", U("chief"), ("feet", "workboots"), ("belt", "utility_ce"), ("head", "hardhat0_white"), hair=("hair_bob", "#6a2a1a")),
    "airman": person("ethereal", "m", "#e0c46a", U("atmos"), ("feet", "workboots"), ("suit", "hazard")),
    "oldminer": person("human", "m", "#b07a56", U("miner"), ("feet", "workboots"), ("belt", "pickaxe"), ("head", "hardhat0_orange"), beard=("facial_dwarf", "#c9c0b0")),
    "clerk": person("human", "f", "#54341f", U("black_suit_fem"), ("feet", "laceups"), ("eyes", "glasses"), hair=("hair_afro", "#1a1412")),
    "stevedore": person("human", "f", "#a8714c", U("jeansclassic"), B, ("suit", "suspenders"), hair=("hair_reversemohawk", "#c94a7a")),
}
write("fr_candlewick_folk", 32, 32, FOLK)
