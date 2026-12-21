#!/usr/bin/env python3
"""Draws what is Nanotrasen's in the Reach (docs/2026-12-21-frontier.md): the furniture of the NTV Perihelion and the
NTV Footnote, and the survey service's clothes. Every pixel of the furniture is drawn here; the clothes are cut to the
shape of the original's white jumpsuit, as make_space_icons.py does, with every colour on them ours.

  fr_nanotrasen.png        32x32
    seal_0 .. seal_8       the survey service's seal let into the deck, three tiles by three: a world on its orbit at
                           its nearest to its star (seal_0 is the top left tile, seal_8 the bottom right)
    runner_0 .. runner_15  the blue carpet that runs the length of her: the number adds up the sides that are an edge
                           (1 north, 2 south, 4 east, 8 west)
    telescope              the lab's window telescope (2 frames)
    spectrograph           a light table that takes a sample's light apart (4 frames)
    core_rack              drilled rock cores, racked and labelled
    case_shell, case_leaf, case_crystal, case_tablet    glass cases with what past surveys brought back
    plinth                 the Builders' disc, held off its plinth by a field (4 frames)
    register               the register of worlds: eight lamps round a star (2 frames)
    banner                 the survey service's banner
    plaque                 the ship's plaque
    poster_file, poster_smile, poster_sign    the company's advice to its staff
    bunk                   two berths, one over the other
    sample_fridge          a cold cabinet of soil and water (2 frames)
  fr_nanotrasen_clothes.png, fr_nanotrasen_worn.png    32x32: the uniforms, folded, and worn in four directions

Run it from anywhere: python3 tools/scripts/art/make_frontier_nanotrasen_icons.py
"""
import json
import math
import os
import random

from PIL import Image

import make_space_icons as art
from make_space_icons import C, H, cut_cloth, darken, lighten, mix, sheet_frame, write

INK = H("#12161c")
STEEL, STEEL_HI, STEEL_LO = H("#97a3b2"), H("#dbe4ee"), H("#525c69")
WHITE, PANEL, PANEL_LO = H("#f3f6fa"), H("#dfe5ec"), H("#a9b4c1")
NAVY, BLUE, BLUE_HI, BLUE_LO = H("#16284f"), H("#2a57a8"), H("#5b8fe0"), H("#1c3c78")
GOLD, GOLD_LO = H("#ecc659"), H("#a27c25")
CYAN, CYAN_HI = H("#5fdcf0"), H("#d2fbff")
GREEN, RED, AMBER = H("#6fe08a"), H("#e0564a"), H("#ffb84a")


def glow(c, x, y, col, a):
    x, y = int(round(x)), int(round(y))
    if 0 <= x < c.w and 0 <= y < c.h:
        o = c.get(x, y)
        if o[3] == 0:
            c.p(x, y, (col[0], col[1], col[2], int(a * 255)))
        else:
            c.p(x, y, (mix(o, col, a)[:3]) + (max(o[3], int(a * 255)),))


