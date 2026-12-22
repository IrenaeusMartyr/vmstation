#!/usr/bin/env python3
"""Draws the people who were on the worlds before anybody's flag was (docs/2026-12-21-frontier.md; server/src/game/frontier/
neighbours.ts) into client/public/assets/icons/vm/space:

  neighbours.png    32x32  nine of them, four ways each, and the cloth each lays out what they have to trade on

The people are put together from the game's own bodies and clothing, as the crews are, with hats and what they carry drawn
here. Run it from anywhere: python3 tools/scripts/art/make_frontier_neighbours_icons.py
"""
import json
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_frontier_crews_icons import person  # noqa: E402
from make_frontier_hires_icons import wide  # noqa: E402
from make_frontier_ship_icons import INK, shade  # noqa: E402
import make_frontier_town_icons as T  # noqa: E402
from make_space_icons import C, H, ICONS, darken, lighten, mix, write  # noqa: E402

hold, wear, skirt, stoop, flecks = T.hold, T.wear, T.skirt, T.stoop, T.flecks

SPEAR = ["...G...", "..GGg..", "..GGg..", "..GGg..", "...g...", "..TtT..", "...B...", "...B...", "...B...", "...b...", "...B...", "...B...", "...B...", "...b...", "...B...", "...B...", "...B...", "...b...", "...B...", "...B..."]
NET = ["b.......", ".b......", "..bBBBb.", "..B.w.wB", "..Bw.w.B", "..B.w.wB", "...Bw.B.", "....BB.."]
TAPER = ["...Y...", "..YNY..", "...O...", "...W...", "...Ww..", "...Ww..", "...Ww..", "...Ww..", "..OOOo.", "..ooo.."]
WRENCH = ["GG..Gg.", "Gg..gg.", "GGGGgg.", ".gGgg..", "..Gg...", "..Gg...", "..Gg...", "..Gg...", "..Gg...", ".GGgg..", ".Gg.g.."]
TABLET = ["SSSSSSs", "SkSkSSs", "SSkkSSs", "SkSSkSs", "SSkSkSs", "SkkSSSs", "sssssss"]
GOURD = ["...bb..", "...O...", "..TTt..", "..TTt..", ".TTTTt.", "TTTTTTt", "TTTTTTt", "TTTTTtt", ".ttttt."]


def people():
    work, boots, shoes = ("feet", "workboots"), ("feet", "jackboots"), ("feet", "brown")
    U = lambda s, *t: ("uniform", s, *t)  # noqa: E731
    f = lambda skin, *w, **k: person("human", "f", skin, *w, **k)  # noqa: E731
    m = lambda skin, *w, **k: person("human", "m", skin, *w, **k)  # noqa: E731
    beard = lambda s, col: ("human_face", s, col)  # noqa: E731
    out = {}
    p = m("#d59a74", U("white", "#a84a3a"), work, ("suit", "overalls"), beard("facial_fullbeard", "#d8d0c4"), hair=("hair_shorthair3", "#d8d0c4"))
    out["verdance"] = hold(stoop(wear(p, **T.STRAW_HAT)), T.STICK, 2, 0, fwd=2)
    p = f("#e8bfa4", U("white", "#6a5a4a"), boots, ("suit", "labcoat", "#7a5a40"), ("neck", "scarf", "#c84838"), ("hands", "browngloves"), ("head", "ushankadown"), hair=("hair_braidtail", "#e0b860"))
    out["isenmark"] = hold(p, SPEAR, 3, 9)
    p = f("#c08a64", U("white", "#4a8aa0"), ("feet", "galoshes"), ("suit", "labcoat", "#e8b830"), hair=("hair_bun", "#c4ccd0"))
    out["merrow"] = hold(wide(wear(p, **T.SOUWESTER)), NET, 1, 1)
    p = f("#a8b8a4", U("white", "#3a2c4a"), shoes, ("neck", "scarf", "#e8a040"), hair=("hair_longfringe", "#e8e4f4"))
    out["gloam"] = hold(skirt(p, "#4a3a6a", 17, 29, 3, hem="#e8a040"), TAPER, 3, 8, up=2)
    p = m("#c89a80", U("white", "#5a6a7a"), boots, ("suit", "hazard"), ("mask", "breath"), ("back", "oxygen"), ("belt", "utility"), ("head", "hardhat0_yellow"), hair=("hair_shaved", "#3a3030"))
    out["vane"] = hold(p, WRENCH, 3, 6)
    p = m("#8a5a40", U("tan_suit"), ("feet", "laceups"), ("suit", "labcoat", "#d8c8a0"), ("eyes", "circle_glasses"), ("neck", "bluetie"), beard("facial_gt", "#e8e4dc"), hair=("hair_baldfade", "#e8e4dc"))
    out["carrow"] = hold(p, TABLET, 3, 4, up=1)
    p = person("plasmaman", "m", "#ffffff", U("white", "#7a4a9a"), work, ("suit", "hazard"), ("head", "hardhat1_white"), ("back", "oxygen"))
    out["vesper"] = hold(p, T.LANTERN, 3, 0)
    p = f("#9a6444", U("white", "#c88a40"), ("feet", "wizard"), ("suit", "monkrobeeast"), ("neck", "scarf", "#a83a2a"), hair=("hair_shaved", "#f0ece4"))
    out["saffra"] = hold(wear(p, **T.HEADWRAP), GOURD, 3, 1)
    p = m("#cfb4a0", U("white", "#3a4a5a"), boots, ("suit", "leathercoat", "#8a98a8"), ("mask", "breath"), ("back", "oxygen"), ("hands", "blackgloves"), hair=("hair_messy", "#4a3020"))
    out["vigil"] = hold(wear(p, **T.HARBOUR), T.LANTERN, 3, 0, "l")
    return out


