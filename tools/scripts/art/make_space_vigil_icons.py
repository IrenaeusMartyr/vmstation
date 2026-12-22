#!/usr/bin/env python3
"""Draws the sprites of the Vigil (docs/2026-12-21-frontier.md) into client/public/assets/icons/vm/space/vigil*.png.

Everything here is drawn by this script from noise, curves and shaded shapes; nothing is copied from anywhere. The
small helpers (pixels, shaded balls and tubes, the sheet writer) are those of make_space_vane_icons.py.

  vigil             what stands about in her, 32 by 32, the tall things in two halves
  vigil_floor       decks, and all that lies on them or hangs off their edges
  vigil_paint       the scales on the barge's deck, cut into tiles
  vigil_wall_*      hull, bulkhead, dome glass and the barge's deckhouse, in the corners the wall smoothing wants
  vigil_hollow      between the hulls: one picture four tiles square that repeats
  vigil_big         96 by 128: trees, the reactor, the drive, the pillar, the bell, the watch lamp, wreckage
  vigil_mob, vigil_beast
                    what moves, 32 by 32 and 64 by 64

Run it from anywhere: python3 tools/scripts/art/make_space_vigil_icons.py [sheet ...]
"""
import json
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_space_vane_icons import OUT, H, P, ball, dirs, halves, line, mix, new, outline, paint, px, rect, rnd, roll, shade, torus, tube, write  # noqa: E402

S = 32
BONE = P("#3d3c49", "#6b6972", "#9d9995", "#c8c2b6", "#e8e2d2", "#fffbee")
ENAM = P("#111a30", "#1c2b4c", "#2a4170", "#3e5d94", "#6888bc", "#a6c2e4")
IRON = P("#15171f", "#262a35", "#3b414e", "#575f6d", "#7f8895", "#b3bbc2")
BRASS = P("#3e2a14", "#6e4c1e", "#a3782e", "#d3a548", "#f6dd90")
APPLE = P("#2e1d18", "#4d3024", "#744a32", "#9c6a45", "#c4905f", "#e4ba86")
PLUSH = P("#30101a", "#5e1a26", "#8f2a30", "#bd4840", "#e07a5c")
LINEN = P("#5d5f70", "#8d90a0", "#b9bcc6", "#dcdfe3", "#f6f7f5")
LEAF = P("#12261c", "#1e4028", "#326034", "#528440", "#84ac52", "#bcd274")
ICE = P("#2c4a70", "#4a7aa4", "#7cacca", "#b0d6e6", "#e4f8fc")
LEAD = P("#2c1412", "#571f1a", "#8a3324", "#b5502f", "#d88350")
FIRE = P("#7a3410", "#c06a1c", "#f0a83c", "#ffd980", "#fff6d4")
COLD = P("#1c3a78", "#3c74c8", "#84b8f8", "#d4eaff", "#ffffff")
STRAW = P("#5a4018", "#8c6a28", "#c09a40", "#e2c468", "#f6e8a4")
EARTH = P("#17110f", "#251b17", "#352720", "#48362a", "#5f4937")
BRICKS = P("#35211e", "#5d3a32", "#84523f", "#a46c54", "#c89478")
INK = H("#0c0e18")
CLEAR = (0, 0, 0, 0)
SHADOW = H("#05060c", 90)


def block(im, x0, y0, x1, y1, front, pal, lid=0.72, face=0.36):
    """A box seen from above and in front: a lit top, a darker front `front` rows high, and an edge between"""
    rect(im, x0, y0, x1, y1 - front, shade(pal, lid))
    line(im, x0, y0, x1, y0, shade(pal, lid + 0.2))
    line(im, x0, y0, x0, y1 - front, shade(pal, lid + 0.1))
    line(im, x1, y0, x1, y1 - front, shade(pal, lid - 0.14))
    if front > 0:
        rect(im, x0, y1 - front + 1, x1, y1, shade(pal, face))
        line(im, x0, y1 - front + 1, x1, y1 - front + 1, shade(pal, lid + 0.24))
        line(im, x0, y1, x1, y1, shade(pal, face - 0.22))
        line(im, x1, y1 - front + 1, x1, y1, shade(pal, face - 0.14))


def panel(im, x0, y0, x1, y1, pal, t=0.4):
    """Something let into a face: dark above and left, light below"""
    rect(im, x0, y0, x1, y1, shade(pal, t))
    line(im, x0, y0, x1, y0, shade(pal, t - 0.25))
    line(im, x0, y0, x0, y1, shade(pal, t - 0.2))
    line(im, x0, y1, x1, y1, shade(pal, t + 0.25))


def foot(im, x0, x1, y, h=2):
    """The shadow something throws on the deck"""
    for i in range(h):
        for x in range(x0 + i, x1 + 1 - i):
            px(im, x, y + i, SHADOW)


def frost(im, seed, n, pal=ICE, box=None):
    r = rnd(seed)
    x0, y0, x1, y1 = box or (0, 0, im.width - 1, im.height - 1)
    for _ in range(n):
        x, y = r.randint(x0, x1), r.randint(y0, y1)
        if im.getpixel((x, y))[3] > 200:
            px(im, x, y, pal[r.randint(3, 4)][:3] + (r.choice([90, 140, 200]),))


def wood(im, x0, y0, x1, y1, seed, t=0.55, step=5, pal=APPLE):
    r = rnd(seed)
    for y in range(y0, y1 + 1):
        k = (y - y0) // step
        base = t + (rnd(seed * 7 + k).random() - 0.5) * 0.14
        for x in range(x0, x1 + 1):
            px(im, x, y, shade(pal, base + 0.05 * math.sin(x * 0.5 + k * 2.1 + math.sin(y) * 0.8)))
        if (y - y0) % step == step - 1:
            line(im, x0, y, x1, y, shade(pal, t - 0.24))
        elif (y - y0) % step == 0:
            for x in range(x0, x1 + 1):
                if r.random() < 0.8:
                    px(im, x, y, shade(pal, base + 0.1))


# ================= floors =================
def speck(im, r, n, cols, a=60):
    for _ in range(n):
        px(im, r.randint(0, 31), r.randint(0, 31), r.choice(cols)[:3] + (a,))


def f_deck(v):
    """Enamel over steel, in four plates, worn through where people walked"""
    r = rnd(100 + v)
    im = new()
    for j in (0, 16):
        for i in (0, 16):
            c = mix(H("#31415f"), H("#3a4c6c"), rnd(i + j * 3 + 5).random())
            rect(im, i, j, i + 15, j + 15, c)
            line(im, i, j, i + 15, j, H("#4d6288"))
            line(im, i, j, i, j + 15, H("#445779"))
            line(im, i, j + 15, i + 15, j + 15, H("#202b44"))
            line(im, i + 15, j, i + 15, j + 15, H("#242f49"))
            for a, b in ((2, 2), (13, 2), (2, 13), (13, 13)):
                px(im, i + a, j + b, H("#6b80a4"))
                px(im, i + a, j + b + 1, H("#1f2942"))
    n = torus(32, 300 + v * 11, 1.3, 1, 14)
    for y in range(32):
        for x in range(32):
            k = n[y, x] - (1.6 if v == 0 else 0.7)
            if k > 0:
                px(im, x, y, mix(im.getpixel((x, y)), H("#6c7688"), min(0.4, 0.12 + k * 0.22)))
    if v == 2:
        rect(im, 3, 4, 17, 12, H("#46536b"))
        line(im, 3, 4, 17, 4, H("#6f7f9a"))
        line(im, 3, 12, 17, 12, H("#1f2942"))
        for x in (4, 10, 16):
            px(im, x, 5, H("#98a6ba")), px(im, x, 11, H("#98a6ba"))
    if v == 3:
        for k in range(5):
            line(im, 8, 18 + k * 2, 23, 18 + k * 2, H("#1a2238") if k % 2 == 0 else H("#4d6288"))
    speck(im, r, 40, [IRON[0], ENAM[4]], 45)
    return im


def f_brick(v):
    """Brick on edge, no two quite the same red"""
    im = new()
    rect(im, 0, 0, 31, 31, H("#3a3334"))
    r = rnd(140 + v)
    for row in range(4):
        y = row * 8
        off = 0 if row % 2 == 0 else 8
        for c in range(-1, 3):
            x = c * 16 + off
            t = r.random()
            b = mix(H("#74463c"), H("#8d5a48"), t)
            if r.random() < 0.16:
                b = H("#5d4648")
            if r.random() < 0.1:
                b = H("#9a7058")
            for j in range(7):
                for i in range(15):
                    if 0 <= x + i < 32:
                        d = 0.0 if 0 < i < 14 and 0 < j < 6 else 0.12
                        px(im, x + i, y + j, mix(b, INK, d))
            for i in range(1, 14):
                if 0 <= x + i < 32:
                    px(im, x + i, y, mix(b, H("#e0b090"), 0.32))
            if r.random() < 0.3 and v:
                for i in range(3):
                    for j in range(2):
                        if 0 <= x + 5 + i < 32:
                            px(im, x + 5 + i, y + 3 + j, mix(b, INK, 0.22))
    speck(im, r, 70, [H("#2a2426"), H("#b98a72")], 50)
    return im