# ================= the deck =================
def seal():
    N = 96
    c = C(N, N)
    cx = cy = 47.5
    for y in range(N):
        for x in range(N):
            d = math.hypot(x - cx, y - cy)
            if d > 46.5:
                continue
            if d > 45:
                col = GOLD_LO
            elif d > 38.6:
                col = mix(BLUE, BLUE_HI, 0.35 + (cy - y) / 110)
            elif d > 37.2:
                col = GOLD
            else:
                col = mix(H("#0d1a38"), H("#24447f"), max(0, 1 - math.hypot(x - 30, y - 50) / 60))
            c.p(x, y, col)
    # Ticks round the band, a long one each quarter: a surveyor's circle
    for k in range(72):
        a = math.radians(k * 5)
        long_ = k % 18 == 0
        for r in range(40 if long_ else 42, 45):
            c.p(cx + math.cos(a) * r, cy + math.sin(a) * r, WHITE if long_ else H("#a9c6f2"))
    rnd = random.Random(12)
    for _ in range(46):
        a, r = rnd.random() * math.tau, rnd.random() * 35
        c.p(cx + math.cos(a) * r, cy + math.sin(a) * r, H("#8fb0e6") if rnd.random() < 0.7 else WHITE)
    # The orbit: a long ellipse with the star at one focus
    ax, bx = 31, 19
    fx = math.sqrt(ax * ax - bx * bx)
    tilt = math.radians(-24)

    def pt(t, k=1.0):
        ex, ey = ax * k * math.cos(t), bx * k * math.sin(t)
        return cx + ex * math.cos(tilt) - ey * math.sin(tilt), cy + ex * math.sin(tilt) + ey * math.cos(tilt)

    for i in range(720):
        t = i / 720 * math.tau
        x, y = pt(t)
        if (i // 12) % 3 or abs(t - math.pi) < 0.9:
            c.p(x, y, H("#cfe0ff"))
    sx, sy = cx - fx * math.cos(tilt), cy - fx * math.sin(tilt)
    for y in range(N):
        for x in range(N):
            d = math.hypot(x - sx, y - sy)
            if d < 13:
                c.blend(x, y, GOLD, max(0, 0.55 - d / 24))
    for k in range(8):
        a = k * math.pi / 4 + 0.2
        c.line(sx + math.cos(a) * 7, sy + math.sin(a) * 7, sx + math.cos(a) * (11 if k % 2 else 9), sy + math.sin(a) * (11 if k % 2 else 9), GOLD)
    c.ellipse(sx, sy, 5, 5, GOLD)
    c.ellipse(sx - 1, sy - 1, 3, 3, H("#fff0b8"))
    # The world, where it is nearest
    wx, wy = pt(math.pi)
    c.ellipse(wx, wy, 4, 4, H("#4f9fe6"))
    c.ellipse(wx + 1, wy + 1, 2.6, 2.6, H("#2f6fb8"))
    c.p(wx - 1, wy - 2, WHITE)
    c.p(wx, wy, GREEN)
    c.p(wx - 2, wy + 1, GREEN)
    # Three far worlds, and the pole star
    for t, col in ((0.4, H("#c9a7ff")), (-0.9, H("#ffb27a")), (1.6, H("#a7ffd0"))):
        x, y = pt(t)
        c.ellipse(x, y, 1.6, 1.6, col)
    for r in range(1, 5):
        for dx, dy in ((r, 0), (-r, 0), (0, r), (0, -r)):
            c.p(66 + dx, 24 + dy, mix(WHITE, BLUE_HI, r / 5))
    c.p(66, 24, WHITE)
    return [c.im.crop((tx * 32, ty * 32, tx * 32 + 32, ty * 32 + 32)) for ty in range(3) for tx in range(3)]


def runner(mask):
    """Carpet, edged on the sides in the mask"""
    c = C()
    n, s, e, w = mask & 1, mask & 2, mask & 4, mask & 8
    for y in range(32):
        for x in range(32):
            # A weave, and a small repeating orbit in it
            col = H("#26498c") if (x + y) % 2 else H("#234483")
            dx, dy = (x % 16) - 7.5, (y % 16) - 7.5
            r = math.hypot(dx, dy * 1.6)
            if 4.6 < r < 5.6:
                col = H("#3560ad")
            elif r < 1.2:
                col = H("#4673c4")
            c.p(x, y, col)
    dist = lambda x, y: min(y if n else 99, 31 - y if s else 99, 31 - x if e else 99, x if w else 99)
    for y in range(32):
        for x in range(32):
            d = dist(x, y)
            if d == 0:
                c.p(x, y, H("#132549"))
            elif d in (1, 5):
                c.p(x, y, H("#17305f"))
            elif d in (2, 4):
                c.p(x, y, GOLD_LO if (x + y) % 2 else H("#c59b3a"))
            elif d == 3:
                c.p(x, y, GOLD)
    return c


# ================= the lab =================
def telescope(t):
    c = C()
    # Its mount: a pier and a fork
    c.rect(12, 21, 19, 29, PANEL_LO)
    c.rect(12, 21, 13, 29, PANEL)
    c.rect(9, 28, 22, 30, STEEL_LO)
    c.rect(9, 28, 22, 28, STEEL)
    c.rect(11, 17, 13, 22, STEEL)
    c.rect(18, 17, 20, 22, STEEL_LO)
    # The tube, looking up and to the right
    c.stroke([(9, 21), (23, 7)], 4, WHITE)
    c.stroke([(11, 23), (25, 9)], 1.6, PANEL_LO)
    c.stroke([(12, 18), (13, 17)], 4.4, BLUE)
    c.stroke([(19, 11), (20, 10)], 4.4, BLUE)
    c.ellipse(25, 5, 3.4, 3.4, INK)
    c.ellipse(24.6, 5.4, 2.2, 2.2, H("#2c6f9a"))
    c.p(24, 4, CYAN_HI)
    c.p(25, 5, CYAN if t else H("#3f9fc0"))
    # The eyepiece, and a finder riding the tube
    c.stroke([(7, 23), (5, 25)], 1.4, STEEL_LO)
    c.p(4, 26, INK)
    c.stroke([(11, 12), (16, 7)], 1.1, STEEL)
    c.bevel(0.25, 0.25)
    c.outline(INK)
    c.p(16, 24, GREEN if t else H("#2f7a44"))
    c.p(16, 26, AMBER)
    return c


def spectrograph(t):
    c = C()
    c.rect(3, 13, 28, 27, PANEL)
    c.rect(3, 13, 28, 14, WHITE)
    c.rect(3, 25, 28, 27, PANEL_LO)
    c.rect(5, 28, 8, 30, STEEL_LO)
    c.rect(23, 28, 26, 30, STEEL_LO)
    # A dark stage, a prism on it and the light it throws
    c.rect(5, 15, 26, 23, INK)
    c.line(6, 19, 12, 19, WHITE)
    c.poly([(12, 21), (15, 16), (18, 21)], H("#9fd4ea"))
    c.line(12, 21, 15, 16, CYAN_HI)
    for i, col in enumerate(("#ff5050", "#ffa040", "#ffe860", "#60e070", "#50a0ff", "#a060ff")):
        k = H(col)
        c.line(17, 18, 25, 16 + i, k if (i + t) % 4 else lighten(k, 0.45))
    # A hood with a screen: the lines of whatever is on the stage
    c.rect(6, 3, 25, 12, STEEL)
    c.rect(6, 3, 25, 3, STEEL_HI)
    c.rect(8, 5, 23, 10, H("#0b1a22"))
    rnd = random.Random(5)
    for x in range(8, 24):
        y = 9 - int(4 * abs(math.sin(x * 0.9)) * (0.6 + rnd.random() * 0.4)) + (1 if (x + t) % 5 == 0 else 0)
        c.p(x, y, CYAN if x != 8 + (t * 4) % 16 else WHITE)
    c.outline(INK)
    c.p(5, 26, GREEN)
    c.p(7, 26, AMBER if t % 2 else H("#7a5520"))
    return c


def core_rack():
    c = C()
    c.rect(2, 5, 29, 29, STEEL_LO)
    c.rect(3, 6, 28, 28, H("#2b323c"))
    bands = [("#8c6a4a", "#5f4632", "#b98c5a"), ("#7a828c", "#4d555f", "#c0c8d0"), ("#c9a35a", "#8a6a2e", "#efd28a"), ("#7a4a8c", "#4d2f5c", "#c48ae0"), ("#9c4a3a", "#662c22", "#d8806a"), ("#4a7a6a", "#2c4d42", "#8ac0ac")]
    rnd = random.Random(21)
    for i in range(6):
        y = 7 + i * 4
        x = 4
        cols = [H(v) for v in bands[i]]
        while x < 27:
            w = rnd.randint(2, 6)
            k = rnd.choice(cols)
            c.rect(x, y, min(26, x + w), y + 2, k)
            c.rect(x, y, min(26, x + w), y, lighten(k, 0.35))
            c.rect(x, y + 2, min(26, x + w), y + 2, darken(k, 0.35))
            x += w + 1
        c.p(27, y + 1, WHITE)
        c.p(28, y + 1, RED if i == 3 else WHITE)
    c.rect(2, 4, 29, 5, STEEL_HI)
    c.rect(2, 29, 4, 30, STEEL)
    c.rect(27, 29, 29, 30, STEEL)
    c.outline(INK)
    return c


def case(kind):
    c = C()
    # A plinth with a brass plate, and glass over it
    c.rect(5, 21, 26, 29, PANEL)
    c.rect(5, 21, 26, 21, WHITE)
    c.rect(5, 27, 26, 29, PANEL_LO)
    c.rect(4, 30, 27, 30, STEEL_LO)
    c.rect(12, 24, 19, 25, GOLD)
    c.rect(12, 25, 19, 25, GOLD_LO)
    c.rect(6, 3, 25, 20, H("#1a2b40", 235))
    c.rect(7, 18, 24, 20, H("#31507a"))
    if kind == "shell":
        for i in range(60):
            a = i * 0.22
            r = 0.4 + i * 0.105
            x, y = 15.5 + math.cos(a) * r, 11.5 + math.sin(a) * r
            c.ellipse(x, y, 0.6 + r * 0.16, 0.6 + r * 0.16, mix(H("#c99a6a"), H("#f4e0bd"), (math.sin(a * 3) + 1) / 2))
        for k in range(9):
            c.p(9 + k, 16 + (k % 2), H("#7a5636"))
    elif kind == "leaf":
        c.line(15, 18, 16, 6, H("#8fd07a"))
        for i, (y, s) in enumerate(((15, 1), (13, -1), (11, 1), (9, -1), (7, 1))):
            for k in range(6 - i // 2):
                c.p(15.5 + s * (k + 1), y - k * 0.6, H("#5fb86a"))
                c.p(15.5 + s * (k + 1), y - k * 0.6 + 1, H("#2f7a4a"))
            c.p(15.5 + s * (6 - i // 2), y - 3, H("#ffd0f0"))
        c.ellipse(16, 5, 1.2, 1.2, H("#ff9ad0"))
    elif kind == "crystal":
        for pts, col in (([(10, 18), (12, 8), (15, 18)], "#a86ae0"), ([(13, 18), (17, 4), (20, 18)], "#c58bff"), ([(18, 18), (22, 10), (23, 18)], "#8a4fc8")):
            c.poly(pts, H(col))
            c.line(pts[0][0], pts[0][1], pts[1][0], pts[1][1], lighten(H(col), 0.5))
        for x, y in ((17, 7), (12, 11), (22, 13)):
            c.p(x, y, WHITE)
    else:
        # A tablet: four circles round a fifth
        c.poly([(9, 18), (10, 6), (21, 5), (23, 18)], H("#8f8a78"))
        c.line(10, 6, 21, 5, H("#cfc8b0"))
        c.line(9, 18, 10, 6, H("#cfc8b0"))
        for x, y in ((13, 9), (19, 9), (13, 15), (19, 15), (16, 12)):
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                c.p(x + dx, y + dy, H("#4d4a3e"))
        c.p(16, 12, CYAN)
        c.line(20, 5, 21, 9, H("#5f5b4c"))
    # The glass: its frame, and light across it
    for y in range(3, 21):
        c.p(6, y, STEEL_HI)
        c.p(25, y, STEEL)
    c.rect(6, 2, 25, 3, STEEL)
    c.rect(6, 2, 25, 2, STEEL_HI)
    for k in range(9):
        c.blend(9 + k, 13 - k, WHITE, 0.35)
        c.blend(10 + k, 13 - k, WHITE, 0.2)
        c.blend(14 + k, 16 - k, WHITE, 0.18)
    c.outline(INK)
    return c


def plinth(t):
    c = C()
    c.ellipse(16, 26, 11, 4, STEEL_LO)
    c.ellipse(16, 25, 11, 4, STEEL)
    c.ellipse(16, 24, 8, 2.6, H("#1b2430"))
    for a in range(0, 360, 20):
        x, y = 16 + math.cos(math.radians(a)) * 9.4, 25 + math.sin(math.radians(a)) * 3.2
        c.p(x, y, CYAN_HI if (a // 20 + t) % 3 == 0 else H("#2b7f96"))
    c.outline(INK)
    lift = (0, 1, 1, 0)[t]
    for y in range(6, 24):
        for x in range(7, 26):
            if abs(x - 16) < 3 + (y - 6) * 0.35:
                glow(c, x, y, CYAN, 0.10 + 0.06 * ((x + y + t) % 2))
    # The disc, edge towards us, turning
    cy = 12 - lift
    for y in range(-6, 7):
        for x in range(-9, 10):
            d = (x / 8.6) ** 2 + (y / 5.2) ** 2
            if d <= 1:
                col = mix(H("#6b5c3a"), H("#e2cf96"), 0.5 - x / 20 - y / 12)
                if d > 0.8:
                    col = H("#4a3f26")
                c.p(16 + x, cy + y, col)
    for k in range(4):
        a = math.radians(45 + k * 90 + t * 8)
        x, y = 16 + math.cos(a) * 5, cy + math.sin(a) * 3
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            c.p(x + dx, y + dy, H("#3c3320"))
        c.p(x, y, CYAN if k == t else H("#8a7a4e"))
    c.ellipse(16, cy, 1.4, 1, CYAN_HI if t % 2 else CYAN)
    return c


def sample_fridge(t):
    c = C()
    c.rect(5, 2, 26, 29, PANEL)
    c.rect(5, 2, 26, 3, WHITE)
    c.rect(24, 4, 26, 29, PANEL_LO)
    c.rect(7, 5, 23, 24, H("#12303f"))
    rnd = random.Random(9)
    pal = ["#5ed36a", "#bfe9ff", "#c069ff", "#ffb347", "#ff6a3d", "#e8e0c8"]
    for shelf in range(4):
        y = 9 + shelf * 5
        c.rect(7, y, 23, y, STEEL)
        for x in range(8, 23, 3):
            k = H(rnd.choice(pal))
            c.rect(x, y - 3, x + 1, y - 1, k)
            c.p(x, y - 3, WHITE)
    for k in range(14):
        c.blend(8 + k, 22 - k, WHITE, 0.25)
    c.rect(7, 26, 14, 27, INK)
    for x in range(8, 14, 2):
        c.p(x, 26 + (x // 2 + t) % 2, CYAN)
    c.p(22, 26, GREEN if t else H("#2f7a44"))
    c.rect(24, 13, 24, 17, STEEL_LO)
    c.outline(INK)
    return c


# ================= on the walls =================
def register(t):
    c = C()
    c.rect(1, 4, 30, 27, STEEL)
    c.rect(1, 4, 30, 4, STEEL_HI)
    c.rect(1, 27, 30, 27, STEEL_LO)
    c.rect(3, 6, 28, 25, H("#0c1526"))
    c.ellipse(15.5, 15.5, 1.6, 1.6, GOLD)
    c.p(15, 15, H("#fff0b8"))
    for k, col in enumerate(("#5ed36a", "#bfe9ff", "#c069ff", "#ffb347", "#4fc0d8", "#7dffb8", "#e8dca0", "#a8a8b8")):
        a = k * math.tau / 8 + 0.3
        rx, ry = (6 if k % 2 else 10), (4.5 if k % 2 else 7.5)
        x, y = 15.5 + math.cos(a) * rx, 15.5 + math.sin(a) * ry
        c.ellipse(x, y, 0.8, 0.8, H(col) if k < 5 or t else darken(H(col), 0.5))
    for a in range(0, 360, 15):
        c.blend(15.5 + math.cos(math.radians(a)) * 10, 15.5 + math.sin(math.radians(a)) * 7.5, BLUE_HI, 0.5)
        c.blend(15.5 + math.cos(math.radians(a)) * 6, 15.5 + math.sin(math.radians(a)) * 4.5, BLUE_HI, 0.5)
    c.outline(INK)
    return c


def banner():
    c = C()
    for y in range(5, 30):
        for x in range(8, 24):
            if y > 25 and abs(x - 15.5) < (y - 25) * 1.7:
                continue
            fold = math.sin((x - 8) / 15 * math.pi * 3 + 0.4)
            col = mix(BLUE, BLUE_HI, fold * 0.45) if fold > 0 else mix(BLUE, BLUE_LO, -fold * 0.8)
            if x in (8, 23):
                col = GOLD
            c.p(x, y, col)
    # The orbit and the world on it, in white
    for a in range(0, 360, 6):
        x, y = 5.4 * math.cos(math.radians(a)), 3.4 * math.sin(math.radians(a))
        c.p(15.5 + x * 0.9 + y * 0.45, 13 - x * 0.42 + y * 0.9, WHITE)
    c.ellipse(13, 14, 1.2, 1.2, GOLD)
    c.ellipse(10.6, 15.4, 0.9, 0.9, CYAN_HI)
    for y, a, b in ((20, 12, 19), (22, 13, 18)):
        c.rect(a, y, b, y, H("#cfe0ff"))
    c.rect(6, 3, 25, 4, STEEL)
    c.rect(6, 3, 25, 3, STEEL_HI)
    c.rect(5, 2, 5, 5, GOLD_LO)
    c.rect(26, 2, 26, 5, GOLD_LO)
    return c


def plaque():
    c = C()
    c.rect(4, 8, 27, 23, H("#c3ccd8"))
    c.rect(4, 8, 27, 8, WHITE)
    c.rect(4, 23, 27, 23, STEEL_LO)
    c.rect(6, 10, 25, 14, NAVY)
    for x in range(8, 24):
        if x % 3:
            c.p(x, 12, GOLD)
    for y, a, b in ((16, 7, 24), (18, 9, 22), (20, 7, 20)):
        for x in range(a, b):
            if (x * 7 + y) % 5:
                c.p(x, y, STEEL_LO)
    c.outline(INK)
    return c


def poster(kind):
    c = C()
    bg = {"file": "#e8ecf2", "smile": "#ffd76a", "sign": "#d84a3e"}[kind]
    c.rect(7, 3, 24, 28, H(bg))
    c.rect(7, 3, 24, 3, lighten(H(bg), 0.5))
    c.rect(24, 3, 24, 28, darken(H(bg), 0.2))
    if kind == "file":
        # A hand putting a world into a drawer
        c.rect(9, 17, 22, 22, BLUE)
        c.rect(9, 17, 22, 17, BLUE_HI)
        c.rect(14, 19, 17, 20, GOLD)
        c.ellipse(15.5, 13, 3.6, 3.6, H("#4fae7a"))
        c.ellipse(14.5, 12, 1.6, 1.6, H("#8fe0a8"))
        c.rect(14, 5, 17, 9, H("#e0a884"))
    elif kind == "smile":
        c.ellipse(15.5, 13, 6, 6, WHITE)
        c.rect(11, 10, 20, 12, NAVY)
        c.p(12, 10, CYAN_HI)
        c.p(17, 10, CYAN_HI)
        for x, y in ((12, 15), (13, 16), (14, 17), (15, 17), (16, 17), (17, 17), (18, 16), (19, 15)):
            c.p(x, y, RED)
    else:
        c.rect(10, 6, 21, 18, WHITE)
        for y in (8, 10, 12):
            c.rect(12, y, 19, y, PANEL_LO)
        c.line(12, 16, 19, 16, INK)
        c.stroke([(17, 15), (22, 9)], 0.9, NAVY)
        for x, y in ((12, 15), (13, 14), (14, 15), (15, 14)):
            c.p(x, y, BLUE)
    ink = WHITE if kind == "sign" else NAVY
    for y, a, b in ((24, 9, 22), (26, 11, 20)):
        for x in range(a, b + 1):
            if (x * 5 + y) % 4:
                c.p(x, y, ink)
    c.outline(INK)
    return c


def bunk():
    c = C()
    # Posts, the lower berth, and the upper one drawn a little back so both show
    for x in (4, 26):
        c.rect(x, 3, x + 1, 30, STEEL)
        c.rect(x, 3, x, 30, STEEL_HI)
    for y, blanket in ((7, BLUE), (20, H("#3f6f9a"))):
        c.rect(5, y, 26, y + 7, PANEL)
        c.rect(5, y + 7, 26, y + 8, STEEL_LO)
        c.rect(6, y + 1, 11, y + 5, WHITE)
        c.rect(6, y + 5, 11, y + 5, PANEL_LO)
        c.rect(12, y, 25, y + 6, blanket)
        c.rect(12, y, 25, y, lighten(blanket, 0.35))
        c.rect(12, y, 13, y + 6, lighten(blanket, 0.6))
        c.p(19, y + 3, GOLD)
        c.p(20, y + 3, GOLD)
    for y in (17, 28):
        c.rect(22, y, 24, y, STEEL_HI)
    c.outline(INK)
    return c


# ================= the clothes =================
def base(body, trim, belt, yoke=WHITE):
    """The survey service's cut: a pale yoke, a stripe in the branch's colour from collar to cuff and down the leg"""

    def paint(x, y, d):
        slv = art.sleeve(x, d)
        if y == 20:
            return GOLD if d == 0 and x in (15, 16) else belt
        if y <= 11:
            return yoke
        if y == 12:
            return trim
        if slv:
            return trim if y >= 17 else body
        if d in (0, 1) and x in (12, 18) and y >= 22:
            return trim
        if d in (2, 3) and art.front(x, d) in (15, 16) and y >= 22:
            return trim
        if d == 0 and x == 15 and 13 <= y <= 19:
            return darken(body, 0.35)
        # The orbit pin over the heart
        if d == 0 and (x, y) == (18, 14):
            return GOLD
        if d == 0 and (x, y) == (19, 13):
            return WHITE
        return body

    return paint


def command(x, y, d):
    if y in (11, 12) and ((d in (0, 1) and (x <= 11 or x >= 20)) or (d in (2, 3) and 13 <= art.front(x, d) <= 16)):
        return GOLD
    if art.sleeve(x, d) and y in (17, 19):
        return GOLD
    if d == 0 and y in (14, 16, 18) and x in (14, 17):
        return GOLD
    if y == 20:
        return GOLD if d == 0 and x in (15, 16) else H("#0c152b")
    if d in (0, 1) and x in (12, 18) and y >= 22:
        return GOLD_LO
    return H("#1a2f61")


def kitted(paint, pocket):
    """With pockets at the thigh, for those who carry things"""

    def go(x, y, d):
        if d in (0, 1) and y in (23, 24, 25) and (x in (11, 12) or x in (19, 20)):
            return pocket
        return paint(x, y, d)

    return go


GREY, SLATE = H("#8c98a8"), H("#46526a")
CLOTHES = [
    ("nt_survey", base(H("#3c6cc0"), H("#a9c6f2"), H("#1a2540"))),
    ("nt_command", command),
    ("nt_flight", base(H("#dfe5ec"), H("#2a57a8"), H("#16284f"), H("#2a57a8"))),
    ("nt_systems", kitted(base(SLATE, H("#f0a030"), H("#22293a"), H("#f0a030")), H("#363f52"))),
    ("nt_medical", base(H("#eef2f6"), H("#58b4d8"), H("#58b4d8"), WHITE)),
    ("nt_science", base(H("#eceaf4"), H("#8a5fd0"), H("#4a3480"), H("#8a5fd0"))),
    ("nt_protection", kitted(base(H("#2c3650"), H("#d04a42"), H("#14181f"), H("#3a4666")), H("#1d2538"))),
    ("nt_logistics", kitted(base(H("#6f6353"), H("#e0c080"), H("#3a3026"), H("#cfd6e0")), H("#574c3e"))),
]


def clothes():
    worn, items = [], []
    for state, painter in CLOTHES:
        worn.append((state, 4, [cut_cloth(sheet_frame("mob/uniform", "white", d)[0], painter, d) for d in range(4)], None, 0))
        items.append((state, 1, [cut_cloth(sheet_frame("obj/clothing/uniforms", "white", 0)[0], painter, 0, 2)], None, 0))
    return worn, items


def main():
    states = [("seal_%d" % i, 1, [im], None, 0) for i, im in enumerate(seal())]
    states += [("runner_%d" % m, 1, [runner(m)], None, 0) for m in range(16)]
    states += [
        ("telescope", 1, [telescope(0), telescope(1)], 12, 0),
        ("spectrograph", 1, [spectrograph(t) for t in range(4)], 4, 0),
        ("core_rack", 1, [core_rack()], None, 0),
        ("case_shell", 1, [case("shell")], None, 0),
        ("case_leaf", 1, [case("leaf")], None, 0),
        ("case_crystal", 1, [case("crystal")], None, 0),
        ("case_tablet", 1, [case("tablet")], None, 0),
        ("plinth", 1, [plinth(t) for t in range(4)], 4, 0),
        ("register", 1, [register(0), register(1)], 10, 0),
        ("banner", 1, [banner()], None, 0),
        ("plaque", 1, [plaque()], None, 0),
        ("poster_file", 1, [poster("file")], None, 0),
        ("poster_smile", 1, [poster("smile")], None, 0),
        ("poster_sign", 1, [poster("sign")], None, 0),
        ("bunk", 1, [bunk()], None, 0),
        ("sample_fridge", 1, [sample_fridge(0), sample_fridge(1)], 8, 0),
    ]
    worn, items = clothes()
    made = [write("fr_nanotrasen", 32, states), write("fr_nanotrasen_clothes", 32, items), write("fr_nanotrasen_worn", 32, worn)]
    path = os.path.join(art.ICONS, "_index.json")
    index = json.load(open(path))
    fresh = [m for m in made if m not in index]
    if fresh:
        json.dump(sorted(index + fresh), open(path, "w"), indent=0)


if __name__ == "__main__":
    main()
