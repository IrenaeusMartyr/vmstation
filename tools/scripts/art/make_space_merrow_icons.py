#!/usr/bin/env python3
"""Draws the sprites of Merrow (docs/2026-12-21-frontier.md) into client/public/assets/icons/vm/space/merrow*.png.

Everything here is drawn by this script, pixel by pixel.

  merrow          32 by 32: the sea, deep and shallow, the sand under it and beside it, the edges where one meets the
                  other (shore_, drop_ and wet_, a piece for every set of sides, named by a mask of north 1, south 2,
                  east 4 and west 8, and one for each corner), mud, reef rock, the Builders' paving and walls, the
                  liner's decks and hull, the village's boards and walls, and the small things that lie about on them
  merrow_tall     32 by 64: what stands taller than a tile: columns, the listeners, kelp, masts, ribs, net poles
  merrow_big      64 by 64: mangroves, the skiffs, the lifeboat, the lighthouse lamp, the funnel, the chandelier, the
                  whale's skull and vertebrae, and the thing in the tide cave
  merrow_huge     96 by 96: the Low Bell, the door that stands by itself, and the great wheel cut in the cloister floor
  merrow_life     32 by 32, four ways: what lives here

Run it from anywhere: python3 tools/scripts/art/make_space_merrow_icons.py
"""
import json
import math
import os
import random

from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..")
OUT = os.path.join(ROOT, "client", "public", "assets", "icons", "vm", "space")
S = 32


def H(s, a=255):
    s = s.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), a)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(4))


def shade(c, k):
    return tuple(max(0, min(255, int(c[i] * k))) for i in range(3)) + (c[3] if len(c) > 3 else 255,)


def blank(w=S, h=S):
    return Image.new("RGBA", (w, h), (0, 0, 0, 0))


def put(im, x, y, c):
    if 0 <= x < im.width and 0 <= y < im.height:
        im.putpixel((x, y), c)


def over(*ims):
    out = ims[0].copy()
    for i in ims[1:]:
        out.alpha_composite(i)
    return out


def shadowed(im, box, a=70):
    """A soft shadow on the ground under a thing, laid beneath it"""
    base = blank(*im.size)
    ImageDraw.Draw(base).ellipse(box, fill=(0, 20, 30, a))
    base.alpha_composite(im)
    return base


