#!/usr/bin/env python3
"""Draws what falls on the worlds of the Lantern Reach (docs/2026-12-21-frontier.md, server/src/game/frontier/events.ts)
into client/public/assets/icons/vm/space: fr_events (a shard of the Lantern, alight; the same in the hand) and
fr_events_big (the hole it makes, 96 pixels wide, hot and cold).

Run it from anywhere: python3 tools/scripts/art/make_frontier_events_icons.py
"""
import math
import os
import random
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_space_icons import H, write  # noqa: E402

AMBER = [H(c) for c in ("#5a1e08", "#9c3a0c", "#d86a14", "#ffa234", "#ffd46a", "#fff4c4")]


def shard(frame, n=8, dx=0, dy=0):
    """A splinter of the star: three facets, and a light that goes round inside it"""
    im = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    q = im.load()
    turn = frame / n * math.tau
    spikes = [((16, 28), (19, 4), 5.0, 0.0), ((13, 28), (8, 12), 3.4, 1.7), ((20, 28), (25, 14), 3.0, 3.6)]
    for (bx, by), (tx, ty), wide, phase in spikes:
        for y in range(ty, by + 1):
            k = (by - y) / (by - ty)
            w = wide * (1 - k) ** 0.75 * (0.75 + 0.5 * math.sin(math.pi * min(1, 0.35 + k)))
            cx = bx + (tx - bx) * k
            for x in range(int(cx - w), int(cx + w) + 1):
                side = (x + 0.5 - cx) / (w + 0.01)
                if abs(side) > 1:
                    continue
                facet = 3 if side < -0.25 else 2 if side < 0.45 else 1
                glow = math.sin(turn + phase + k * 5) * 0.9
                level = max(0, min(5, round(facet + glow + (0.8 if k > 0.8 else 0))))
                if 0 <= x < 32 and 0 <= y < 32:
                    q[x, y] = AMBER[level][:3] + (255,)
    # Its edge, dark, so that it can be seen on sand and snow alike
    src = im.copy().load()
    for y in range(32):
        for x in range(32):
            if src[x, y][3]:
                continue
            if any(0 <= x + a < 32 and 0 <= y + b < 32 and src[x + a, y + b][3] for a, b in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                q[x, y] = (62, 20, 10, 255)
    rng = random.Random(frame)
    for _ in range(3):
        x, y = rng.randint(5, 27), rng.randint(2, 20)
        if not q[x, y][3]:
            q[x, y] = AMBER[5][:3] + (230,)
    out = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    out.paste(im, (dx, dy))
    return out


def crater(hot, frame=0):
    S = 96
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    q = im.load()
    rng = random.Random(7)
    lobes = [(rng.uniform(0, math.tau), rng.uniform(0.02, 0.07)) for _ in range(9)]
    cracks = [(rng.uniform(0, math.tau), rng.uniform(34, 46), rng.uniform(-0.4, 0.4)) for _ in range(11)]
    grain = [[rng.random() for _ in range(S)] for _ in range(S)]
    for y in range(S):
        for x in range(S):
            dx, dy = x + 0.5 - 48, (y + 0.5 - 50) * 1.18
            a = math.atan2(dy, dx)
            edge = 32 * (1 + sum(w * math.cos((i + 2) * a + p) for i, (p, w) in enumerate(lobes)))
            r = math.hypot(dx, dy) / edge
            g = grain[y][x]
            if r < 1:
                # A bowl: its far wall lit, the near one in shadow, and the bottom burnt
                shade = 0.30 + 0.34 * r * r * (dy / edge) + 0.10 * (g - 0.5)
                if r > 0.86:
                    shade += 0.22 * (-dy / edge) + 0.05
                c = [int(255 * max(0.05, shade) * m) for m in (0.60, 0.50, 0.46)]
                if r < 0.55:
                    burn = (0.55 - r) / 0.55
                    if hot:
                        pulse = 0.75 + 0.25 * math.sin(frame / 6 * math.tau + r * 6)
                        c = [min(255, int(v + burn * pulse * u)) for v, u in zip(c, (230, 105, 18))]
                    else:
                        c = [int(v * (1 - 0.45 * burn)) for v in c]
                q[x, y] = (*c, 255)
            elif r < 1.16 and g > (r - 1) * 5.2:
                v = 0.62 - 0.25 * (dy / edge) + 0.12 * (g - 0.5)
                q[x, y] = (int(150 * v), int(126 * v), int(112 * v), 235)
            elif r < 1.45 and g > 0.90:
                q[x, y] = (92, 76, 68, 210)
    for a, long, bend in cracks:
        x, y = 48 + math.cos(a) * 14, 50 + math.sin(a) * 12
        for i in range(int(long) - 14):
            a += bend * 0.05
            x += math.cos(a)
            y += math.sin(a) * 0.85
            if 0 <= x < S and 0 <= y < S and q[int(x), int(y)][3]:
                q[int(x), int(y)] = (255, 170 - i * 3, 60, 255) if hot and i < 24 else (34, 24, 24, 255)
    return im


write("fr_events", 32, [
    ("shard", 1, [shard(i) for i in range(8)], 2, False),
    ("shard_cold", 1, [shard(3)], None, False),
])
write("fr_events_big", 96, [
    ("crater_hot", 1, [crater(True, i) for i in range(6)], 3, False),
    ("crater", 1, [crater(False)], None, False),
])