CLOTHS = {
    # colour, stripe, what lies on it
    "verdance": ("#5a8a4a", "#d8c878", ("#e8a030", "#c84838", "#8ac858")), "isenmark": ("#8a3a34", "#e8e0d0", ("#d8c8b0", "#8a6a50", "#bfe9ff")), "merrow": ("#2f7a8a", "#e8e0c8", ("#f4e8f0", "#58a068", "#e8b0a0")),
    "gloam": ("#3a2c5a", "#e8a040", ("#6affc8", "#ffc864", "#c08aff")), "vane": ("#a87a3a", "#4a5a6a", ("#e8d070", "#a8b0bc", "#ff9a3a")), "carrow": ("#7a7468", "#c89a4a", ("#d8c8a0", "#c89a4a", "#8fe0ff")),
    "vesper": ("#4a2a5a", "#c069ff", ("#c069ff", "#e08aff", "#8a8494")), "saffra": ("#b8602a", "#ffd890", ("#ff9a30", "#ffb850", "#d8783a")), "vigil": ("#3a4a5a", "#a8c0d0", ("#e8e4d8", "#c8a058", "#8fb0c8")),
}


def cloth(world):
    col, stripe, goods = CLOTHS[world]
    c = C()
    rnd = random.Random(world)
    for y in range(9, 28):
        lean = (y - 9) // 6
        for x in range(4 - lean, 28 + lean):
            if 0 <= x < 32:
                t = mix(H(col), H(stripe), 0.75) if (y - 9) in (2, 3, 15, 16) else H(col)
                c.p(x, y, darken(t, 0.12) if (x + y) % 5 == 0 else t)
    for x in range(1, 31, 2):
        c.p(x, 28, H(stripe)), c.p(x, 29, darken(H(stripe), 0.3))
    for i, g in enumerate(goods):
        cx = 7 + i * 8.5
        for k in range(3):
            x, y, r = cx + (k - 1) * 2.4, 19 - (k == 1) * 3 + rnd.random(), 2.1 + rnd.random() * 0.8
            for yy in range(math.floor(y - r), math.ceil(y + r) + 1):
                for xx in range(math.floor(x - r), math.ceil(x + r) + 1):
                    if ((xx - x) / r) ** 2 + ((yy - y) / r) ** 2 <= 1:
                        c.p(xx, yy, shade(H(g), 0.55 - (xx - x + yy - y) / (2 * r) * 0.8))
            c.p(round(x - 1), round(y - 1), lighten(H(g), 0.6))
        c.line(round(cx - 4), 23, round(cx + 4), 23, darken(H(col), 0.4))
    c.outline(INK)
    return c


def main():
    folk = [(n, 4, four, None, False) for n, four in people().items()]
    name = write("neighbours", 32, folk + [(f"cloth_{n}", 1, [cloth(n)], None, False) for n in CLOTHS])
    path = os.path.join(ICONS, "_index.json")
    index = json.load(open(path))
    if name not in index:
        json.dump(sorted(set(index) | {name}), open(path, "w"), indent=0)


if __name__ == "__main__":
    main()
