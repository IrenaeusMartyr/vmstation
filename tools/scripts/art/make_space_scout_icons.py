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
  rig_<c>_<r>   her sails, horns and tail outside the hull, painted whole and cut up, by the column and row of the
                ship's drawing each piece lies on (RIG says which there are, and ship_scout.ts has the same list)
  sky_0..8      the star floor of the Star-Reader's Glass, three tiles by three
  stage_0..8    the flensing stage: planks, gutters and a drain, three tiles by three
  pit_0..14     the den's basking pit, five tiles by three: raked sand in a kerb of warm stones
  fire_0..2     the long fire of the hall, three tiles end to end (4 frames)
  spit          the irons over it, with a joint on them
  plaque        a trophy plaque with nothing on it yet
  stall         a hunter's kit stall: a carved post, pegs and a shelf
  tan_tub       the tanning tub (and tan_tub_full, with a hide in it)
  hide_frame    a hide laced into a frame to stretch
  hoist         a post with a hook and chain for hanging game
  sweat_stones  hot stones in a bronze cradle, steaming (4 frames)
  long_glass    the Far-Seer's long glass on its swivel
  sample_shelf  jars and boxes from the worlds, on a bronze shelf
  track_gold    clawed footprints going out, and track_red coming in (4 directions)

Run it from anywhere: python3 tools/scripts/art/make_space_scout_icons.py
"""
import json
import math
import os
import random
import re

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


class C:
    def __init__(self, w=S, h=None):
        self.w, self.h = w, h or w
        self.im = Image.new("RGBA", (self.w, self.h), (0, 0, 0, 0))

    def px(self, x, y, c):
        if 0 <= x < self.w and 0 <= y < self.h:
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
        for y in range(self.h):
            for x in range(self.w):
                if src.getpixel((x, y))[3] > 0:
                    continue
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < self.w and 0 <= ny < self.h and src.getpixel((nx, ny))[3] > 200:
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


# ---- what is outside her hull, painted whole and cut into tiles ----
SHIP_W, SHIP_H = 35, 30
SAIL = H("#2c6b46")
SAIL_HI = H("#4d9a63")
SAIL_LO = H("#173f2c")
IVORY = H("#efe6cf")
IVORY_LO = H("#a99872")


def curve(p0, p1, bow, n=40):
    """Points from p0 to p1 along an arc that leans `bow` tiles to the left of the way it goes"""
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    d = math.hypot(dx, dy) or 1
    nx, ny = dy / d, -dx / d
    return [(p0[0] + dx * i / n + nx * bow * math.sin(math.pi * i / n), p0[1] + dy * i / n + ny * bow * math.sin(math.pi * i / n)) for i in range(n + 1)]


class Rig:
    """The starboard half of a picture the size of the ship; finish() folds it over to port"""

    def __init__(self):
        self.im = Image.new("RGBA", (SHIP_W * S, SHIP_H * S), (0, 0, 0, 0))

    def cloth(self, edge, joint, seed):
        """A sail: everything inside `edge`, its panels sewn in arcs about the joint its ribs spring from"""
        rnd = random.Random(seed)
        mask = Image.new("1", self.im.size, 0)
        ImageDraw.Draw(mask).polygon([(x * S, y * S) for x, y in edge], fill=1)
        x0, y0, x1, y1 = mask.getbbox()
        inside = mask.load()
        out = self.im.load()
        W, HH = self.im.size
        for y in range(y0, y1):
            for x in range(x0, x1):
                if not inside[x, y]:
                    continue
                near = min((k for k in (1, 2, 3, 4) if any(not (0 <= x + a * k < W and 0 <= y + b * k < HH) or not inside[x + a * k, y + b * k] for a, b in ((1, 0), (-1, 0), (0, 1), (0, -1)))), default=9)
                dx, dy = x - joint[0] * S, y - joint[1] * S
                d, a = math.hypot(dx, dy), math.atan2(dy, dx)
                # The wind is in it: it bellies between the ribs, and shades towards the outer edge
                fold = math.sin(a * 13 + d / 60) * 0.5 + math.sin(a * 5 - d / 90) * 0.5
                col = mix(SAIL, SAIL_HI, 0.55 * fold) if fold > 0 else mix(SAIL, SAIL_LO, -0.7 * fold)
                if (int(d) % 46) in (0, 1):
                    col = mix(col, SAIL_LO, 0.75 if int(a * 160) % 3 else 0.25)
                elif (int(d) % 46) == 2:
                    col = mix(col, SAIL_HI, 0.35)
                if rnd.random() < 0.05:
                    col = mix(col, SAIL_LO, 0.35)
                if near == 1:
                    col = INK
                elif near == 2:
                    col = GOLD_LO
                elif near == 3:
                    col = GOLD if (x + y) % 6 else GOLD_LO
                elif near == 4:
                    col = mix(col, INK, 0.45)
                out[x, y] = col

    def spar(self, pts, w0, w1, hi=BRONZE_HI, mid=BRONZE, lo=BRONZE_LO):
        """A tapering pole along some points, lit from the north-west"""
        done = {}
        n = len(pts) - 1
        for i in range(n):
            (ax, ay), (bx, by) = pts[i], pts[i + 1]
            steps = max(1, int(math.hypot(bx - ax, by - ay) * S * 2))
            for k in range(steps):
                t = (i + k / steps) / n
                x, y, r = (ax + (bx - ax) * k / steps) * S, (ay + (by - ay) * k / steps) * S, (w0 + (w1 - w0) * t) / 2
                for v in range(int(y - r - 2), int(y + r + 3)):
                    for u in range(int(x - r - 2), int(x + r + 3)):
                        e = math.hypot(u - x, v - y)
                        if e <= r + 1 and e < done.get((u, v), (99,))[0]:
                            done[(u, v)] = (e, u - x, v - y, r, t)
        for (u, v), (e, dx, dy, r, t) in done.items():
            if 0 <= u < self.im.width and 0 <= v < self.im.height:
                lit = (dx + dy) / (r * 1.4 + 0.01)
                col = INK if e > r else hi if lit < -0.45 else lo if lit > 0.4 else mid
                self.im.putpixel((u, v), col)

    def lash(self, x, y, r=5):
        """A bronze collar where spars meet"""
        for v in range(int(y * S) - r - 1, int(y * S) + r + 2):
            for u in range(int(x * S) - r - 1, int(x * S) + r + 2):
                e = math.hypot(u - x * S, v - y * S)
                if e <= r + 1 and 0 <= u < self.im.width and 0 <= v < self.im.height:
                    self.im.putpixel((u, v), INK if e > r else GOLD if e < r * 0.45 else BRONZE_HI if (u - x * S) + (v - y * S) < 0 else BRONZE_LO)

    def sun(self, x, y, r):
        """The Empire's sun, with a talon through it, painted on the cloth that is already there"""
        cx, cy = x * S, y * S
        for v in range(int(cy - r * 2), int(cy + r * 2) + 1):
            for u in range(int(cx - r * 2), int(cx + r * 2) + 1):
                if not (0 <= u < self.im.width and 0 <= v < self.im.height):
                    continue
                was = self.im.getpixel((u, v))
                if not was[3] or was in (INK, GOLD, GOLD_LO):
                    continue
                dx, dy = u - cx, v - cy
                d, a = math.hypot(dx, dy), math.atan2(dy, dx)
                ray = abs(((a / math.tau * 9) % 1) - 0.5) * 2
                on = d < r or (r * 1.18 < d < r * (1.95 - ray * 1.1))
                if not on:
                    continue
                along, off = (dx - dy) / 1.414, (dx + dy) / 1.414
                claw = abs(off + along * along / (r * 2.6) - r * 0.12) < 0.13 * r * (1 - along / r) and abs(along) < r * 0.9
                col = IVORY if claw else mix(GOLD, was, 0.12) if dx + dy < r * 0.75 or d > r else mix(GOLD_LO, GOLD, 0.35)
                self.im.putpixel((u, v), INK if r - 1.2 < d < r else col)

    def finish(self):
        self.im.alpha_composite(self.im.transpose(Image.FLIP_LEFT_RIGHT))
        return self.im


