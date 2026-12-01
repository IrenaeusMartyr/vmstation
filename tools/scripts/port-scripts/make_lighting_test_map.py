#!/usr/bin/env python3
"""Builds server/data/maps/map_files/debug/LightingTest.json, a small station for checking lighting by eye.
Run with VMSTATION_MAP=LightingTest. Rooms (all /area/testroom, which needs no power):
  Lit Room      tube lights on the north and south walls
  Dark Room     no lights at all: a flashlight (off) and a glowstick to pick up and try
  Colour Room   red, green and blue bulbs, a lava pool, and a window out to space (parallax)
  Hallway       small lights every few tiles, the spawn points
  Lamp Room     desk lamps on tables, nothing else
  Door Room     one light behind a door: close it and the hallway side goes dark
  Switch Room   lights on a light switch
"""
import json, os, sys

W, H = 44, 30
SPACE = [{"type": "/turf/open/space"}, {"type": "/area/space"}]

def area(name):
    return {"type": "/area/testroom", "vars": {"name": name}}

grid = [[list(SPACE) for _ in range(W)] for _ in range(H)]  # grid[row][col], row 0 is the north edge

def put(c, r, cell):
    grid[r][c] = cell

def fill(c1, r1, c2, r2, cell_fn):
    for r in range(r1, r2 + 1):
        for c in range(c1, c2 + 1):
            put(c, r, cell_fn(c, r))

# The hull
fill(2, 2, 41, 27, lambda c, r: [{"type": "/turf/closed/wall/r_wall"}, area("Hallway")])

def room(name, c1, r1, c2, r2):
    fill(c1, r1, c2, r2, lambda c, r: [{"type": "/turf/open/floor/plasteel"}, area(name)])

room("Lit Room", 3, 3, 13, 12)
room("Dark Room", 15, 3, 25, 12)
room("Colour Room", 27, 3, 40, 12)
room("Hallway", 3, 14, 40, 16)
room("Lamp Room", 3, 18, 13, 26)
room("Door Room", 15, 18, 25, 26)
room("Switch Room", 27, 18, 40, 26)

def add(c, r, *atoms):
    grid[r][c] = grid[r][c] + list(atoms)

def light(c, r, d, kind="/obj/machinery/light", **vars):
    add(c, r, {"type": kind, "vars": {"dir": d, **vars}})

N, S, E, Wd = 1, 2, 4, 8
# Lit Room: tubes on the north and south walls
for c in (5, 9, 13):
    light(c, 3, N)
    light(c, 12, S)
# Colour Room: coloured bulbs, lava, a window to space
light(29, 3, N, bulbColour="#FF0000", brightness=6)
light(33, 3, N, bulbColour="#00FF00", brightness=6)
light(37, 3, N, bulbColour="#0000FF", brightness=6)
for c in (37, 38):
    for r in (10, 11):
        grid[r][c] = [{"type": "/turf/open/lava/smooth"}, area("Colour Room")]
for r in (6, 7, 8):
    grid[r][41] = [{"type": "/turf/open/floor/plating"}, {"type": "/obj/structure/grille"}, {"type": "/obj/structure/window/reinforced/fulltile"}, area("Colour Room")]
# Dark Room: things to light it with
add(20, 8, {"type": "/obj/item/flashlight"})
add(22, 8, {"type": "/obj/item/flashlight/glowstick"})
# Hallway: small lights, spawns
for c in range(5, 41, 6):
    light(c, 14, N, "/obj/machinery/light/small")
for c in (6, 7, 8, 9, 10):
    add(c, 15, {"type": "/obj/effect/landmark/start/assistant"})
add(20, 15, {"type": "/obj/effect/landmark/latejoin"})
add(21, 15, {"type": "/obj/effect/landmark/latejoin"})
add(22, 15, {"type": "/obj/effect/landmark/observer_start"})
# Lamp Room: lamps on tables
for c, r, lamp in ((5, 20, "/obj/item/flashlight/lamp"), (11, 20, "/obj/item/flashlight/lamp/green"), (8, 24, "/obj/item/flashlight/lamp")):
    add(c, r, {"type": "/obj/structure/table"}, {"type": lamp})
# Door Room: one light, behind its door
light(20, 26, S)
# Switch Room: lights and the switch that runs them
for c in (30, 35):
    light(c, 26, S)
add(28, 18, {"type": "/obj/machinery/light_switch", "vars": {"pixelY": 24}})
# Doors from each room to the hallway
for c in (8, 20, 33):
    grid[13][c] = [{"type": "/turf/open/floor/plasteel"}, {"type": "/obj/machinery/door/airlock"}, area("Hallway")]
    grid[17][c] = [{"type": "/turf/open/floor/plasteel"}, {"type": "/obj/machinery/door/airlock"}, area("Hallway")]

# Encode: one key per distinct cell
keys, rows = {}, []
lookup = {}
def keyname(i):
    a = "abcdefghijklmnopqrstuvwxyz"
    return a[i // 26] + a[i % 26]
for r in range(H):
    row = []
    for c in range(W):
        sig = json.dumps(grid[r][c], sort_keys=True)
        if sig not in lookup:
            lookup[sig] = keyname(len(lookup))
            keys[lookup[sig]] = grid[r][c]
        row.append(lookup[sig])
    rows.append(" ".join(row))
out = {"name": "LightingTest", "size": [W, H, 1], "keys": keys, "levels": [rows]}
dest = os.path.join(os.path.dirname(__file__), "../../../server/data/maps/map_files/debug/LightingTest.json")
with open(dest, "w") as f:
    json.dump(out, f, indent=1)
print(f"wrote {os.path.normpath(dest)}: {len(keys)} keys")