def outlined(im, c=(26, 24, 30, 255)):
    """A dark line round everything solid in a drawing"""
    a = im.getchannel("A").point(lambda v: 255 if v > 150 else 0)
    grown = a.filter(ImageFilter.MaxFilter(3))
    out = Image.new("RGBA", im.size, (0, 0, 0, 0))
    src, big, op, ip = a.load(), grown.load(), out.load(), im.load()
    for y in range(im.height):
        for x in range(im.width):
            if src[x, y]:
                op[x, y] = ip[x, y]
            elif big[x, y] and any(0 <= x + dx < im.width and 0 <= y + dy < im.height and src[x + dx, y + dy] for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                op[x, y] = c
            else:
                op[x, y] = ip[x, y]
    return out


def lit(im, k=0.35):
    """Light from the upper left over a flat drawing: its edges that way are brighter, the others darker"""
    out = im.copy()
    p, q = im.load(), out.load()
    for y in range(im.height):
        for x in range(im.width):
            if p[x, y][3] < 200:
                continue
            up = y == 0 or p[x, y - 1][3] < 200
            left = x == 0 or p[x - 1, y][3] < 200
            down = y == im.height - 1 or p[x, y + 1][3] < 200
            right = x == im.width - 1 or p[x + 1, y][3] < 200
            f = 1 + k * ((up or left) - (down or right))
            q[x, y] = shade(p[x, y], f)
    return out


# ---- noise that wraps round the tile ----
def wrapnoise(seed, cell):
    r = random.Random(seed)
    n = S // cell
    grid = [[r.random() for _ in range(n)] for _ in range(n)]

    def at(x, y):
        fx, fy = (x % S) / cell, (y % S) / cell
        x0, y0 = int(fx), int(fy)
        tx, ty = fx - x0, fy - y0
        tx, ty = tx * tx * (3 - 2 * tx), ty * ty * (3 - 2 * ty)
        a, b = grid[y0 % n][x0 % n], grid[y0 % n][(x0 + 1) % n]
        c, d = grid[(y0 + 1) % n][x0 % n], grid[(y0 + 1) % n][(x0 + 1) % n]
        return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty

    return at


def ground(base, seed, spread=0.05, cloud=0.1, flecks=()):
    r = random.Random(seed)
    n1, n2 = wrapnoise(seed, 8), wrapnoise(seed + 1, 4)
    im = blank()
    p = im.load()
    for y in range(S):
        for x in range(S):
            k = 1 + (n1(x, y) - 0.5) * cloud * 2 + (n2(x, y) - 0.5) * cloud + (r.random() - 0.5) * spread * 2
            p[x, y] = shade(base, k)
    for c, n, w in flecks:
        for _ in range(n):
            x, y = r.randrange(S), r.randrange(S)
            for i in range(w):
                p[(x + i) % S, y] = c
    return im


# ================= the sea =================
DEEP, DEEP2 = H("0f4a5e"), H("186376")
SHAL, SHAL2 = H("3fa9a6"), H("6fcbbd")
SAND = H("e4d0a0")
WET = H("bfa677")
FOAM = H("eefaf4")


def sea(t, a, b, seed, glints, sand=0.0):
    """Four frames of water that wrap in time and across the tile"""
    r = random.Random(seed)
    n = wrapnoise(seed, 8)
    im = blank()
    p = im.load()
    ph = t / 4 * 2 * math.pi
    for y in range(S):
        for x in range(S):
            u, v = x / S * 2 * math.pi, y / S * 2 * math.pi
            w = math.sin(u + 2 * v + ph) * 0.4 + math.sin(2 * u - v - ph) * 0.35 + math.sin(3 * v + u + ph + n(x, y) * 4) * 0.35
            c = mix(a, b, 0.42 + w * 0.32)
            if sand:
                c = mix(c, SAND, sand * (0.5 + n(x + 7, y + 3) * 0.9))
            p[x, y] = c
    for i in range(glints):
        x, y = r.randrange(S), r.randrange(S)
        life = (i + t) % 4
        if life < 3:
            for d in range([2, 4, 2][life]):
                p[(x + d + t) % S, y] = mix(b, FOAM, [0.35, 0.6, 0.3][life])
    return im


def wobble(k):
    """How far the edge of the water strays along a side: nothing at the corners, so that tiles meet"""
    return math.sin(k / S * 2 * math.pi) * 1.6 + math.sin(k / S * 4 * math.pi + 0) * 0.9


def edgefield(mask, x, y):
    """How far a pixel is from the nearest side in the mask"""
    d = []
    if mask & 1:
        d.append(y + wobble(x))
    if mask & 2:
        d.append(S - 1 - y + wobble(x + 9) - wobble(9))
    if mask & 4:
        d.append(S - 1 - x + wobble(y))
    if mask & 8:
        d.append(x + wobble(y + 9) - wobble(9))
    d.sort()
    if len(d) > 1:
        # Where two sides meet the edge goes round in a curve
        a, b = max(0, d[0]), max(0, d[1])
        if a < 12 and b < 12:
            return 12 - math.hypot(12 - a, 12 - b)
    return d[0]


def cornerfield(q, x, y):
    cx = 0 if "w" in q else S - 1
    cy = 0 if "n" in q else S - 1
    return math.hypot(x - cx, y - cy)


def shore(field, t=0):
    """Over shallow water beside land: the sand going under, and a line of foam that comes and goes"""
    im = blank()
    p = im.load()
    at = [0, 1.4, 2.4, 1.2][t]
    for y in range(S):
        for x in range(S):
            d = field(x, y)
            if d < 3 + at:
                p[x, y] = mix(WET, SAND, 0.3 + 0.35 * max(0, 1 - d / 5))
            elif d < 4.6 + at:
                p[x, y] = FOAM[:3] + (225,)
            elif d < 6 + at and (x + y * 2) % 3:
                p[x, y] = FOAM[:3] + (120,)
            elif d < 13:
                p[x, y] = (240, 226, 180, int(120 * (13 - d) / 8))
    return im


def drop(field):
    """Over deep water beside the shallows: the bottom falling away"""
    im = blank()
    p = im.load()
    for y in range(S):
        for x in range(S):
            d = field(x, y) + ((x * 5 + y * 3) % 4) * 0.5
            if d < 15:
                c = mix(SHAL, DEEP2, d / 15)
                p[x, y] = c[:3] + (int(230 * (1 - max(0, d) / 15) ** 0.8),)
    return im


def wetside(field):
    """Over sand beside water: how high the last wave came"""
    im = blank()
    p = im.load()
    for y in range(S):
        for x in range(S):
            d = field(x, y)
            if d < 9:
                p[x, y] = WET[:3] + (int(200 - d * 11),)
            elif d < 10:
                p[x, y] = (250, 240, 214, 130) if (x * 3 + y) % 4 else (120, 104, 70, 120)
    return im


def spill(field, tile, seed, reach=11, top=255, ragged=9):
    """One kind of ground straying over the edge of the next: its own drawing, thinning out raggedly"""
    im = blank()
    p, src = im.load(), tile.load()
    n, fine = wrapnoise(seed, 8), wrapnoise(seed + 1, 3)
    for y in range(S):
        for x in range(S):
            d = field(x, y) + (n(x, y) - 0.5) * ragged * 1.4 + (fine(x, y) - 0.5) * ragged * 0.7
            a = 1 if d < reach * 0.45 else (reach - d) / (reach * 0.55)
            if a > 0:
                p[x, y] = src[x, y][:3] + (int(top * a ** 0.7),)
    return im


def sand(seed, dune=False):
    im = ground(SAND, seed, 0.035, 0.07, [(H("cdb685"), 10, 1), (H("f4e6c0"), 8, 1), (H("b9a072"), 3, 1)])
    p = im.load()
    r = random.Random(seed)
    if dune:
        for k in range(3):
            y0 = 5 + k * 10
            for x in range(S):
                y = int(y0 + math.sin((x + seed * 9) / S * 2 * math.pi) * 1.8) % S
                p[x, y] = shade(p[x, y], 0.9)
                p[x, (y + 1) % S] = shade(p[x, (y + 1) % S], 1.06)
    for _ in range(2):
        x, y = r.randrange(1, 30), r.randrange(1, 30)
        c = r.choice([H("f7efe2"), H("e9a78f"), H("c98f7c")])
        p[x, y] = c
        p[x + 1, y] = shade(c, 0.85)
    return im


def flat(high, t=0):
    """A tidal flat: ribs of wet sand with water between them, or ankle-deep water over the same"""
    im = ground(H("c9b183"), 91, 0.04, 0.06)
    p = im.load()
    for y in range(S):
        for x in range(S):
            w = math.sin((y / S * 6 + math.sin(x / S * 2 * math.pi) * 0.25) * 2 * math.pi)
            if w > 0.45:
                p[x, y] = mix(p[x, y], H("7fb9ae"), 0.55)
            elif w < -0.5:
                p[x, y] = shade(p[x, y], 1.07)
    if high:
        w = sea(t, SHAL, SHAL2, 14, 4)
        w.putalpha(165)
        im.alpha_composite(w)
    return im


def mud(seed):
    im = ground(H("6a5a45"), seed, 0.05, 0.16, [(H("4e4334"), 14, 3), (H("7f6d52"), 10, 2)])
    p = im.load()
    n = wrapnoise(seed + 7, 8)
    for y in range(S):
        for x in range(S):
            if n(x, y) > 0.66:
                p[x, y] = mix(p[x, y], H("5f9a90"), 0.55)
    return im


def turf_grass(seed):
    im = ground(H("a9b56a"), seed, 0.06, 0.13, [(H("8b9c52"), 18, 1), (H("c6cc86"), 12, 1), (H("dcc894"), 10, 2)])
    d = ImageDraw.Draw(im)
    r = random.Random(seed)
    for _ in range(16):
        x, y = r.randrange(1, 30), r.randrange(4, 31)
        d.line([x, y, x + r.choice([-1, 0, 1]), y - 3], fill=r.choice([H("7f9148"), H("93a55a"), H("bcc57c")]))
    return im


def shellbank(seed):
    im = ground(H("d9cdb6"), seed, 0.05, 0.08)
    d = ImageDraw.Draw(im)
    r = random.Random(seed)
    for _ in range(34):
        x, y = r.randrange(0, 30), r.randrange(0, 30)
        c = r.choice([H("f7f0e4"), H("e8c9b8"), H("c8b7c4"), H("b9ab95"), H("eadfcb")])
        d.ellipse([x, y, x + 3, y + 2], fill=c, outline=shade(c, 0.72))
    return im


# ================= rock and walls, joined by a mask of the sides that are the same =================
def reefrock(mask, base="w", seed=5):
    """Old reef standing out of the water: coral limestone, pitted, with a cliff to the south"""
    r = random.Random(seed * 100 + mask)
    top = ground(H("a39a88"), seed + (mask % 3), 0.06, 0.2, [(H("7d7567"), 16, 2), (H("beb5a1"), 14, 2)])
    p = top.load()
    n = wrapnoise(seed + 3, 4)
    for y in range(S):
        for x in range(S):
            if n(x, y) > 0.78:
                p[x, y] = H("6b6457")
                if y < S - 1:
                    p[x, y + 1] = H("c9c0ac")
    d = ImageDraw.Draw(top)
    if not mask & 2:
        for y in range(18, S):
            for x in range(S):
                k = 0.72 - (y - 18) * 0.018 + 0.1 * math.sin(x * 0.9 + (y // 4)) + (r.random() - 0.5) * 0.08
                p[x, y] = shade(H("958a77"), k)
        for x in range(S):
            put(top, x, 17 + (x * 5 % 3 == 0), H("d6ccb6"))
        # What the tide leaves on it: weed, and barnacles in rows
        for x in range(0, S):
            h = 3 + int(2 * math.sin(x * 1.3) + 1.5 * math.sin(x * 0.4))
            for y in range(S - h, S):
                p[x, y] = mix(H("3e6b4a"), H("28493a"), r.random())
        for _ in range(9):
            x, y = r.randrange(1, 30), r.randrange(23, 28)
            p[x, y] = H("ece6d8")
            p[x + 1, y] = H("b7b0a0")
    if not mask & 1:
        for x in range(S):
            w = 1 + int(1.2 + math.sin(x * 0.7) + math.sin(x * 0.31))
            for y in range(w):
                p[x, y] = (0, 0, 0, 0)
            put(top, x, w, H("d6ccb6"))
    for bit, side in ((8, 0), (4, 1)):
        if mask & bit:
            continue
        for y in range(S):
            w = 1 + int(1.2 + math.sin(y * 0.8 + side) + math.sin(y * 0.37))
            for x in range(w):
                put(top, S - 1 - x if side else x, y, (0, 0, 0, 0))
            xx = S - 1 - w if side else w
            if p[xx, y][3]:
                p[xx, y] = H("6f6758") if side else H("cfc5ae")
    # Coral and sponges on top
    for _ in range(3 if mask == 15 else 2):
        x, y = r.randrange(6, 24), r.randrange(4, 14)
        c = r.choice([H("d9776a"), H("e0a24f"), H("b06fa8"), H("7fae6a")])
        d.ellipse([x, y, x + 4, y + 3], fill=c, outline=shade(c, 0.6))
        put(top, x + 1, y + 1, shade(c, 1.35))
    # What shows round its ragged edge: water with a rim of foam, sand, or the floor of a cave
    under = {"w": sea(0, SHAL, SHAL2, 12, 0, 0.16), "s": sand(1), "c": cavefloor(1)}[base]
    if base == "w":
        for y in range(S):
            for x in range(S):
                if not p[x, y][3]:
                    under.putpixel((x, y), mix(FOAM, SHAL2, 0.25 + 0.5 * r.random()))
    under.alpha_composite(top)
    return under


def cavefloor(seed):
    im = ground(H("4c5557"), seed, 0.05, 0.2, [(H("3a4244"), 16, 3), (H("667073"), 12, 2), (H("7fae6a"), 2, 1)])
    p = im.load()
    n = wrapnoise(seed + 9, 8)
    for y in range(S):
        for x in range(S):
            if n(x, y) > 0.7:
                p[x, y] = mix(p[x, y], H("3f8f96"), 0.4)
    return im


def breakers(t, fog):
    """The outer reef, where the ocean breaks: past it nobody has charted"""
    im = sea(t, H("2f7f88"), H("9fd6cf"), 51, 10)
    n = wrapnoise(52, 8)
    p = im.load()
    for y in range(S):
        for x in range(S):
            w = math.sin((y + x * 0.25) / S * 4 * math.pi + math.sin(x / S * 2 * math.pi) - t / 4 * 2 * math.pi) + (n(x, y) - 0.5) * 1.6
            if w > 0.55:
                p[x, y] = mix(p[x, y], FOAM, min(1, 0.55 + (w - 0.55)))
            p[x, y] = mix(p[x, y], H("cfdfe0"), fog)
    return im


def wall(mask, topc, trim, face, seed, height=14):
    """A wall seen from above and a little to the south: its top, and its face where nothing stands south of it"""
    im = ground(topc, seed, 0.02, 0.05)
    p = im.load()
    if not mask & 2:
        for y in range(S - height, S):
            for x in range(S):
                p[x, y] = face(x, y - (S - height), height)
        for x in range(S):
            p[x, S - height - 1] = trim
            p[x, S - height] = shade(trim, 0.55)
    if not mask & 1:
        for x in range(S):
            p[x, 0] = shade(trim, 0.8)
            p[x, 1] = trim
    lim = S if mask & 2 else S - height
    if not mask & 8:
        for y in range(lim):
            p[0, y] = shade(trim, 0.8)
            p[1, y] = trim
        if lim < S:
            for y in range(lim, S):
                p[0, y] = shade(p[0, y], 0.7)
    if not mask & 4:
        for y in range(lim):
            p[S - 1, y] = shade(trim, 0.55)
            p[S - 2, y] = shade(trim, 0.85)
        if lim < S:
            for y in range(lim, S):
                p[S - 1, y] = shade(p[S - 1, y], 0.6)
    return im


BSTONE = H("8fa8a2")
BSTONE_D = H("5f7a78")
GLOW = H("8ff5e2")


def builders_wall(mask):
    r = random.Random(700 + mask)

    def face(x, y, h):
        c = mix(H("7b9591"), H("4a6264"), y / h)
        if (y == 5) or (x + (11 if y > 5 else 0)) % 21 == 0:
            c = shade(c, 0.72)
        if y > h - 4:
            c = mix(c, H("3f6a55"), 0.55 if (x * 7 + y * 3) % 4 else 0.1)
        return shade(c, 1 + (r.random() - 0.5) * 0.06)

    im = wall(mask, H("7e9a95"), H("b4cbc3"), face, 40 + mask % 4)
    p = im.load()
    # The line of light let into the top of every wall, broken here and there
    if mask & 12 and not mask & 2:
        for x in range(S):
            if (mask & 8 or x > 6) and (mask & 4 or x < 25) and (x + mask) % 13 > 1:
                p[x, 8] = GLOW
                p[x, 9] = H("3fa79c")
    elif mask & 3 and not mask & 12:
        for y in range(S if mask & 2 else 14):
            if (y + mask) % 13 > 1:
                p[15, y] = GLOW
                p[16, y] = H("3fa79c")
    return im


def hull_wall(mask):
    r = random.Random(900 + mask)

    def face(x, y, h):
        c = H("e6e3d6") if y < 5 else H("2b466e") if y < 8 else H("dcd8c8")
        c = shade(c, 1 - y * 0.012)
        if x % 16 == 0:
            c = shade(c, 0.86)
        if (x * 13 + mask * 5) % 11 == 0 and y > 7:
            c = mix(c, H("a2562f"), 0.65)
        if y == h - 1:
            c = H("8b4a2b")
        return shade(c, 1 + (r.random() - 0.5) * 0.03)

    im = wall(mask, H("cfcabb"), H("f6f3e9"), face, 60 + mask % 3)
    p = im.load()
    for _ in range(4):
        x, y = r.randrange(3, 28), r.randrange(3, 14)
        for i in range(r.randrange(2, 5)):
            if p[x, y + i][3]:
                p[x, y + i] = mix(p[x, y + i], H("a2562f"), 0.6 - i * 0.1)
    if mask & 12:
        for x in range(4, S, 8):
            p[x, 4] = H("9a9585")
    return im


def timber_wall(mask):
    r = random.Random(500 + mask)

    def face(x, y, h):
        c = [H("8a7761"), H("7c6a55"), H("948068"), H("83705b")][(x // 5) % 4]
        if x % 5 == 0:
            c = shade(c, 0.6)
        if y < 2:
            c = shade(c, 0.75)
        return shade(c, 1 + (r.random() - 0.5) * 0.12 - y * 0.008)

    # The top is thatch: dried weed, laid in courses
    im = wall(mask, H("6e7a4e"), H("a79f6a"), face, 80 + mask % 4, 13)
    p = im.load()
    lim = S if mask & 2 else S - 15
    for y in range(2, lim):
        for x in range(2, S - 2):
            if (x + y * 3 + (y // 4) * 5) % 5 == 0:
                p[x, y] = shade(p[x, y], 0.8)
            if y % 6 == 0:
                p[x, y] = shade(p[x, y], 0.78)
    return im


# ================= floors =================
def slab(seed, kind=0):
    """The Builders' paving: big slabs, close joints, worn down the middle"""
    im = ground(BSTONE, seed, 0.03, 0.08, [(H("a8beb6"), 9, 1), (H("738e8a"), 9, 1)])
    d = ImageDraw.Draw(im)
    r = random.Random(seed)
    j, l = H("5c7573"), H("b9cec6")
    lines = [[(0, 0, 31, 0), (0, 0, 0, 31)], [(0, 0, 31, 0), (0, 16, 31, 16), (0, 0, 0, 16), (16, 16, 16, 31)], [(0, 0, 0, 31), (16, 0, 16, 31), (0, 12, 16, 12), (16, 22, 31, 22), (0, 0, 31, 0)]][kind % 3]
    for a in lines:
        d.line(a, fill=j)
        d.line([a[0] + (a[1] != a[3]), a[1] + (a[0] != a[2]), a[2] + (a[1] != a[3]), a[3] + (a[0] != a[2])], fill=l)
    if kind == 3:
        x, y = 8, 3
        for _ in range(26):
            put(im, x, y, H("3f5654"))
            put(im, x + 1, y, H("c4d6cf"))
            x += r.choice([-1, 0, 1, 1])
            y += 1
        for _ in range(16):
            put(im, r.randrange(32), r.randrange(32), H("5f8a5c"))
    return im


def wetslab(t):
    im = slab(33, 1)
    w = sea(t, H("2f8f92"), SHAL2, 15, 4)
    w.putalpha(150)
    im.alpha_composite(w)
    return im


def inlay(kind):
    """Paving with a channel of light let into it, going straight, or a star where four meet"""
    im = slab(34, 0)
    d = ImageDraw.Draw(im)
    dark, mid = H("2f6f6b"), H("55c9b8")
    if kind in ("ns", "x"):
        d.rectangle([14, 0, 17, 31], fill=dark)
        d.rectangle([15, 0, 16, 31], fill=mid)
        d.line([15, 0, 15, 31], fill=GLOW)
    if kind in ("ew", "x"):
        d.rectangle([0, 14, 31, 17], fill=dark)
        d.rectangle([0, 15, 31, 16], fill=mid)
        d.line([0, 15, 31, 15], fill=GLOW)
    if kind == "x":
        d.polygon([(16, 6), (19, 12), (25, 15), (19, 19), (16, 25), (12, 19), (6, 15), (12, 12)], fill=dark)
        d.polygon([(16, 9), (18, 13), (22, 15), (18, 18), (16, 22), (13, 18), (9, 15), (13, 13)], fill=GLOW)
    return im


def boards(seed, vertical=False, c=None, wet=False):
    r = random.Random(seed)
    im = blank()
    d = ImageDraw.Draw(im)
    base = c or H("9a876d")
    for k in range(4):
        y = k * 8
        b = shade(base, 0.9 + r.random() * 0.2)
        d.rectangle([0, y, 31, y + 7], fill=b)
        d.line([0, y, 31, y], fill=shade(b, 1.16))
        d.line([0, y + 7, 31, y + 7], fill=H("3d3428") if not wet else H("2d5a5f"))
        for _ in range(5):
            x = r.randrange(0, 26)
            d.line([x, y + r.randrange(2, 6), x + r.randrange(3, 9), y + r.randrange(2, 6)][:2] + [min(31, x + r.randrange(3, 9)), y + 3], fill=shade(b, 0.87))
        for x in (3, 28):
            d.point((x, y + 3), fill=H("4a4238"))
        j = r.randrange(6, 26)
        d.line([j, y, j, y + 6], fill=shade(b, 0.62))
    return im.rotate(90) if vertical else im


def teak(seed):
    im = blank()
    d = ImageDraw.Draw(im)
    r = random.Random(seed)
    for k in range(8):
        b = shade(H("b98d5f"), 0.88 + r.random() * 0.2)
        d.rectangle([0, k * 4, 31, k * 4 + 3], fill=b)
        d.line([0, k * 4 + 3, 31, k * 4 + 3], fill=H("4e3a28"))
        j = r.randrange(32)
        d.line([j, k * 4, j, k * 4 + 2], fill=H("4e3a28"))
    for _ in range(14):
        put(im, r.randrange(32), r.randrange(32), H("8fa07a"))
    return im


def parquet():
    im = blank()
    d = ImageDraw.Draw(im)
    for by in range(2):
        for bx in range(2):
            for k in range(4):
                c = shade(H("c79a62"), 0.88 + 0.07 * k if (bx + by) % 2 else 1.1 - 0.06 * k)
                if (bx + by) % 2:
                    d.rectangle([bx * 16 + k * 4, by * 16, bx * 16 + k * 4 + 3, by * 16 + 15], fill=c)
                    d.line([bx * 16 + k * 4 + 3, by * 16, bx * 16 + k * 4 + 3, by * 16 + 15], fill=shade(c, 0.78))
                else:
                    d.rectangle([bx * 16, by * 16 + k * 4, bx * 16 + 15, by * 16 + k * 4 + 3], fill=c)
                    d.line([bx * 16, by * 16 + k * 4 + 3, bx * 16 + 15, by * 16 + k * 4 + 3], fill=shade(c, 0.78))
    return im


def liner_tile():
    im = blank()
    d = ImageDraw.Draw(im)
    for y in range(4):
        for x in range(4):
            c = H("e9e6da") if (x + y) % 2 else H("35557a")
            d.rectangle([x * 8, y * 8, x * 8 + 7, y * 8 + 7], fill=c)
            d.line([x * 8, y * 8, x * 8 + 7, y * 8], fill=shade(c, 1.1))
            d.line([x * 8, y * 8 + 7, x * 8 + 7, y * 8 + 7], fill=shade(c, 0.85))
    return im


def deckplate(seed, torn=False):
    im = ground(H("8b8f8c"), seed, 0.04, 0.08)
    d = ImageDraw.Draw(im)
    for k in (0, 16):
        d.line([k, 0, k, 31], fill=H("62665f"))
        d.line([0, k, 31, k], fill=H("62665f"))
        d.line([k + 1, 0, k + 1, 31], fill=H("a9ada8"))
    r = random.Random(seed)
    for _ in range(5):
        x, y = r.randrange(28), r.randrange(28)
        d.ellipse([x, y, x + r.randrange(2, 7), y + r.randrange(2, 5)], fill=mix(H("8b8f8c"), H("9c5a34"), 0.7))
    return im


# ================= growing things =================
CORAL = {"pink": H("e2786f"), "orange": H("e79b4b"), "violet": H("a875c2"), "gold": H("dcc35a"), "teal": H("4fb5a0"), "white": H("efe8dc")}


def coral_branch(c, seed):
    im = blank()
    d = ImageDraw.Draw(im)
    r = random.Random(seed)

    def grow(x, y, a, n, w):
        if n == 0:
            d.ellipse([x - 1, y - 1, x + 1, y + 1], fill=shade(c, 1.3))
            return
        x2, y2 = x + math.cos(a) * 5, y - math.sin(a) * 5
        d.line([x, y, x2, y2], fill=c, width=w)
        d.line([x - 1, y, x2 - 1, y2], fill=shade(c, 1.18))
        grow(x2, y2, a + 0.35 + r.random() * 0.3, n - 1, max(1, w - 1))
        grow(x2, y2, a - 0.35 - r.random() * 0.3, n - 1, max(1, w - 1))

    grow(16, 28, math.pi / 2, 4, 3)
    grow(11, 28, math.pi / 2 + 0.5, 3, 2)
    grow(21, 28, math.pi / 2 - 0.5, 3, 2)
    return shadowed(outlined(im, shade(c, 0.45)), [6, 25, 26, 31])


def coral_brain(c):
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([5, 11, 27, 29], fill=c)
    p = im.load()
    for y in range(S):
        for x in range(S):
            if p[x, y][3]:
                k = math.sin(x * 0.9 + math.sin(y * 0.6) * 2.2) * math.cos(y * 0.55 + math.sin(x * 0.4) * 1.6)
                p[x, y] = shade(c, 1.2 - (y - 11) * 0.025 + (0.12 if k > 0.1 else -0.22))
    return shadowed(outlined(im, shade(c, 0.4)), [3, 23, 29, 31])


def coral_fan(c):
    im = blank()
    d = ImageDraw.Draw(im)
    for i in range(13):
        a = math.pi * (0.12 + 0.76 * i / 12)
        l = 20 + 3 * math.sin(i * 2)
        d.line([16, 29, 16 + math.cos(a) * l * 0.72, 29 - math.sin(a) * l], fill=c)
    for q in (7, 11, 15, 19):
        d.arc([16 - q * 0.75, 29 - q, 16 + q * 0.75, 29 + q], 200, 340, fill=shade(c, 0.85))
    d.line([16, 24, 16, 30], fill=shade(c, 0.6), width=2)
    return shadowed(im, [9, 26, 23, 31])


def coral_table(c):
    im = blank()
    d = ImageDraw.Draw(im)
    d.rectangle([14, 18, 18, 28], fill=shade(c, 0.6))
    d.ellipse([2, 14, 30, 24], fill=shade(c, 0.65))
    d.ellipse([2, 11, 30, 21], fill=c)
    r = random.Random(8)
    for _ in range(26):
        x, y = r.randrange(5, 27), r.randrange(13, 19)
        put(im, x, y, shade(c, r.choice([0.8, 1.2, 1.35])))
    return shadowed(outlined(im, shade(c, 0.4)), [5, 24, 27, 31])


def coral_tube(c, seed):
    im = blank()
    d = ImageDraw.Draw(im)
    r = random.Random(seed)
    for x, h in ((7, 11), (13, 18), (19, 14), (24, 8), (16, 9)):
        h += r.randrange(-1, 3)
        d.rectangle([x - 2, 29 - h, x + 2, 28], fill=c)
        d.line([x - 2, 29 - h, x - 2, 28], fill=shade(c, 1.25))
        d.line([x + 2, 29 - h, x + 2, 28], fill=shade(c, 0.65))
        d.ellipse([x - 2, 27 - h, x + 2, 31 - h], fill=shade(c, 1.3))
        d.ellipse([x - 1, 28 - h, x + 1, 30 - h], fill=shade(c, 0.3))
    return shadowed(outlined(im, shade(c, 0.4)), [3, 25, 29, 31])


def anemone(t):
    im = blank()
    d = ImageDraw.Draw(im)
    for i in range(14):
        a = i / 14 * 2 * math.pi
        sway = math.sin(t / 4 * 2 * math.pi + i) * 1.6
        x, y = 16 + math.cos(a) * 9 + sway, 18 + math.sin(a) * 6 - 2
        d.line([16 + math.cos(a) * 3, 20 + math.sin(a) * 2, x, y], fill=H("d06fae"), width=2)
        d.ellipse([x - 1, y - 1, x + 1, y + 1], fill=H("ffd1ec"))
    d.ellipse([11, 17, 21, 24], fill=H("a04a86"))
    d.ellipse([14, 18, 18, 22], fill=H("f0a5d4"))
    return shadowed(im, [6, 20, 27, 28], 50)


def seagrass(t, seed):
    im = blank()
    d = ImageDraw.Draw(im)
    r = random.Random(seed)
    for i in range(12):
        x = 3 + i * 2.3 + r.random()
        h = 8 + r.random() * 9
        s = math.sin(t / 4 * 2 * math.pi + i * 0.7) * 2
        y0 = 22 + r.randrange(8)
        d.line([x, y0, x + s * 0.4, y0 - h * 0.5, x + s, y0 - h], fill=r.choice([H("3f8a5a", 210), H("5aa568", 210), H("2f7050", 210)]))
    return im


def kelp(t, seed, height=64):
    """A stand of kelp: a stipe to the surface, blades and floats, swaying"""
    im = blank(32, 64)
    d = ImageDraw.Draw(im)
    r = random.Random(seed)
    for x0 in (10, 20):
        pts = []
        off = r.random() * 6
        for y in range(62, 64 - height + 4 + r.randrange(6), -1):
            k = (62 - y) / 60
            pts.append((x0 + math.sin(y * 0.12 + off + t / 4 * 2 * math.pi) * 3.2 * k, y))
        d.line(pts, fill=H("6d6a2a"), width=2)
        for i in range(4, len(pts) - 2, 6):
            x, y = pts[i]
            s = 1 if (i // 6) % 2 else -1
            w = math.sin(t / 4 * 2 * math.pi + i) * 1.5
            c = r.choice([H("8c8a34"), H("a49c3f"), H("767a2e")])
            d.polygon([(x, y), (x + s * 5, y - 4 + w), (x + s * 11, y - 1 + w), (x + s * 5, y + 1 + w)], fill=c)
            d.line([(x, y), (x + s * 9, y - 1 + w)], fill=shade(c, 1.3))
            d.ellipse([x - 1, y - 2, x + 1, y], fill=H("d2c45e"))
    return im


def driftwood(kind):
    im = blank()
    d = ImageDraw.Draw(im)
    c = H("b5a994")
    if kind == 0:
        d.line([3, 23, 28, 14], fill=c, width=5)
        d.line([4, 21, 27, 12], fill=shade(c, 1.2))
        d.line([16, 18, 20, 7], fill=c, width=2)
        d.line([10, 20, 6, 12], fill=c, width=2)
    else:
        d.line([4, 15, 28, 21], fill=c, width=4)
        d.line([8, 24, 24, 13], fill=shade(c, 0.88), width=3)
        d.line([5, 13, 27, 19], fill=shade(c, 1.2))
    return shadowed(outlined(im, H("5e5546")), [3, 18, 29, 28], 50)


def clam(open_):
    im = blank()
    d = ImageDraw.Draw(im)
    c = H("b9c0b4")
    if open_:
        d.pieslice([3, 2, 29, 26], 180, 360, fill=c)
        for x in range(5, 28, 4):
            d.line([16, 14, x, 5], fill=shade(c, 0.8))
        d.ellipse([5, 11, 27, 21], fill=H("7a4f9a"))
        d.ellipse([7, 13, 25, 20], fill=H("4fc0c9"))
        d.ellipse([13, 14, 19, 19], fill=H("f8f5ff"))
        put(im, 15, 15, H("ffffff"))
    d.pieslice([3, 8, 29, 30], 0, 180, fill=c)
    if not open_:
        d.pieslice([3, 7, 29, 30], 180, 360, fill=shade(c, 1.08))
        d.line([4, 19, 8, 17, 12, 20, 16, 17, 20, 20, 24, 17, 28, 19], fill=H("5f4a78"), width=2)
    for x in range(5, 28, 4):
        d.line([16, 29, x, 20], fill=shade(c, 0.78))
    return shadowed(outlined(im, H("4c5049")), [2, 22, 30, 31])


def wrack(seed):
    """What the tide leaves in a line along a beach"""
    im = blank()
    d = ImageDraw.Draw(im)
    r = random.Random(seed)
    for x in range(0, 32, 2):
        y = 16 + math.sin(x / 32 * 2 * math.pi) * 4
        for _ in range(3):
            a, b = x + r.randrange(-3, 4), y + r.randrange(-3, 4)
            d.line([a, b, a + r.randrange(-4, 5), b + r.randrange(-2, 3)], fill=r.choice([H("5c5a2c"), H("757036"), H("46502c")]))
    for _ in range(3):
        x, y = r.randrange(3, 28), r.randrange(11, 21)
        c = r.choice([H("f4ead8"), H("e2a08e"), H("cfd6d2")])
        d.ellipse([x, y, x + 3, y + 2], fill=c, outline=shade(c, 0.7))
    return im


def starfish():
    im = blank()
    d = ImageDraw.Draw(im)
    pts = []
    for i in range(10):
        a = -math.pi / 2 + i * math.pi / 5
        q = 9 if i % 2 == 0 else 3.5
        pts.append((16 + math.cos(a) * q, 17 + math.sin(a) * q))
    d.polygon(pts, fill=H("e2743f"))
    for i in range(0, 10, 2):
        d.line([16, 17, pts[i][0], pts[i][1]], fill=H("ffb27c"))
    return outlined(im, H("7b3216"))


def shells():
    im = blank()
    d = ImageDraw.Draw(im)
    for x, y, c in ((7, 10, H("f5ead9")), (19, 7, H("e7b0a0")), (13, 19, H("cbb6d4")), (24, 21, H("f1d9a6"))):
        d.pieslice([x - 4, y - 3, x + 4, y + 6], 180, 360, fill=c, outline=shade(c, 0.6))
        for k in (-2, 0, 2):
            d.line([x, y + 1, x + k, y - 2], fill=shade(c, 0.78))
    return im


# ================= the village =================
def post_top(d, x, y0, y1, c):
    d.rectangle([x, y0, x + 2, y1], fill=c)
    d.line([x, y0, x, y1], fill=shade(c, 1.25))
    d.line([x + 2, y0, x + 2, y1], fill=shade(c, 0.65))
    d.line([x, y0, x + 2, y0], fill=shade(c, 1.35))


TIMBER = H("8a755c")


def rope_rail(kind):
    im = blank()
    d = ImageDraw.Draw(im)
    if kind in ("s", "n"):
        y = 22 if kind == "s" else 2
        for x in (2, 27):
            post_top(d, x, y - 2, y + 8, TIMBER)
        d.arc([4, y - 8, 28, y + 5], 10, 170, fill=H("d8c79a"))
        d.arc([4, y - 4, 28, y + 9], 10, 170, fill=H("b7a478"))
    else:
        x = 1 if kind == "w" else 28
        for y in (0, 22):
            post_top(d, x, y, y + 9, TIMBER)
        d.line([x + 1, 3, x + (2 if kind == "w" else 0), 16, x + 1, 24], fill=H("d8c79a"))
    return im


def pile():
    """The head of a pile standing in the water beside a walk"""
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([9, 22, 23, 29], outline=(230, 250, 245, 150))
    d.rectangle([12, 8, 19, 25], fill=TIMBER)
    d.line([12, 8, 12, 25], fill=shade(TIMBER, 1.25))
    d.line([19, 8, 19, 25], fill=shade(TIMBER, 0.6))
    d.rectangle([12, 19, 19, 25], fill=H("3d5a44"))
    d.ellipse([12, 5, 19, 10], fill=shade(TIMBER, 1.3), outline=shade(TIMBER, 0.6))
    d.line([12, 13, 19, 14], fill=H("d8c79a"))
    return im


def lamp(t, dead=False):
    im = blank(32, 64)
    d = ImageDraw.Draw(im)
    d.ellipse([10, 58, 22, 63], fill=(0, 0, 0, 60))
    post_top(d, 15, 26, 61, TIMBER)
    d.line([17, 28, 24, 28], fill=shade(TIMBER, 0.8), width=2)
    d.line([24, 29, 24, 31], fill=H("4a4a4a"))
    if not dead:
        g = [70, 85, 78, 92][t]
        for q, a in ((11, g // 3), (8, g // 2), (5, g)):
            d.ellipse([24 - q, 37 - q, 24 + q, 37 + q], fill=(255, 205, 110, a))
    d.rectangle([21, 32, 27, 41], fill=H("3a342c"))
    d.rectangle([22, 34, 26, 39], fill=H("3b4a4a") if dead else [H("ffcf6a"), H("ffd986"), H("ffc85a"), H("ffe09a")][t])
    if not dead:
        d.rectangle([24, 35, 24, 38], fill=H("fff7da"))
    d.polygon([(20, 32), (24, 28), (28, 32)], fill=H("5a5044"))
    return im


def netpole():
    im = blank(32, 64)
    d = ImageDraw.Draw(im)
    d.ellipse([1, 56, 31, 63], fill=(0, 0, 0, 45))
    post_top(d, 2, 20, 60, TIMBER)
    post_top(d, 27, 20, 60, TIMBER)
    d.line([3, 22, 28, 22], fill=shade(TIMBER, 0.8), width=2)
    for i in range(0, 26, 4):
        d.line([4 + i, 23, 4 + (i + 20) % 26, 54], fill=H("cbbf9c", 220))
        d.line([28 - i, 23, 28 - (i + 20) % 26, 54], fill=H("a89c7c", 220))
    for x in range(5, 28, 5):
        d.ellipse([x - 1, 53, x + 1, 56], fill=H("e2743f"))
    for x, y in ((10, 34), (19, 42)):
        d.polygon([(x, y), (x + 5, y - 2), (x + 5, y + 2)], fill=H("bcd3d6"))
        d.ellipse([x - 6, y - 3, x + 1, y + 2], fill=H("bcd3d6"))
    return im


def fishrack():
    im = blank()
    d = ImageDraw.Draw(im)
    post_top(d, 2, 5, 28, TIMBER)
    post_top(d, 27, 5, 28, TIMBER)
    d.line([3, 7, 28, 7], fill=shade(TIMBER, 1.1), width=2)
    for i, x in enumerate((7, 12, 17, 22)):
        c = [H("c9b487"), H("b79a6c"), H("cdbd98"), H("ad8e62")][i]
        d.line([x + 1, 8, x + 1, 11], fill=H("d8c79a"))
        d.ellipse([x - 1, 11, x + 3, 21], fill=c)
        d.polygon([(x + 1, 20), (x - 1, 24), (x + 3, 24)], fill=c)
        d.line([x + 1, 12, x + 1, 19], fill=shade(c, 0.75))
    return shadowed(outlined(im, H("4a3e2f")), [1, 26, 31, 31], 45)


def pot():
    im = blank()
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([4, 10, 27, 28], radius=5, fill=H("6d5a44"))
    for x in range(6, 27, 4):
        d.line([x, 11, x, 27], fill=H("a98f6c"))
    for y in (14, 19, 24):
        d.line([5, y, 26, y], fill=H("c0a881"))
    d.ellipse([12, 14, 20, 22], fill=H("2c241c"))
    d.line([15, 10, 11, 4, 19, 4], fill=H("d8c79a"))
    return shadowed(outlined(im, H("3a2f24")), [3, 24, 29, 31])


def bowl():
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([9, 13, 22, 23], fill=H("6d7f8c"))
    d.ellipse([9, 11, 22, 18], fill=H("91a5b2"))
    d.ellipse([11, 12, 20, 17], fill=H("caa15c"))
    put(im, 14, 14, H("eac98a"))
    d.line([18, 13, 26, 7], fill=H("b8895a"), width=2)
    return outlined(im, H("37424a"))


def boots(seed=0):
    im = blank()
    d = ImageDraw.Draw(im)
    c = [H("6a4c34"), H("4a4640"), H("7b6a3e"), H("3f5560")][seed]
    for x in (8, 18):
        d.rectangle([x, 9, x + 5, 20], fill=c)
        d.rectangle([x, 18, x + 7, 24], fill=c)
        d.line([x, 25, x + 7, 25], fill=H("2a2420"))
        d.rectangle([x, 9, x + 5, 10], fill=shade(c, 1.4))
        d.line([x + 1, 11, x + 1, 20], fill=shade(c, 1.25))
    return shadowed(outlined(im, H("221d1a")), [5, 21, 28, 29], 60)


def buoy(t):
    im = blank()
    d = ImageDraw.Draw(im)
    b = [0, 1, 1, 0][t]
    d.ellipse([6, 22, 26, 30], outline=(235, 250, 246, 160))
    d.ellipse([9, 12 + b, 23, 26 + b], fill=H("d8542f"))
    d.rectangle([9, 18 + b, 23, 21 + b], fill=H("f3ead6"))
    d.arc([10, 13 + b, 20, 24 + b], 180, 260, fill=H("ff9a72"))
    d.rectangle([15, 5 + b, 16, 12 + b], fill=H("4a4a4a"))
    d.ellipse([13, 2 + b, 18, 7 + b], fill=H("ffe08a") if t % 2 else H("a8763a"))
    return im


def float_line():
    im = blank()
    d = ImageDraw.Draw(im)
    d.line([0, 16, 8, 18, 16, 16, 24, 14, 31, 16], fill=H("d8c79a"))
    for x, c in ((5, H("e2743f")), (16, H("f0e6cc")), (26, H("e2743f"))):
        d.ellipse([x - 2, 14, x + 2, 18], fill=c, outline=shade(c, 0.6))
    return im


def kelprack():
    im = blank()
    d = ImageDraw.Draw(im)
    post_top(d, 1, 6, 28, TIMBER)
    post_top(d, 28, 6, 28, TIMBER)
    d.line([2, 8, 29, 8], fill=shade(TIMBER, 1.1), width=2)
    r = random.Random(4)
    for x in range(5, 28, 3):
        c = r.choice([H("6f7a34"), H("8c8a3c"), H("56662e")])
        l = r.randrange(12, 18)
        d.polygon([(x - 1, 9), (x + 1, 9), (x + 2, 9 + l), (x, 11 + l), (x - 2, 9 + l)], fill=c)
        d.line([x, 10, x, 9 + l], fill=shade(c, 1.3))
    return shadowed(outlined(im, H("3b3a22")), [1, 26, 31, 31], 45)


def signboard():
    im = blank()
    d = ImageDraw.Draw(im)
    post_top(d, 6, 12, 29, TIMBER)
    post_top(d, 23, 12, 29, TIMBER)
    d.rectangle([2, 5, 29, 16], fill=H("a9906c"))
    d.line([2, 5, 29, 5], fill=H("cdb48e"))
    d.line([2, 16, 29, 16], fill=H("6a573f"))
    for y, x1 in ((8, 24), (11, 19), (13, 22)):
        d.line([6, y, x1, y], fill=H("3d3020"))
    return shadowed(outlined(im, H("4a3a28")), [3, 26, 29, 31], 50)


# ================= the liner =================
def lounger(tipped):
    im = blank()
    d = ImageDraw.Draw(im)
    if tipped:
        d.polygon([(5, 9), (22, 5), (27, 12), (9, 17)], fill=H("a8733f"))
        d.line([8, 11, 24, 7], fill=H("e8e2d0"), width=2)
        d.line([9, 17, 6, 26], fill=H("7d5229"), width=2)
        d.line([26, 12, 28, 22], fill=H("7d5229"), width=2)
    else:
        d.polygon([(8, 4), (24, 4), (24, 15), (8, 15)], fill=H("a8733f"))
        d.rectangle([8, 15, 24, 27], fill=H("b67f49"))
        for y in range(6, 27, 4):
            d.line([9, y, 23, y], fill=H("e8e2d0"))
        d.line([7, 4, 7, 28], fill=H("7d5229"), width=2)
        d.line([25, 4, 25, 28], fill=H("7d5229"), width=2)
    return shadowed(outlined(im, H("4b3018")), [5, 22, 28, 31], 55)


def porthole(lit_):
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([9, 9, 23, 23], fill=H("b99544"))
    d.ellipse([11, 11, 21, 21], fill=H("ffe3a0") if lit_ else H("2a4a58"))
    d.arc([10, 10, 22, 22], 180, 300, fill=H("f4dc92"))
    d.line([13, 17, 17, 13], fill=H("a8d4dc") if not lit_ else H("fffbe8"))
    for a in range(0, 360, 60):
        put(im, int(16 + math.cos(math.radians(a)) * 6.5), int(16 + math.sin(math.radians(a)) * 6.5), H("6f5522"))
    return im


def lifering():
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([5, 5, 27, 27], fill=H("f1ede2"))
    for a in (20, 110, 200, 290):
        d.pieslice([5, 5, 27, 27], a, a + 40, fill=H("d2452f"))
    d.ellipse([11, 11, 21, 21], fill=(0, 0, 0, 0))
    out = outlined(im, H("5b5348"))
    ImageDraw.Draw(out).ellipse([12, 12, 20, 20], fill=(0, 0, 0, 0))
    return out


def brass_rail(kind):
    im = blank()
    d = ImageDraw.Draw(im)
    b, l = H("b58c3a"), H("f0d684")
    if kind in ("n", "s"):
        y = 3 if kind == "n" else 21
        d.line([0, y, 31, y], fill=l)
        d.line([0, y + 1, 31, y + 1], fill=b)
        d.line([0, y + 5, 31, y + 5], fill=b)
        for x in (3, 15, 27):
            d.rectangle([x, y, x + 1, y + 9], fill=H("e8e4d8"))
    else:
        x = 1 if kind == "w" else 29
        d.line([x, 0, x, 31], fill=l)
        d.line([x + 1, 0, x + 1, 31], fill=b)
        for y in (2, 14, 26):
            d.rectangle([x, y, x + 1, y + 3], fill=H("e8e4d8"))
    return im


def tornplate(seed):
    im = blank()
    d = ImageDraw.Draw(im)
    r = random.Random(seed)
    for _ in range(4):
        x, y = r.randrange(4, 22), r.randrange(6, 22)
        c = r.choice([H("cfcabb"), H("2b466e"), H("9c5a34")])
        d.polygon([(x, y), (x + r.randrange(4, 10), y + r.randrange(-4, 3)), (x + r.randrange(3, 9), y + r.randrange(3, 9)), (x - 2, y + 5)], fill=c)
        d.line([(x, y), (x + 5, y - 1)], fill=shade(c, 1.2))
    return shadowed(outlined(im, H("3a2f28")), [3, 20, 28, 30], 45)


def suitcase(open_):
    im = blank()
    d = ImageDraw.Draw(im)
    c = H("8c5a34")
    if open_:
        d.rectangle([4, 4, 27, 13], fill=shade(c, 0.8))
        d.rectangle([6, 6, 25, 12], fill=H("d9c7a4"))
        d.rectangle([4, 14, 27, 27], fill=c)
        d.rectangle([6, 15, 25, 24], fill=H("cbb890"))
        d.rectangle([8, 16, 15, 20], fill=H("5f86a8"))
        d.rectangle([14, 18, 23, 23], fill=H("c4574b"))
    else:
        d.rounded_rectangle([4, 10, 27, 27], radius=2, fill=c)
        d.line([4, 15, 27, 15], fill=shade(c, 0.7))
        for x in (8, 22):
            d.rectangle([x, 10, x + 2, 27], fill=shade(c, 0.72))
            d.rectangle([x, 14, x + 2, 16], fill=H("e2c25e"))
        d.arc([12, 5, 19, 14], 180, 360, fill=H("3a2618"), width=2)
    return shadowed(outlined(im, H("3a2618")), [3, 23, 29, 31], 55)


# ================= the Builders =================
def tide_gauge():
    im = blank(32, 64)
    d = ImageDraw.Draw(im)
    d.ellipse([8, 57, 24, 63], fill=(0, 0, 0, 60))
    d.polygon([(11, 8), (16, 4), (21, 8), (22, 60), (10, 60)], fill=BSTONE)
    d.line([11, 8, 10, 60], fill=H("c0d4cc"))
    d.line([21, 8, 22, 60], fill=BSTONE_D)
    for i, y in enumerate(range(14, 58, 5)):
        d.line([13, y, 16 + (4 if i % 3 == 0 else 0), y], fill=H("3d5553"))
    d.rectangle([10, 48, 22, 60], fill=mix(BSTONE, H("3f6a55"), 0.6))
    d.line([13, 24, 19, 24], fill=GLOW, width=2)
    return im


def column(broken, t=0):
    im = blank(32, 64)
    d = ImageDraw.Draw(im)
    d.ellipse([3, 54, 29, 63], fill=(0, 20, 30, 80))
    top = 34 if broken else 6
    d.rectangle([9, top, 23, 57], fill=BSTONE)
    for x in range(9, 24):
        k = 1.18 - abs(x - 12) * 0.05
        d.line([x, top, x, 57], fill=shade(BSTONE, k))
    for y in range(top + 6, 56, 9):
        d.line([9, y, 23, y], fill=BSTONE_D)
        d.line([9, y + 1, 23, y + 1], fill=H("b9cec6"))
    d.rectangle([6, 56, 26, 61], fill=shade(BSTONE, 0.9))
    d.line([6, 56, 26, 56], fill=H("c4d6cf"))
    if broken:
        d.polygon([(9, 34), (12, 29), (15, 33), (18, 27), (21, 32), (23, 30), (23, 38), (9, 38)], fill=shade(BSTONE, 1.12))
    else:
        d.rectangle([6, 2, 26, 8], fill=shade(BSTONE, 1.05))
        d.line([6, 2, 26, 2], fill=H("cfe0d8"))
        d.line([6, 8, 26, 8], fill=BSTONE_D)
        d.line([16, 14, 16, 48], fill=H("55c9b8"))
        for y in (18, 28, 38):
            d.ellipse([14, y - 2 + (t % 2), 18, y + 2 + (t % 2)], fill=GLOW)
    d.rectangle([6, 58, 26, 61], fill=mix(BSTONE_D, H("3f6a55"), 0.5))
    return im


def listener(kind):
    """A tall figure in a hood, leaning, a hand cupped where an ear would be"""
    im = blank(32, 64)
    d = ImageDraw.Draw(im)
    d.ellipse([4, 55, 28, 63], fill=(0, 20, 30, 80))
    c = shade(BSTONE, 0.95)
    d.polygon([(11, 20), (21, 20), (26, 58), (6, 58)], fill=c)
    for x in (10, 14, 18, 22):
        d.line([15 + (x - 16) * 0.4, 24, x, 57], fill=shade(c, 0.78))
    d.line([11, 20, 7, 57], fill=shade(c, 1.25))
    d.polygon([(10, 22), (11, 9), (16, 4), (21, 9), (22, 22)], fill=shade(c, 1.08))
    d.ellipse([12, 10, 20, 20], fill=H("2c3f40"))
    if kind == 0:
        d.line([21, 26, 26, 20, 22, 14], fill=shade(c, 1.15), width=3)
    elif kind == 1:
        d.line([11, 27, 16, 34, 21, 27], fill=shade(c, 1.15), width=3)
        d.ellipse([13, 31, 19, 37], fill=GLOW)
    else:
        d.polygon([(9, 24), (12, 4), (17, 2), (14, 16)], fill=(0, 0, 0, 0))
        d.line([12, 12, 21, 18], fill=H("52696a"))
    d.line([14, 14, 18, 14], fill=GLOW if kind < 2 else H("4d6a69"))
    d.rectangle([5, 57, 27, 61], fill=shade(BSTONE, 0.8))
    d.line([5, 57, 27, 57], fill=H("b9cec6"))
    return im


def pew():
    im = blank()
    d = ImageDraw.Draw(im)
    d.rectangle([2, 12, 29, 21], fill=shade(BSTONE, 1.05))
    d.line([2, 12, 29, 12], fill=H("cfe0d8"))
    d.rectangle([2, 22, 29, 24], fill=BSTONE_D)
    for x in (4, 24):
        d.rectangle([x, 24, x + 3, 28], fill=shade(BSTONE, 0.7))
    d.arc([8, 11, 23, 19], 0, 180, fill=shade(BSTONE, 0.85))
    return shadowed(im, [2, 23, 30, 31], 55)


def tablet(kind):
    im = blank()
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([4, 4, 27, 27], radius=2, fill=shade(BSTONE, 0.8))
    d.rectangle([6, 6, 25, 25], fill=shade(BSTONE, 0.62))
    g = H("a9f7e8")
    if kind == 0:  # eight circles round a ninth, four of them only scratched
        d.ellipse([13, 13, 18, 18], fill=g)
        for i in range(4):
            a = math.pi / 4 + i * math.pi / 2
            x, y = 15.5 + math.cos(a) * 6, 15.5 + math.sin(a) * 6
            d.ellipse([x - 1.5, y - 1.5, x + 1.5, y + 1.5], outline=g)
        for i in range(4):
            a = i * math.pi / 2
            x, y = 15.5 + math.cos(a) * 9, 15.5 + math.sin(a) * 9
            put(im, int(x), int(y), H("78b8ae"))
    elif kind == 1:  # the sea going out
        for i, y in enumerate((9, 13, 17, 21)):
            d.line([8, y + 1, 12, y, 16, y + 1, 20, y, 24 - i * 3, y + 1], fill=g)
    elif kind == 2:  # figures walking to a door
        for x in (9, 13, 17):
            d.line([x, 13, x, 22], fill=g)
            put(im, x, 11, g)
        d.rectangle([20, 9, 24, 22], outline=g)
    else:  # a bell
        d.polygon([(13, 10), (18, 10), (21, 20), (10, 20)], outline=g)
        d.line([15, 20, 15, 22], fill=g)
        d.line([16, 8, 16, 10], fill=g)
    return im


def wall_lamp(t):
    im = blank()
    d = ImageDraw.Draw(im)
    d.polygon([(12, 26), (20, 26), (18, 14), (14, 14)], fill=BSTONE_D)
    a = [70, 95, 110, 95][t]
    d.ellipse([5, 2, 27, 22], fill=(120, 245, 225, a // 2))
    d.ellipse([11, 6, 21, 17], fill=(143, 245, 226, 235))
    d.ellipse([13, 8, 17, 12], fill=H("f2fffb"))
    d.arc([10, 5, 22, 18], 20, 160, fill=H("5f7a78"))
    return im


# ---- a door of slate that turns on a pin, as the game's mineral doors have them ----
def slate_door(open_):
    im = blank()
    d = ImageDraw.Draw(im)
    if open_:
        d.rectangle([0, 0, 4, 31], fill=shade(BSTONE, 0.7))
        d.line([4, 0, 4, 31], fill=H("b9cec6"))
        d.rectangle([28, 0, 31, 31], fill=shade(BSTONE, 0.55))
        return im
    d.rectangle([0, 0, 31, 31], fill=shade(BSTONE, 0.72))
    d.rectangle([2, 1, 29, 30], fill=shade(BSTONE, 0.92))
    d.line([2, 1, 29, 1], fill=H("cfe0d8"))
    d.line([2, 1, 2, 30], fill=H("b9cec6"))
    d.ellipse([8, 8, 23, 23], outline=H("3f6a68"), width=2)
    d.line([16, 9, 16, 22], fill=GLOW)
    d.line([9, 16, 22, 16], fill=GLOW)
    d.rectangle([14, 14, 17, 17], fill=H("f2fffb"))
    return im


# ================= things to carry =================
def pearl(n):
    im = blank()
    d = ImageDraw.Draw(im)
    for x, y, q in [(15, 17, 4), (9, 20, 3), (21, 21, 3), (17, 24, 3), (12, 13, 3)][:n]:
        d.ellipse([x - q, y - q, x + q, y + q], fill=H("e6e0ee"), outline=H("8f86a0"))
        d.ellipse([x - q + 1, y - q + 1, x, y], fill=H("ffffff"))
        put(im, x + 1, y + 1, H("f5c9dc"))
        put(im, x + q - 2, y + q - 2, H("a9d8dc"))
    return im


def item_kelp():
    im = blank()
    d = ImageDraw.Draw(im)
    for x in (10, 15, 20):
        c = [H("767a2e"), H("a49c3f"), H("8c8a34")][x % 3]
        d.polygon([(x, 27), (x - 4, 16), (x + 1, 5), (x + 4, 15)], fill=c)
        d.line([x, 26, x + 1, 7], fill=shade(c, 1.35))
    d.rectangle([9, 21, 21, 23], fill=H("d8c79a"))
    return outlined(im, H("3f401c"))


def item_oyster():
    im = blank()
    d = ImageDraw.Draw(im)
    d.pieslice([6, 7, 26, 28], 150, 390, fill=H("8d8a86"))
    d.ellipse([9, 13, 24, 25], fill=H("e9e4e2"))
    d.ellipse([12, 16, 21, 23], fill=H("c9b9b2"))
    d.arc([6, 7, 26, 28], 170, 330, fill=H("b9b6b0"))
    return outlined(im, H("3f3d3b"))


def item_horn():
    im = blank()
    d = ImageDraw.Draw(im)
    d.polygon([(5, 25), (9, 14), (18, 7), (27, 9), (24, 19), (14, 25)], fill=H("f0d9bd"))
    d.polygon([(18, 7), (27, 9), (24, 19), (19, 15)], fill=H("e2917c"))
    for x in (8, 11, 14):
        d.arc([x - 4, 10, x + 6, 27], 100, 260, fill=H("b9927a"))
    d.rectangle([4, 24, 7, 27], fill=H("c79a3c"))
    return outlined(im, H("5e4334"))


def item_fish(kind):
    im = blank()
    d = ImageDraw.Draw(im)
    c = [H("5fb6c9"), H("e08a4e")][kind]
    d.ellipse([5, 11, 23, 22], fill=c)
    d.polygon([(21, 16), (28, 10), (28, 23)], fill=shade(c, 0.85))
    d.polygon([(12, 12), (17, 6), (19, 12)], fill=shade(c, 0.8))
    d.chord([5, 14, 23, 22], 0, 180, fill=mix(c, H("ffffff"), 0.6))
    for x in (12, 16):
        d.line([x, 12, x - 1, 20], fill=shade(c, 0.7))
    put(im, 8, 15, H("1c1c1c"))
    return outlined(im, H("20363d"))


def item_lens():
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([5, 5, 26, 26], fill=H("b58c3a"))
    d.ellipse([7, 7, 24, 24], fill=H("bfeee9"))
    for q in (3, 6):
        d.ellipse([7 + q, 7 + q, 24 - q, 24 - q], outline=H("7fc3c4"))
    d.line([10, 14, 14, 10], fill=H("ffffff"), width=2)
    return outlined(im, H("4c3a14"))


def item_key():
    im = blank()
    d = ImageDraw.Draw(im)
    d.ellipse([5, 9, 15, 19], outline=H("8ff5e2"), width=2)
    d.line([14, 15, 27, 20], fill=BSTONE, width=3)
    d.line([23, 20, 22, 25], fill=BSTONE, width=2)
    d.line([26, 21, 25, 25], fill=BSTONE, width=2)
    return outlined(im, H("2c3f40"))


# ================= the big things =================
def mangrove(seed):
    im = blank(64, 64)
    d = ImageDraw.Draw(im)
    r = random.Random(seed)
    d.ellipse([8, 50, 56, 62], fill=(0, 20, 20, 70))
    bark = H("7a604a")
    for i in range(9):
        a = math.pi * (0.05 + 0.9 * i / 8)
        x = 32 + math.cos(a) * (18 + r.random() * 4)
        y = 57 - abs(math.sin(a)) * -2 + r.randrange(-2, 3)
        mx = 32 + math.cos(a) * 9
        d.line([32, 36, mx, 40, x, y], fill=shade(bark, 0.8 + r.random() * 0.4), width=2)
    d.line([31, 40, 33, 20], fill=bark, width=5)
    d.line([30, 40, 31, 22], fill=shade(bark, 1.3))
    d.line([32, 28, 18, 18], fill=bark, width=3)
    d.line([33, 26, 47, 15], fill=bark, width=3)
    leaves = [H("3f7a3c"), H("2f6334"), H("5a9a46"), H("4a8a40"), H("79b254")]
    blobs = [(18, 16, 13), (46, 14, 13), (32, 10, 14), (25, 22, 10), (42, 23, 10)]
    for k, (cx, cy, q) in enumerate(blobs):
        d.ellipse([cx - q, cy - q * 0.72, cx + q, cy + q * 0.72], fill=leaves[1])
    for _ in range(330):
        cx, cy, q = r.choice(blobs)
        a, m = r.random() * 6.283, math.sqrt(r.random())
        x, y = cx + math.cos(a) * m * q, cy + math.sin(a) * m * q * 0.72
        c = leaves[min(4, max(0, int(2.4 - (y - cy) / 4 + r.random() * 1.6)))]
        d.ellipse([x - 1, y - 1, x + 1, y], fill=c)
    return outlined(im, H("1f3520"))


def skiff(d_, wrecked=False):
    """A village skiff, drawn bow east and turned for the rest"""
    im = blank(64, 64)
    d = ImageDraw.Draw(im)
    c = H("4f7f86")
    if d_ in ("e", "w"):
        d.polygon([(6, 28), (12, 24), (46, 24), (59, 32), (46, 42), (12, 42), (6, 38)], fill=c)
        d.polygon([(10, 29), (14, 27), (45, 27), (54, 32), (45, 38), (14, 38), (10, 36)], fill=H("a8895f"))
        for x in (20, 32, 43):
            d.rectangle([x, 27, x + 3, 38], fill=H("7a5f3e"))
        d.line([12, 24, 46, 24], fill=H("9cc7c8"))
        d.line([12, 42, 46, 42], fill=H("2c4c52"))
        for y in (31, 35):
            d.line([14, y, 48, y], fill=H("8d7149"))
    else:
        d.polygon([(32, 5), (42, 18), (42, 52), (38, 58), (26, 58), (22, 52), (22, 18)], fill=c)
        d.polygon([(32, 10), (39, 20), (39, 51), (36, 55), (28, 55), (25, 51), (25, 20)], fill=H("a8895f"))
        for y in (22, 33, 45):
            d.rectangle([25, y, 39, y + 3], fill=H("7a5f3e"))
        d.line([22, 18, 22, 52], fill=H("9cc7c8"))
        d.line([42, 18, 42, 52], fill=H("2c4c52"))
        for x in (29, 35):
            d.line([x, 16, x, 54], fill=H("8d7149"))
    if wrecked:
        d.polygon([(26, 30), (33, 26), (38, 33), (34, 41), (27, 38)], fill=H("1d3a40"))
        d.line([26, 30, 24, 26], fill=H("a8895f"), width=2)
    im = outlined(im, H("20363d"))
    if d_ == "w":
        im = im.transpose(Image.FLIP_LEFT_RIGHT)
    if d_ == "s":
        im = im.transpose(Image.FLIP_TOP_BOTTOM)
    return im


def lifeboat():
    im = blank(64, 64)
    d = ImageDraw.Draw(im)
    d.ellipse([4, 38, 60, 52], fill=(0, 0, 0, 60))
    d.polygon([(3, 26), (10, 20), (54, 20), (61, 26), (54, 46), (10, 46)], fill=H("e4702c"))
    d.polygon([(3, 26), (10, 20), (54, 20), (61, 26), (54, 32), (10, 32)], fill=H("f0a261"))
    d.polygon([(8, 26), (12, 23), (52, 23), (56, 26), (52, 29), (12, 29)], fill=H("6a4a30"))
    for x in (18, 30, 42):
        d.rectangle([x, 23, x + 3, 29], fill=H("b98d5f"))
    d.line([10, 38, 54, 38], fill=H("f5f1e6"), width=2)
    for x in range(12, 54, 8):
        d.arc([x, 32, x + 8, 38], 0, 180, fill=H("f5f1e6"))
    return outlined(im, H("4b2410"))


def funnel():
    im = blank(64, 64)
    d = ImageDraw.Draw(im)
    d.ellipse([4, 44, 62, 62], fill=(0, 0, 0, 70))
    d.polygon([(4, 22), (46, 12), (60, 30), (58, 50), (14, 58), (3, 42)], fill=H("c8432f"))
    d.polygon([(20, 18), (30, 16), (36, 54), (24, 57)], fill=H("efeadc"))
    d.ellipse([42, 11, 62, 51], fill=H("8f2f22"))
    d.ellipse([46, 16, 60, 46], fill=H("1f1a1a"))
    d.line([5, 23, 45, 13], fill=H("ec7b62"), width=2)
    for x, y in ((10, 40), (15, 50), (36, 48), (40, 24)):
        d.ellipse([x, y, x + 6, y + 4], fill=H("7d4a30"))
    d.polygon([(23, 30), (29, 26), (32, 33), (26, 39)], fill=H("2b466e"))
    return outlined(im, H("321411"))


def chandelier():
    im = blank(64, 64)
    d = ImageDraw.Draw(im)
    d.ellipse([6, 34, 58, 58], fill=(0, 0, 0, 60))
    for q, y in ((25, 34), (16, 26), (8, 19)):
        d.arc([32 - q, y - q * 0.4, 32 + q, y + q * 0.4], 0, 360, fill=H("d9b24e"), width=2)
        for i in range(12):
            a = i / 12 * 2 * math.pi + q
            x, yy = 32 + math.cos(a) * q, y + math.sin(a) * q * 0.4
            d.polygon([(x - 2, yy), (x + 2, yy), (x, yy + 7)], fill=H("d7f0f4"))
            d.line([x, yy, x, yy + 5], fill=H("ffffff"))
    d.line([32, 6, 34, 30], fill=H("a8843a"), width=2)
    r = random.Random(3)
    for _ in range(26):
        x, y = r.randrange(6, 58), r.randrange(40, 60)
        d.polygon([(x, y), (x + 2, y + 1), (x + 1, y + 3)], fill=H("d7f0f4", 210))
    return im


def great_lamp(t, on):
    """The lighthouse's lamp: a lens on a turntable, and the light going round in it"""
    im = blank(64, 64)
    d = ImageDraw.Draw(im)
    d.ellipse([6, 44, 58, 62], fill=(0, 0, 0, 70))
    d.ellipse([10, 40, 54, 60], fill=H("4d4a44"))
    d.ellipse([10, 36, 54, 56], fill=H("8d7a44"))
    d.ellipse([14, 39, 50, 53], fill=H("5b4f30"))
    glass = H("ffe9a8") if on else H("7fa6a8")
    if on:
        for q, a in ((30, 40), (24, 60), (19, 90)):
            d.ellipse([32 - q, 26 - q, 32 + q, 26 + q], fill=(255, 226, 140, a))
    d.rounded_rectangle([17, 8, 47, 46], radius=8, fill=glass)
    for x in range(18, 47):
        k = math.sin((x - 17) / 30 * math.pi)
        d.line([x, 10, x, 44], fill=mix(shade(glass, 0.62), glass, k))
    for y in range(12, 44, 4):
        d.line([18, y, 46, y], fill=shade(glass, 0.78))
    if on:
        cx = [22, 29, 36, 42][t]
        d.ellipse([cx - 5, 18, cx + 5, 35], fill=H("fffdf0"))
    else:
        d.ellipse([28, 20, 36, 34], fill=H("5c7a7c"))
        d.line([22, 14, 25, 24], fill=H("d9eeee"), width=2)
    for x in (16, 31, 47):
        d.rectangle([x, 8, x + 1, 46], fill=H("b58c3a"))
    d.polygon([(14, 9), (32, 0), (50, 9)], fill=H("6d5a2c"))
    d.line([14, 9, 32, 0], fill=H("d9b24e"))
    return im


def whale_skull():
    im = blank(64, 64)
    d = ImageDraw.Draw(im)
    b = H("e9e0ca")
    d.ellipse([4, 44, 60, 62], fill=(0, 0, 0, 60))
    d.polygon([(4, 34), (20, 16), (44, 10), (58, 20), (60, 42), (46, 54), (18, 52)], fill=b)
    d.polygon([(4, 34), (24, 28), (44, 30), (40, 38), (18, 42)], fill=shade(b, 0.82))
    d.ellipse([42, 24, 54, 36], fill=H("5a5142"))
    d.ellipse([44, 25, 52, 32], fill=H("3b3429"))
    d.ellipse([26, 17, 34, 23], fill=H("6f6552"))
    d.line([6, 33, 21, 17, 44, 11], fill=H("fff9ea"), width=2)
    for x in range(12, 42, 5):
        d.line([x, 41, x + 1, 49], fill=shade(b, 0.7))
    d.line([20, 50, 46, 52], fill=H("7fa06a"), width=2)
    return outlined(im, H("6a5f4b"))


def vertebra():
    im = blank()
    d = ImageDraw.Draw(im)
    b = H("e4dac2")
    d.polygon([(14, 3), (18, 3), (19, 12), (13, 12)], fill=b)
    d.line([2, 17, 30, 17], fill=b, width=4)
    d.ellipse([7, 10, 25, 27], fill=b)
    d.ellipse([11, 14, 21, 23], fill=shade(b, 0.78))
    d.ellipse([14, 16, 18, 20], fill=shade(b, 0.55))
    return shadowed(outlined(lit(im, 0.15), H("6a5f4b")), [4, 22, 28, 31])


def rib(up, back):
    """A rib of the whale lying open: out from the spine, up the picture or down it, and bowed back toward the tail"""
    im = blank(32, 64)
    d = ImageDraw.Draw(im)
    b = H("e9e0ca")
    pts = [(8, 63), (6, 54), (6, 42), (9, 30), (14, 18), (21, 9), (28, 4)]
    if not up:
        pts = [(x, 63 - y) for x, y in pts]
    if back == "w":
        pts = [(31 - x, y) for x, y in pts]
    for k, (a, c) in enumerate(zip(pts, pts[1:])):
        w = [8, 8, 7, 7, 6, 4][k]
        d.line([a, c], fill=shade(b, 0.7), width=w)
        d.ellipse([c[0] - w / 2, c[1] - w / 2, c[0] + w / 2, c[1] + w / 2], fill=shade(b, 0.7))
    for k, (a, c) in enumerate(zip(pts, pts[1:])):
        w = [5, 5, 4, 4, 3, 2][k]
        d.line([(a[0] - 1, a[1] - 1), (c[0] - 1, c[1] - 1)], fill=b, width=w)
    d.line([(x - 2, y - 1) for x, y in pts], fill=H("fff9ea"), width=1)
    # Weed at the tip, where it goes into the sand
    x, y = pts[-1]
    d.ellipse([x - 4, y - 3, x + 3, y + 3], fill=mix(b, H("5f7a50"), 0.6))
    return outlined(im, H("6a5f4b"))


def angler(t, state="alive"):
    """What lives in the tide cave: mostly mouth, with a lamp on a stalk"""
    im = blank(64, 64)
    d = ImageDraw.Draw(im)
    c = H("2f3f4c")
    if state == "dead":
        d.ellipse([6, 34, 60, 60], fill=c)
        d.ellipse([10, 36, 50, 54], fill=shade(c, 1.3))
        d.polygon([(8, 44), (30, 38), (34, 52), (12, 54)], fill=H("7d3a44"))
        for x in range(10, 32, 4):
            d.polygon([(x, 42), (x + 2, 48), (x + 3, 42)], fill=H("ece4cf"))
        d.line([40, 38, 46, 24, 58, 40], fill=shade(c, 1.4), width=2)
        d.ellipse([55, 38, 61, 44], fill=H("5a6a5a"))
        return outlined(im, H("10181e"))
    b = [0, 1, 2, 1][t]
    d.ellipse([6, 52, 58, 63], fill=(0, 10, 20, 90))
    d.ellipse([5, 16 + b, 59, 60], fill=c)
    d.ellipse([10, 17 + b, 52, 44], fill=shade(c, 1.22))
    for x, y in ((14, 24), (46, 26), (50, 40), (12, 38)):
        d.ellipse([x, y + b, x + 5, y + 3 + b], fill=shade(c, 0.75))
    d.polygon([(4, 34), (0, 24), (0, 46)], fill=shade(c, 0.9))
    d.polygon([(60, 34), (63, 24), (63, 46)], fill=shade(c, 0.9))
    d.ellipse([12, 34 + b, 52, 58], fill=H("5c2530"))
    d.ellipse([17, 40 + b, 47, 56], fill=H("230d14"))
    for i, x in enumerate(range(13, 51, 5)):
        k = 5 + (i % 2) * 4
        d.polygon([(x, 38 + b - abs(x - 31) * -0.12), (x + 4, 38 + b - abs(x - 31) * -0.12), (x + 2, 38 + b + k)], fill=H("ece4cf"))
        d.polygon([(x, 56 - abs(x - 31) * 0.14), (x + 4, 56 - abs(x - 31) * 0.14), (x + 2, 56 - k)], fill=H("d9cfb4"))
    for x in (18, 43):
        d.ellipse([x - 4, 24 + b, x + 4, 32 + b], fill=H("d9e6c4"))
        d.ellipse([x - 1, 26 + b, x + 2, 31 + b], fill=H("101010"))
    d.line([31, 18 + b, 28, 8, 36, 4], fill=shade(c, 1.5), width=2)
    for q, a in ((9, 50), (6, 90)):
        d.ellipse([38 - q, 7 - q + b, 38 + q, 7 + q + b], fill=(255, 214, 120, a))
    d.ellipse([34, 3 + b, 42, 11 + b], fill=H("ffd986"))
    d.ellipse([36, 5 + b, 39, 8 + b], fill=H("fffbe8"))
    return outlined(im, H("10181e"))


# ================= the hugest things =================
def low_bell(t):
    im = blank(96, 96)
    d = ImageDraw.Draw(im)
    s = [0, 2, 0, -2][t]
    d.ellipse([14, 74, 82, 94], fill=(0, 15, 25, 110))
    # Two piers and the beam it hangs from
    for x in (4, 80):
        d.rectangle([x, 12, x + 11, 86], fill=BSTONE)
        d.rectangle([x, 12, x + 2, 86], fill=H("c4d6cf"))
        d.rectangle([x + 9, 12, x + 11, 86], fill=BSTONE_D)
        for y in range(20, 84, 10):
            d.line([x, y, x + 11, y], fill=BSTONE_D)
        d.rectangle([x - 3, 84, x + 14, 91], fill=shade(BSTONE, 0.85))
        d.line([x + 5, 24, x + 5, 78], fill=H("55c9b8"))
    d.rectangle([0, 4, 95, 14], fill=shade(BSTONE, 1.05))
    d.line([0, 4, 95, 4], fill=H("d6e6de"))
    d.line([0, 14, 95, 14], fill=BSTONE_D)
    for x in range(8, 92, 12):
        d.ellipse([x, 7, x + 3, 10], fill=GLOW)
    # The bell: green bronze, with a ring of light round it
    bz, bl, bd = H("4f7f72"), H("8fc0a8"), H("294b48")
    d.rectangle([45 + s // 2, 14, 50 + s // 2, 22], fill=bd)
    left = [(34, 24), (30, 38), (27, 54), (20, 70), (17, 78)]
    pts = [(x + s * (y - 14) / 40, y) for x, y in left] + [(95 - x + s * (y - 14) / 40, y) for x, y in reversed(left)]
    d.polygon(pts, fill=bz)
    p = im.load()
    for y in range(24, 79):
        xs = [x for x in range(16, 82) if p[x, y][:3] == bz[:3]]
        if not xs:
            continue
        a, b = xs[0], xs[-1]
        for x in xs:
            u = (x - a) / max(1, b - a)
            k = 1.35 - abs(u - 0.28) * 1.3
            p[x, y] = shade(bz, max(0.45, k) + (0.05 if (x * 7 + y * 11) % 9 == 0 else 0))
    d.ellipse([34 + s // 2, 20, 61 + s // 2, 30], fill=bl)
    for y, g in ((44, False), (47, True), (50, False), (68, False)):
        q = s * (y - 14) / 40
        w = 29 - (y - 24) * 0.0
        hw = 18.5 + (y - 38) * 0.18 if y < 55 else 27 + (y - 68) * 0.6
        d.arc([47.5 - hw + q, y - 5, 47.5 + hw + q, y + 5], 10, 170, fill=GLOW if g else bd, width=2 if g else 1)
    q = s * 1.6
    d.ellipse([16 + q, 72, 79 + q, 84], fill=bd)
    d.ellipse([20 + q, 74, 75 + q, 82], fill=H("12262a"))
    d.ellipse([43 + q * 1.4, 76, 52 + q * 1.4, 87], fill=H("6f9a88"), outline=H("1c3432"))
    return im


def standing_door(t):
    """A door frame with nothing behind it, and something moving across it like the surface of water"""
    im = blank(96, 96)
    d = ImageDraw.Draw(im)
    d.ellipse([10, 78, 86, 95], fill=(0, 15, 25, 110))
    d.polygon([(14, 90), (18, 14), (32, 3), (63, 3), (77, 14), (81, 90)], fill=BSTONE)
    d.polygon([(18, 90), (22, 16), (34, 6), (61, 6), (73, 16), (77, 90)], fill=shade(BSTONE, 0.8))
    d.polygon([(28, 90), (30, 22), (39, 14), (56, 14), (65, 22), (67, 90)], fill=H("0b2b38"))
    p = im.load()
    for y in range(14, 90):
        for x in range(28, 68):
            if p[x, y][:3] == H("0b2b38")[:3]:
                w = math.sin(x * 0.22 + y * 0.13 + t / 4 * 2 * math.pi) + math.sin(y * 0.21 - x * 0.09 - t / 4 * 2 * math.pi)
                c = mix(H("0b2b38"), H("2f8f9a"), 0.35 + w * 0.22)
                if math.sin(x * 12.9898 + y * 78.233) * 43758.5453 % 1 > 0.985:
                    c = H("eafffb")
                p[x, y] = c
    d.line([14, 90, 18, 14, 32, 3, 63, 3], fill=H("cfe0d8"), width=2)
    for y in range(24, 86, 12):
        d.ellipse([21, y, 25, y + 4], fill=GLOW)
        d.ellipse([70, y, 74, y + 4], fill=GLOW)
    d.ellipse([43, 6, 52, 12], fill=GLOW)
    d.rectangle([10, 88, 85, 94], fill=shade(BSTONE, 0.9))
    d.line([10, 88, 85, 88], fill=H("cfe0d8"))
    return im


def great_wheel():
    """Cut in the floor of the cloister: a lamp, four worlds round it, and four more outside them"""
    im = blank(96, 96)
    d = ImageDraw.Draw(im)
    cut, g = H("4d6866"), H("7fe8d6")
    c = 47.5
    for q in (46, 45):
        d.ellipse([c - q, c - q, c + q, c + q], outline=cut)
    d.ellipse([c - 28, c - 28, c + 28, c + 28], outline=cut, width=2)
    for i in range(8):
        a = i * math.pi / 4
        d.line([c + math.cos(a) * 12, c + math.sin(a) * 12, c + math.cos(a) * 45, c + math.sin(a) * 45], fill=H("6d8a86"))
    d.ellipse([c - 10, c - 10, c + 10, c + 10], fill=H("d79a45"), outline=H("6b4a1c"))
    d.ellipse([c - 6, c - 6, c + 5, c + 5], fill=H("ffd27a"))
    for i, col in enumerate((H("5ed36a"), H("ffb347"), H("c069ff"), H("bfe9ff"))):
        a = math.pi / 4 + i * math.pi / 2
        x, y = c + math.cos(a) * 28, c + math.sin(a) * 28
        d.ellipse([x - 6, y - 6, x + 6, y + 6], fill=shade(BSTONE, 0.8), outline=cut, width=2)
        d.ellipse([x - 3, y - 3, x + 3, y + 3], fill=col)
    for i in range(4):
        a = i * math.pi / 2
        x, y = c + math.cos(a) * 40, c + math.sin(a) * 40
        d.ellipse([x - 5, y - 5, x + 5, y + 5], fill=shade(BSTONE, 0.72), outline=cut, width=1)
        if i == 1:
            d.line([x - 3, y, x - 1, y - 2, x + 1, y, x + 3, y - 2], fill=g)
            d.line([x - 3, y + 3, x - 1, y + 1, x + 1, y + 3, x + 3, y + 1], fill=g)
    return im


# ================= what lives here: south, north, east, west =================
def sided(fn, *a):
    e = fn("e", *a)
    return [fn("s", *a), fn("n", *a), e, e.transpose(Image.FLIP_LEFT_RIGHT)]


def lampcrab(way, t=0):
    im = blank()
    d = ImageDraw.Draw(im)
    c = H("d9764a")
    for x, s in ((8, -1), (24, 1)):
        for k in range(3):
            d.line([x, 20 + k * 2, x + s * 5, 18 + k * 3 + (t if k % 2 else 0), x + s * 6, 24 + k * 2], fill=shade(c, 0.75))
    d.ellipse([7, 14, 25, 26], fill=c)
    d.ellipse([10, 15, 21, 21], fill=shade(c, 1.2))
    # The shell of its back glows, a little, like a coal
    d.ellipse([12, 11, 20, 18], fill=H("ffd37a"))
    d.ellipse([14, 12, 17, 15], fill=H("fff6d8"))
    if way != "n":
        for x in ((13, 19) if way == "s" else (21, 24)):
            d.line([x, 19, x, 16], fill=shade(c, 0.6))
            put(im, x, 16, H("141414"))
        d.ellipse([3, 21, 9, 26], fill=shade(c, 1.1))
        d.ellipse([23, 21, 29, 26], fill=shade(c, 1.1))
    return outlined(im, H("5b2413"))


def heron(way):
    im = blank()
    d = ImageDraw.Draw(im)
    w, g = H("eef2f0"), H("8fa9b4")
    for x in (14, 18):
        d.line([x, 20, x, 30], fill=H("e2a03c"))
    if way == "e":
        d.ellipse([6, 12, 21, 21], fill=g)
        d.polygon([(3, 19), (9, 14), (10, 20)], fill=shade(g, 0.8))
        d.line([19, 15, 22, 8, 21, 4], fill=w, width=2)
        d.ellipse([19, 2, 24, 6], fill=w)
        d.line([24, 4, 31, 6], fill=H("e2a03c"))
        put(im, 22, 3, H("141414"))
        d.line([19, 2, 15, 1], fill=H("2c3c44"))
    else:
        d.ellipse([10, 11, 22, 22], fill=g)
        d.rectangle([15, 5, 17, 13], fill=w)
        d.ellipse([13, 2, 19, 7], fill=w)
        if way == "s":
            d.line([16, 6, 16, 12], fill=H("e2a03c"))
            put(im, 14, 4, H("141414"))
            put(im, 18, 4, H("141414"))
        else:
            d.line([16, 1, 16, 5], fill=H("2c3c44"))
    return outlined(im, H("37474f"))


def ray(way):
    im = blank()
    d = ImageDraw.Draw(im)
    c = H("4a6f8c", 235)
    pts = {"n": [(16, 5), (29, 15), (16, 23), (3, 15)], "s": [(16, 26), (29, 16), (16, 8), (3, 16)], "e": [(27, 16), (17, 29), (9, 16), (17, 3)]}[way]
    d.polygon(pts, fill=c)
    t = {"n": (16, 22, 16, 31), "s": (16, 9, 16, 0), "e": (10, 16, 0, 16)}[way]
    d.line(t, fill=shade(c, 0.7), width=1)
    for x, y in ((12, 14), (20, 14), (16, 17), (14, 19), (18, 11)):
        d.ellipse([x - 1, y - 1, x + 1, y + 1], fill=H("cfe9f2"))
    return outlined(im, H("1f3646"))


def eel(way, t=0):
    im = blank()
    d = ImageDraw.Draw(im)
    c = H("3f5b3c")
    pts = []
    for i in range(14):
        k = i / 13
        if way == "e":
            pts.append((3 + k * 23, 18 + math.sin(k * 7 + t * 1.6) * 5 * (1.1 - k)))
        elif way == "s":
            pts.append((16 + math.sin(k * 7 + t * 1.6) * 5 * (1.1 - k), 3 + k * 21))
        else:
            pts.append((16 + math.sin(k * 7 + t * 1.6) * 5 * (1.1 - k), 28 - k * 21))
    d.line(pts, fill=shade(c, 0.6), width=8, joint="curve")
    d.line(pts, fill=c, width=6, joint="curve")
    d.line(pts, fill=H("a6b45a"), width=1)
    x, y = pts[-1]
    d.ellipse([x - 5, y - 5, x + 5, y + 5], fill=shade(c, 1.15))
    if way == "s":
        d.chord([x - 4, y - 1, x + 4, y + 6], 0, 180, fill=H("7d2f38"))
        for q in (-3, 0, 3):
            put(im, int(x + q), int(y + 3), H("f4efe0"))
        put(im, int(x - 3), int(y - 1), H("ffe15a"))
        put(im, int(x + 3), int(y - 1), H("ffe15a"))
    elif way == "e":
        d.polygon([(x + 1, y), (x + 6, y + 1), (x + 2, y + 4)], fill=H("7d2f38"))
        put(im, int(x + 3), int(y + 1), H("f4efe0"))
        put(im, int(x + 1), int(y - 2), H("ffe15a"))
    return outlined(im, H("18251a"))


def jelly(t, tint=None):
    im = blank()
    d = ImageDraw.Draw(im)
    c = tint or H("b98cf0", 190)
    b = [0, 1, 2, 1][t]
    for i in range(6):
        x = 8 + i * 3.2
        d.line([(x + math.sin(k * 0.9 + t * 1.57 + i) * 1.7, 14 + b + k * 2) for k in range(8)], fill=c[:3] + (140,))
    d.pieslice([5, 3 + b, 27, 25 - b], 180, 360, fill=c)
    d.pieslice([9, 6 + b, 21, 20 - b], 180, 360, fill=(255, 235, 255, 150))
    for x in range(6, 27, 4):
        d.ellipse([x, 12, x + 3, 15], fill=c[:3] + (220,))
    d.ellipse([14, 8 + b, 18, 12 + b], fill=(255, 250, 220, 230))
    return im


def snapper(way, t=0):
    """A crab as big as a cow, with a rock for a back"""
    im = blank(64, 64)
    d = ImageDraw.Draw(im)
    c = H("5f7f8a")
    d.ellipse([8, 46, 56, 60], fill=(0, 10, 20, 80))
    for s in (-1, 1):
        for k in range(3):
            x = 32 + s * 17
            y = 36 + k * 5
            d.line([x, y, x + s * 9, y - 6 + (t if k % 2 else -t), x + s * 12, y + 9], fill=shade(c, 0.7), width=3)
    d.ellipse([12, 22, 52, 52], fill=c)
    d.ellipse([15, 14, 49, 42], fill=H("8f8674"))
    r = random.Random(6)
    for _ in range(26):
        a, m = r.random() * 6.28, r.random()
        x, y = 32 + math.cos(a) * 14 * m, 27 + math.sin(a) * 11 * m
        k = r.choice([H("6f6758"), H("b9ae98"), H("d9776a"), H("7fae6a")])
        d.ellipse([x - 1, y - 1, x + 2, y + 1], fill=k)
    if way == "n":
        return outlined(im, H("222f35"))
    big = [(14, 50, 11), (50, 50, 8)] if way == "s" else [(52, 46, 11), (44, 54, 7)]
    for x, y, q in big:
        d.ellipse([x - q, y - q * 0.7, x + q, y + q * 0.7], fill=shade(c, 1.15))
        d.polygon([(x, y), (x + q, y - 4), (x + q, y + 4)], fill=(0, 0, 0, 0))
        d.line([x, y, x + q, y - 4], fill=H("e9e0ca"))
        d.line([x, y, x + q, y + 4], fill=H("e9e0ca"))
    for x in ((27, 37) if way == "s" else (44, 49)):
        d.line([x, 44, x, 39], fill=shade(c, 0.6), width=2)
        d.ellipse([x - 2, 36, x + 2, 40], fill=H("ffcf5a"))
        put(im, x, 38, H("141414"))
    return outlined(im, H("222f35"))


def upside(im):
    return im.transpose(Image.FLIP_TOP_BOTTOM)


# ================= writing it all down =================
def write(name, w, h, states):
    """states: (name, dirs, [frames: dir by dir within each frame], delay or None)"""
    total = sum(len(f) for _, _, f, _ in states)
    cols = min(total, 8 if w > 32 else 16)
    rows = (total + cols - 1) // cols
    sheet = Image.new("RGBA", (cols * w, rows * h), (0, 0, 0, 0))
    meta = {"width": w, "height": h, "columns": cols, "states": {}}
    i = 0
    for state, dirs, frames, delay in states:
        assert state not in meta["states"], state
        entry = {"offset": i, "dirs": dirs, "frames": len(frames) // dirs}
        if delay:
            entry["delay"] = [float(delay)] * (len(frames) // dirs)
        meta["states"][state] = entry
        for f in frames:
            assert f.size == (w, h), (state, f.size)
            sheet.paste(f, ((i % cols) * w, (i // cols) * h))
            i += 1
    os.makedirs(OUT, exist_ok=True)
    sheet.save(os.path.join(OUT, name + ".png"), optimize=True)
    json.dump(meta, open(os.path.join(OUT, name + ".json"), "w"), indent=1)
    print("wrote", name, len(meta["states"]), "states")


def main():
    one = lambda name, im: (name, 1, [im], None)
    anim = lambda name, fn, delay=4, n=4: (name, 1, [fn(t) for t in range(n)], delay)
    states = [
        anim("deep", lambda t: sea(t, DEEP, DEEP2, 11, 4), 6), anim("deep2", lambda t: sea(t, shade(DEEP, 0.92), DEEP2, 21, 7), 6),
        anim("shallow", lambda t: sea(t, SHAL, SHAL2, 12, 7, 0.16), 5), anim("shallow2", lambda t: sea(t, SHAL, SHAL2, 17, 5, 0.3), 5),
        anim("lagoon", lambda t: sea(t, H("2a8c94"), H("4fb3ac"), 13, 6), 5),
        one("sand", sand(1)), one("sand2", sand(2)), one("sand3", sand(3, True)), one("sand4", sand(4, True)),
        one("flat_low", flat(False)), anim("flat_high", lambda t: flat(True, t), 5), one("cavefloor", cavefloor(1)), one("cavefloor2", cavefloor(2)), anim("breakers", lambda t: breakers(t, 0), 4), anim("breakers2", lambda t: breakers(t, 0.45), 4), anim("breakers3", lambda t: breakers(t, 0.85), 4), one("mud", mud(5)), one("mud2", mud(6)),
        one("dune", turf_grass(7)), one("dune2", turf_grass(8)), one("shellbank", shellbank(9)), one("shellbank2", shellbank(10)),
    ]
    for m in range(1, 16):
        f = lambda x, y, m=m: edgefield(m, x, y)
        states += [anim(f"shore_{m}", lambda t, f=f: shore(f, t), 5), one(f"drop_{m}", drop(f)), one(f"wet_{m}", wetside(f))]
    for q in ("nw", "ne", "sw", "se"):
        f = lambda x, y, q=q: cornerfield(q, x, y)
        states += [anim(f"shore_{q}", lambda t, f=f: shore(f, t), 5), one(f"drop_{q}", drop(f)), one(f"wet_{q}", wetside(f))]
    # Ground that strays: grass, mud, shell and sand over what lies beside them, and the pale water over the green
    strays = {"grass": (turf_grass(7), 40, 12, 255), "bank": (mud(5), 41, 11, 240), "shell": (shellbank(9), 42, 11, 255), "blown": (sand(1), 43, 12, 255), "flats": (flat(True, 0), 44, 13, 210), "shoal": (sea(0, SHAL, SHAL2, 12, 5, 0.16), 45, 17, 225)}
    for name, (tile, seed, reach, top) in strays.items():
        for m in range(1, 16):
            states.append(one(f"{name}_{m}", spill(lambda x, y, m=m: edgefield(m, x, y), tile, seed, reach, top)))
        for q in ("nw", "ne", "sw", "se"):
            states.append(one(f"{name}_{q}", spill(lambda x, y, q=q: cornerfield(q, x, y), tile, seed, reach, top)))
    states += [one(f"reefw_15{k}", reefrock(15, "w", 60 + i * 7)) for i, k in enumerate("abc")]
    for m in range(16):
        states += [one(f"reefw_{m}", reefrock(m, "w")), one(f"reefs_{m}", reefrock(m, "s")), one(f"reefc_{m}", reefrock(m, "c")), one(f"bwall_{m}", builders_wall(m)), one(f"hull_{m}", hull_wall(m)), one(f"timber_{m}", timber_wall(m))]
    states += [
        one("slab", slab(30, 0)), one("slab2", slab(31, 1)), one("slab3", slab(32, 2)), one("slab4", slab(35, 3)), anim("slab_wet", wetslab, 5),
        one("inlay_ns", inlay("ns")), one("inlay_ew", inlay("ew")), one("inlay_x", inlay("x")),
        one("boards", boards(1)), one("boards2", boards(2)), one("boards_v", boards(3, True)), one("boards_v2", boards(4, True)), one("floorboards", boards(5, False, H("a98d68"))),
        one("teak", teak(1)), one("teak2", teak(2)), one("parquet", parquet()), one("liner_tile", liner_tile()), one("deckplate", deckplate(1)), one("deckplate2", deckplate(2)),
    ]
    states += [one(f"coral_branch_{k}", coral_branch(CORAL[k], i + 3)) for i, k in enumerate(("pink", "orange", "violet", "white"))]
    states += [one(f"coral_brain_{k}", coral_brain(CORAL[k])) for k in ("gold", "teal", "pink")]
    states += [one(f"coral_fan_{k}", coral_fan(CORAL[k])) for k in ("violet", "orange")]
    states += [one(f"coral_table_{k}", coral_table(CORAL[k])) for k in ("teal", "gold")]
    states += [one(f"coral_tube_{k}", coral_tube(CORAL[k], 4)) for k in ("orange", "violet")]
    states += [
        anim("anemone", anemone, 5), anim("seagrass", lambda t: seagrass(t, 1), 5), anim("seagrass2", lambda t: seagrass(t, 2), 5),
        one("driftwood", driftwood(0)), one("driftwood2", driftwood(1)), one("clam", clam(False)), one("clam_open", clam(True)),
        one("wrack", wrack(1)), one("wrack2", wrack(2)), one("starfish", starfish()), one("shells", shells()),
        one("rope_n", rope_rail("n")), one("rope_s", rope_rail("s")), one("rope_e", rope_rail("e")), one("rope_w", rope_rail("w")), one("pile", pile()),
        one("fishrack", fishrack()), one("pot", pot()), one("bowl", bowl()), one("boots0", boots(0)), one("boots1", boots(1)), one("boots2", boots(2)), one("boots3", boots(3)),
        anim("buoy", buoy, 6), one("float_line", float_line()), one("kelprack", kelprack()), one("signboard", signboard()),
        one("lounger", lounger(False)), one("lounger_tipped", lounger(True)), one("porthole", porthole(False)), one("porthole_lit", porthole(True)), one("lifering", lifering()),
        one("brass_n", brass_rail("n")), one("brass_s", brass_rail("s")), one("brass_e", brass_rail("e")), one("brass_w", brass_rail("w")),
        one("torn", tornplate(1)), one("torn2", tornplate(2)), one("suitcase", suitcase(False)), one("suitcase_open", suitcase(True)),
        one("pew", pew()), one("tablet0", tablet(0)), one("tablet1", tablet(1)), one("tablet2", tablet(2)), one("tablet3", tablet(3)), anim("wall_lamp", wall_lamp, 6),
        one("slate", slate_door(False)), one("slateopen", slate_door(True)), ("slateopening", 1, [slate_door(False), slate_door(True)], 5), ("slateclosing", 1, [slate_door(True), slate_door(False)], 5),
        one("pearl", pearl(1)), one("pearl_2", pearl(3)), one("pearl_3", pearl(5)), one("kelp_item", item_kelp()), one("oyster", item_oyster()), one("horn", item_horn()),
        one("fish0", item_fish(0)), one("fish1", item_fish(1)), one("lens", item_lens()), one("key", item_key()), one("vertebra", vertebra()),
    ]
    write("merrow", S, S, states)
    write("merrow_tall", 32, 64, [
        anim("kelp", lambda t: kelp(t, 1), 6), anim("kelp2", lambda t: kelp(t, 2, 52), 6), anim("kelp3", lambda t: kelp(t, 3, 40), 6),
        anim("lamp", lamp, 5), one("lamp_dead", lamp(0, True)), one("netpole", netpole()), one("tide_gauge", tide_gauge()),
        anim("column", lambda t: column(False, t), 8), one("column_broken", column(True)), one("listener0", listener(0)), one("listener1", listener(1)), one("listener2", listener(2)),
        *[one(f"rib_{'u' if up else 'd'}{back}", rib(up, back)) for up in (True, False) for back in "ew"],
    ])
    write("merrow_big", 64, 64, [
        one("mangrove", mangrove(1)), one("mangrove2", mangrove(2)), one("mangrove3", mangrove(3)),
        ("skiff", 4, [skiff("s"), skiff("n"), skiff("e"), skiff("w")], None), one("skiff_wrecked", skiff("e", True)),
        one("lifeboat", lifeboat()), one("funnel", funnel()), one("chandelier", chandelier()), one("great_lamp", great_lamp(0, False)), anim("great_lamp_lit", lambda t: great_lamp(t, True), 4),
        one("whale_skull", whale_skull()), anim("angler", angler, 6), one("angler_dead", angler(0, "dead")),
        ("snapper", 4, sum([sided(snapper, t) for t in (0, 2)], []), 5), one("snapper_dead", upside(snapper("s"))),
    ])
    write("merrow_huge", 96, 96, [one("bell", low_bell(0)), anim("bell_ring", low_bell, 4), anim("door", standing_door, 5), one("wheel", great_wheel())])
    write("merrow_life", S, S, [
        ("lampcrab", 4, sum([sided(lampcrab, t) for t in (0, 1)], []), 5), one("lampcrab_dead", upside(lampcrab("s"))),
        ("heron", 4, sided(heron), None), one("heron_dead", heron("e").rotate(90)), ("ray", 4, sided(ray), None), one("ray_dead", upside(ray("s"))),
        ("eel", 4, sum([sided(eel, t) for t in range(4)], []), 3), one("eel_dead", upside(eel("e"))),
        anim("jelly", jelly, 5), one("jelly_dead", jelly(0, H("8c7aa0", 120)).resize((32, 16)).transform((32, 32), Image.AFFINE, (1, 0, 0, 0, 1, -14))),
    ])


if __name__ == "__main__":
    main()