def rig():
    R = Rig()
    # The fore sail: four ribs like a drake's fingers from the joint on her shoulder, the first swept forward to a claw
    J, claw, second, third, heel = (28.3, 8.8), (34.2, 0.75), (34.85, 7.3), (34.6, 12.6), (31.7, 14.9)
    lead = curve((26.8, 5.2), claw, 1.0)
    R.cloth(lead + curve(claw, second, -1.0)[1:] + curve(second, third, -0.75)[1:] + curve(third, heel, -0.45)[1:] + [(31.0, 14), (28, 11), (26.8, 9)], J, 3)
    R.sun(31.95, 5.25, 27)
    R.spar(curve(J, third, -0.25), 9, 4)
    R.spar(curve(J, second, -0.2), 9, 4)
    R.spar(curve((31.2, 13.2), heel, 0, 8), 7, 4)
    R.spar(lead, 13, 6)
    R.spar(curve(J, claw, 0.35), 11, 5)
    for x, y in (second, third, heel):
        R.spar(curve((x - 0.1, y - 0.02), (min(34.95, x + 0.2), y + 0.3), 0, 5), 5, 1, IVORY, IVORY, IVORY_LO)
    R.spar(curve(claw, (34.8, 0.1), -0.12, 8), 8, 2, IVORY, IVORY, IVORY_LO)
    R.lash(*claw, 5)
    R.lash(*J, 6)
    # The stern sail: a fin a side, raked back
    J2, barb, tail, mid = (32.5, 18.8), (34.85, 23.4), (34.6, 29.3), (31.5, 27.9)
    R.cloth(curve((32.5, 18.2), barb, 0.3) + curve(barb, tail, -0.6)[1:] + curve(tail, mid, -0.55)[1:] + [(30.2, 26.0), (30.2, 24), (32.5, 23)], J2, 5)
    R.spar(curve((30.8, 23.6), mid, 0.1), 7, 4)
    R.spar(curve((32.4, 22.4), tail, 0.25), 9, 4)
    R.spar(curve(J2, barb, 0.3), 11, 5)
    R.spar(curve(tail, (34.9, 29.95), 0, 6), 6, 2, IVORY, IVORY, IVORY_LO)
    R.spar(curve(mid, (31.6, 28.4), 0, 6), 5, 2, IVORY, IVORY, IVORY_LO)
    R.lash(*barb, 4)
    # Horns, either side of the lookout, and the ivory on them
    horn = curve((21.6, 3.2), (22.7, 0.25), 0.75)
    R.spar(horn[:27], 17, 10)
    R.spar(horn[25:], 10, 2, IVORY, IVORY, IVORY_LO)
    for k in (8, 14, 20):
        R.lash(*horn[k], 6)
    # The tail: a short boom under the reactor's window, with a fluke on it
    R.cloth(curve((17.5, 28.6), (20.3, 29.9), 0.35) + [(17.5, 29.55)], (17.5, 28.4), 9)
    R.spar([(17.5, 28.4), (17.5, 29.9)], 12, 5)
    return R.finish()