def f_mat(v):
    r = rnd(170 + v)
    im = new()
    for y in range(32):
        for x in range(32):
            over = ((x // 4) + (y // 4)) % 2 == 0
            t = 0.5 + (0.13 if over else -0.03) + (0.07 if (x if over else y) % 4 == 1 else -0.09 if (x if over else y) % 4 == 3 else 0)
            c = shade(STRAW, t * 0.8)
            band = x in range(12, 20)
            px(im, x, y, mix(c, ENAM[2], 0.62) if band and over else mix(c, H("#6b5a48"), 0.35))
    if v:
        cx, cy = r.randint(6, 22), r.randint(6, 22)
        for j in range(8):
            for i in range(8):
                if (i + j) % 2 == 0:
                    px(im, cx + i, cy + j, H(["#8d4f44", "#4f7a6a"][v - 1], 170))
    return im


def f_tile(v):
    r = rnd(190 + v)
    im = new()
    for j in range(4):
        for i in range(4):
            b = mix(H("#7fa698"), H("#92b6a6"), rnd(i * 5 + j + 2).random())
            if (i + j) % 4 == 0:
                b = mix(b, H("#d8e2d2"), 0.55)
            rect(im, i * 8, j * 8, i * 8 + 7, j * 8 + 7, b)
            line(im, i * 8, j * 8, i * 8 + 7, j * 8, mix(b, H("#f4fff4"), 0.4))
            line(im, i * 8, j * 8 + 7, i * 8 + 7, j * 8 + 7, H("#4b6862"))
            line(im, i * 8 + 7, j * 8, i * 8 + 7, j * 8 + 7, H("#557470"))
    if v == 1:
        x, y = 6, 3
        for _ in range(26):
            px(im, x, y, H("#3d5650"))
            x += r.choice([0, 1, 1]); y += r.choice([0, 1])
    if v == 2:
        rect(im, 16, 8, 23, 15, H("#40554f"))
        line(im, 16, 8, 23, 8, H("#2a3a36"))
    speck(im, r, 26, [H("#355048"), H("#e8f8ee")], 60)
    return im


def f_board(v):
    im = new()
    for k in range(4):
        cut = [7, 23, 14, 28][(k + v) % 4]
        for a, b, s in ((0, cut, k), (cut + 1, 31, k + 9)):
            t = 0.46 + (rnd(s * 13 + v * 5).random() - 0.5) * 0.2
            for y in range(k * 8, k * 8 + 8):
                for x in range(a, b + 1):
                    px(im, x, y, shade(APPLE, t + 0.05 * math.sin(x * 0.34 + s * 3 + math.sin(y * 1.1 + s) * 1.5)))
            line(im, a, k * 8, b, k * 8, shade(APPLE, t + 0.13))
            line(im, a, k * 8 + 7, b, k * 8 + 7, shade(APPLE, 0.14))
            line(im, b, k * 8, b, k * 8 + 7, shade(APPLE, 0.18))
            px(im, a + 2, k * 8 + 3, shade(APPLE, 0.12)), px(im, b - 2, k * 8 + 3, shade(APPLE, 0.12))
    if v == 2:
        ball(im, 12, 20, 3, 2, APPLE, 0.0, 0.4)
    return im


def f_star(v):
    """Dark enamel with stars let into it"""
    r = rnd(230 + v)
    n = torus(64, 330, 1.6, 1, 16)[:32, :32]
    im = paint(np.clip(0.22 + n * 0.05, 0, 1), P("#0a0f22", "#101832", "#182448", "#22325e"), 0.4)
    line(im, 0, 31, 31, 31, H("#080c1a"))
    line(im, 31, 0, 31, 31, H("#080c1a"))
    line(im, 0, 0, 31, 0, H("#1f2d56"))
    pts = [(r.randint(3, 28), r.randint(3, 28)) for _ in range(3 + v)]
    if v:
        for a, b in zip(pts, pts[1:]):
            line(im, *a, *b, H("#6f7ea8", 110))
    for i, (x, y) in enumerate(pts):
        px(im, x, y, H("#f4f0dc"))
        if i % 2 == 0:
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                px(im, x + dx, y + dy, H("#a8b0c8"))
    for _ in range(6):
        px(im, r.randint(1, 30), r.randint(1, 30), H("#8c98bc", 150))
    return im


def f_grate(v):
    im = new()
    r = rnd(250 + v)
    for y in range(32):
        for x in range(32):
            hole = x % 4 in (1, 2) and y % 8 in (2, 3, 4, 5)
            if hole:
                px(im, x, y, mix(H("#090c16"), H("#24416a"), max(0, r.random() - 0.62)))
            else:
                px(im, x, y, H("#465064") if y % 8 in (0, 1) else H("#374054"))
    for y in range(1, 32, 8):
        line(im, 0, y, 31, y, H("#6a7690"))
    line(im, 0, 31, 31, 31, H("#1a2030")), line(im, 31, 0, 31, 31, H("#1a2030"))
    line(im, 0, 0, 31, 0, H("#7a869e")), line(im, 0, 0, 0, 31, H("#59647c"))
    if v:
        rect(im, 10, 10, 21, 21, H("#3f4a5e"))
        line(im, 10, 10, 21, 10, H("#7a869e")), line(im, 10, 21, 21, 21, H("#1a2030"))
        rect(im, 14, 15, 17, 16, H("#12161f"))
    return im


def f_hold(v):
    im = new()
    r = rnd(260 + v)
    rect(im, 0, 0, 31, 31, H("#4a4d58"))
    for y in range(32):
        for x in range(32):
            if (x + y) % 8 == 0 and (x // 8 + y // 8) % 2 == 0 or (x - y) % 8 == 0 and (x // 8 + y // 8) % 2:
                px(im, x, y, H("#686c78"))
                px(im, x, min(31, y + 1), H("#343741"))
    line(im, 0, 0, 31, 0, H("#6d717e")), line(im, 0, 31, 31, 31, H("#2a2d36")), line(im, 31, 0, 31, 31, H("#30333d"))
    speck(im, r, 60, [H("#2a2d36"), H("#7c7466")], 60)
    if v:
        ball(im, 16, 16, 7, 5, [H("#3a3d47"), H("#50535f")])
    return im


def f_soil(v):
    n = torus(64, 270 + v, 1.0, 1, 30)[:32, :32]
    im = paint(np.clip(0.45 + n * 0.16, 0, 1), EARTH, 0.6)
    for y in range(3, 32, 8):
        line(im, 0, y, 31, y, EARTH[0][:3] + (120,)), line(im, 0, y + 1, 31, y + 1, EARTH[4][:3] + (80,))
    return im


def f_grass(v, pal=LEAF, seed=280):
    r = rnd(seed + v)
    n = torus(64, seed, 1.4, 1, 24)[:32, :32]
    im = paint(np.clip(0.42 + n * 0.1, 0, 1), pal, 0.7)
    for _ in range(46):
        x, y = r.randint(0, 31), r.randint(2, 31)
        t = r.uniform(0.4, 0.85)
        px(im, x, y, shade(pal, t)), px(im, x, y - 1, shade(pal, t + 0.12))
        if r.random() < 0.4:
            px(im, x + r.choice([-1, 1]), y - 2, shade(pal, t + 0.2))
    if v and pal is LEAF:
        for _ in range(3 + v * 2):
            x, y = r.randint(2, 29), r.randint(2, 29)
            px(im, x, y, H(["#f4f4e8", "#f0d060"][v - 1])), px(im, x + 1, y, H("#dcd8c8"))
    return im


RIME = P("#28384a", "#3c5468", "#5c7c8c", "#88a8b0", "#b8d4d8", "#eaf8f8")


def f_skin(v):
    """The outside of her: bone-white plate, pitted by three thousand years of dust"""
    r = rnd(300 + v)
    n = torus(64, 310, 1.5, 1, 24)[:32, :32]
    im = paint(np.clip(0.6 + n * 0.05, 0, 1), BONE, 0.5)
    line(im, 0, 0, 31, 0, BONE[5]), line(im, 0, 31, 31, 31, BONE[1]), line(im, 31, 0, 31, 31, BONE[2])
    for i in range(3, 32, 7):
        px(im, i, 2, BONE[1]), px(im, i, 29, BONE[1])
    for _ in range(4 + v * 3):
        x, y = r.randint(2, 28), r.randint(2, 28)
        px(im, x, y, BONE[1]), px(im, x + 1, y + 1, BONE[5])
    if v == 1:
        rect(im, 6, 8, 24, 20, H("#b9b8b4"))
        line(im, 6, 8, 24, 8, BONE[5]), line(im, 6, 20, 24, 20, BONE[1])
        for x in range(8, 24, 5):
            px(im, x, 10, BONE[1]), px(im, x, 18, BONE[1])
    if v == 2:
        rect(im, 0, 13, 31, 18, ENAM[3])
        line(im, 0, 13, 31, 13, ENAM[4]), line(im, 0, 18, 31, 18, ENAM[1])
    if v == 3:
        ball(im, 15, 16, 6, 5, P("#1c1c24", "#54525a", "#8a8684"), 0.0, 0.7)
    if v == 4:
        for k in range(4):
            line(im, 6, 9 + k * 4, 25, 9 + k * 4, BONE[1]), line(im, 6, 10 + k * 4, 25, 10 + k * 4, BONE[5])
    return im


def f_buckled(v):
    r = rnd(330 + v)
    im = f_deck(0)
    for _ in range(3):
        x, y = r.randint(0, 31), r.randint(0, 31)
        a = r.uniform(0, 6.3)
        for k in range(26):
            X, Y = int(x + math.cos(a) * k), int(y + math.sin(a) * k + math.sin(k * 0.6) * 1.5)
            px(im, X, Y, H("#0b0e18")), px(im, X, Y - 1, H("#8e9cb4")), px(im, X, Y + 1, H("#1f2942"))
    for _ in range(2):
        cx, cy = r.randint(5, 26), r.randint(5, 26)
        ball(im, cx, cy, 3, 2, P("#06070d", "#101524"), 0, 1)
        px(im, cx - 3, cy - 2, H("#b9c4d6")), px(im, cx - 2, cy - 3, H("#b9c4d6"))
    speck(im, r, 80, [H("#10141f"), H("#5f4a40")], 110)
    return im


def f_pond():
    n = torus(32, 350, 1.5, 1, 10)
    im = paint(np.clip(0.4 + n * 0.12, 0, 1), P("#12333c", "#1b4a52", "#2a646a", "#468a88", "#8cc4b8"), 0.6)
    r = rnd(351)
    for _ in range(2):
        x, y = r.randint(5, 25), r.randint(5, 25)
        ball(im, x, y, 3, 2, LEAF, 0.4, 0.9)
        px(im, x, y, H("#f8e8f0"))
    return im


def f_stone(v):
    n = torus(64, 360, 1.7, 1, 20)[:32, :32]
    im = paint(np.clip(0.3 + n * 0.08, 0, 1), P("#07070c", "#0f1018", "#191b26", "#262938"), 0.4)
    r = rnd(361 + v)
    for _ in range(3 + v * 4):
        x, y = r.randint(1, 30), r.randint(1, 30)
        px(im, x, y, FIRE[2][:3] + (r.choice([90, 150, 220]),))
    return im


def f_barge(v):
    r = rnd(370 + v)
    im = new()
    rect(im, 0, 0, 31, 31, H("#6a3a30"))
    for y in range(0, 32, 4):
        for x in range(0, 32, 4):
            if (x // 4 + y // 4) % 2:
                line(im, x, y + 1, x + 2, y + 1, H("#8d5645")), line(im, x, y + 2, x + 2, y + 2, H("#48261f"))
            else:
                line(im, x + 1, y, x + 1, y + 2, H("#8d5645")), line(im, x + 2, y, x + 2, y + 2, H("#48261f"))
    line(im, 0, 0, 31, 0, H("#93604e")), line(im, 0, 31, 31, 31, H("#341a16")), line(im, 31, 0, 31, 31, H("#3e211b"))
    n = torus(32, 380 + v * 5, 1.4, 1, 12)
    for y in range(32):
        for x in range(32):
            if n[y, x] > (9 if v == 0 else 1.1):
                px(im, x, y, mix(im.getpixel((x, y)), H("#6b6a6c"), 0.55))
            elif n[y, x] < (-9 if v == 0 else -1.6):
                px(im, x, y, mix(im.getpixel((x, y)), H("#1d1210"), 0.4))
    if v == 3:
        for _ in range(3):
            ball(im, r.randint(5, 26), r.randint(5, 26), 2, 1, P("#1c100e", "#2a1814"))
    return im


# ---- what lies on them ----
def d_skirt(v):
    """What shows under the edge of the plate to the north: 0 and 1 the hull's belly, the rest a broken deck's"""
    r = rnd(400 + v)
    im = new()
    if v < 2 or v > 4:
        pal = BONE if v < 2 else LEAD
        for y in range(11):
            for x in range(32):
                px(im, x, y, shade(pal, 0.42 - y * 0.036))
        for x in range(2 + v % 5 * 3, 32, 8):
            line(im, x, 0, x, 10, shade(pal, 0.08)), line(im, x + 1, 0, x + 1, 9, shade(pal, 0.5))
        line(im, 0, 0, 31, 0, INK), line(im, 0, 6, 31, 6, ENAM[2] if v < 2 else STRAW[1])
        line(im, 0, 11, 31, 11, H("#05060c", 200))
        return im
    edge = [int(6 + 4 * math.sin(x * 0.7 + v * 2) + r.uniform(0, 5)) for x in range(32)]
    for x in range(32):
        for y in range(edge[x]):
            px(im, x, y, shade(IRON, 0.42 - y * 0.03) if y > 1 else INK)
    for x in range(3 + v, 32, 9):
        L = r.randint(12, 24)
        tube(im, x, 1, x + 2, L, IRON, True, 0.1, 0.7)
        px(im, x + 1, L + 1, H("#d8e4f0"))
    for _ in range(3):
        x, y = r.randint(2, 28), 4
        c = r.choice([H("#a8543a"), H("#3e6aa0"), H("#c8a040"), IRON[3]])
        for k in range(r.randint(10, 24)):
            px(im, int(x + math.sin(k * 0.3 + x) * 2.4), y + k, c)
    return im


def d_torn(side, v):
    """Torn plate sticking out over the dark, from the deck on that side"""
    r = rnd(430 + v * 3 + "sew".index(side))
    im = new()
    reach = [0] * 32
    x = 0
    while x < 32:
        w, d = r.randint(3, 7), r.randint(1, 11)
        for k in range(w):
            if x + k < 32:
                reach[x + k] = max(0, int(d * (1 - abs(k - w / 2) / w * 1.3)))
        x += w
    for i in range(32):
        for k in range(reach[i]):
            t = 0.55 - k * 0.03
            c = shade(IRON, t)
            if k == reach[i] - 1:
                c = H("#c4ccd8")
            p = (i, 31 - k) if side == "s" else (31 - k, i) if side == "e" else (k, i)
            px(im, *p, c)
    for _ in range(2):
        i, n = r.randint(3, 28), r.randint(12, 22)
        for k in range(n):
            o = int(i + math.sin(k * 0.35) * 2)
            p = (o, 31 - k) if side == "s" else (31 - k, o) if side == "e" else (k, o)
            px(im, *p, IRON[3] if v else H("#8a4a34"))
    return im


def d_edge(side, bright):
    im = new()
    r = rnd(460 + "nsew".index(side))
    for i in range(32):
        a = (i, 0) if side == "n" else (i, 31) if side == "s" else (31, i) if side == "e" else (0, i)
        b = (i, 1) if side == "n" else (i, 30) if side == "s" else (30, i) if side == "e" else (1, i)
        if bright:
            px(im, *a, H("#e6ecf4") if r.random() < 0.8 else H("#7a8698"))
            if r.random() < 0.55:
                px(im, *b, H("#9aa6b8", 200))
        else:
            px(im, *a, BONE[1] if side in "se" else BONE[5])
            px(im, *b, ENAM[3])
    return im


def blot(seed, reach):
    """How thick a patch is, over a tile: ragged, off the middle, no two alike"""
    r = rnd(seed)
    n = torus(64, seed, 1.5, 2, 24)[:32, :32]
    y, x = np.mgrid[0:32, 0:32]
    a, sx = r.uniform(0, 3.1), r.uniform(0.5, 1)
    u, v = x - r.uniform(12, 20), y - r.uniform(12, 20)
    d = np.hypot((u * math.cos(a) + v * math.sin(a)) * sx, (v * math.cos(a) - u * math.sin(a)) * 1.3)
    edge = np.minimum(np.minimum(x, 31 - x), np.minimum(y, 31 - y))
    return n * 0.8 + 1.1 - d * reach - np.clip(3 - edge, 0, 3) * 0.5


def d_frost(v):
    k = blot(480 + v * 7, 0.11)
    im = new()
    r = rnd(484 + v)
    for j in range(32):
        for i in range(32):
            if k[j, i] > 0.15 and r.random() < 0.35 + k[j, i] * 0.35:
                px(im, i, j, shade(ICE, 0.72 + r.random() * 0.28)[:3] + (int(min(130, 26 + k[j, i] * 70)),))
    for _ in range(2):
        cx, cy = r.randint(9, 23), r.randint(9, 23)
        for a in range(r.randint(3, 5)):
            t = a * 1.1 + v
            line(im, cx, cy, cx + math.cos(t) * r.randint(3, 6), cy + math.sin(t) * r.randint(3, 6), H("#e4f6ff", 80))
    return im


def d_litter(v):
    r = rnd(490 + v)
    im = new()
    for _ in range(4 + v):
        x, y, c = r.randint(3, 24), r.randint(3, 25), r.choice([H("#e6e0cc"), H("#d4ccb4"), H("#c2cad4")])
        w, h, s = r.randint(3, 6), r.randint(3, 5), r.choice([0, 1, -1])
        for j in range(h):
            for i in range(w):
                px(im, x + i + (s if j > h // 2 else 0), y + j, c if j % 2 == 0 or i in (0, w - 1) else mix(c, H("#6a7088"), 0.4))
        line(im, x + 1, y + h, x + w, y + h, H("#0a0c14", 120))
    return im


def d_dust(v):
    k = blot(500 + v * 7, 0.1)
    im = new()
    for j in range(32):
        for i in range(32):
            if k[j, i] > 0.3 and (i + j) % 2 == 0:
                px(im, i, j, H("#b0aeb4", int(min(80, 30 + k[j, i] * 30))))
    return im


def d_cover(side):
    """A cargo hatch let into the barge's deck, flush with it: its boards, and the coaming round it"""
    im = new()
    for y in range(32):
        for x in range(32):
            px(im, x, y, H("#1c1210", 88 if y % 8 not in (0, 7) else 130))
    for y in (1, 9, 17, 25):
        line(im, 0, y, 31, y, H("#c08a70", 60))
    for c in side:
        for i in range(32):
            for q in range(5):
                p = {"n": (i, q), "s": (i, 31 - q), "e": (31 - q, i), "w": (q, i)}.get(c)
                if p:
                    px(im, *p, [H("#3a1a14"), H("#b8684c"), H("#94503c"), H("#7a3e30"), H("#2a1410")][q])
            if i % 8 == 4:
                p = {"n": (i, 2), "s": (i, 29), "e": (29, i), "w": (2, i)}.get(c)
                if p:
                    px(im, *p, H("#e0b08c"))
    return im


def d_gunwale(side):
    """The lip round the barge's deck, painted in stripes a long time ago"""
    im = new()
    for i in range(32):
        for q in range(7):
            p = {"n": (i, q), "s": (i, 31 - q), "e": (31 - q, i), "w": (q, i)}[side]
            c = LEAD[4] if q == 0 else INK if q == 6 else ((STRAW[2] if ((i + q) // 8) % 2 else IRON[1]) if q > 1 else LEAD[3])
            px(im, *p, c)
    return im


def d_pipe(sides):
    """A trunk pipe laid over the grating"""
    im = new()
    for s in sides:
        dx, dy = {"n": (0, -1), "s": (0, 1), "e": (1, 0), "w": (-1, 0)}[s]
        for k in range(17):
            for w in range(-5, 6):
                x, y = (16 + w, 16 + dy * k) if dy else (16 + dx * k, 16 + w)
                c = shade(LINEN, 0.75 - abs(w + 2) * 0.1) if abs(w) < 5 else INK
                if k in (8, 9, 10) and abs(w) < 6:
                    c = shade(BRASS, 0.8 - abs(w + 2) * 0.1)
                px(im, min(31, x), min(31, y), c)
    if len(sides) != 2 or set(sides) not in ({"n", "s"}, {"e", "w"}):
        ball(im, 16, 16, 7.4, 7.4, LINEN, 0.25, 0.95)
    return im


def d_way(kind, sides):
    """A walk over the open, joined on the sides it has"""
    im = new()
    arms = {"n": (0, -1), "s": (0, 1), "e": (1, 0), "w": (-1, 0)}
    for s in sides:
        dx, dy = arms[s]
        for k in range(17):
            cx, cy = 16 + dx * k, 16 + dy * k
            if kind == "gantry":
                for w in range(-8, 9):
                    x, y = (cx + w, cy) if dy else (cx, cy + w)
                    edge = abs(w) >= 7
                    c = IRON[4] if edge else (IRON[1] if (k % 4 in (1, 2)) and w % 4 in (1, 2) else IRON[3])
                    px(im, min(31, x), min(31, y), c)
                if not dy:
                    for q in range(1, 5):
                        px(im, min(31, cx), min(31, cy + 8 + q), shade(IRON, 0.3 - q * 0.05))
            elif kind == "rib":
                for w in range(-7, 8):
                    x, y = (cx + w, cy) if dy else (cx, cy + w)
                    t = 0.78 - (w + 7) / 14 * 0.42
                    if k % 8 == 0 and abs(w) < 6:
                        t -= 0.22
                    px(im, min(31, x), min(31, y), shade(BONE, t))
                    if abs(w) == 7:
                        px(im, min(31, x), min(31, y), BONE[0])
                if not dy:
                    for q in range(1, 7):
                        px(im, min(31, cx), min(31, cy + 7 + q), shade(BONE, 0.2 - q * 0.02))
            else:
                # Three cables laid together, tied every so often, with a hand line
                for j, o in enumerate((-5, 0, 5)):
                    for w in range(-2, 3):
                        q = o + w + int(round(math.sin(k * 0.39 + j * 2) * 0.8))
                        x, y = (cx + q, cy) if dy else (cx, cy + q)
                        t = 0.75 - (w + 2) * 0.17 + (0.1 if (k + w) % 3 == 0 else 0)
                        px(im, min(31, x), min(31, y), shade([IRON, LEAD, ENAM][j], t))
                if k in (5, 13):
                    for w in range(-8, 9):
                        x, y = (cx + w, cy) if dy else (cx, cy + w)
                        px(im, min(31, x), min(31, y), BRASS[3] if abs(w) < 8 else BRASS[1])
    if kind != "cable":
        c = 8 if kind == "gantry" else 7
        block(im, 16 - c, 16 - c, 16 + c, 16 + c, 0, IRON if kind == "gantry" else BONE, 0.55 if kind == "gantry" else 0.66)
        for a, b in ((-4, -4), (4, -4), (-4, 4), (4, 4)):
            px(im, 16 + a, 16 + b, INK), px(im, 16 + a, 15 + b, BONE[5])
    else:
        ball(im, 16, 16, 7, 6, IRON, 0.2, 0.9)
        rect(im, 11, 15, 21, 17, BRASS[2]), line(im, 11, 15, 21, 15, BRASS[4])
    return im


def sheet_floor():
    st = []
    for name, fn, n in (("deck", f_deck, 4), ("brick", f_brick, 4), ("mat", f_mat, 3), ("tile", f_tile, 3), ("board", f_board, 3), ("star", f_star, 4), ("grate", f_grate, 2), ("hold", f_hold, 2), ("soil", f_soil, 3), ("grass", f_grass, 3), ("skin", f_skin, 5), ("buckled", f_buckled, 4), ("stone", f_stone, 2), ("barge", f_barge, 4)):
        st += [(f"{name}{v}", 1, [fn(v)], None) for v in range(n)]
    st += [(f"deadgrass{v}", 1, [f_grass(v, RIME, 290)], None) for v in range(3)]
    st.append(("pond0", 1, [f_pond()], None))
    st += [(f"skirt{v}", 1, [d_skirt(v)], None) for v in range(7)]
    st += [(f"torn_{s}{v}", 1, [d_torn(s, v)], None) for s in "sew" for v in range(3)]
    st += [(f"{k}_{s}", 1, [d_edge(s, k == "lip")], None) for k in ("lip", "rim") for s in "nsew"]
    st += [(f"{k}{v}", 1, [f(v)], None) for k, f in (("frost", d_frost), ("litter", d_litter), ("dust", d_dust)) for v in range(6)]
    st += [(f"cover_{k}", 1, [d_cover(k)], None) for k in ("nw", "n", "ne", "w", "c", "e", "sw", "s", "se")] + [(f"gun_{k}", 1, [d_gunwale(k)], None) for k in "nsew"]
    for m in range(1, 16):
        s = "".join(c for i, c in enumerate("nsew") if m >> i & 1)
        st += [(f"{k}_{s}", 1, [d_way(k, s)], None) for k in ("cable", "rib", "gantry")] + [(f"pipe_{s}", 1, [d_pipe(s)], None)]
    write("vigil_floor", 32, 32, st)


# ================= walls =================
FACE = 11


def noise32(seed, k=1.4):
    return torus(32, seed, k, 1, 14)


def wall_piece(kind, n, s, e, w, diag):
    """A whole tile of wall, open on the sides that aren't joined; `diag` is the corner missing between two that are"""
    y, x = np.mgrid[0:32, 0:32]
    up = 31 - y
    k = np.full((32, 32), 99)
    if not n:
        k = np.minimum(k, y)
    if not w:
        k = np.minimum(k, x)
    if not e:
        k = np.minimum(k, 31 - x)
    face = np.zeros((32, 32), bool)
    if not s:
        face = up < FACE
        k = np.where(face, k, np.minimum(k, up - FACE))
    if diag == "nw":
        k = np.minimum(k, np.maximum(x, y))
    if diag == "ne":
        k = np.minimum(k, np.maximum(31 - x, y))
    if diag == "sw":
        k = np.minimum(k, np.where(up >= FACE, np.maximum(x, up - FACE), x))
    if diag == "se":
        k = np.minimum(k, np.where(up >= FACE, np.maximum(31 - x, up - FACE), 31 - x))
    g = noise32(600) * 0.03
    pal = {"hull": BONE, "inner": ENAM, "glass": ICE, "barge": LEAD}[kind]
    out = np.zeros((32, 32, 4), dtype=np.uint8)
    pal_a = lambda t, p=pal: np.array([[shade(p, float(v)) for v in row] for row in t], dtype=np.uint8)
    if kind == "hull":
        t = 0.66 + g
        t = np.where((x % 16 == 15) | (y % 16 == 15), t - 0.2, t)
        t = np.where((x % 16 == 0) | (y % 16 == 0), t + 0.1, t)
        t = np.where((x % 16 == 3) & (y % 16 == 3) | (x % 16 == 12) & (y % 16 == 12), 0.25, t)
    elif kind == "inner":
        t = 0.36 + g
        t = np.where((x + y) % 16 == 0, t - 0.09, t)
        t = np.where((x - y) % 16 == 0, t - 0.09, t)
    elif kind == "glass":
        t = 0.36 + g * 1.5 + np.where((x + y) % 32 < 7, 0.2, 0) + np.where((x + y) % 32 == 10, 0.18, 0)
    else:
        t = 0.45 + g * 2.4
        t = np.where((y % 8 == 7), t - 0.16, t)
    t = np.where(k == 0, 0.0, t)
    t = np.where((k == 1), 0.96, t)
    t = np.where((k == 2), 0.74, t)
    t = np.where((k == 3), 0.2, t)
    out = pal_a(t)
    if kind == "hull":
        out[(k == 5) | (k == 6)] = ENAM[3]
        out[k == 7] = ENAM[1]
    if kind == "inner":
        out[k == 1] = BONE[4]
        out[k == 2] = BONE[3]
        out[k == 3] = BONE[1]
    if kind == "glass":
        for q, c in ((0, BONE[0]), (1, BONE[5]), (2, BONE[4]), (3, BONE[2])):
            out[k == q] = c
        ribs = (x % 16 == 0) & (k > 3)
        out[ribs] = BONE[4]
        out[(x % 16 == 1) & (k > 3)] = BONE[2]
    if kind == "barge":
        out[k == 1] = LEAD[4]
        out[(k == 2)] = H("#d8a83c")
    if face.any():
        f = 0.44 - (FACE - 1 - up) * 0.018 + g
        if kind == "hull":
            f = np.where(x % 8 == 7, f - 0.2, f)
        if kind == "inner":
            f = f + 0.12
        if kind == "glass":
            f = 0.55 + np.where((x + up) % 16 < 4, 0.25, 0)
        fa = pal_a(f)
        if kind == "inner":
            # The rail, worn to a waist, on brass brackets
            fa[(up == 6)] = APPLE[5]
            fa[(up == 5)] = APPLE[3]
            fa[(up == 4)] = ENAM[0]
            fa[((up == 6) | (up == 5) | (up == 7)) & (x % 16 == 7)] = BRASS[3]
            fa[(up == 6) & (x % 16 > 9) & (x % 16 < 14)] = APPLE[4]
            fa[(up <= 1)] = IRON[1]
        if kind == "hull":
            fa[(up == 7) | (up == 6)] = ENAM[2]
            fa[(up == 3) & (x % 8 == 3)] = BONE[5]
        if kind == "glass":
            fa[(x % 16 < 2)] = BONE[3]
            fa[(up <= 1)] = BONE[1]
        if kind == "barge":
            fa[(x % 8 == 2)] = LEAD[1]
            fa[(up == 8)] = H("#d8a83c")
        fa[up == FACE - 1] = INK
        fa[up == 0] = INK
        if not w:
            fa[x == 0] = INK
        if not e:
            fa[x == 31] = INK
        out = np.where(face[..., None], fa, out)
    return Image.fromarray(out.astype(np.uint8), "RGBA")


def sheet_walls():
    sides = {1: ("n", "w"), 2: ("n", "e"), 3: ("s", "w"), 4: ("s", "e")}
    at = {1: (0, 0), 2: (16, 0), 3: (0, 16), 4: (16, 16)}
    for kind in ("hull", "inner", "glass", "barge"):
        def quarter(i, joined, diag):
            J = {c: c in joined or c not in sides[i] for c in "nsew"}
            im = wall_piece(kind, J["n"], J["s"], J["e"], J["w"], diag)
            o = new()
            X, Y = at[i]
            o.paste(im.crop((X, Y, X + 16, Y + 16)), (X, Y))
            return o
        st = []
        for i, (v, h) in sides.items():
            for name, j, d in ((f"{i}-i", "", None), (f"{i}-{v}", v, None), (f"{i}-{h}", h, None), (f"{i}-{v}{h}", v + h, v + h), (f"{i}-f", v + h, None)):
                st.append((name, 1, [quarter(i, j, d)], None))
        st.append(("whole", 1, [wall_piece(kind, False, False, False, False, None)], None))
        write(f"vigil_wall_{kind}", 32, 32, st)
    # Between the hulls: ribs, lagging and pipe, in the dark
    n = torus(128, 640, 1.5, 1, 50)
    im = paint(np.clip(0.3 + n * 0.09, 0, 1), P("#07080f", "#0d101b", "#151a2a", "#1e2538", "#2a3248"), 0.6)
    r = rnd(641)
    for y in (12, 76):
        for x in range(128):
            for w in range(9):
                px(im, x, y + w, shade(P("#1c1820", "#3a3236", "#564a48"), 0.8 - w * 0.09 + (0.12 if (x + w) % 7 == 0 else 0)))
    for y in (44, 104):
        for x in range(128):
            for w in range(5):
                px(im, x, y + w, shade(IRON, 0.42 - w * 0.07))
        for x in range(10, 128, 32):
            rect(im, x, y - 1, x + 3, y + 5, IRON[2])
    for x in (6, 38, 70, 102):
        for y in range(128):
            for w in range(6):
                px(im, x + w, y, shade(BONE, 0.24 - w * 0.03))
            if y % 16 == 5:
                px(im, x + 2, y, BONE[2])
    for _ in range(9):
        x, y = r.randint(14, 110), r.randint(20, 120)
        for k in range(r.randint(5, 9)):
            line(im, x + k * 2, y, x + k * 2 + r.randint(-1, 1), y + 2, H("#8a8478", 120))
    write("vigil_hollow", 32, 32, [(f"hollow_{i}_{j}", 1, [im.crop((i * 32, (3 - j) * 32, i * 32 + 32, (3 - j) * 32 + 32))], None) for i in range(4) for j in range(4)])



# ================= what stands in her =================
def one(fn, *a):
    """A thing drawn on one tile, inked round"""
    im = new()
    fn(im, *a)
    return outline(im, INK)


def two(fn, *a):
    im = new(32, 64)
    fn(im, *a)
    return outline(im, INK)


def legs(im, x0, x1, y0, y1, pal=APPLE):
    for x in (x0, x1 - 1):
        rect(im, x, y0, x + 1, y1, shade(pal, 0.25))


def t_table(im, laid=0):
    legs(im, 3, 28, 22, 29)
    wood(im, 2, 8, 29, 20, 3, 0.62)
    rect(im, 2, 21, 29, 23, shade(APPLE, 0.3))
    line(im, 2, 8, 29, 8, APPLE[5])
    if laid == 0:
        for x, y in ((8, 12), (21, 16)):
            ball(im, x, y, 3, 2, APPLE, 0.35, 0.5), ball(im, x, y, 2, 1, APPLE, 0.6, 0.7)
    if laid == 1:
        rect(im, 11, 8, 20, 23, ENAM[4]), line(im, 11, 8, 11, 23, ENAM[5]), line(im, 20, 8, 20, 23, ENAM[2])
        for x, y in ((7, 12), (24, 12), (7, 17), (24, 17)):
            ball(im, x, y, 3.4, 2.4, LINEN, 0.5, 1), ball(im, x, y, 2.2, 1.4, FIRE, 0.3, 0.6)
            line(im, x + 1, y - 1, x + 3, y - 5, IRON[5])
        tube(im, 14, 5, 17, 13, BRASS), px(im, 15, 3, BRASS[3]), px(im, 15, 4, BRASS[3])
    if laid == 2:
        rect(im, 9, 9, 22, 19, APPLE[4]), line(im, 9, 9, 22, 9, APPLE[5])
        for i in range(10, 22, 3):
            line(im, i, 9, i, 19, APPLE[1])
        for j in range(10, 19, 3):
            line(im, 9, j, 22, j, APPLE[1])
        r = rnd(5)
        for i in range(10, 23, 3):
            for j in range(10, 20, 3):
                if r.random() < 0.6:
                    c = r.random() < 0.5
                    rect(im, i - 1, j - 1, i, j, BONE[5] if c else INK), px(im, i - 1, j - 1, H("#ffffff") if c else IRON[3])


def t_stool(im):
    legs(im, 10, 21, 18, 26), rect(im, 15, 19, 16, 27, APPLE[1])
    ball(im, 15.5, 16, 7, 4.4, APPLE, 0.4, 0.95)


def t_armchair(im):
    block(im, 5, 6, 26, 27, 8, PLUSH, 0.55, 0.3)
    rect(im, 5, 4, 26, 11, shade(PLUSH, 0.62)), line(im, 6, 3, 25, 3, PLUSH[4])
    ball(im, 15.5, 17, 7, 4, PLUSH, 0.25, 0.7)
    for x in (4, 24):
        block(im, x, 10, x + 3, 27, 10, PLUSH, 0.75, 0.42)
    for x in (9, 15, 21):
        px(im, x, 7, PLUSH[0])


def t_bunk(im):
    for x in (3, 27):
        rect(im, x, 8, x + 1, 61, APPLE[2]), line(im, x, 8, x, 61, APPLE[4])
    for y, c in ((18, ENAM), (42, PLUSH)):
        rect(im, 5, y, 26, y + 9, shade(LINEN, 0.75)), rect(im, 12, y, 26, y + 9, shade(c, 0.5))
        line(im, 12, y, 26, y, shade(c, 0.85)), line(im, 12, y, 12, y + 9, LINEN[4])
        ball(im, 8, y + 4, 3, 3, LINEN, 0.6, 1)
        wood(im, 3, y + 10, 28, y + 14, y, 0.5)
        for x in range(15, 26, 4):
            line(im, x, y + 2, x, y + 8, shade(c, 0.3))
    line(im, 24, 0, 24, 18, APPLE[3])
    for i in range(7):
        line(im, 17 + i // 3, 1 + i, 23, 1 + i, PLUSH[3] if i % 3 else LINEN[4])
    for i in range(4, 17, 3):
        px(im, 5 + i, 14 + int(math.sin(i) * 1.5), STRAW[3])


def t_bed(im):
    block(im, 6, 3, 25, 29, 4, APPLE, 0.6, 0.3)
    rect(im, 8, 5, 23, 24, shade(LINEN, 0.8)), rect(im, 9, 6, 22, 10, LINEN[4]), line(im, 9, 10, 22, 10, LINEN[1])
    for j in range(12, 25):
        for i in range(8, 24):
            a, b = (i - 8) // 4, (j - 12) // 4
            px(im, i, j, shade([ENAM, PLUSH, STRAW, LEAF][(a * 2 + b * 3) % 4], 0.62 if (i + j) % 5 else 0.5))
    line(im, 8, 12, 23, 12, LINEN[4])


def t_cradle(im):
    for x in range(5, 27):
        y = 26 + int(((x - 16) / 11) ** 2 * -4)
        px(im, x, y, APPLE[3]), px(im, x, y + 1, APPLE[1])
    wood(im, 6, 11, 25, 23, 8, 0.55), rect(im, 8, 11, 23, 16, LINEN[3]), rect(im, 14, 12, 23, 17, ENAM[4])
    for y in range(4, 13):
        w = int(math.sqrt(max(0, 81 - (y - 13) ** 2)) * 0.7)
        line(im, 9 - w // 2 + 1, y, 9 + w // 2, y, shade(APPLE, 0.7 - y * 0.02))


def shelves(im, y0, y1, pal=APPLE, back=0.16):
    wood(im, 2, y0, 29, y1, 12, 0.5)
    rect(im, 4, y0 + 2, 27, y1 - 4, shade(pal, back))


def t_shelf(im):
    shelves(im, 8, 61)
    r = rnd(20)
    for y in (22, 34, 46, 57):
        rect(im, 4, y, 27, y + 1, APPLE[4])
        x = 5
        while x < 25:
            w, h = r.randint(2, 4), r.randint(4, 8)
            c = r.choice([ENAM, LEAF, FIRE, LINEN, PLUSH, BRASS])
            if r.random() < 0.85:
                tube(im, x, y - h, x + w, y - 1, c, True, 0.3, 0.9), line(im, x, y - h, x + w, y - h, LINEN[2])
            x += w + 2


def books(im, y0, y1, step, seed, cols, pal=APPLE, h=9):
    shelves(im, y0, y1, pal)
    r = rnd(seed)
    for y in range(y0 + 2 + h, y1 - 3, step):
        rect(im, 4, y, 27, y + 1, pal[4])
        x = 4
        while x < 27:
            w, q, c = r.choice([1, 1, 2]), h - r.randint(0, 2), r.choice(cols)
            t = r.uniform(0.35, 0.75)
            if r.random() < 0.94:
                rect(im, x, y - q, min(27, x + w - 1), y - 1, shade(c, t)), px(im, x, y - q + 2, BRASS[3])
                line(im, min(27, x + w - 1), y - q, min(27, x + w - 1), y - 1, shade(c, t - 0.25))
            x += w


def t_stove(im):
    tube(im, 13, 0, 18, 30, IRON, True, 0.1, 0.8), rect(im, 11, 10, 20, 12, IRON[3])
    block(im, 5, 34, 26, 58, 17, IRON, 0.5, 0.26)
    panel(im, 9, 45, 22, 54, IRON, 0.12), line(im, 12, 49, 19, 49, IRON[4])
    legs(im, 6, 25, 58, 61, IRON)
    ball(im, 16, 33, 6, 5, BRASS, 0.2, 1), line(im, 22, 32, 25, 29, BRASS[3]), line(im, 12, 27, 20, 27, IRON[4]), px(im, 16, 28, BRASS[4])


def t_wardrobe(im):
    block(im, 3, 8, 28, 61, 48, APPLE, 0.75, 0.48)
    for x in (5, 17):
        panel(im, x, 17, x + 9, 34, APPLE, 0.42), panel(im, x, 38, x + 9, 56, APPLE, 0.42)
    line(im, 15, 14, 15, 60, APPLE[0]), px(im, 13, 36, BRASS[4]), px(im, 18, 36, BRASS[4])
    rect(im, 19, 44, 22, 59, ENAM[3]), line(im, 19, 44, 19, 59, ENAM[4])


def clockface(im, x, y, q):
    ball(im, x, y, q, q, BRASS, 0.3, 1), ball(im, x, y, q - 1.3, q - 1.3, LINEN, 0.8, 1)
    line(im, x, y, x + q * 0.35, y + q * 0.45, INK), line(im, x, y, x + q * 0.62, y - q * 0.3, INK)


def t_clock(im):
    block(im, 9, 6, 22, 61, 52, APPLE, 0.7, 0.42)
    line(im, 11, 4, 20, 4, APPLE[4]), px(im, 15, 3, BRASS[4]), px(im, 16, 3, BRASS[4])
    clockface(im, 15.5, 16, 6)
    panel(im, 12, 26, 19, 50, APPLE, 0.1), line(im, 15, 27, 17, 41, BRASS[2]), ball(im, 17.5, 43, 2.6, 2.6, BRASS, 0.4, 1)


def t_plant(im):
    tube(im, 11, 20, 20, 28, LEAD, True, 0.2, 0.9), rect(im, 10, 19, 21, 20, LEAD[3])
    for a, n in ((-0.4, 12), (0.1, 15), (0.5, 14), (0.9, 11), (-0.9, 8)):
        for k in range(n):
            x, y = 16 + math.sin(a) * k + k * k * 0.025, 19 - k * 0.95 + k * k * 0.03
            px(im, int(x), int(y), EARTH[4] if k % 4 else STRAW[1])
            if k > 5 and k % 3 == 0:
                px(im, int(x) + 1, int(y) + 1, STRAW[1]), px(im, int(x) + 1, int(y) + 2, STRAW[0])


def t_horse(im):
    for x in (9, 21):
        ball(im, x, 26, 3, 3, PLUSH, 0.3, 0.9), px(im, x, 26, BRASS[4])
    rect(im, 6, 23, 25, 24, APPLE[2])
    for x in (10, 19):
        rect(im, x, 17, x + 2, 23, LINEN[2])
    ball(im, 15.5, 15, 7.5, 4, LINEN, 0.35, 0.95), line(im, 8, 13, 5, 18, STRAW[2])
    for k in range(7):
        rect(im, 20 + k // 3, 13 - k, 23 + k // 3, 13 - k, LINEN[3])
    ball(im, 25, 7, 3.4, 2.2, LINEN, 0.4, 0.9), line(im, 20, 5, 19, 12, STRAW[2]), px(im, 25, 6, INK)
    for x, y in ((12, 14), (16, 16), (14, 12)):
        ball(im, x, y, 1.3, 1.3, ENAM, 0.6, 0.8)
    rect(im, 14, 11, 17, 13, PLUSH[3])


def t_loom(im):
    legs(im, 4, 27, 21, 29), wood(im, 3, 11, 28, 20, 31, 0.6), line(im, 3, 21, 28, 21, APPLE[1])
    block(im, 17, 3, 25, 13, 6, IRON, 0.5, 0.22), rect(im, 9, 4, 17, 7, IRON[1]), rect(im, 9, 7, 10, 12, IRON[2]), line(im, 9, 4, 24, 4, BRASS[3])
    ball(im, 27, 8, 2.6, 3.4, IRON, 0.3, 0.9)
    for y in range(13, 26):
        line(im, 4 + (y > 20), y, 14 - (y - 13) // 4, y, shade(ENAM, 0.72 - (y - 13) * 0.03))


def t_sink(im):
    tube(im, 13, 18, 18, 29, LINEN, True, 0.2, 0.8)
    ball(im, 15.5, 15, 10, 6, LINEN, 0.4, 1), ball(im, 15.5, 14, 7.6, 3.8, P("#6d8494", "#b8d0dc"), 0, 1)
    rect(im, 14, 5, 16, 11, BRASS[3]), line(im, 14, 5, 14, 11, BRASS[4]), rect(im, 11, 6, 19, 7, BRASS[2]), rect(im, 21, 11, 23, 12, STRAW[4])


def t_portrait(im):
    """Hung on a board against the wall"""
    rect(im, 1, 4, 30, 25, APPLE[1]), line(im, 1, 4, 30, 4, APPLE[3])
    r = rnd(40)
    for j in range(2):
        for i in range(4):
            x, y = 3 + i * 7, 6 + j * 10
            rect(im, x, y, x + 5, y + 7, BRASS[2]), rect(im, x + 1, y + 1, x + 4, y + 6, BONE[4])
            rect(im, x + 2, y + 2, x + 3, y + 4, BONE[1]), px(im, x + 3 + (r.random() < 0.3), y + 3, BONE[1]), line(im, x + 1, y + 6, x + 4, y + 6, BONE[2])


def rug():
    im = new()
    cols = [PLUSH[2], ENAM[3], STRAW[2], LEAF[2], LINEN[1], PLUSH[1], ENAM[1]]
    for y in range(32):
        for x in range(32):
            d = math.hypot((x - 15.5) / 15, (y - 15.5) / 12)
            if d <= 1:
                c = cols[int(d * 7 + 0.3) % 7]
                px(im, x, y, mix(c, INK, 0.18 if (x * 3 + y * 5) % 7 < 2 else 0))
    return outline(im, H("#1a1418"))


def t_lamppost(im, lit):
    rect(im, 12, 57, 19, 61, IRON[2]), line(im, 12, 57, 19, 57, IRON[4]), rect(im, 14, 52, 17, 57, IRON[3])
    tube(im, 15, 18, 16, 53, ENAM, True, 0.4, 0.9), rect(im, 13, 34, 18, 35, BRASS[3])
    rect(im, 11, 17, 20, 18, IRON[3])
    for y in range(6, 17):
        w = 5 - abs(y - 11) // 4
        line(im, 15 - w, y, 16 + w, y, shade(COLD if lit else IRON, (0.75 if lit else 0.2) - abs(y - 11) * 0.03))
    if lit:
        ball(im, 15.5, 11, 3, 4, COLD, 0.8, 1)
    line(im, 10, 6, 10, 17, IRON[2]), line(im, 21, 6, 21, 17, IRON[2]), line(im, 15, 5, 15, 17, IRON[2])
    for k in range(5):
        line(im, 10 + k, 5 - k, 21 - k, 5 - k, IRON[3 if k % 2 else 2])
    if not lit:
        line(im, 12, 8, 14, 14, IRON[4])


def t_bench(im):
    legs(im, 4, 27, 20, 27, IRON), wood(im, 2, 14, 29, 20, 50, 0.6, 3), wood(im, 2, 5, 29, 10, 51, 0.5, 3)
    for x in (4, 26):
        rect(im, x, 5, x + 1, 20, IRON[3])
    for x in range(7, 25, 4):
        line(im, x, 7, x + 2, 7, APPLE[1])


def t_stall(im, v):
    for x in (3, 27):
        rect(im, x, 14, x + 1, 60, APPLE[2])
    c = [LEAF, ENAM, PLUSH][v]
    for x in range(1, 31):
        s = (x // 5) % 2
        for y in range(6, 20):
            px(im, x, y, shade(LINEN if s else c, (0.85 if s else 0.65) - (y - 6) * 0.015))
        d = int(abs(math.sin((x - 1) * math.pi / 5)) * 3)
        for y in range(20, 21 + d):
            px(im, x, y, shade(LINEN if s else c, 0.45))
    wood(im, 2, 38, 29, 47, 60 + v, 0.62), rect(im, 2, 48, 29, 58, APPLE[1])
    for x in range(5, 29, 6):
        line(im, x, 48, x, 58, APPLE[0])
    r = rnd(62 + v)
    if v == 0:
        for i in range(5):
            for j in range(2):
                rect(im, 4 + i * 5, 39 + j * 4, 7 + i * 5, 41 + j * 4, LINEN[3]), px(im, 5 + i * 5, 40 + j * 4, r.choice([PLUSH[3], LEAF[4], FIRE[2]]))
    if v == 1:
        for x in (4, 9, 18, 22, 25):
            rect(im, x, 36, x + 2, 42, EARTH[3]), rect(im, x, 42, x + 4, 44, EARTH[2]), px(im, x + 1, 37, EARTH[4])
    if v == 2:
        rect(im, 4, 39, 20, 44, APPLE[1])
        for x in range(6, 20, 4):
            ball(im, x, 41, 2, 2, FIRE, 0.1, 0.35)
        block(im, 22, 36, 28, 44, 5, BRASS, 0.8, 0.4), line(im, 24, 37, 26, 37, INK)


def t_notices(im):
    for x in (4, 26):
        rect(im, x, 14, x + 1, 61, APPLE[2])
    rect(im, 2, 14, 29, 43, APPLE[3]), rect(im, 4, 16, 27, 41, STRAW[1]), line(im, 2, 12, 29, 12, APPLE[4]), line(im, 1, 13, 30, 13, APPLE[2])
    r = rnd(70)
    for _ in range(11):
        x, y, w, h = r.randint(5, 20), r.randint(17, 33), r.randint(4, 7), r.randint(4, 7)
        c = r.choice([LINEN[4], BONE[4], LINEN[3], H("#e8d49a"), H("#bcd0e0")])
        rect(im, x, y, x + w, y + h, c), px(im, x + w // 2, y, PLUSH[3]), line(im, x + 1, y + h + 1, x + w, y + h + 1, STRAW[0])
        for q in range(y + 2, y + h, 2):
            line(im, x + 1, q, x + w - 1, q, mix(c, INK, 0.4))


def t_cart(im):
    for x in (9, 23):
        ball(im, x, 25, 5, 5, APPLE, 0.2, 0.7), ball(im, x, 25, 3, 3, APPLE, 0.0, 0.15), line(im, x - 4, 25, x + 4, 25, APPLE[3]), line(im, x, 21, x, 29, APPLE[3])
    wood(im, 3, 13, 28, 22, 80, 0.55), line(im, 28, 14, 31, 11, APPLE[3])
    for x in (4, 11, 18):
        tube(im, x, 7, x + 5, 17, IRON, True, 0.3, 1), rect(im, x + 1, 4, x + 4, 7, IRON[4]), line(im, x + 1, 4, x + 4, 4, IRON[5])


def t_tubplant(im):
    tube(im, 7, 17, 24, 28, APPLE, True, 0.15, 0.8), rect(im, 7, 19, 24, 20, IRON[3]), rect(im, 7, 26, 24, 26, IRON[3]), ball(im, 15.5, 17, 8.5, 3, EARTH, 0.3, 0.7)
    r = rnd(90)
    for _ in range(13):
        x, h = r.randint(8, 23), r.randint(6, 13)
        line(im, x, 17, x + r.randint(-2, 2), 17 - h, LEAF[1])
        ball(im, x, 17 - h, 1.8, 1.8, PLUSH, 0.5, 1)


def t_postbox(im):
    tube(im, 9, 6, 22, 28, ENAM, True, 0.2, 0.9), ball(im, 15.5, 6, 7, 3.4, ENAM, 0.5, 1), rect(im, 8, 8, 23, 9, ENAM[1])
    rect(im, 11, 12, 20, 13, INK), rect(im, 12, 16, 19, 21, BONE[4]), line(im, 13, 18, 18, 18, BONE[1]), line(im, 13, 20, 17, 20, BONE[1]), rect(im, 8, 27, 23, 29, IRON[1])


def t_desk_small(im):
    legs(im, 7, 24, 19, 27), wood(im, 5, 10, 26, 19, 100, 0.66), line(im, 5, 20, 26, 20, APPLE[1]), line(im, 5, 10, 26, 10, APPLE[5])
    ball(im, 23, 12, 1.6, 1.4, ENAM, 0.0, 0.3), rect(im, 9, 12, 18, 17, IRON[2]), line(im, 11, 14, 15, 14, LINEN[3]), line(im, 11, 16, 13, 15, LINEN[3])
    line(im, 20, 15, 22, 17, APPLE[1]), line(im, 22, 15, 20, 17, APPLE[1])


def t_blackboard(im):
    for x in (4, 26):
        rect(im, x, 40, x + 1, 61, APPLE[2])
    rect(im, 1, 10, 30, 41, APPLE[3]), line(im, 1, 10, 30, 10, APPLE[5]), rect(im, 3, 12, 28, 38, H("#1d2f2c")), rect(im, 2, 40, 29, 42, APPLE[2])
    r = rnd(110)
    for y in range(15, 36, 3):
        x = 5
        while x < 25:
            w = r.randint(1, 4)
            line(im, x, y, min(26, x + w), y + r.choice([0, 0, -1]), H("#c8d4cc", 190))
            x += w + 2
    rect(im, 12, 39, 14, 39, LINEN[4]), rect(im, 20, 39, 23, 39, PLUSH[2])


def t_frieze(im):
    rect(im, 0, 12, 31, 42, H("#24386a")), line(im, 0, 12, 31, 12, STRAW[3]), line(im, 0, 42, 31, 42, STRAW[3])
    ball(im, 16, 26, 6, 6, FIRE, 0.5, 0.75)
    for a in range(8):
        line(im, 16 + math.cos(a * 0.785) * 7, 26 + math.sin(a * 0.785) * 7, 16 + math.cos(a * 0.785) * 9, 26 + math.sin(a * 0.785) * 9, FIRE[2])
    for i, (x, y) in enumerate(((4, 17), (12, 15), (25, 16), (28, 25), (26, 36), (17, 39), (7, 37), (3, 28))):
        ball(im, x, y, 2.4, 2.4, [PLUSH, LEAF, ICE, STRAW, LEAD, LINEN, ENAM, LEAF][i], 0.6, 0.85), px(im, x - 1, y, INK), px(im, x + 1, y, INK)
    ball(im, 10, 25, 2.6, 2.6, LEAF, 0.7, 1), px(im, 9, 25, INK), px(im, 11, 25, INK), line(im, 7, 23, 6, 21, LEAF[5])
    for x in range(3, 30, 3):
        rect(im, x, 46, x + 1, 47, STRAW[3])


def t_globe(im):
    legs(im, 9, 22, 21, 28), rect(im, 8, 20, 23, 22, APPLE[3])
    def land(u, v, t):
        return shade(LEAF, t * 0.8 + 0.15) if math.sin(u * 5 + 1) + math.cos(v * 6 + u * 2) > 0.7 else shade(ENAM, t * 0.8 + 0.2)
    ball(im, 15.5, 12, 8.5, 8.5, ENAM, 0.1, 1, land)
    for a in range(-9, 10):
        px(im, int(15.5 + math.cos(a / 6) * 10), int(12 + math.sin(a / 6) * 10), BRASS[3])
    px(im, 14, 9, PLUSH[4])


def t_cot(im, used):
    legs(im, 7, 24, 22, 29, IRON)
    block(im, 6, 3, 25, 26, 3, IRON, 0.7, 0.4), rect(im, 8, 4, 23, 22, LINEN[3])
    rect(im, 9, 5, 22, 9, LINEN[4]), line(im, 9, 10, 22, 10, LINEN[1])
    if used:
        ball(im, 15.5, 7, 2.6, 2.4, APPLE, 0.1, 0.3)
        for y in range(10, 23):
            w = 6 - abs(y - 14) // 5
            line(im, 15 - w, y, 16 + w, y, shade(ENAM, 0.7 - (y % 4) * 0.06))
    else:
        rect(im, 9, 17, 22, 21, ENAM[4]), line(im, 9, 17, 22, 17, ENAM[5]), line(im, 9, 19, 22, 19, ENAM[2])


def t_drip(im):
    line(im, 16, 10, 16, 58, IRON[5]), line(im, 15, 10, 15, 58, IRON[3]), line(im, 10, 60, 22, 60, IRON[4]), line(im, 11, 61, 11, 61, IRON[2]), line(im, 10, 10, 20, 10, IRON[4])
    for y in range(12, 25):
        line(im, 8, y, 13, y, shade(LINEN, 0.8 - (y - 12) * 0.03))
    line(im, 10, 14, 11, 24, INK)
    for k in range(20):
        px(im, int(10 - math.sin(k * 0.16) * 3), 25 + k, LINEN[2])


def t_medcase(im):
    block(im, 3, 10, 28, 61, 47, LINEN, 0.85, 0.55)
    for x in (5, 17):
        rect(im, x, 18, x + 9, 44, H("#3b5a5c")), rect(im, x, 47, x + 9, 58, LINEN[2]), rect(im, x + 3, 52, x + 6, 52, BRASS[3])
        for y in (26, 35, 44):
            line(im, x, y, x + 9, y, LINEN[4])
            for q in range(3):
                rect(im, x + 1 + q * 3, y - 5 + q % 2, x + 2 + q * 3, y - 1, [APPLE[4], LEAF[4], FIRE[2], ICE[3]][(x + y + q) % 4])
        line(im, x + 1, 19, x + 7, 32, H("#ffffff", 80))
    rect(im, 14, 12, 17, 13, PLUSH[3]), rect(im, 15, 11, 16, 14, PLUSH[3])


def t_screen(im):
    r = rnd(120)
    for i in range(3):
        x, y = 2 + i * 9, 18 + (i % 2) * 3
        rect(im, x, y, x + 9, y + 40, APPLE[3]), rect(im, x + 1, y + 2, x + 8, y + 36, shade(LINEN, 0.8 - (i % 2) * 0.18)), line(im, x, y, x, y + 40, APPLE[5])
        for _ in range(8):
            a, b = x + r.randint(2, 7), y + r.randint(5, 33)
            c = r.choice([PLUSH[3], ENAM[3], FIRE[2], LEAF[3]])
            px(im, a, b, c), px(im, a, b + 1, LEAF[2]), px(im, a, b + 2, LEAF[2])


def t_range(im):
    rect(im, 4, 2, 27, 12, IRON[2]), line(im, 4, 2, 27, 2, IRON[4]), rect(im, 1, 12, 30, 16, IRON[3]), line(im, 1, 12, 30, 12, IRON[5])
    for y in (5, 8):
        line(im, 7, y, 14, y, LINEN[2]), line(im, 17, y, 24, y, LINEN[2])
    block(im, 1, 31, 30, 60, 19, IRON, 0.42, 0.24)
    for i in range(3):
        for j in range(2):
            ball(im, 6 + i * 10, 34 + j * 5, 3.4, 1.8, IRON, 0.0, 0.2)
    for x in (3, 17):
        panel(im, x, 46, x + 11, 57, IRON, 0.14), line(im, x + 2, 48, x + 9, 48, BRASS[3])
    tube(im, 3, 25, 11, 33, BRASS), rect(im, 2, 25, 12, 25, BRASS[4])


def t_counter(im, bread):
    block(im, 0, 6, 31, 28, 11, LINEN, 0.85, 0.5)
    for x in (0, 16):
        panel(im, x + 2, 20, x + 13, 26, LINEN, 0.5)
    if bread:
        for i in range(5):
            for j in range(2):
                ball(im, 4 + i * 6 - j, 9 + j * 5, 3, 2.2, STRAW, 0.15, 0.75), line(im, 3 + i * 6 - j, 8 + j * 5, 5 + i * 6 - j, 8 + j * 5, STRAW[4])


def t_longtable(im):
    wood(im, 0, 8, 31, 21, 130, 0.62, 4), rect(im, 0, 22, 31, 24, APPLE[1]), rect(im, 6, 25, 7, 30, APPLE[1]), rect(im, 25, 25, 26, 30, APPLE[1]), line(im, 0, 8, 31, 8, APPLE[5])
    for x in (6, 21):
        ball(im, x, 13, 3, 2, LINEN, 0.5, 0.9), ball(im, x, 13, 1.6, 1, LINEN, 0.3, 0.4)


def t_form(im):
    wood(im, 1, 14, 30, 19, 140, 0.6, 3), rect(im, 1, 20, 30, 21, APPLE[1]), rect(im, 5, 22, 6, 26, APPLE[1]), rect(im, 25, 22, 26, 26, APPLE[1])


def t_tub(im):
    ball(im, 15.5, 16, 14, 11, LINEN, 0.3, 1), ball(im, 15.5, 14.5, 11.5, 8, ICE, 0.45, 0.95)
    line(im, 8, 12, 14, 16, ICE[4]), line(im, 14, 16, 22, 13, ICE[4]), line(im, 14, 16, 16, 20, ICE[2])
    rect(im, 18, 15, 23, 16, PLUSH[3]), line(im, 20, 10, 20, 15, APPLE[2]), rect(im, 21, 11, 23, 13, LINEN[4])


def t_copper(im):
    tube(im, 14, 0, 18, 14, IRON), tube(im, 5, 14, 26, 50, LEAD, True, 0.3, 1.1), ball(im, 15.5, 14, 11, 5, LEAD, 0.5, 1)
    for y in (22, 40):
        rect(im, 5, y, 26, y + 1, BRASS[3])
    clockface(im, 15.5, 30, 4), rect(im, 4, 50, 27, 61, IRON[1]), panel(im, 11, 52, 20, 59, IRON, 0.05), line(im, 4, 50, 27, 50, IRON[4]), rect(im, 24, 44, 29, 45, BRASS[2])


def t_washing(im):
    line(im, 0, 4, 31, 4, STRAW[3])
    for x in range(2, 30):
        L = 21 + int(math.sin(x * 0.4) * 3)
        for y in range(5, L + 4):
            t = 0.75 + math.sin(x * 0.55 + y * 0.18) * 0.16
            if x not in (15, 16):
                px(im, x, y, shade(LINEN if x < 15 else ENAM, t if x < 15 else t))
    for x in (4, 12, 19, 27):
        rect(im, x, 3, x, 6, APPLE[4])


def t_clockwall(im):
    rect(im, 1, 10, 30, 47, APPLE[2]), line(im, 1, 10, 30, 10, APPLE[4]), line(im, 1, 47, 30, 47, APPLE[0])
    for x, y, q in ((7, 17, 5), (18, 15, 3.4), (26, 18, 4), (13, 27, 4.4), (24, 29, 5), (5, 30, 3.4), (8, 40, 4.6), (18, 39, 3.6), (26, 41, 4)):
        clockface(im, x, y, q)


def t_clockbench(im):
    legs(im, 3, 28, 22, 29), wood(im, 2, 9, 29, 20, 150, 0.58), rect(im, 2, 21, 29, 23, APPLE[1])
    ball(im, 10, 14, 5, 4, BRASS, 0.3, 1), ball(im, 10, 14, 3, 2.2, IRON, 0, 0.3)
    for x, y in ((18, 11), (21, 13), (24, 11), (19, 17), (23, 17), (27, 15)):
        ball(im, x, y, 1.5, 1.2, BRASS, 0.5, 1)
    line(im, 26, 9, 26, 2, IRON[4]), ball(im, 23, 3, 3, 2, IRON, 0.4, 1)


def t_seat(im):
    block(im, 6, 5, 25, 14, 0, PLUSH, 0.6), ball(im, 15.5, 7, 9, 4.6, PLUSH, 0.35, 0.95), ball(im, 15.5, 18, 8.4, 4.6, PLUSH, 0.3, 0.8), rect(im, 7, 22, 24, 24, PLUSH[1])
    for x in (4, 25):
        rect(im, x, 12, x + 2, 24, APPLE[3]), line(im, x, 12, x + 2, 12, APPLE[5])
    legs(im, 6, 25, 25, 28, IRON)


def t_curtain(im):
    for x in range(32):
        t = 0.45 + math.sin(x * math.pi / 4) * 0.28
        for y in range(4, 60):
            px(im, x, y, shade(PLUSH, t - (y - 4) * 0.002))
        for y in (56, 57, 58):
            px(im, x, y, shade(BRASS, t + 0.3))
    rect(im, 0, 0, 31, 4, BRASS[1]), line(im, 0, 1, 31, 1, BRASS[3])


def t_footlight(im, lit):
    rect(im, 0, 20, 31, 25, IRON[1]), line(im, 0, 20, 31, 20, IRON[3])
    for x in range(4, 32, 8):
        ball(im, x, 19, 3, 3, FIRE if lit else IRON, 0.5 if lit else 0.2, 1 if lit else 0.6)
        if lit:
            for k in range(1, 9):
                line(im, x - k // 3, 16 - k, x + k // 3, 16 - k, FIRE[3][:3] + (90 - k * 9,))


def t_basket(im):
    ball(im, 15.5, 20, 12, 8, STRAW, 0.15, 0.7)
    for y in range(14, 27, 3):
        line(im, 5, y, 26, y, STRAW[1])
    for x, y, c in ((9, 11, IRON), (16, 9, APPLE), (22, 12, ENAM), (13, 14, PLUSH)):
        ball(im, x, y, 4.4, 1.8, c, 0.3, 0.9), ball(im, x, y - 2, 2.6, 2.4, c, 0.4, 1)
    for k in range(9):
        line(im, 20 + k // 2, 15 + k, 25, 15 + k, FIRE[2 - (k % 3 == 0)])


def t_console(im, v):
    block(im, 1, 8, 30, 29, 12, ENAM, 0.6, 0.35), line(im, 1, 18, 30, 18, BRASS[3]), rect(im, 4, 21, 27, 26, ENAM[1])
    if v == 0:
        ball(im, 15.5, 9, 9, 8, BRASS, 0.2, 0.9), ball(im, 15.5, 9, 6.6, 5.8, ENAM, 0.5, 0.6)
        for a in range(6):
            line(im, 15.5, 9, 15.5 + math.cos(a * 1.047) * 9, 9 + math.sin(a * 1.047) * 8, BRASS[3])
        rect(im, 26, 10, 28, 14, PLUSH[3])
    if v == 1:
        for x in (6, 18):
            tube(im, x, 0, x + 6, 12, IRON, True, 0.2, 0.9), rect(im, x, 0, x + 6, 1, BRASS[3])
        rect(im, 13, 11, 17, 15, INK), rect(im, 5, 14, 27, 15, ENAM[4])
    if v == 2:
        rect(im, 4, 10, 13, 16, BONE[4]), line(im, 5, 12, 12, 12, BONE[1]), line(im, 5, 14, 10, 14, BONE[1]), ball(im, 23, 7, 4, 4, COLD, 0.2, 0.7), rect(im, 17, 13, 21, 15, BRASS[2]), px(im, 19, 12, INK)
    for x in range(6, 27, 4):
        px(im, x, 23, [FIRE[1], COLD[1], IRON[3]][(x + v) % 3])


def t_chair(im):
    tube(im, 14, 20, 17, 28, IRON), rect(im, 11, 28, 20, 29, IRON[2]), ball(im, 15.5, 18, 8, 5, ENAM, 0.3, 0.8), ball(im, 15.5, 9, 7, 6, ENAM, 0.4, 1), line(im, 10, 9, 21, 9, ENAM[1])


def t_capchair(im):
    rect(im, 7, 54, 24, 60, IRON[2]), line(im, 7, 54, 24, 54, IRON[4]), rect(im, 13, 48, 18, 54, IRON[3])
    block(im, 6, 20, 25, 47, 10, ENAM, 0.45, 0.25), ball(im, 15.5, 22, 9, 6, ENAM, 0.5, 1), rect(im, 8, 38, 23, 43, STRAW[3]), line(im, 10, 40, 21, 40, PLUSH[2]), line(im, 10, 42, 18, 42, PLUSH[2])
    for x in (3, 25):
        block(im, x, 32, x + 3, 48, 10, APPLE, 0.8, 0.4)


def t_charts(im):
    legs(im, 2, 29, 23, 29), wood(im, 0, 5, 31, 21, 160, 0.45), rect(im, 0, 22, 31, 24, APPLE[1])
    rect(im, 2, 6, 29, 19, BONE[4]), line(im, 2, 6, 29, 6, BONE[5]), line(im, 2, 19, 29, 19, BONE[2])
    ball(im, 15, 13, 1.6, 1.6, FIRE, 0.4, 0.8)
    for q in (4, 7, 11):
        for a in range(40):
            px(im, int(15 + math.cos(a * 0.157) * q * 1.15), int(max(7, min(18, 13 + math.sin(a * 0.157) * q * 0.55))), ENAM[4] if a % 2 else BONE[3])
    rect(im, 24, 8, 28, 9, BRASS[3]), line(im, 5, 16, 11, 9, PLUSH[3])


def t_chartcase(im):
    wood(im, 1, 8, 30, 61, 170, 0.5)
    for j in range(6):
        for i in range(4):
            x, y = 3 + i * 7, 11 + j * 8
            rect(im, x, y, x + 5, y + 6, APPLE[0])
            if rnd(i * 7 + j).random() < 0.8:
                ball(im, x + 2.5, y + 4, 2.4, 2, BONE, 0.5, 1), px(im, x + 2, y + 4, BONE[1])


def t_pew(im):
    wood(im, 8, 0, 21, 31, 180, 0.55, 5), rect(im, 22, 0, 24, 31, APPLE[1]), line(im, 8, 0, 8, 31, APPLE[5]), rect(im, 9, 9, 20, 20, ENAM[2])


def t_candles(im):
    rect(im, 10, 58, 21, 60, BRASS[1]), tube(im, 15, 34, 16, 58, BRASS)
    for k, y in enumerate((32, 25, 18)):
        w = 13 - k * 4
        for x in range(-w, w + 1):
            px(im, 16 + x, y + 2 - int((x / w) ** 2 * 3), BRASS[3]), px(im, 16 + x, y + 3 - int((x / w) ** 2 * 3), BRASS[1])
        for x in range(-w, w + 1, 4):
            h = rnd(x * 5 + k).randint(2, 6)
            rect(im, 16 + x, y - 1 - h, 17 + x, y - 1, BONE[5]), px(im, 16 + x, y - 2 - h, INK)


def t_lectern(im):
    rect(im, 9, 56, 22, 60, APPLE[1]), tube(im, 13, 32, 18, 56, APPLE), wood(im, 5, 22, 26, 34, 190, 0.6)
    rect(im, 6, 20, 15, 30, BONE[5]), rect(im, 17, 20, 25, 30, BONE[4]), line(im, 16, 20, 16, 31, BONE[1]), line(im, 18, 25, 23, 25, INK)
    rect(im, 14, 31, 16, 40, PLUSH[3])


def hand(im, cx, cy, q, c, lines=None):
    """An open hand, palm up, seen from the front: a palm and five fingers"""
    ball(im, cx, cy, q * 0.55, q * 0.5, [c, c])
    for i, (a, L) in enumerate(((-0.62, 0.95), (-0.24, 1.25), (0.08, 1.3), (0.4, 1.15), (1.25, 0.9))):
        for k in range(int(q * L)):
            x, y = cx + math.sin(a) * k, cy - math.cos(a) * k
            w = max(1, int(q * 0.17))
            rect(im, x - w / 2, y, x + w / 2, y, c)


def t_banner(im):
    line(im, 4, 6, 27, 6, BRASS[4]), line(im, 4, 7, 27, 7, BRASS[1])
    for y in range(8, 54):
        cut = max(0, y - 48)
        for x in range(6, 26):
            if y >= 48 and abs(x - 15.5) < cut * 1.6:
                continue
            px(im, x, y, shade(ENAM, 0.33 + math.sin(x * 0.7) * 0.06))
    line(im, 6, 8, 6, 53, BRASS[3]), line(im, 25, 8, 25, 53, BRASS[3])
    hand(im, 15.5, 32, 11, BONE[4]), ball(im, 15.5, 32, 2.8, 2.8, FIRE, 0.4, 0.8)


def t_suits(im, seed, n=2):
    """Pressure suits hung in a row"""
    rect(im, 1, 8, 30, 10, IRON[3])
    for i in range(n):
        x = 9 + i * 14
        ball(im, x, 18, 5, 5, BONE, 0.3, 1), ball(im, x, 18.5, 3.2, 2.8, P("#06080f", "#2a4a7a"), 0, 1)
        rect(im, x - 5, 24, x + 5, 42, BONE[4]), line(im, x - 5, 24, x - 5, 42, BONE[5]), line(im, x + 5, 24, x + 5, 42, BONE[2]), rect(im, x - 6, 25, x - 6, 38, BONE[3]), rect(im, x + 6, 25, x + 6, 38, BONE[2])
        rect(im, x - 3, 28, x + 2, 32, ENAM[3]), px(im, x - 1, 30, FIRE[2]), rect(im, x - 4, 43, x - 1, 57, BONE[3]), rect(im, x + 1, 43, x + 4, 57, BONE[2]), rect(im, x - 5, 57, x - 1, 60, IRON[2]), rect(im, x + 1, 57, x + 5, 60, IRON[2])
        rect(im, x + [1, -4][i % 2], 36 + i * 9, x + [3, -2][i % 2], 38 + i * 9, [LEAF[3], PLUSH[3]][i % 2])


def t_lockers(im):
    block(im, 2, 9, 29, 61, 49, ENAM, 0.75, 0.48)
    for i in range(3):
        x = 3 + i * 9
        panel(im, x, 15, x + 7, 58, ENAM, 0.44), rect(im, x + 1, 20, x + 6, 22, STRAW[4]), line(im, x + 2, 21, x + 4, 21, INK), rect(im, x + 6, 36, x + 6, 39, BRASS[4])
        for y in (26, 28):
            line(im, x + 2, y, x + 5, y, ENAM[1])


def t_workbench(im, lathe):
    legs(im, 2, 29, 21, 29, IRON), wood(im, 1, 9, 30, 19, 200, 0.5), rect(im, 1, 20, 30, 22, IRON[2])
    if lathe:
        block(im, 2, 4, 9, 16, 7, IRON, 0.6, 0.35), block(im, 24, 7, 29, 16, 6, IRON, 0.6, 0.35), rect(im, 2, 16, 29, 17, IRON[4])
        for x in range(10, 24):
            h = 2 + int(abs(math.sin(x * 0.7)) * 2)
            for y in range(11 - h, 12 + h):
                px(im, x, y, shade(APPLE, 0.85 - (y - 11 + h) * 0.09))
    else:
        block(im, 3, 6, 9, 15, 5, IRON, 0.6, 0.35), rect(im, 5, 3, 6, 6, IRON[4])
        for i in range(5):
            line(im, 13 + i * 3, 11, 13 + i * 3, 17 - i, IRON[5]), rect(im, 13 + i * 3, 10, 13 + i * 3, 11, PLUSH[3])


def t_drill(im):
    rect(im, 7, 54, 25, 60, IRON[2]), line(im, 7, 54, 25, 54, IRON[4]), tube(im, 14, 12, 18, 54, IRON), block(im, 6, 10, 26, 24, 9, LEAF, 0.6, 0.35), rect(im, 9, 40, 24, 43, IRON[3]), line(im, 9, 40, 24, 40, IRON[5])
    line(im, 11, 25, 11, 36, IRON[5]), line(im, 26, 18, 30, 27, BRASS[3]), ball(im, 30, 28, 1.6, 1.6, PLUSH, 0.5, 1)


def t_toolwall(im):
    wood(im, 1, 10, 30, 46, 210, 0.42)
    for x, L, k in ((4, 16, 0), (9, 22, 1), (14, 14, 2), (19, 20, 0), (24, 24, 1), (28, 12, 2)):
        line(im, x + 1, 14, x + 1, 15 + L, LINEN[3]), rect(im, x, 14 + L // 2, x, 14 + L, [APPLE[4], PLUSH[2], ENAM[3]][k])
        line(im, x, 14, x, 14 + L // 2, IRON[5]), rect(im, x - 1, 13, x + 1, 15 + k, IRON[4])


def t_pipes(im):
    for x, p in ((3, LINEN), (12, LEAD), (21, LINEN)):
        tube(im, x, 0, x + 6, 31, p, True, 0.15, 0.85)
        for y in range(3, 32, 9):
            rect(im, x - 1, y, x + 7, y + 2, IRON[3]), line(im, x - 1, y, x + 7, y, IRON[5])


def t_valve(im):
    tube(im, 0, 17, 31, 25, LEAD, False), ball(im, 15.5, 14, 11, 10, PLUSH, 0.3, 0.95), ball(im, 15.5, 14, 8, 7.2, IRON, 0.0, 0.1)
    for a in range(4):
        line(im, 15.5, 14, 15.5 + math.cos(a * 1.57 + 0.4) * 9, 14 + math.sin(a * 1.57 + 0.4) * 8, PLUSH[3])
    ball(im, 15.5, 14, 2.4, 2.4, BRASS, 0.4, 1)


def t_gauges(im):
    block(im, 1, 10, 30, 60, 46, IRON, 0.6, 0.3)
    for j in range(4):
        for i in range(3):
            x, y = 7 + i * 9, 20 + j * 9
            ball(im, x, y, 3.8, 3.8, BRASS, 0.3, 0.9), ball(im, x, y, 2.6, 2.6, LINEN, 0.7, 1)
            k = i == 1 and j == 2
            line(im, x, y, x + (1 if k else -2), y + (-2 if k else 1), PLUSH[3] if k else INK)
    rect(im, 12, 41, 18, 42, BONE[4])


def t_drums(im):
    for x, y in ((3, 2), (16, 2), (9, 11)):
        tube(im, x, y + 3, x + 12, y + 17, [ENAM, ENAM, PLUSH][x == 9 and 2 or 0], True, 0.2, 0.8), ball(im, x + 6, y + 3, 6.4, 3, ENAM if x != 9 else PLUSH, 0.6, 1)
        rect(im, x, y + 8, x + 12, y + 8, IRON[4]), rect(im, x + 3, y + 10, x + 8, y + 14, STRAW[3]), px(im, x + 5, y + 3, INK)


def t_coils(im):
    block(im, 3, 20, 28, 28, 4, APPLE, 0.6, 0.3)
    for x in range(5, 27):
        for y in range(5, 21):
            px(im, x, y, shade(LEAD, 0.95 - abs(y - 10) * 0.05 - (0.35 if x % 3 == 0 else 0)))
    ball(im, 5, 13, 3, 8, LEAD, 0.2, 0.7), ball(im, 27, 13, 3, 8, LEAD, 0.3, 0.9), ball(im, 27, 13, 1.4, 4, IRON, 0, 0.1)


def crate_face(im, x0, y0, x1, y1, front, seed, mark=True, pal=APPLE):
    block(im, x0, y0, x1, y1, front, pal, 0.66, 0.4)
    for y in range(y0 + 3, y1 - front, 4):
        line(im, x0 + 1, y, x1 - 1, y, shade(pal, 0.4))
    for x in range(x0 + 4, x1, 5):
        line(im, x, y1 - front + 2, x, y1 - 1, shade(pal, 0.24))
    line(im, x0, y1 - front + 3, x1, y1 - front + 3, IRON[4]), line(im, x0, y1 - 2, x1, y1 - 2, IRON[3])
    if mark:
        hand(im, (x0 + x1) / 2, y0 + (y1 - front - y0) * 0.68, (y1 - front - y0) * 0.5, ENAM[1])


def t_crate_old(im, v):
    if v == 0:
        crate_face(im, 3, 3, 28, 29, 11, 1)
    elif v == 1:
        crate_face(im, 2, 9, 19, 29, 9, 2), crate_face(im, 17, 3, 30, 20, 7, 3, False)
    else:
        crate_face(im, 2, 5, 29, 28, 10, 4, True, IRON), rect(im, 12, 22, 19, 26, PLUSH[3])


def t_crate_stack(im):
    crate_face(im, 2, 34, 29, 61, 13, 5, False), crate_face(im, 4, 10, 27, 40, 14, 6)


def t_pod(im, lit, body=False, light=None):
    block(im, 4, 12, 27, 61, 10, BONE, 0.66, 0.4), rect(im, 7, 52, 24, 55, ENAM[2])
    if lit == "open":
        rect(im, 7, 16, 24, 48, ENAM[0]), rect(im, 9, 18, 22, 46, LINEN[3]), ball(im, 15.5, 22, 5, 3, LINEN, 0.7, 1), rect(im, 9, 33, 22, 46, ENAM[4]), line(im, 9, 33, 22, 33, LINEN[4])
        for y in range(9, 14):
            line(im, 5, y, 26, y, ICE[3][:3] + (150,))
        rect(im, 25, 40, 30, 46, BONE[5]), line(im, 26, 42, 29, 42, PLUSH[3]), line(im, 26, 44, 28, 44, PLUSH[3])
    else:
        glassy = {"dark": P("#0a0e18", "#141c2c", "#22304a"), "amber": P("#5a3414", "#a8682a", "#e8b464"), "green": P("#14402c", "#2c7850", "#8ce0a8")}[lit]
        for y in range(15, 49):
            w = 9 if 18 < y < 45 else 7
            line(im, 16 - w, y, 15 + w, y, shade(glassy, 0.4 + (0.3 if 20 < y < 42 else 0)))
        if body:
            ball(im, 15.5, 22, 3.6, 3.8, APPLE, 0.6, 1)
            for k in range(8):
                px(im, 12, 20 + k, EARTH[1]), px(im, 19, 20 + k, EARTH[1]), px(im, 12 + k, 18, EARTH[1])
            for y in range(27, 45):
                line(im, 11, y, 20, y, shade(ENAM, 0.62 - (y % 5) * 0.03))
            rect(im, 13, 32, 18, 34, APPLE[4]), px(im, 14, 22, INK), px(im, 17, 22, INK)
        else:
            ball(im, 15.5, 23, 3, 3.4, P("#10182a", "#26344e"), 0, 1), ball(im, 15.5, 36, 5, 9, P("#10182a", "#202c44"), 0, 1)
            frost(im, 220, 120, ICE, (7, 15, 24, 48))
        line(im, 10, 18, 14, 40, H("#ffffff", 70))
    c = {"open": IRON[2], "dark": IRON[1], "amber": FIRE[3], "green": H("#8cffb4")}[lit]
    rect(im, 14, 57, 17, 58, c)


def t_podpump(im):
    block(im, 5, 6, 26, 28, 14, IRON, 0.6, 0.35), tube(im, 8, 0, 11, 9, ICE), tube(im, 20, 0, 23, 9, LEAD), clockface(im, 15.5, 20, 4.4), rect(im, 7, 25, 24, 26, BRASS[2])


def t_hive(im):
    for k, (y, w) in enumerate(((24, 10), (20, 10.5), (16, 9.5), (12, 7.5))):
        ball(im, 15.5, y, w, 4, STRAW, 0.2, 0.9)
    ball(im, 15.5, 9, 8, 2.4, IRON, 0.4, 1), ball(im, 15.5, 24, 2.2, 1.6, INK and [INK, INK]), rect(im, 4, 27, 27, 28, APPLE[2])
    for x, y in ((5, 12), (27, 17), (23, 5)):
        px(im, x, y, FIRE[2]), px(im, x + 1, y, INK)


def t_wheat(im):
    r = rnd(230)
    for _ in range(34):
        x, h = r.randint(1, 30), r.randint(12, 21)
        y, s = r.randint(20, 31), r.choice([-1, 0, 1])
        for k in range(h):
            px(im, x + (s if k > h * 0.6 else 0), y - k, shade(STRAW if k > 5 else LEAF, 0.3 + k / h * 0.5))
        for k in range(4):
            px(im, x + s + (k % 2), y - h - k, STRAW[4 - k % 2]), px(im, x + s - 1 + (k % 2) * 2, y - h - k, STRAW[2])


def t_pump(im, f=0):
    block(im, 7, 13, 24, 28, 9, LEAF, 0.6, 0.35), ball(im, 15.5, 12, 8, 7, IRON, 0.3, 0.9), ball(im, 15.5, 12, 5.6, 5, IRON, 0, 0.15)
    a = f * math.pi / 4
    for q in (0, math.pi / 2):
        line(im, 15.5 - math.cos(a + q) * 7, 12 - math.sin(a + q) * 6, 15.5 + math.cos(a + q) * 7, 12 + math.sin(a + q) * 6, BRASS[3])


def t_rootbed(im):
    r = rnd(240)
    rect(im, 1, 5, 30, 28, EARTH[2])
    for _ in range(13):
        x, y = r.randint(3, 28), r.randint(8, 26)
        ball(im, x, y, 4, 3, LEAF, 0.3, 1), px(im, x, y, LEAF[5])
        if r.random() < 0.5:
            ball(im, x + 2, y + 2, 1.6, 1.4, r.choice([PLUSH, FIRE]), 0.4, 0.9)


def t_ladder(im):
    for x in (10, 20):
        line(im, x + (3 if x < 15 else -2), 1, x, 30, APPLE[4]), line(im, x + (4 if x < 15 else -1), 1, x + 1, 30, APPLE[2])
    for y in range(5, 29, 5):
        line(im, 12, y, 20, y, APPLE[3])


def t_lot(im, v):
    rect(im, 15, 30, 16, 60, APPLE[3]), rect(im, 11, 59, 20, 61, IRON[2]), rect(im, 6, 18, 25, 33, STRAW[3]), line(im, 6, 18, 25, 18, STRAW[4]), line(im, 6, 33, 25, 33, STRAW[1])
    for k in range(v % 2 + 2):
        line(im, 9, 22 + k * 3, 21 - k * 3, 22 + k * 3, INK)
    if v >= 2:
        line(im, 8, 20, 23, 31, PLUSH[3]), line(im, 8, 31, 23, 20, PLUSH[3])


def t_flood(im):
    for a in (-7, 0, 7):
        line(im, 16, 40, 16 + a, 60, IRON[4])
    line(im, 16, 18, 16, 42, IRON[4]), line(im, 15, 18, 15, 42, IRON[2]), block(im, 6, 8, 25, 21, 8, STRAW, 0.7, 0.3), rect(im, 8, 15, 23, 19, FIRE[4]), line(im, 15, 15, 15, 19, STRAW[1])


def t_winch(im):
    block(im, 2, 18, 29, 29, 6, LEAD, 0.5, 0.25), tube(im, 6, 6, 25, 22, IRON, False)
    for x in range(8, 24, 2):
        line(im, x, 7, x, 21, IRON[1])
    for x in (3, 26):
        ball(im, x + 1.5, 14, 3, 10, STRAW, 0.2, 0.8)


def t_bottles(im):
    for x, c in ((4, LEAF), (13, ENAM), (22, PLUSH)):
        tube(im, x, 7, x + 6, 28, c, True, 0.2, 0.9), ball(im, x + 3, 7, 3.4, 3, c, 0.5, 1), rect(im, x + 2, 1, x + 4, 5, BRASS[3])
    rect(im, 2, 17, 30, 18, IRON[4])


def t_plates(im):
    for k in range(5):
        o = [0, 2, -1, 1, 0][k]
        block(im, 3 + o, 5 - k + 8 - k * 2, 27 + o, 28 - k * 4, 3, BONE, 0.6 + k * 0.03, 0.3)
    rect(im, 11, 5, 18, 7, ENAM[3])


def t_capstan(im):
    ball(im, 15.5, 25, 10, 4, IRON, 0.2, 0.6), tube(im, 10, 10, 21, 25, IRON, True, 0.1, 0.8), ball(im, 15.5, 9, 9, 4, IRON, 0.4, 1)
    for y in (15, 18, 21):
        line(im, 9, y, 22, y + 1, STRAW[3]), line(im, 9, y + 1, 22, y + 2, STRAW[1])


def t_buoy(im):
    ball(im, 15.5, 48, 12, 11, PLUSH, 0.2, 1), rect(im, 4, 47, 27, 50, BONE[4])
    for x in (9, 22):
        line(im, x, 38, 15, 12, IRON[4])
    line(im, 11, 28, 20, 28, IRON[4]), ball(im, 15.5, 11, 4, 5, P("#8a2018", "#ff6048", "#ffd8c8"), 0.3, 1)


def t_dish(im):
    line(im, 10, 60, 16, 34, IRON[4]), line(im, 22, 60, 16, 34, IRON[4]), line(im, 11, 52, 21, 52, IRON[3])
    ball(im, 15, 22, 14, 13, BONE, 0.25, 1), ball(im, 17, 20, 10.5, 9.6, BONE, 0.05, 0.55), line(im, 17, 20, 26, 9, IRON[5]), ball(im, 27, 8, 2, 2, BRASS, 0.4, 1)


def t_swing(im, f=0):
    a = [0, 2, 3, 2, 0, -2, -3, -2][f]
    for x in (9, 22):
        line(im, x, 0, x + a, 21, STRAW[3])
    wood(im, 7 + a, 21, 24 + a, 24, 250, 0.7, 3)


def t_slide(im):
    for k in range(20):
        rect(im, 6 + k, 5 + k, 14 + k // 2, 7 + k, shade(PLUSH, 0.8 - k * 0.01))
        px(im, 6 + k, 5 + k, PLUSH[4])
    for x in (5, 11):
        rect(im, x, 3, x + 1, 28, APPLE[3])
    for y in range(8, 28, 5):
        line(im, 5, y, 12, y, APPLE[4])


def t_sign(im, kind):
    c = {"air": LEAF, "noair": IRON, "hold": STRAW, "wreck": LEAD}.get(kind, ENAM)
    rect(im, 3, 9, 28, 22, shade(c, 0.4)), rect(im, 3, 9, 28, 9, BONE[5]), rect(im, 3, 22, 28, 22, BONE[2]), line(im, 3, 9, 3, 22, BONE[4]), line(im, 28, 9, 28, 22, BONE[3])
    ink = BONE[5] if kind != "hold" else INK
    if kind in ("air", "noair"):
        ball(im, 8, 15.5, 3.6, 3.6, P("#1c6a40", "#7dffb0", "#f0fff4") if kind == "air" else IRON, 0.4 if kind == "air" else 0, 1 if kind == "air" else 0.4)
        x0 = 14
    elif kind in ("bow", "stern"):
        for k in range(5):
            x = 6 + k if kind == "bow" else 25 - k
            line(im, x, 15 - k, x, 15 + k, ink)
        x0 = 13 if kind == "bow" else 6
    else:
        x0 = 6
    r = rnd(len(kind) * 31)
    for y in (13, 16, 19):
        x = x0
        end = 19 if kind == "stern" else 25
        while x < end:
            w = r.randint(1, 3)
            line(im, x, y, min(end, x + w), y, ink), px(im, x, y - 1, ink)
            x += w + 2


def lamp(d, state):
    """On the wall behind it; in the other directions, on the wall it faces"""
    im = new()
    pal = {"lamp": COLD, "lit": FIRE, "dead": IRON}[state]
    lo, hi = {"lamp": (0.2, 0.9), "lit": (0.6, 1), "dead": (0.05, 0.4)}[state]
    # d is s, n, e, w: the wall is on that side
    cx, cy = {"n": (16, 10), "s": (16, 26), "e": (25, 14), "w": (6, 14)}[d]
    rect(im, cx - 5, cy - 4, cx + 4, cy + 4, BRASS[1]), line(im, cx - 5, cy - 4, cx + 4, cy - 4, BRASS[3])
    ball(im, cx - 0.5, cy, 3.8, 3.6, pal, lo, hi)
    line(im, cx - 1, cy - 4, cx - 1, cy + 4, BRASS[2])
    return outline(im, INK)


def t_console_board(im, live):
    block(im, 2, 8, 29, 61, 50, IRON, 0.7, 0.3), rect(im, 4, 14, 27, 42, H("#2c3238")), line(im, 4, 14, 27, 14, BRASS[3])
    for i in range(4):
        x = 7 + i * 6
        for y in (32, 38):
            rect(im, x - 1, y, x + 1, y + 1, BRASS[3])
        line(im, x, 33, x + (0 if live else 2), 26 if live else 29, BRASS[4])
    ball(im, 15.5, 20, 5, 4.4, BRASS, 0.3, 1), ball(im, 15.5, 20, 3.8, 3.2, FIRE if live else LINEN, 0.7, 1), line(im, 15, 22, 18 if live else 12, 19, INK)
    for x in (6, 18):
        panel(im, x, 46, x + 7, 57, IRON, 0.1)
        if live:
            tube(im, x + 2, 47, x + 5, 56, COLD, True, 0.4, 1)
        rect(im, x + 1, 46, x + 6, 46, BRASS[3])


def t_reader(im, f=0):
    block(im, 3, 34, 28, 61, 20, APPLE, 0.7, 0.42), rect(im, 6, 45, 25, 49, H("#16305c")), line(im, 7, 47, 7 + (f * 5) % 18, 47, COLD[3])
    for i in range(5):
        rect(im, 6 + i * 4, 54, 8 + i * 4, 57, INK), px(im, 7 + i * 4, 58, BRASS[3])
    ball(im, 15.5, 37, 9, 3.4, ENAM, 0.4, 1), px(im, 15 + [0, 4, 0, -4][f % 4], 37 + [2, 0, -2, 0][f % 4], COLD[3]), px(im, 15, 37, BRASS[4])
    for k in range(16):
        w = 2 + k // 2
        rect(im, 22 - k * 0.7 - w * 0.5, 32 - k * 1.5, 22 - k * 0.7 + w * 0.7, 33 - k * 1.5, shade(BRASS, 0.8 - k * 0.02))
    ball(im, 11, 9, 7.4, 5, BRASS, 0.4, 1), ball(im, 11, 9, 5.2, 3.2, BRASS, 0, 0.2)


def t_prompter(im):
    block(im, 7, 12, 24, 29, 9, APPLE, 0.6, 0.35), line(im, 16, 16, 21, 3, IRON[5]), line(im, 15, 16, 20, 3, IRON[3]), ball(im, 21, 3, 2.4, 2.4, PLUSH, 0.4, 1), rect(im, 10, 22, 17, 26, BONE[4]), line(im, 11, 24, 15, 24, BONE[1])


def item(kind):
    im = new()
    if kind == "jar":
        tube(im, 11, 10, 20, 25, COLD, True, 0.05, 0.75), ball(im, 15.5, 18, 3, 5, COLD, 0.7, 1), rect(im, 11, 7, 20, 10, BRASS[2]), line(im, 11, 7, 20, 7, BRASS[4]), rect(im, 14, 4, 17, 7, BRASS[3]), rect(im, 12, 20, 19, 23, BONE[4]), line(im, 13, 22, 17, 22, INK)
    if kind == "plate":
        ball(im, 16, 16, 9, 8.4, ENAM, 0.45, 1)
        for q in (7.4, 5.4):
            for a in range(60):
                px(im, int(16 + math.cos(a * 0.105) * q), int(16 + math.sin(a * 0.105) * q * 0.93), ENAM[2])
        ball(im, 16, 16, 2.4, 2.2, BONE, 0.7, 1), px(im, 16, 16, INK), line(im, 10, 11, 13, 9, COLD[4])
    if kind == "ticket":
        for k in range(20):
            px(im, int(16 + math.cos(k * 0.32) * 5), int(8 + math.sin(k * 0.32) * 5), STRAW[2])
        block(im, 9, 13, 22, 24, 1, ENAM, 0.55, 0.3), rect(im, 11, 16, 20, 17, BONE[5]), rect(im, 11, 20, 17, 21, BONE[5]), px(im, 15, 14, INK), px(im, 16, 14, INK)
    return outline(im, INK)


def drift(v):
    im = new()
    if v == 0:
        t_stool(im), rect(im, 9, 3, 10, 14, APPLE[4]), rect(im, 21, 5, 22, 15, APPLE[3]), rect(im, 9, 4, 22, 6, APPLE[4])
        im = im.rotate(35)
    if v == 1:
        for y in range(6, 25):
            a, b = 5 + abs(y - 14) // 2 + (y % 3), 27 - abs(y - 12) // 3 - (y * 7 % 3)
            line(im, a, y, b, y, shade(BONE, 0.8 - (y - 6) * 0.022))
        rect(im, 6, 13, 25, 16, ENAM[3]), line(im, 6, 13, 25, 13, ENAM[4])
        im = im.rotate(28)
    if v == 2:
        for k in range(7):
            line(im, 16, 20, 6 + k * 3, 8 + abs(k - 3), BONE[5]), line(im, 16, 21, 7 + k * 3, 9 + abs(k - 3), BONE[2])
        line(im, 6, 15, 16, 22, PLUSH[2]), line(im, 16, 22, 26, 15, PLUSH[2]), line(im, 6, 16, 16, 23, PLUSH[1]), line(im, 16, 23, 26, 16, PLUSH[1])
    if v == 3:
        r = rnd(260)
        for k in range(11):
            a = k * 0.571
            ball(im, 16 + math.cos(a) * 11, 16 + math.sin(a) * 7 + r.uniform(-2, 2), 2.2, 2.2, [PLUSH, LEAF][k % 3 == 0], 0.4, 1)
    if v == 4:
        hand(im, 16, 18, 10, BONE[4]), rect(im, 11, 22, 20, 26, ENAM[3])
    if v == 5:
        tube(im, 4, 13, 27, 18, LEAD, False), ball(im, 16, 10, 4, 3, PLUSH, 0.4, 1), rect(im, 3, 12, 6, 19, IRON[4]), rect(im, 25, 12, 28, 19, IRON[4])
        im = im.rotate(-24)
    if v == 6:
        ball(im, 14, 19, 7, 6, BRASS, 0.2, 1), line(im, 20, 18, 25, 14, BRASS[3]), line(im, 9, 11, 19, 11, IRON[4]), ball(im, 24, 6, 3.4, 1.6, BRASS, 0.5, 1)
    if v == 7:
        a = new(32, 64)
        t_lamppost(a, False)
        im = a.crop((0, 0, 32, 64)).resize((24, 48), Image.NEAREST).rotate(62, expand=True)
        im = im.crop(((im.width - 32) // 2, (im.height - 32) // 2, (im.width - 32) // 2 + 32, (im.height - 32) // 2 + 32))
    return outline(im, INK)


def shard(v):
    """Something small and torn, turning over"""
    r = rnd(610 + v)
    im = new()
    pal = [BONE, IRON, ENAM, BONE, APPLE, IRON, BONE, BRICKS][v]
    n = r.randint(1, 3) + (v == 7) * 2
    for _ in range(n):
        cx, cy, q = r.uniform(8, 24), r.uniform(8, 24), r.uniform(3, 8) / (1 + n * 0.12)
        k = r.randint(4, 6)
        pts = [(cx + math.cos(a * 6.283 / k + v) * q * r.uniform(0.55, 1.2), cy + math.sin(a * 6.283 / k + v) * q * r.uniform(0.45, 1.05)) for a in range(k)]
        t = r.uniform(0.55, 0.85)
        ImageDraw.Draw(im).polygon([(x + 1, y + 2) for x, y in pts], fill=shade(pal, t - 0.45))
        ImageDraw.Draw(im).polygon(pts, fill=shade(pal, t))
        line(im, *pts[0], *pts[1], shade(pal, 1)), line(im, *pts[1], *pts[2], shade(pal, 0.95))
    if v in (1, 5):
        x, y = r.randint(8, 20), r.randint(8, 14)
        for k in range(14):
            px(im, int(x + k), int(y + math.sin(k * 0.6) * 3 + 6), LEAD[3])
    return outline(im, INK)


def leaves(f):
    im = new()
    r = rnd(270)
    for _ in range(6):
        x, y, s = r.randint(2, 29), r.randint(0, 31), r.uniform(0, 6)
        Y, X = (y + f * 4) % 32, int(x + math.sin(s + f * 0.785) * 2)
        c = r.choice([LEAF[4], STRAW[3], FIRE[1]])
        px(im, X, Y, c), px(im, X + 1, Y, c), px(im, X + (f // 2) % 2, Y + 1, mix(c, INK, 0.3))
    return im


def paperstars(im):
    r = rnd(280)
    for i, x in enumerate((5, 13, 21, 28)):
        L = r.randint(6, 22)
        line(im, x, 0, x, L, H("#c8ccd8", 120))
        c = [BONE[5], STRAW[4], ICE[4], BONE[5]][i]
        for a in range(5):
            line(im, x, L + 3, x + math.cos(a * 1.257 - 1.57) * 4, L + 3 + math.sin(a * 1.257 - 1.57) * 4, c)
        ball(im, x + 0.5, L + 3.5, 1.8, 1.8, [c, c])


def hatch(k, pal, home):
    """k from 0, shut, to 1, open"""
    im = new()
    rect(im, 0, 0, 31, 31, H("#0d111c") if k < 1 else CLEAR)
    if k == 1:
        rect(im, 0, 0, 3, 31, shade(pal, 0.5)), line(im, 4, 0, 4, 31, shade(pal, 0.9)), rect(im, 0, 0, 31, 2, BONE[1]), rect(im, 30, 0, 31, 31, BONE[1])
        return im
    w = int(31 * (1 - k * 0.75))
    rect(im, 0, 0, w, 31, shade(pal, 0.55)), line(im, 0, 0, w, 0, shade(pal, 0.9)), line(im, 0, 0, 0, 31, shade(pal, 0.75)), line(im, w, 0, w, 31, shade(pal, 0.2)), line(im, 0, 31, w, 31, shade(pal, 0.12))
    q = max(1, w - 8)
    if home is not None and w > 14:
        panel(im, 4, 14, 4 + q // 2 - 1, 27, pal, 0.5), panel(im, 6 + q // 2, 14, 4 + q, 27, pal, 0.5)
        glass = [(4, 3, 4 + q, 11)] if home % 3 == 0 else [(4, 3, 4 + q // 2 - 1, 11), (6 + q // 2, 3, 4 + q, 11)] if home % 3 == 1 else []
        for a in glass:
            rect(im, *a, ENAM[0]), line(im, a[0] + 1, a[3] - 1, a[0] + 4, a[1] + 1, ENAM[3]), line(im, a[0], a[1], a[2], a[1], shade(pal, 0.15)), line(im, a[0], a[3], a[2], a[3], shade(pal, 0.95))
        if home % 3 == 2:
            ball(im, 4 + q / 2, 7, q / 2.6, 4, ENAM, 0.0, 0.5)
        ball(im, 4 + q, 17, 1.6, 1.6, BRASS, 0.5, 1), rect(im, 13 * w // 31, 12, 18 * w // 31, 12, BRASS[3])
    elif w > 14:
        for x, y in ((3, 3), (w - 3, 3), (3, 28), (w - 3, 28)):
            px(im, x, y, BONE[5]), px(im, x, y + 1, INK)
        cx = w / 2
        ball(im, cx, 16, 8, 8, BRASS, 0.3, 0.9), ball(im, cx, 16, 6, 6, [shade(pal, 0.5), shade(pal, 0.5)])
        for a in range(3):
            line(im, cx - math.cos(a * 1.047) * 7, 16 - math.sin(a * 1.047) * 7, cx + math.cos(a * 1.047) * 7, 16 + math.sin(a * 1.047) * 7, BRASS[3])
        ball(im, cx, 16, 2, 2, BRASS, 0.6, 1)
    return im


def portal(k):
    """A slab that goes up into the wall: k from 0, shut, to 1"""
    im = new()
    h = int(32 * (1 - k))
    for y in range(h):
        v = y + 32 - h
        for x in range(32):
            s = ((x + v) // 6) % 2 if 22 <= v < 29 else None
            c = (STRAW[3] if s else IRON[0]) if s is not None else shade(IRON, 0.55 - (0.2 if v % 11 == 10 else 0) + (0.14 if v % 11 == 0 else 0))
            px(im, x, y, c)
    if h > 4:
        for y in range(3, h - 2, 11):
            for x in (3, 28):
                px(im, x, y, IRON[5])
        line(im, 0, h - 1, 31, h - 1, IRON[0]), line(im, 0, max(0, h - 5), 31, max(0, h - 5), IRON[4])
    for x in (0, 31):
        line(im, x, 0, x, 31, BRASS[1])
    return im


HOME = ["#2f6f9e", "#5a8fc0", "#2f8080", "#8aa6bc", "#3c4a6c", "#4058a4", "#7cb8c4", "#223058", "#6c98cc"]


def door_states(name, pal, home=None):
    f = [hatch(k, pal, home) for k in (0, 0.33, 0.66, 1)]
    return [(name, 1, [f[0]], None), (name + "open", 1, [f[3]], None), (name + "opening", 1, f, 1), (name + "closing", 1, f[::-1], 1)]


def sheet_vigil():
    st = [("blank", 1, [new()], None), ("rug", 1, [rug()], None)]
    flat = {
        "table": (t_table, 0), "table_laid": (t_table, 1), "table_game": (t_table, 2), "stool": (t_stool,), "armchair": (t_armchair,), "bed": (t_bed,), "cradle": (t_cradle,), "plant": (t_plant,), "horse": (t_horse,), "loom": (t_loom,),
        "sink": (t_sink,), "portrait": (t_portrait,), "bench": (t_bench,), "cart": (t_cart,), "tubplant": (t_tubplant,), "postbox": (t_postbox,), "desk_small": (t_desk_small,), "globe": (t_globe,), "cot": (t_cot, 0), "cot_used": (t_cot, 1),
        "counter": (t_counter, 0), "counter_bread": (t_counter, 1), "longtable": (t_longtable,), "form": (t_form,), "tub": (t_tub,), "washing": (t_washing,), "clockbench": (t_clockbench,), "seat": (t_seat,), "footlight": (t_footlight, 0), "footlight_lit": (t_footlight, 1),
        "basket": (t_basket,), "console0": (t_console, 0), "console1": (t_console, 1), "console2": (t_console, 2), "chair": (t_chair,), "charts": (t_charts,), "pew": (t_pew,), "workbench": (t_workbench, 0), "lathe": (t_workbench, 1), "pipes": (t_pipes,), "valve": (t_valve,),
        "drums": (t_drums,), "coils": (t_coils,), "crate_old0": (t_crate_old, 0), "crate_old1": (t_crate_old, 1), "crate_old2": (t_crate_old, 2), "podpump": (t_podpump,), "hive": (t_hive,), "wheat": (t_wheat,), "rootbed": (t_rootbed,), "ladder": (t_ladder,),
        "winch": (t_winch,), "bottles": (t_bottles,), "plates": (t_plates,), "capstan": (t_capstan,), "slide": (t_slide,), "prompter": (t_prompter,), "paperstars": (paperstars,),
    }
    st += [(k, 1, [one(*a)], None) for k, a in flat.items()]
    st += [(f"sign_{k}", 1, [one(t_sign, k)], None) for k in ("air", "noair", "street", "bow", "stern", "hold", "wreck", "berths")]
    st += [("pump", 1, [one(t_pump, f) for f in range(4)], 4), ("swing", 1, [one(t_swing, f) for f in range(8)], 4), ("leaves", 1, [leaves(f) for f in range(8)], 3)]
    st += [(f"item_{k}", 1, [item(k)], None) for k in ("jar", "plate", "ticket")] + [(f"drift{v}", 1, [drift(v)], None) for v in range(8)] + [(f"shard{v}", 1, [shard(v)], None) for v in range(8)]
    st += [(n, 4, [lamp(d, s) for d in "snew"], None) for n, s in (("lamp", "lamp"), ("lamp_lit", "lit"), ("lamp_dead", "dead"))]
    high = {
        "bunk": (t_bunk,), "shelf": (t_shelf,), "books": (books, 6, 61, 11, 21, [PLUSH, ENAM, LEAF, STRAW, LINEN]), "stove": (t_stove,), "wardrobe": (t_wardrobe,), "clock": (t_clock,), "lamppost": (t_lamppost, True), "lamppost_dead": (t_lamppost, False),
        "stall0": (t_stall, 0), "stall1": (t_stall, 1), "stall2": (t_stall, 2), "notices": (t_notices,), "blackboard": (t_blackboard,), "frieze": (t_frieze,), "drip": (t_drip,), "medcase": (t_medcase,), "screen": (t_screen,), "range": (t_range,), "copper": (t_copper,),
        "clockwall": (t_clockwall,), "curtain": (t_curtain,), "capchair": (t_capchair,), "chartcase": (t_chartcase,), "candles": (t_candles,), "lectern": (t_lectern,), "banner": (t_banner,), "logs0": (books, 2, 61, 8, 22, [APPLE, EARTH, STRAW], IRON, 7),
        "logs1": (books, 2, 61, 8, 23, [ENAM, LINEN, ENAM, PLUSH], IRON, 7), "lockers": (t_lockers,), "suitrack": (t_suits, 1), "drill": (t_drill,), "toolwall": (t_toolwall,), "gauges": (t_gauges,), "crate_stack": (t_crate_stack,), "pod": (t_pod, "open"), "pod_dark": (t_pod, "dark"),
        "sleeper": (t_pod, "amber", True), "sleeper_kept": (t_pod, "green", True), "lot0": (t_lot, 0), "lot1": (t_lot, 1), "lot2": (t_lot, 2), "lot3": (t_lot, 3), "flood": (t_flood,), "buoy": (t_buoy,), "dish": (t_dish,), "board": (t_console_board, False), "board_live": (t_console_board, True),
    }
    for k, a in high.items():
        st += halves(k, [two(*a)])
    st += halves("reader", [two(t_reader)]) + [("reader_play", 1, [two(t_reader, f).crop((0, 32, 32, 64)) for f in range(4)], 2)]
    st += door_states("hatch", IRON)
    for i, c in enumerate(HOME):
        b = H(c)
        st += door_states(f"home{i}", [mix(b, INK, 0.7), mix(b, INK, 0.35), b, mix(b, H("#ffffff"), 0.3), mix(b, H("#ffffff"), 0.6)], i)
    f = [portal(k) for k in (0, 0.25, 0.5, 0.75, 1)]
    st += [("closed", 1, [f[0]], None), ("open", 1, [f[4]], None), ("opening", 1, f, 2), ("closing", 1, f[::-1], 2)]
    write("vigil", 32, 32, st)
    sheet_paint()


GLYPHS = {
    "F": "11111 10000 10000 11110 10000 10000 10000", "A": "01110 10001 10001 11111 10001 10001 10001", "I": "111 010 010 010 010 010 111", "R": "11110 10001 10001 11110 10100 10010 10001",
    "S": "01111 10000 10000 01110 00001 00001 11110", "H": "10001 10001 10001 11111 10001 10001 10001", "E": "11111 10000 10000 11110 10000 10000 11111", " ": "000 000 000 000 000 000 000",
}


def sheet_paint():
    """Large things painted on, or let into, a deck: each one picture cut into tiles, column by row from the bottom left"""
    st = []

    def worn(im, seed, most):
        a = np.array(im)
        w = torus(512, seed, 1.3, 2, 200)[:a.shape[0], :a.shape[1]]
        a[..., 3] = (a[..., 3] * np.clip(most - w * 0.35, 0, 0.85)).astype(np.uint8)
        return Image.fromarray(a, "RGBA")

    def cut(name, im):
        c, r = im.width // 32, im.height // 32
        for y in range(r):
            for x in range(c):
                st.append((f"{name}_{x}_{y}", 1, [im.crop((x * 32, (r - 1 - y) * 32, x * 32 + 32, (r - y) * 32))], None))

    def drawn(w, h, fn):
        big = Image.new("RGBA", (w * 64, h * 64), CLEAR)
        fn(ImageDraw.Draw(big))
        return big.resize((w * 32, h * 32), Image.LANCZOS)

    # The barge's mark, a pair of scales, level; and her name
    c = H("#d8c8a0")

    def scales(d):
        d.line([(320, 60), (320, 430)], fill=c, width=22), d.line([(200, 440), (440, 440)], fill=c, width=26), d.line([(90, 120), (550, 120)], fill=c, width=20), d.ellipse([294, 30, 346, 82], fill=c)
        for x in (110, 530):
            d.line([(x, 124), (x - 74, 290)], fill=c, width=8), d.line([(x, 124), (x + 74, 290)], fill=c, width=8), d.chord([x - 90, 210, x + 90, 370], 0, 180, fill=c)

    def name(d):
        x = 14
        for ch in "FAIR SHARES":
            rows = GLYPHS[ch].split()
            for j, row in enumerate(rows):
                for i, b in enumerate(row):
                    if b == "1":
                        d.rectangle([x + i * 14, 14 + j * 14, x + i * 14 + 13, 14 + j * 14 + 13], fill=c)
            x += len(rows[0]) * 14 + 14

    cut("scales", worn(drawn(10, 8, scales), 290, 0.55))
    cut("name", worn(drawn(14, 2, name), 291, 0.75))

    # The floor of the watch room: the star, ten worlds, and a line to the one they showed a light to
    def orrery(d):
        gold, pale = H("#d8b45c"), H("#a8b4d8")
        m = 13 * 32
        for k in range(10):
            q = 52 + k * 37
            d.ellipse([m - q, m - q, m + q, m + q], outline=pale if k else gold, width=3 if k else 6)
            a = k * 2.4 + 0.7
            x, y = m + math.cos(a) * q, m + math.sin(a) * q
            s = [13, 9, 11, 14, 10, 16, 9, 12, 10, 13][k]
            if k:
                d.ellipse([x - s, y - s, x + s, y + s], fill=[gold, pale, H("#7cc08c"), H("#c87858"), H("#8cc8d8"), H("#d8c088"), H("#b088c8"), pale, H("#c8a060"), H("#88a0d8")][k])
        for a in range(16):
            t, w = a * math.pi / 8, 44 if a % 2 == 0 else 32
            d.line([(m + math.cos(t) * 18, m + math.sin(t) * 18), (m + math.cos(t) * w, m + math.sin(t) * w)], fill=gold, width=5)
        d.ellipse([m - 20, m - 20, m + 20, m + 20], fill=H("#f0d080"))
        # The nearest one is an empty ring, with a hand's print where the world was
        x, y = m + math.cos(0.7) * 52, m + math.sin(0.7) * 52
        d.ellipse([x - 13, y - 13, x + 13, y + 13], fill=H("#101832"), outline=gold, width=5)

    cut("orrery", worn(drawn(13, 13, orrery), 292, 0.7))

    # Round the tenth pillar: lines of light in the stone, four circles about a fifth, and a sixth inside
    def seal(d):
        mx, my = 9 * 32, 7 * 32
        for q, w in ((214, 5), (202, 2), (96, 4)):
            d.ellipse([mx - q * 1.28, my - q, mx + q * 1.28, my + q], outline=FIRE[2], width=w)
        for a in range(4):
            t = a * math.pi / 2 + math.pi / 4
            x, y = mx + math.cos(t) * 190, my + math.sin(t) * 148
            for q, w, c in ((44, 5, FIRE[2]), (34, 2, FIRE[1])):
                d.ellipse([x - q, y - q, x + q, y + q], outline=c, width=w)
            d.line([(mx + math.cos(t) * 120, my + math.sin(t) * 94), (x - math.cos(t) * 44, y - math.sin(t) * 44)], fill=FIRE[3], width=5)
        for a in range(72):
            t, q = a * math.pi / 36, 208 if a % 6 else 220
            d.line([(mx + math.cos(t) * 256, my + math.sin(t) * 200), (mx + math.cos(t) * q * 1.28, my + math.sin(t) * q)], fill=FIRE[3], width=3)

    cut("seal", worn(drawn(9, 7, seal), 293, 0.85))
    write("vigil_paint", 32, 32, st)


# ================= the big pieces =================
BW, BH = 96, 128


def big(fn, *a):
    im = new(BW, BH)
    fn(im, *a)
    return outline(im, INK)


def tree(im, seed, pal, fruit=None, bark=APPLE):
    r = rnd(seed)
    # The trunk and its limbs, drawn as tapering strokes
    tips = []

    def limb(x, y, a, L, w):
        for k in range(int(L)):
            t = k / L
            q = w * (1 - t * 0.45)
            for u in range(int(-q), int(q) + 1):
                px(im, int(x + u), int(y), shade(bark, 0.55 - u / max(1, q) * 0.3 + 0.08 * math.sin(y * 0.8 + u)))
            x += math.sin(a)
            y -= math.cos(a)
            a += r.uniform(-0.06, 0.06)
        if w < 2.4:
            tips.append((x, y))
            return
        for s in (-1, 1):
            limb(x, y, a + s * r.uniform(0.45, 0.8), L * r.uniform(0.6, 0.8), w * 0.6)

    for s in (-1, 1):
        limb(47 + s * 3, 121, s * 1.35, 9, 2.2)
    tips.clear()
    limb(47, 122, r.uniform(-0.1, 0.1), 32, 6)
    heads = [(x + r.uniform(-7, 7), y + r.uniform(-7, 7), r.uniform(9, 14)) for x, y in tips for _ in range(3)] + [(47 + r.uniform(-20, 20), 48 + r.uniform(-14, 10), 14) for _ in range(5)]
    heads = sorted(((max(q + 1, min(BW - q - 2, x)), max(q + 1, y), q) for x, y, q in heads), key=lambda h: h[1])
    z = np.full((BH, BW), -1.0)
    ys, xs = np.mgrid[0:BH, 0:BW].astype(float)
    for x, y, q in heads:
        d2 = q * q - (xs - x) ** 2 - ((ys - y) * 1.15) ** 2
        z = np.maximum(z, np.where(d2 > 0, np.sqrt(np.maximum(d2, 0)) + (y * -0.12), -1.0 if z is None else -99))
    inside = z > -50
    inside &= z != -1.0
    lit = np.clip((z - roll(z, 2, 3)) * 0.09, -0.3, 0.3)
    n = torus(128, seed, 0.9, 6, 60)[:BH, :BW]
    v = np.clip(0.48 + lit + n * 0.13 + (64 - ys) * 0.004, 0, 1)
    col = np.array(paint(v, pal, 0.9))
    a = np.array(im)
    ragged = inside & (n > -1.5)
    a[ragged] = col[ragged]
    im.paste(Image.fromarray(a, "RGBA"))
    if fruit:
        spots = np.argwhere(inside)
        for _ in range(26):
            y, x = spots[r.randrange(len(spots))]
            ball(im, x, y, 2.4, 2.4, fruit, 0.35, 1), px(im, int(x), int(y) - 3, EARTH[2])
    # A prop under the longest limb
    line(im, 66, 76, 72, 122, APPLE[4]), line(im, 67, 76, 73, 122, APPLE[1])


def b_reactor(im, f=0):
    ball(im, 47.5, 106, 42, 18, IRON, 0.1, 0.55), ball(im, 47.5, 103, 36, 14, IRON, 0.25, 0.75)
    for x in (10, 78):
        tube(im, x, 60, x + 8, 108, LEAD), rect(im, x - 1, 78, x + 9, 80, BRASS[3])
    tube(im, 21, 24, 74, 102, BONE, True, 0.12, 0.95), ball(im, 47.5, 24, 27, 12, BONE, 0.45, 1), ball(im, 47.5, 22, 17, 7, ENAM, 0.3, 0.8), ball(im, 47.5, 102, 27, 8, BONE, 0.1, 0.5)
    for y in (38, 62, 86):
        for x in range(21, 75):
            q = int(math.sqrt(max(0, 1 - ((x - 47.5) / 27) ** 2)) * 6)
            for k in range(4):
                px(im, x, y + q + k, shade(BRASS, 0.9 - k * 0.2 - abs(x - 38) * 0.01))
    # The split, top to bottom, with a very little blue left in it
    r = rnd(300)
    x = 56.0
    for y in range(26, 106):
        x += r.uniform(-1.5, 1.4) + (56 - x) * 0.05
        w = 2 + int(3 * math.sin((y - 26) / 80 * math.pi))
        for u in range(-w, w + 1):
            px(im, int(x + u), y, INK if abs(u) > w - 2 else shade(COLD, 0.12 + 0.3 * (1 - abs(u) / (w + 1)) + 0.12 * math.sin(f * 1.57 + y * 0.1)))
        px(im, int(x - w - 1), y, BONE[5])
    rect(im, 30, 50, 42, 57, BONE[5]), line(im, 32, 52, 40, 52, ENAM[2]), line(im, 32, 55, 37, 55, ENAM[2])


def b_drive(im):
    block(im, 6, 88, 89, 122, 16, IRON, 0.5, 0.28)
    tube(im, 14, 48, 81, 98, BONE, False, 0.15, 1)
    for x in range(14, 82, 11):
        rect(im, x, 45, x + 4, 100, shade(BRASS, 0.45)), line(im, x, 45, x, 100, BRASS[4]), line(im, x + 4, 45, x + 4, 100, BRASS[1])
    ball(im, 82, 73, 9, 27, BONE, 0.1, 0.7), ball(im, 84, 73, 6, 20, IRON, 0.0, 0.3), ball(im, 13, 73, 8, 26, BONE, 0.4, 1), ball(im, 12, 73, 4, 13, ENAM, 0.3, 0.9)
    tube(im, 40, 20, 55, 48, LEAD), rect(im, 38, 30, 57, 33, BRASS[3]), ball(im, 47.5, 20, 8, 4, LEAD, 0.5, 1)
    # The ribbon, and its bow, and the seal
    for x in range(8, 90):
        y = int(80 + math.sin(x * 0.05) * 5)
        for k in range(5):
            px(im, x, y + k, shade(PLUSH, 0.85 - k * 0.12))
    for s in (-1, 1):
        ball(im, 48 + s * 9, 82, 8, 5, PLUSH, 0.35, 1), line(im, 48 + s * 3, 86, 48 + s * 9, 100, PLUSH[3]), line(im, 48 + s * 4, 86, 48 + s * 10, 100, PLUSH[2])
    ball(im, 48, 83, 4, 4, PLUSH, 0.5, 1), rect(im, 20, 108, 44, 116, BRASS[3]), line(im, 23, 111, 41, 111, BRASS[0]), line(im, 23, 114, 35, 114, BRASS[0]), ball(im, 76, 112, 4, 4, PLUSH, 0.2, 0.8)


def b_condenser(im):
    """One of the two that made steam into water again, and gave the Street its hot taps"""
    block(im, 8, 100, 87, 123, 14, IRON, 0.45, 0.25)
    for x, h in ((12, 30), (38, 14), (64, 34)):
        tube(im, x, h, x + 19, 108, LEAD if x != 38 else BONE, True, 0.12, 0.95), ball(im, x + 9.5, h, 10, 5, LEAD if x != 38 else BONE, 0.5, 1)
        for y in range(h + 14, 104, 16):
            rect(im, x - 1, y, x + 20, y + 2, BRASS[2]), line(im, x - 1, y, x + 20, y, BRASS[4])
    for y in (52, 82):
        tube(im, 8, y, 87, y + 6, LINEN, False, 0.25, 0.95)
        for x in (33, 60):
            rect(im, x, y - 2, x + 3, y + 8, IRON[3]), line(im, x, y - 2, x, y + 8, IRON[5])
    clockface(im, 47.5, 36, 7), ball(im, 47.5, 69, 6, 6, PLUSH, 0.3, 1), ball(im, 47.5, 69, 3.4, 3.4, IRON, 0, 0.2)
    rect(im, 16, 113, 40, 119, BONE[4]), line(im, 18, 115, 36, 115, INK), line(im, 18, 117, 31, 117, INK)
    frost(im, 331, 240, ICE, (8, 60, 88, 122))


def b_pillar(im, f=0):
    k = P("#06060b", "#0e0f18", "#1a1c2a", "#2c3044", "#4a5070")
    ball(im, 47.5, 114, 34, 11, k, 0.05, 0.5)
    for y in range(6, 114):
        w = 17 + (y - 6) * 0.055
        for x in range(int(47.5 - w), int(47.5 + w) + 1):
            u = (x - 47.5) / w
            t = 0.62 - abs(u + 0.35) * 0.45 if abs(u) < 0.72 else 0.12 + (0.2 if u < 0 else 0)
            px(im, x, y, shade(k, t))
    for x in range(31, 65):
        for y in range(3, 9):
            if abs(x - 47.5) < 16 - (8 - y) * 0.6:
                px(im, x, y, shade(k, 0.85 - (x - 31) * 0.01))
    g = 0.75 + 0.25 * math.sin(f * math.pi / 2)
    def ring(cx, cy, q, c, w=1.2):
        for a in range(140):
            px(im, int(round(cx + math.cos(a * 0.0449) * q)), int(round(cy + math.sin(a * 0.0449) * q)), c)
            if w > 1.4:
                px(im, int(round(cx + math.cos(a * 0.0449) * (q - 1))), int(round(cy + math.sin(a * 0.0449) * (q - 1))), c)
    gold = mix(FIRE[1], FIRE[3], g)
    ball(im, 47.5, 34, 5, 5, FIRE, 0.4 + 0.3 * g, 1)
    ring(47.5, 34, 6, gold)
    for a in range(4):
        ring(47.5 + math.cos(a * 1.571 + 0.785) * 15 * 0.72, 34 + math.sin(a * 1.571 + 0.785) * 15 * 1.1, 4.4, gold)
    # The other one: close against the lamp, and worn deepest
    ring(47.5, 53, 8, FIRE[3], 2), hand(im, 47.5, 56, 6.5, FIRE[4])
    line(im, 47, 63, 47, 113, mix(FIRE[0], FIRE[2], g)), line(im, 48, 63, 48, 113, mix(FIRE[0], FIRE[1], g))
    r = rnd(310)
    for y in range(72, 108, 4):
        for s in (-1, 1):
            x = 47.5 + s * 5
            for _ in range(3):
                w = r.randint(1, 3)
                line(im, x, y, x + s * w, y, k[4]), px(im, int(x), y - 1, k[4])
                x += s * (w + 1.6)


def b_bell(im, f=0):
    a = [0, 3, 0, -3][f]
    wood(im, 12, 116, 83, 123, 320, 0.45), rect(im, 14, 14, 20, 118, APPLE[2]), line(im, 14, 14, 14, 118, APPLE[4]), rect(im, 75, 14, 81, 118, APPLE[1]), line(im, 75, 14, 75, 118, APPLE[3]), wood(im, 8, 8, 87, 16, 321, 0.6)
    for y in range(20, 96):
        t = (y - 20) / 75
        w = 11 + 13 * t ** 0.5 + 9 * max(0, t - 0.72) ** 1.1 * 3
        o = a * t
        for x in range(int(47.5 + o - w), int(47.5 + o + w) + 1):
            u = (x - 47.5 - o) / w
            px(im, x, y, shade(BONE if y % 30 > 3 else BRASS, 0.92 - abs(u + 0.35) * 0.62 - (0.15 if y > 90 else 0)))
    ball(im, 47.5 + a, 96, 30, 4, IRON, 0, 0.15), ball(im, 47.5 - a, 98, 5, 5, BRASS, 0.2, 0.9), rect(im, 44, 14, 51, 21, IRON[3])
    hand(im, 47.5 + a * 0.6, 62, 13, BRASS[1]), line(im, 47 - a, 102, 47 - a, 114, STRAW[3])


def b_watchlamp(im, lit):
    for s in (-1, 1):
        line(im, 47 + s * 6, 80, 47 + s * 26, 122, BRASS[2]), line(im, 48 + s * 6, 80, 48 + s * 26, 122, BRASS[1])
    ball(im, 47.5, 120, 32, 6, BRASS, 0.15, 0.6), tube(im, 44, 74, 51, 118, BRASS)
    for t in range(-60, 61):
        x, y = 47.5 + math.sin(t * 0.0175) * 34, 84 - math.cos(t * 0.0175) * -14
        rect(im, x, y, x + 1, y + 3, BRASS[3] if t % 10 else BRASS[4])
    tube(im, 22, 26, 73, 76, IRON, True, 0.12, 0.8), ball(im, 47.5, 26, 26, 7, IRON, 0.4, 0.9), ball(im, 47.5, 76, 26, 7, IRON, 0.1, 0.4)
    ball(im, 47.5, 51, 22, 21, BRASS, 0.2, 1)
    if lit:
        ball(im, 47.5, 51, 18.5, 17.5, P("#ffe8b0", "#fff8e0", "#ffffff"), 0.2, 1)
    else:
        ball(im, 47.5, 51, 18.5, 17.5, P("#0c1424", "#1c3050", "#5478a4"), 0.05, 0.9)
        for y in range(36, 68, 5):
            w = math.sqrt(max(0, 17.5 ** 2 - (y - 51) ** 2)) * 1.05
            rect(im, 47.5 - w, y, 47.5 + w, y + 2, IRON[2]), line(im, 47.5 - w, y, 47.5 + w, y, IRON[4])
    rect(im, 38, 10, 57, 20, IRON[2]), rect(im, 35, 8, 60, 11, IRON[3]), rect(im, 74, 46, 82, 49, BRASS[3]), ball(im, 84, 47.5, 3, 3, PLUSH, 0.4, 1)


def b_stage(im, up):
    wood(im, 0, 100, 95, 119, 330, 0.55), rect(im, 0, 120, 95, 126, APPLE[1])
    if up:
        rect(im, 6, 20, 89, 100, H("#1b2a50"))
        r = rnd(331)
        for _ in range(40):
            px(im, r.randint(6, 89), r.randint(20, 60), BONE[4])
        for x in range(6, 90):
            h = int(12 + 4 * math.sin(x * 0.08))
            for y in range(100 - h, 101):
                px(im, x, y, shade(LEAF, 0.5 + (100 - y) * 0.02))
        for i, x in enumerate((10, 19, 29, 62, 72, 81)):
            y = 72 + (i % 2) * 5
            rect(im, x, y, x + 7, y + 11, [LINEN, PLUSH, STRAW][i % 3][2]), rect(im, x + 2, y + 4, x + 4, y + 7, FIRE[3])
            for k in range(5):
                line(im, x - 1 + k, y - k, x + 8 - k, y - k, APPLE[1])
        for k in range(26):
            line(im, 48 - (26 - k) * 0.4, 84 - k, 48 + (26 - k) * 0.4, 84 - k, FIRE[1 + (k > 6) + (k > 16)][:3] + (255,))
        rect(im, 38, 84, 58, 86, APPLE[2]), rect(im, 43, 88, 53, 100, ENAM[4]), rect(im, 46, 91, 50, 95, FIRE[3])
        for k in range(7):
            line(im, 42 + k, 88 - k, 54 - k, 88 - k, ENAM[2])
    for x in range(96):
        hem = 100 if not up else (100 if x < 12 or x > 83 else 26 + int(6 * abs(math.sin(x * 0.11))))
        t = 0.45 + math.sin(x * math.pi / 5) * 0.27
        for y in range(16, hem):
            px(im, x, y, shade(PLUSH, t - (y - 16) * 0.001))
        for y in range(hem - 4, hem):
            px(im, x, y, shade(BRASS, t + 0.3))
    # The arch over it, with a small sun in the middle
    for x in range(96):
        y = int(12 - 9 * math.cos((x - 47.5) / 48 * 1.5))
        for k in range(9):
            px(im, x, y + k + 2, shade(BRASS, 0.85 - k * 0.09 + (0.12 if x % 8 < 4 else 0)))
    ball(im, 47.5, 9, 7, 7, FIRE, 0.3, 0.9)
    rect(im, 0, 14, 5, 100, BRASS[2]), line(im, 0, 14, 0, 100, BRASS[4]), rect(im, 90, 14, 95, 100, BRASS[1]), line(im, 90, 14, 90, 100, BRASS[3])


def b_nozzle(im):
    for y in range(4, 122):
        t = (y - 4) / 118
        w = 15 + 30 * t ** 0.62
        for x in range(int(47.5 - w), int(47.5 + w) + 1):
            u = (x - 47.5) / w
            v = 0.86 - abs(u + 0.3) * 0.62
            if y % 14 < 2:
                v += 0.12
            if y % 14 == 13:
                v -= 0.25
            if int((math.asin(max(-1, min(1, u))) + 1.6) * 6) % 2 == 0:
                v -= 0.05
            px(im, x, y, shade(IRON if y < 24 else P("#5a4238", "#8c6c54", "#b89a78", "#dcc8a8", "#f8f0dc"), v))
    ball(im, 47.5, 119, 45, 8, P("#05060c", "#141826", "#2a3248"), 0, 0.9)


def b_crane(im):
    block(im, 24, 92, 71, 123, 18, STRAW, 0.6, 0.35), rect(im, 24, 108, 71, 112, INK)
    for x in range(24, 72, 8):
        for k in range(5):
            line(im, x + k, 108 + k, x + k + 3, 108 + k, STRAW[3])
    block(im, 32, 62, 56, 96, 20, STRAW, 0.75, 0.45), rect(im, 35, 78, 48, 88, ICE[1]), line(im, 36, 79, 42, 86, ICE[4])
    for a, b in (((52, 70), (90, 14)), ((58, 78), (94, 20))):
        for o in (0, 1):
            line(im, a[0] + o, a[1], b[0] + o, b[1], STRAW[3 - o])
    for k in range(9):
        t, u = k / 9, (k + 1) / 9
        line(im, 52 + 38 * t, 70 - 56 * t, 58 + 36 * u, 78 - 58 * u, STRAW[2])
    line(im, 91, 18, 91, 84, IRON[4]), ball(im, 91, 87, 4, 4, IRON, 0.3, 0.9), line(im, 91, 90, 88, 96, IRON[4]), line(im, 44, 62, 88, 14, IRON[3]), rect(im, 26, 97, 40, 104, BONE[4]), line(im, 28, 99, 38, 99, INK), line(im, 28, 102, 35, 102, INK)


def b_boat(im):
    for y in range(44, 112):
        t = (y - 44) / 68
        for x in range(4, 92):
            u = (x - 47.5) / 43
            if abs(u) >= 1:
                continue
            top, bot = 62 - 16 * (1 - u ** 4) ** 0.5, 78 + 30 * (1 - abs(u) ** 2.6) ** 0.5
            if top <= y <= bot:
                v = 0.95 - (y - top) / (bot - top) * 0.75 - max(0, u) * 0.12
                c = shade(BONE, v)
                if 0.52 < (y - top) / (bot - top) < 0.62:
                    c = shade(PLUSH, v + 0.3)
                px(im, x, y, c)
    for i in range(6):
        ball(im, 18 + i * 12, 66, 4, 4, BRASS, 0.3, 0.9), ball(im, 18 + i * 12, 66, 2.8, 2.8, ENAM, 0.1, 0.6)
    ball(im, 47.5, 47, 14, 6, ENAM, 0.3, 0.9)
    for x in (22, 70):
        rect(im, x, 40, x + 3, 118, LEAD[2]), line(im, x, 40, x, 118, LEAD[4]), rect(im, x - 3, 116, x + 6, 120, IRON[3])
    for k, x in enumerate((40, 46, 52)):
        rect(im, x, 92, x + 2 + (k == 0) * 2, 99, ENAM[2])


def b_chunk(im, v):
    r = rnd(340 + v)
    if v in (0, 3):
        # A slab with a broken outline: hull outside, or somebody's wallpaper
        pts = [(47 + math.cos(a * 0.524) * r.uniform(28, 44), 66 + math.sin(a * 0.524) * r.uniform(30, 48)) for a in range(12)]
        m = Image.new("L", (BW, BH), 0)
        ImageDraw.Draw(m).polygon(pts, fill=255)
        M = np.array(m) > 0
        for y in range(BH):
            for x in range(BW):
                if not M[y, x]:
                    if y > 5 and M[max(0, y - 6):y, x].any():
                        px(im, x, y, shade(IRON, 0.25))
                    continue
                if v == 0:
                    c = shade(BONE, 0.72 - (y - 20) * 0.003 - (0.22 if x % 24 == 0 or y % 24 == 0 else 0))
                    if 60 < y < 68:
                        c = shade(ENAM, 0.55)
                else:
                    c = mix(H("#8aa0b0"), H("#c0a890"), 0.5 if x % 10 < 5 else 0.2)
                    if (x % 10, y % 12) in ((2, 4), (3, 4), (2, 5), (7, 10), (8, 10), (7, 9)):
                        c = PLUSH[2]
                    if y > 92:
                        c = shade(APPLE, 0.45 + (0.1 if x % 7 else -0.2))
                px(im, x, y, c)
        if v == 0:
            rect(im, 36, 36, 58, 54, BRASS[2]), rect(im, 38, 38, 56, 52, PLUSH[2])
            for x in range(38, 57, 3):
                line(im, x, 38, x, 52, PLUSH[1])
        else:
            rect(im, 34, 48, 52, 66, BRASS[2]), rect(im, 36, 50, 50, 64, ENAM[4]), ball(im, 43, 58, 4, 5, APPLE, 0.6, 0.9)
        for _ in range(5):
            x, y = pts[r.randrange(12)]
            for k in range(14):
                px(im, int(x + math.sin(k * 0.4) * 2), int(y + k), LEAD[3])
    elif v == 1:
        for k in range(5):
            for a in range(110):
                t = a * 0.0245 + 0.25
                x, y = 12 + k * 15 + math.cos(t) * 10, 66 - math.sin(t) * (40 - k * 4) + k * 5
                for w in range(5):
                    px(im, int(x + w), int(y), shade(BONE, 0.8 - w * 0.13))
        line(im, 10, 62, 88, 84, BONE[3]), line(im, 10, 63, 88, 85, BONE[1]), line(im, 10, 64, 88, 86, BONE[0])
        for x, y in ((24, 34), (54, 40)):
            rect(im, x, y, x + 16, y + 14, BONE[4]), line(im, x, y + 14, x + 16, y + 14, BONE[1])
    else:
        for k in range(150):
            a, q = k * 0.1, 8 + k * 0.17
            x, y = 47 + math.cos(a) * q, 66 + math.sin(a) * q * 0.62
            for w in range(9):
                px(im, int(x), int(y + w), shade(BONE, 0.9 - w * 0.07 - (0.3 if math.sin(a) < 0 else 0)))


def sheet_big():
    st = [("reactor", 1, [big(b_reactor, f) for f in range(4)], 6), ("drive", 1, [big(b_drive)], None), ("condenser", 1, [big(b_condenser)], None), ("pillar", 1, [big(b_pillar, f) for f in range(4)], 6)]
    st += [(f"tree_frozen{v}", 1, [big(tree, 350 + v, RIME, None, P("#1c2430", "#38485a", "#64788a", "#a0b4c0"))], None) for v in range(2)]
    st += [("tree_live", 1, [big(tree, 361, LEAF)], None), ("tree_apple", 1, [big(tree, 361, LEAF, P("#7a1c1c", "#c43a2c", "#ec8a3c", "#fbe08a"))], None)]
    st += [("crane", 1, [big(b_crane)], None), ("boat", 1, [big(b_boat)], None), ("bell", 1, [big(b_bell)], None), ("bell_ring", 1, [big(b_bell, f) for f in range(4)], 2)]
    st += [("watchlamp", 1, [big(b_watchlamp, False)], None), ("watchlamp_lit", 1, [big(b_watchlamp, True)], None), ("stage", 1, [big(b_stage, False)], None), ("stage_open", 1, [big(b_stage, True)], None), ("nozzle", 1, [big(b_nozzle)], None)]
    st += [(f"chunk{v}", 1, [big(b_chunk, v)], None) for v in range(4)]
    write("vigil_big", BW, BH, st)


# ================= what moves =================
def moth(f, dead=False):
    """Two pairs of wings, folding; the front pair pointed, with an eye on each"""
    im = new()
    y = 15 if not dead else 24
    s = [1, 0.8, 0.4, 0.8][f]
    pal = P("#4c5064", "#74798e", "#9da2b4", "#c6c9d4") if not dead else IRON
    for k in (-1, 1):
        for j in range(-6, 7):
            # the front wing reaches out and up, the hind one is short and round
            w = (9.5 - abs(j + 3) * 1.5 if j < 1 else 6.2 - (j - 2) ** 2 * 0.36) * s
            for i in range(int(max(0, w)) + 1):
                t = 0.95 - i * 0.055 - (0.28 if j == 1 else 0) - (0.2 if (i + j) % 4 == 0 else 0)
                px(im, int(16 + k * (i + 1)) - (k < 0), y + j - int(i * 0.25), shade(pal, t))
        px(im, int(16 + k * 5 * s) - (k < 0), y - 4, ENAM[1])
    rect(im, 15, y - 4, 16, y + 5, STRAW[0] if not dead else IRON[1])
    px(im, 13, y - 7, BONE[2]), px(im, 14, y - 6, BONE[2]), px(im, 17, y - 6, BONE[2]), px(im, 18, y - 7, BONE[2])
    return outline(im, INK)


GREYBLUE = P("#1c2232", "#333e56", "#50607e", "#7486a6", "#a4b4cc")


def cat(d, f=0, dead=False):
    im = new()
    if dead:
        ball(im, 15, 24, 9, 4, GREYBLUE, 0.1, 0.6), ball(im, 24, 24, 4, 3.4, GREYBLUE, 0.2, 0.7)
        return outline(im, INK)
    o = [0, 1][f]
    if d in "ew":
        for x in (9, 12, 19, 22):
            rect(im, x + (o if x % 2 else -o), 21, x + 1 + (o if x % 2 else -o), 27, GREYBLUE[1])
        ball(im, 15.5, 19, 8.5, 4.2, GREYBLUE, 0.2, 0.9), ball(im, 24, 13, 4.4, 4, GREYBLUE, 0.3, 1)
        for x in (21, 25):
            rect(im, x, 8, x + 1, 10, GREYBLUE[3]), px(im, x, 7, GREYBLUE[3])
        px(im, 26, 13, STRAW[3])
        for k in range(12):
            px(im, int(7 - math.sin(k * 0.3) * 3), 18 - k, GREYBLUE[2]), px(im, int(8 - math.sin(k * 0.3) * 3), 18 - k, GREYBLUE[3])
        return outline(im if d == "e" else im.transpose(Image.FLIP_LEFT_RIGHT), INK)
    for x in (11, 18):
        rect(im, x, 22, x + 2, 27 - (o if x < 15 else 0), GREYBLUE[1])
    ball(im, 15.5, 19, 5.6, 6, GREYBLUE, 0.2, 0.8)
    if d == "n":
        for k in range(12):
            px(im, int(16 + math.sin(k * 0.4) * 2), 20 - k, GREYBLUE[4])
    ball(im, 15.5, 11, 5, 4.4, GREYBLUE, 0.3, 1)
    for x in (11, 18):
        rect(im, x, 6, x + 2, 8, GREYBLUE[3]), px(im, x + 1, 5, GREYBLUE[3])
    if d == "s":
        px(im, 13, 11, STRAW[4]), px(im, 18, 11, STRAW[4]), px(im, 15, 13, PLUSH[4]), px(im, 16, 13, PLUSH[4])
    return outline(im, INK)


def live_end(f, dead=False):
    im = new()
    r = rnd(400 + f)
    for k in range(30):
        t = k / 30
        x, y = 16 + math.sin(t * 5 + (0 if dead else f * 1.57)) * 7 * t, 31 - k * 0.8 if not dead else 28 - k * 0.1
        if dead:
            x = 3 + k * 0.8
        for w in range(-2, 3):
            px(im, int(x + w) if not dead else int(x), int(y) if not dead else int(y + w), shade(LEAD if k % 6 else BRASS, 0.7 - w * 0.12))
    im = outline(im, INK)
    if not dead:
        x, y = 16 + math.sin(5 + f * 1.57) * 7, 6
        for _ in range(6):
            a, X, Y = r.uniform(0, 6.3), x, y
            for _ in range(3):
                nx, ny = X + math.cos(a) * 3, Y + math.sin(a) * 3
                line(im, X, Y, nx, ny, COLD[3])
                X, Y, a = nx, ny, a + r.uniform(-1, 1)
        ball(im, x, y, 2.4, 2.4, COLD, 0.7, 1)
    return im


def watch(d, f=0, dead=False):
    """An empty suit, with a lamp held out"""
    im = new()
    if dead:
        ball(im, 14, 25, 10, 4, BONE, 0.2, 0.8), ball(im, 24, 23, 4.6, 4.4, BONE, 0.3, 1), ball(im, 25, 23, 2.6, 2.4, [INK, INK]), rect(im, 5, 27, 9, 29, IRON[2])
        return outline(im, INK)
    o = [0, 1, 0, -1][f]
    for x, q in ((11, max(0, o)), (17, max(0, -o))):
        rect(im, x, 21, x + 3, 28 - q, BONE[3]), rect(im, x - 1, 28 - q, x + 3, 29 - q, IRON[2])
    rect(im, 10, 12, 21, 22, BONE[4]), line(im, 10, 12, 10, 22, BONE[5]), rect(im, 20, 12, 21, 22, BONE[2]), rect(im, 10, 20, 21, 21, ENAM[2])
    rect(im, 7, 13, 9, 20, BONE[3])
    if d == "n":
        rect(im, 11, 11, 20, 19, BONE[2]), rect(im, 12, 12, 14, 18, ENAM[3]), rect(im, 17, 12, 19, 18, ENAM[3])
    elif d == "s":
        rect(im, 12, 15, 18, 18, ENAM[3]), px(im, 14, 16, FIRE[2]), px(im, 16, 16, IRON[1])
    ball(im, 15.5, 7, 6, 5.6, BONE, 0.35, 1)
    if d == "s":
        ball(im, 15.5, 7.5, 4, 3.4, P("#04060c", "#0c1220", "#2a3e60"), 0, 0.9), px(im, 13, 6, COLD[4])
    if d == "e":
        ball(im, 18.5, 7.5, 2.6, 3.2, P("#04060c", "#1c2a44"), 0, 0.9)
    rect(im, 22, 13, 24, 17, BONE[3]), line(im, 24, 17, 26, 17, BONE[2])
    im = outline(im, INK)
    rect(im, 25, 18, 28, 23, BRASS[2]), rect(im, 26, 19, 27, 22, FIRE[4]), line(im, 25, 17, 28, 17, BRASS[4])
    for q in range(1, 3):
        for a in range(12):
            px(im, int(26.5 + math.cos(a * 0.524) * (3 + q)), int(20.5 + math.sin(a * 0.524) * (3.4 + q)), FIRE[3][:3] + (90 // q,))
    return im.transpose(Image.FLIP_LEFT_RIGHT) if d == "w" else im


def boatswain(d, f=0, mode="on"):
    """A lading engine: white plate, yellow stripes, two great arms and one round lamp"""
    im = new(64, 64)
    lamp_pal = {"on": FIRE, "off": P("#1c6a40", "#5cd890", "#c8ffe0", "#f4fff8"), "dead": IRON}[mode]
    drop = {"on": 0, "off": 7, "dead": 13}[mode]
    o = [0, 1, 0, -1][f] if mode == "on" else 0
    side = d in "ew"
    # Tracks
    for x in ((10, 40) if not side else (12,)):
        w = 14 if not side else 38
        block(im, x, 46, x + w, 61, 9, IRON, 0.45, 0.2)
        for k in range(x + 1 + (f * 2 if mode == "on" else 0) % 4, x + w, 4):
            line(im, k, 54, k, 60, IRON[4])
    y = 14 + drop
    # Body, and its stripe
    x0, x1 = (15, 48) if not side else (18, 45)
    block(im, x0, y, x1, 48 + min(drop, 8), 26 - drop // 2, BONE, 0.85, 0.58)
    base = 44 + min(drop, 8)
    for x in range(x0, x1 + 1):
        for q in range(5):
            px(im, x, base - q, STRAW[3] if ((x + q) // 5) % 2 else IRON[0])
    line(im, x0, base - 6, x1, base - 6, BONE[1])
    # Arms, one before and one after the other
    for i, x in enumerate((3, 49) if not side else (24,)):
        s = o * (1 if i else -1)
        rect(im, x, y + 6, x + 11, y + 16, STRAW[2]), line(im, x, y + 6, x + 11, y + 6, STRAW[4]), ball(im, x + 5.5, y + 7, 7, 5.6, STRAW, 0.3, 1)
        a = min(61, y + 32 + s * 2 + drop)
        tube(im, x + 2, y + 16, x + 9, max(y + 18, a - 8), IRON), block(im, x, max(y + 18, a - 9), x + 11, a, 7, STRAW, 0.7, 0.42)
        for q in (x + 1, x + 5, x + 9):
            rect(im, q, a, q + 1, min(63, a + 2), IRON[3])
    if d == "n":
        # The drawings on its back
        for x, z, c in ((19, 24, PLUSH), (28, 21, ENAM), (38, 25, LEAF), (24, 31, FIRE)):
            z += drop
            rect(im, x, z, x + 7, z + 6, BONE[5]), ball(im, x + 3, z + 3, 2, 2, c, 0.4, 0.8), line(im, x + 1, z + 5, x + 6, z + 5, LEAF[2]), px(im, x + 3, z, STRAW[3])
    else:
        cx = {"s": 31.5, "e": 39, "w": 39}[d]
        ball(im, cx, y + 13, 8.4 if not side else 6, 8.4, IRON, 0.2, 0.7), ball(im, cx, y + 13, 6.2 if not side else 4.2, 6.2, lamp_pal, 0.35 if mode != "dead" else 0, 1 if mode != "dead" else 0.25)
        rect(im, x0 + 2, y + 25, x0 + 9, y + 29, ENAM[2])
    # The hook, on its wire
    if mode != "dead":
        line(im, x1 - 4, y - 2, x1 + 4, y - 11, IRON[4]), line(im, x1 - 3, y - 2, x1 + 5, y - 11, IRON[2]), line(im, x1 + 5, y - 11, x1 + 5, y - 1 + o, IRON[5])
        for a in range(9):
            px(im, int(x1 + 3 + math.cos(a * 0.5) * 3), int(y + 1 + o + math.sin(a * 0.5) * 3), BRASS[3])
    im = outline(im, INK)
    return im.transpose(Image.FLIP_LEFT_RIGHT) if d == "w" else im


def sheet_mob():
    write("vigil_mob", 32, 32, [
        ("moth", 1, [moth(f) for f in range(4)], 1.5), ("moth_dead", 1, [moth(1, True)], None), ("cat", 4, dirs(cat, 2), 4), ("cat_dead", 1, [cat("e", 0, True)], None),
        ("live_end", 1, [live_end(f) for f in range(4)], 1.5), ("live_end_dead", 1, [live_end(0, True)], None), ("watch", 4, dirs(watch, 4), 3), ("watch_dead", 1, [watch("s", 0, True)], None),
    ])
    write("vigil_beast", 64, 64, [("boatswain", 4, dirs(boatswain, 4), 3), ("boatswain_off", 4, [boatswain(d, 0, "off") for d in "snew"], None), ("boatswain_dead", 1, [boatswain("s", 0, "dead")], None)])


SHEETS = {"floor": sheet_floor, "walls": sheet_walls, "vigil": sheet_vigil, "big": sheet_big, "mob": sheet_mob}


def index():
    """Adds the sheets to the list the client reads"""
    p = os.path.join(OUT, "..", "..", "_index.json")
    with open(p) as fh:
        had = json.load(fh)
    made = {f"icons/vm/space/{n[:-5]}" for n in os.listdir(OUT) if n.startswith("vigil") and n.endswith(".json")}
    if made - set(had):
        with open(p, "w") as fh:
            json.dump(sorted(set(had) | made), fh, indent=0)


if __name__ == "__main__":
    for k in sys.argv[1:] or SHEETS:
        SHEETS[k]()
    index()