def drawn():
    """PLAN, off the drawing itself: its rows"""
    text = open(os.path.join(ROOT, "server", "src", "game", "overmap", "ship_scout.ts")).read()
    return re.findall(r'"([^"\n]{%d})"' % SHIP_W, text[text.index("const PLAN"):])[:SHIP_H]


def rig_tiles():
    im, plan, out = rig(), drawn(), []
    for r in range(SHIP_H):
        for c in range(SHIP_W):
            t = im.crop((c * S, r * S, c * S + S, r * S + S))
            wanted = plan[r][c] in ".*" and sum(1 for p in t.getdata() if p[3]) > 60
            if wanted != (plan[r][c] == "*"):
                raise SystemExit(f"PLAN in ship_scout.ts should have {'*' if wanted else '.'} at column {c}, row {r}")
            if wanted:
                out.append((f"rig_{c}_{r}", 1, [t], None))
    return out


def cut(im, name):
    n = im.width // S
    return [(f"{name}_{i}", 1, [im.crop(((i % n) * S, i // n * S, (i % n) * S + S, i // n * S + S))], None) for i in range(n * (im.height // S))]


# ---- her floors ----
def sky():
    """The sky over the first world, let into the floor in gold wire: rings, stars, and the beast they are joined into"""
    c = C(96)
    rnd = random.Random(12)
    deep, deep_hi = H("#141c38"), H("#24305a")
    for y in range(96):
        for x in range(96):
            d = math.hypot(x - 47.5, y - 47.5)
            if d <= 46.5:
                c.px(x, y, mix(deep_hi, deep, d / 46 + (rnd.random() - 0.5) * 0.18))
    for r, col in ((46, BRONZE), (45, BRONZE_HI), (44, BRONZE_LO), (30, H("#6f5a2c")), (15, H("#6f5a2c"))):
        for i in range(900):
            a = i / 900 * math.tau
            c.px(round(47.5 + math.cos(a) * r), round(47.5 + math.sin(a) * r), col)
    for k in range(9):
        a = k / 9 * math.tau - math.pi / 2
        c.line(round(47.5 + math.cos(a) * 39), round(47.5 + math.sin(a) * 39), round(47.5 + math.cos(a) * 43), round(47.5 + math.sin(a) * 43), GOLD)
    for _ in range(90):
        a, d = rnd.random() * math.tau, 42 * math.sqrt(rnd.random())
        c.px(round(47.5 + math.cos(a) * d), round(47.5 + math.sin(a) * d), rnd.choice([H("#8fa0d8"), H("#5a6aa8"), H("#c9d2f2")]))
    # The Runner: nose, neck, back, tail, and its four legs
    runner = {"nose": (22, 34), "eye": (28, 30), "neck": (38, 40), "back": (52, 38), "hip": (64, 44), "tail": (78, 34), "tip": (84, 44), "f1": (32, 56), "f2": (44, 60), "h1": (60, 62), "h2": (72, 60)}
    for a, b in (("nose", "eye"), ("eye", "neck"), ("neck", "back"), ("back", "hip"), ("hip", "tail"), ("tail", "tip"), ("neck", "f1"), ("neck", "f2"), ("hip", "h1"), ("hip", "h2")):
        c.line(*runner[a], *runner[b], GOLD_LO)
    for x, y in runner.values():
        for dx, dy in ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)):
            c.px(x + dx, y + dy, GOLD if dx or dy else H("#fff6c8"))
    return c.im


def stage():
    """The flensing stage: scrubbed planks that slope to a drain, cleats of bone to make a line fast to"""
    c = C(96)
    rnd = random.Random(21)
    wood, wood_lo, wood_hi = H("#8a6a48"), H("#5c4128"), H("#a98a62")
    for y in range(96):
        for x in range(96):
            plank = y // 12
            col = mix(wood, wood_lo, 0.25 * ((plank * 7) % 3) / 2 + 0.25 * abs(math.sin((x + plank * 31) / 17 + math.sin(y / 3))))
            if y % 12 == 0:
                col = wood_lo
            elif y % 12 == 1:
                col = mix(col, wood_hi, 0.6)
            if (x + plank * 29) % 48 == 0:
                col = wood_lo
            c.px(x, y, col)
    # Old stains, scrubbed and never gone
    for _ in range(9):
        cx, cy, r = rnd.randint(16, 80), rnd.randint(16, 80), rnd.randint(5, 13)
        for y in range(cy - r, cy + r):
            for x in range(cx - r, cx + r):
                if 3 < x < 92 and 3 < y < 92 and math.hypot(x - cx, (y - cy) * 1.4) < r * (0.75 + 0.25 * math.sin(x * 0.9 + y)):
                    c.px(x, y, mix(c.im.getpixel((x, y)), H("#6b1f16"), 0.28))
    # The gutters, cornerwise to the drain
    for i in range(10, 86):
        for w in range(-1, 3):
            for y in (i, 95 - i):
                if math.hypot(i - 47.5, y - 47.5) > 9:
                    c.px(i + w, y, H("#3a1c14") if w in (0, 1) else H("#40301f") if w < 0 else wood_hi)
    c.disc(47.5, 47.5, 10, 10, lambda nx, ny: BRONZE_HI if nx + ny < -0.7 else BRONZE_LO if nx + ny > 0.7 else BRONZE)
    c.disc(47.5, 47.5, 7.5, 7.5, lambda nx, ny: H("#1a0f0c"))
    for k in range(-2, 3):
        h = int(math.sqrt(max(0, 7.5 * 7.5 - (k * 3) ** 2)))
        c.rect(47 + k * 3, 47 - h, 47 + k * 3, 48 + h, BRONZE_LO)
    # The kerb, and the cleats
    for i in range(96):
        for k, col in enumerate((INK, BRONZE_LO, BRONZE_HI)):
            for x, y in ((i, k), (i, 95 - k), (k, i), (95 - k, i)):
                c.px(x, y, col)
    for x, y in ((14, 47), (81, 47), (47, 13), (47, 82)):
        c.rect(x - 6, y - 2, x + 6, y + 2, INK)
        c.rect(x - 5, y - 1, x + 5, y + 1, IVORY_LO)
        c.rect(x - 5, y - 1, x + 5, y - 1, IVORY)
        c.rect(x - 1, y - 2, x + 1, y + 2, BRONZE)
    return c.im


def pit():
    """The basking pit, five tiles by three: raked sand in a kerb of flat warm stones, which rounds its own corners"""
    c = C(160, 96)
    rnd = random.Random(33)
    sand, sand_hi, sand_lo = H("#e3cf98"), H("#f3e4b8"), H("#c4a96c")
    stones = [H("#8f8478"), H("#a08a70"), H("#7f7a78"), H("#96806a")]

    def far(x, y):
        # A long rounded shape: 0 in the middle, 1 at its rim
        return (abs((x - 79.5) / 78.5) ** 3.2 + abs((y - 47.5) / 46.5) ** 3.2) ** (1 / 3.2)

    for y in range(96):
        for x in range(160):
            d = far(x, y)
            if d > 1:
                continue
            a = math.atan2((y - 47.5) / 46.5, (x - 79.5) / 78.5)
            if d > 0.84:
                k = int((a + math.pi) / math.tau * 34)
                seam = ((a + math.pi) / math.tau * 34) % 1 < 0.1
                st = stones[k * 5 % 4]
                c.px(x, y, INK if seam or d > 0.985 else mix(st, H("#ffffff"), 0.25) if d > 0.955 and y < 48 else mix(st, INK, 0.4) if d < 0.865 else mix(st, H("#c2410c"), 0.12 if k % 5 else 0.35))
            else:
                rake = math.sin(math.hypot(x - 46, (y - 50) * 1.2) / 2.6) if x < 80 else math.sin(math.hypot(x - 114, (y - 44) * 1.2) / 2.6)
                col = mix(sand, sand_hi, 0.6) if rake > 0.55 else mix(sand, sand_lo, 0.55) if rake < -0.6 else sand
                if d > 0.79:
                    col = mix(col, INK, 0.3)
                c.px(x, y, mix(col, sand_lo, 0.3) if rnd.random() < 0.08 else col)
    # Two flat stones in the middle of the rings, red from under
    for cx, cy, r in ((46, 50, 8), (114, 44, 9)):
        c.disc(cx, cy, r + 1, r * 0.75 + 1, lambda nx, ny: INK)
        c.disc(cx, cy, r, r * 0.75, lambda nx, ny: H("#b0a294") if ny < -0.4 else mix(H("#8f8478"), H("#c2410c"), max(0, ny) * 0.5))
    return c.im


def track(col, lo, d):
    """Two clawed footprints, one ahead of the other, going the way the deck says"""
    c = C()
    for cx, cy in ((11, 22), (20, 9)):
        c.disc(cx, cy + 2, 2.6, 3.2, lambda nx, ny: col if nx < 0.3 else lo)
        for dx, dy in ((-4, -4), (0, -6), (4, -4)):
            c.line(cx + dx // 2, cy + dy // 2 + 1, cx + dx, cy + dy, col)
            c.px(cx + dx, cy + dy - 1, lo)
        c.px(cx, cy + 6, lo)
    return c.im.rotate({"s": 180, "n": 0, "e": -90, "w": 90}[d])


# ---- the long fire ----
def long_fire(t):
    """Three tiles end to end, north to south: a kerb of stones from the worlds round a bed of logs and coals"""
    c = C(32, 96)
    rnd = random.Random(5)
    for y in range(2, 94):
        for x in range(3, 29):
            edge = min(x - 3, 28 - x, y - 2, 93 - y)
            if edge < 5:
                k = (y // 8 + (x > 15) * 3) if min(x - 3, 28 - x) < 5 else x // 7 + 20
                stone = [H("#7d7468"), H("#8f7a5a"), H("#6a7078"), H("#9a6a4a"), H("#75806a")][k * 7 % 5]
                along = (y % 8) if min(x - 3, 28 - x) < 5 else (x % 7)
                c.px(x, y, INK if along == 0 else mix(stone, H("#ffffff"), 0.22) if edge == 1 or along == 1 else mix(stone, INK, 0.35) if edge == 4 else stone)
            else:
                c.px(x, y, rnd.choice([H("#3a1206"), H("#5a1a0a"), H("#2a1008"), H("#7a2408")]))
    # Logs, laid like fish bones
    for i, y in enumerate(range(14, 88, 11)):
        a, b = ((10, y + 4), (21, y - 3)) if i % 2 else ((10, y - 3), (21, y + 4))
        for w in range(3):
            c.line(a[0], a[1] + w, b[0], b[1] + w, [H("#6b4022"), H("#4a2a14"), H("#2c1608")][w])
    glow = random.Random(70 + t)
    for _ in range(95):
        x, y = glow.randint(9, 22), glow.randint(9, 87)
        c.px(x, y, glow.choice([H("#ff8a1f"), H("#ffcf5a"), H("#c2410c"), H("#ff6a1a")]))
    # Flames, low and all along it
    for i, y0 in enumerate(range(16, 90, 8)):
        x0 = 15 + round(4 * math.sin(i * 2.3)) + glow.randint(-1, 1)
        h = 8 + round(4 * math.sin(i * 1.7 + t * math.pi / 2)) + glow.randint(0, 2)
        for k in range(h):
            half = max(0, (3.4 if k < h * 0.35 else 3.4 * (1 - (k - h * 0.35) / (h * 0.65))))
            sway = round(math.sin(k / 3 + t * math.pi / 2 + i))
            for x in range(round(x0 - half), round(x0 + half) + 1):
                hot = 1 - abs(x - x0) / (half + 1) - k / h * 0.6
                c.px(x + sway, y0 - k, H("#fff2a8") if hot > 0.62 else H("#ffcf5a") if hot > 0.38 else H("#ff8a1f") if hot > 0.12 else H("#d9480f"))
    c.outline(INK)
    return c.im


def spit():
    c = C()
    iron, iron_hi = H("#4a4a52"), H("#8a8a94")
    for x in (3, 28):
        c.line(x, 27, x, 9, iron)
        c.line(x + 1, 27, x + 1, 9, iron_hi)
        c.line(x - 1, 7, x, 9, iron)
        c.line(x + 3, 7, x + 1, 9, iron)
    c.rect(1, 9, 31, 10, iron)
    c.rect(1, 9, 31, 9, iron_hi)
    c.rect(29, 5, 31, 8, iron)
    c.disc(15.5, 10, 8.5, 5, lambda nx, ny: H("#c9713a") if ny < -0.4 else H("#8f4220") if ny < 0.4 else H("#5c2611"))
    for x in (10, 14, 18, 22):
        c.line(x, 6, x - 2, 13, H("#5c2611"))
    c.rect(24, 8, 27, 11, IVORY)
    c.rect(27, 7, 28, 8, IVORY)
    c.rect(27, 11, 28, 12, IVORY_LO)
    c.outline(INK)
    return c.im


# ---- what the hunters use ----
def plaque():
    c = C()
    wood, wood_lo, wood_hi = H("#7a4a22"), H("#4f2d12"), H("#9a6434")
    for y in range(3, 29):
        half = 11 if y < 20 else max(2, round(11 * math.sqrt(max(0, 1 - ((y - 19) / 10) ** 2))))
        for x in range(16 - half, 16 + half):
            edge = x < 16 - half + 2 or y < 5
            low = x >= 16 + half - 2 or (y > 20 and abs(x - 15.5) > half - 2)
            c.px(x, y, wood_hi if edge else wood_lo if low else mix(wood, wood_lo, 0.4 * (((x * 3 + y) // 7) % 2)))
    # A paler patch the shape of nothing in particular, two hooks, and a plate with no name on it
    c.disc(15.5, 12, 6.5, 6, lambda nx, ny: H("#8f5c30"))
    for x in (12, 19):
        c.rect(x, 8, x + 1, 11, BRONZE_HI)
        c.rect(x, 11, x + 2, 12, BRONZE)
    c.rect(10, 20, 21, 23, BRONZE_LO)
    c.rect(10, 20, 21, 22, BRONZE_HI)
    c.rect(11, 21, 20, 21, BRONZE)
    c.outline(INK)
    return c.im


def stall():
    c = C()
    wood, wood_lo = H("#6b3f1f"), H("#43250f")
    # Back board, hung with green cloth
    for y in range(3, 28):
        for x in range(4, 28):
            c.px(x, y, mix(SAIL, SAIL_LO, 0.35 + 0.35 * math.sin(x * 0.9)))
    c.rect(4, 3, 27, 4, GOLD_LO)
    # Two carved posts with horn tips
    for x in (2, 27):
        c.rect(x, 4, x + 2, 30, wood)
        c.rect(x, 4, x, 30, H("#8f5a30"))
        c.rect(x + 2, 4, x + 2, 30, wood_lo)
        for y in (9, 16, 23):
            c.rect(x, y, x + 2, y, GOLD)
    for x, s in ((3, -1), (28, 1)):
        c.px(x, 3, IVORY)
        c.px(x, 2, IVORY)
        c.px(x + s, 1, IVORY)
        c.px(x + s, 0, IVORY_LO)
    # The peg rail, the sun over it, and a shelf to stand a pack on
    c.rect(4, 11, 27, 12, wood)
    c.rect(4, 11, 27, 11, H("#8f5a30"))
    for x in (7, 12, 18, 23):
        c.rect(x, 12, x + 1, 14, IVORY)
        c.px(x, 14, IVORY_LO)
    c.disc(15.5, 7, 2.3, 2.3, lambda nx, ny: GOLD)
    c.rect(3, 26, 28, 29, wood)
    c.rect(3, 26, 28, 26, H("#a06a3a"))
    c.rect(3, 29, 28, 29, wood_lo)
    c.outline(INK)
    return c.im


def tan_tub(full):
    c = C()
    # A stave tub in bronze hoops, brim-full of something brown
    for y in range(12, 30):
        half = 12 - (1 if y > 25 else 0)
        for x in range(16 - half, 16 + half):
            stave = (x - 4) % 4 == 0
            col = H("#4a2c16") if stave else mix(H("#8a5a30"), H("#4a2c16"), (x - 4) / 24)
            if y in (17, 18, 25, 26):
                col = mix(BRONZE_HI, BRONZE_LO, (x - 4) / 24)
            c.px(x, y, col)
    c.disc(15.5, 11.5, 12, 6, lambda nx, ny: BRONZE_HI if ny < 0 else BRONZE)
    c.disc(15.5, 11.5, 10.5, 4.8, lambda nx, ny: H("#3b2413") if ny < -0.3 else H("#5a381c"))
    for x0, y0, w in ((9, 11, 4), (18, 13, 5), (15, 9, 3)):
        c.rect(x0, y0, x0 + w, y0, H("#8a6236"))
    if full:
        c.disc(14, 11.5, 7, 3, lambda nx, ny: H("#c79a68") if ny < 0.2 else H("#8f6338"))
        for x in range(20, 25):
            c.rect(x, 9, x, 17 + (x % 2), H("#c79a68") if x % 2 else H("#a87a4a"))
    # The paddle
    c.line(27, 1, 20, 12, H("#8f5a30"))
    c.line(28, 1, 21, 12, H("#5c3a1a"))
    c.outline(INK)
    return c.im


def hide_frame():
    c = C()
    pole, pole_lo = H("#8f6a3c"), H("#5a3d1e")
    hide, hide_hi, hide_lo = H("#b98a5c"), H("#d3aa7c"), H("#8f6238")
    for y in range(6, 27):
        w = 8 + 2 * math.sin((y - 6) / 21 * math.pi * 2 + 1) - (2 if y in (6, 26) else 0)
        for x in range(round(16 - w), round(16 + w)):
            c.px(x, y, hide_hi if (x - 16) + (y - 16) * 0.4 < -5 else hide_lo if abs(x - 15.5) < 1 or x > 16 + w - 3 else hide)
    for x0, y0, x1, y1 in ((3, 2, 3, 30), (28, 2, 28, 30)):
        c.rect(x0, y0, x0 + 1, y1, pole)
        c.rect(x0 + 1, y0, x0 + 1, y1, pole_lo)
    for y in (3, 28):
        c.rect(1, y, 30, y + 1, pole)
        c.rect(1, y + 1, 30, y + 1, pole_lo)
    for y in (8, 13, 18, 23):
        w = 8 + 2 * math.sin((y - 6) / 21 * math.pi * 2 + 1)
        c.line(5, y - 1, round(16 - w), y, IVORY_LO)
        c.line(27, y - 1, round(16 + w) - 1, y, IVORY_LO)
    for x in (11, 15, 20):
        c.line(x, 5, x, 7, IVORY_LO)
        c.line(x, 25, x, 27, IVORY_LO)
    c.outline(INK)
    return c.im


def hoist():
    c = C()
    c.rect(4, 2, 7, 29, BRONZE)
    c.rect(4, 2, 4, 29, BRONZE_HI)
    c.rect(7, 2, 7, 29, BRONZE_LO)
    c.rect(2, 28, 11, 30, BRONZE_LO)
    c.rect(2, 28, 11, 28, BRONZE)
    c.rect(4, 2, 25, 4, BRONZE)
    c.rect(4, 2, 25, 2, BRONZE_HI)
    c.line(8, 11, 15, 5, BRONZE_LO)
    c.line(8, 12, 16, 5, BRONZE)
    # The block, the chain and the hook
    c.disc(22, 6, 3, 3, lambda nx, ny: H("#8a8a94") if nx < 0 else H("#4a4a52"))
    for y in range(9, 19):
        c.px(22 if y % 2 else 21, y, H("#a9a9b4"))
        c.px(22, y, H("#6a6a74"))
    for x, y in ((22, 19), (22, 20), (23, 21), (24, 22), (24, 23), (23, 24), (22, 25), (21, 25), (20, 24), (19, 23), (19, 22)):
        c.rect(x, y, x + 1, y, H("#c9c9d4"))
    c.px(19, 21, H("#ffffff"))
    c.outline(INK)
    return c.im


def sweat_stones(t):
    c = C()
    rnd = random.Random(8)
    c.rect(5, 24, 26, 27, BRONZE)
    c.rect(5, 24, 26, 24, BRONZE_HI)
    for x in (6, 24):
        c.rect(x, 27, x + 1, 30, BRONZE_LO)
    for x in range(8, 25, 4):
        c.rect(x, 25, x + 1, 26, H("#ff8a1f") if (x // 4 + t) % 3 else H("#ffcf5a"))
    for cx, cy, r in ((9, 21, 4), (16, 21, 5), (23, 21, 4), (12, 17, 4), (20, 17, 4), (16, 14, 4)):
        warm = rnd.random() * 0.3
        c.disc(cx, cy, r, r * 0.8, lambda nx, ny: mix(mix(H("#8b8078"), H("#c2410c"), warm + max(0, ny) * 0.5), INK, max(0, nx) * 0.35) if ny > -0.5 else H("#aaa098"))
    c.outline(INK)
    for k in range(4):
        x0 = 8 + k * 5
        for i in range(9):
            y = 12 - ((i + t * 2 + k * 3) % 12)
            c.px(x0 + round(1.6 * math.sin(y / 2 + k + t)), y, (235, 240, 240, 60 + 12 * (i % 5)))
            c.px(x0 + 1 + round(1.6 * math.sin(y / 2 + k + t)), y, (235, 240, 240, 50))
    return c.im


def long_glass():
    c = C()
    for x0, x1 in ((15, 8), (16, 23), (15, 15)):
        c.line(x0, 17, x1, 29, BRONZE_LO)
        c.line(x0 + 1, 17, x1 + 1, 29, BRONZE)
    c.disc(16, 17, 3, 3, lambda nx, ny: BRONZE_HI if nx + ny < 0 else BRONZE_LO)
    # Three draws of brass, pointing up and out
    for i in range(27):
        t = i / 26
        x, y = 5 + 21 * t, 23 - 18 * t
        r = 1.6 if t < 0.28 else 2.4 if t < 0.6 else 3.3
        for k in range(-8, 9):
            o = k / 2
            if abs(o) <= r:
                c.px(round(x + o * 0.65), round(y + o * 0.76), BRONZE_HI if o < -r * 0.35 else BRONZE_LO if o > r * 0.45 else GOLD if 0.25 < t < 0.31 or 0.57 < t < 0.63 or t > 0.93 else BRONZE)
    c.disc(27, 4.2, 2.2, 2.6, lambda nx, ny: H("#bfe8ff") if nx + ny < 0 else H("#5f9fd0"))
    c.rect(3, 23, 5, 25, H("#5a3a1a"))
    c.outline(INK)
    return c.im


def sample_shelf():
    c = C()
    c.rect(2, 3, 29, 29, H("#3a2a1a"))
    for x in (2, 28):
        c.rect(x, 2, x + 1, 30, BRONZE)
        c.rect(x, 2, x, 30, BRONZE_HI)
    for y in (2, 11, 20, 29):
        c.rect(2, y, 29, y + 1, BRONZE)
        c.rect(2, y, 29, y, BRONZE_HI)
    jars = [("#5fb85a", 5, 5), ("#b06ad8", 10, 5), ("#e8f1f6", 15, 6), ("#f0a23c", 20, 5), ("#3f9fb8", 25, 6), ("#c2410c", 5, 14), ("#9fd06a", 21, 14), ("#7f5fd0", 25, 15), ("#d8c8a0", 5, 23), ("#4a8f8a", 10, 24)]
    for col, x, y in jars:
        b = 10 if y < 11 else 19 if y < 20 else 28
        c.rect(x - 1, y, x + 2, b, H("#9fb8c4"))
        c.rect(x, y + 2, x + 1, b, H(col))
        c.px(x - 1, y + 1, H("#ffffff"))
        c.rect(x, y - 1, x + 1, y, H("#6b3f1f"))
    # A row of boxes with labels, a claw in a clamp, and one egg
    for x in (10, 14):
        c.rect(x, 14, x + 3, 19, H("#a87a4a"))
        c.rect(x + 1, 16, x + 2, 17, IVORY)
    c.line(16, 28, 19, 23, IVORY)
    c.line(17, 28, 20, 24, IVORY_LO)
    c.disc(24.5, 25.5, 2.5, 3, lambda nx, ny: H("#cfd8b8") if nx + ny < 0.3 else H("#8f9a78"))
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
    fires = [long_fire(t) for t in range(4)]
    write("scout", S, [
        ("sun_banner", 1, [sun_banner()], None),
        ("basking_lamp", 1, [basking_lamp(t) for t in (0, 1, 2, 1)], 4),
        ("brazier", 1, [brazier(t) for t in range(4)], 2),
        ("wall_skull", 1, [wall_skull()], None),
        ("hide_rug", 1, [hide_rug()], None),
        ("war_drum", 1, [war_drum()], None),
        ("orrery", 1, [orrery(t) for t in range(8)], 3),
        *cut(sky(), "sky"),
        *cut(stage(), "stage"),
        *cut(pit(), "pit"),
        *[(f"fire_{i}", 1, [f.crop((0, i * S, S, i * S + S)) for f in fires], 2) for i in range(3)],
        ("spit", 1, [spit()], None),
        ("plaque", 1, [plaque()], None),
        ("stall", 1, [stall()], None),
        ("tan_tub", 1, [tan_tub(False)], None),
        ("tan_tub_full", 1, [tan_tub(True)], None),
        ("hide_frame", 1, [hide_frame()], None),
        ("hoist", 1, [hoist()], None),
        ("sweat_stones", 1, [sweat_stones(t) for t in range(4)], 3),
        ("long_glass", 1, [long_glass()], None),
        ("sample_shelf", 1, [sample_shelf()], None),
        # South, north, east, west, as a sheet keeps its directions
        ("track_gold", 4, [track(GOLD, GOLD_LO, d) for d in "snew"], None),
        ("track_red", 4, [track(H("#a83226"), H("#6b1f16"), d) for d in "snew"], None),
        *rig_tiles(),
    ])
