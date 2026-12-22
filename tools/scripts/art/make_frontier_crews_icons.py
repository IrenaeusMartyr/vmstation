#!/usr/bin/env python3
"""Dresses the crews a faction has when nobody is playing it (docs/2026-12-21-frontier.md, server/src/game/frontier/
rivals.ts) into client/public/assets/icons/vm/space/fr_crews.png: a gunner, a hand and an officer for each of the four,
masked and with air on their backs, facing four ways, and lying where they fell. They are put together from the game's
own bodies and clothing and the clothes the other scripts here drew for the frontier's crews.

Run it from anywhere: python3 tools/scripts/art/make_frontier_crews_icons.py
"""
import json
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_space_icons import H, ICONS, write  # noqa: E402

_sheets = {}


def look(sheet, state, tint=None):
    """The four directions of a state, frame one: a sheet of the game's mob icons, or one of the frontier's with ~"""
    if sheet not in _sheets:
        path = os.path.join(ICONS, "vm", "space", sheet[1:]) if sheet[0] == "~" else os.path.join(ICONS, "mob", sheet)
        with open(path + ".json") as fh:
            _sheets[sheet] = (json.load(fh), Image.open(path + ".png").convert("RGBA"))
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


def person(race, sex, skin, *worn, hair=None):
    out = [Image.new("RGBA", (32, 32), (0, 0, 0, 0)) for _ in range(4)]

    def on(parts):
        for d in range(4):
            out[d].alpha_composite(parts[d])

    # What is on the back is behind the body, but for somebody seen from behind
    back = [look(s, st, *t) for s, st, *t in worn if s == "back"]
    for b in back:
        for d in (0, 2, 3):
            out[d].alpha_composite(b[d])
    if race == "plasmaman":
        # Bones have one shape and one colour, and nothing to see with
        for part in ("chest", "head", "l_arm", "r_arm", "l_leg", "r_leg", "l_hand", "r_hand"):
            on(look("human_parts", f"{race}_{part}"))
    else:
        for part in (f"chest_{sex}", f"head_{sex}", "l_arm", "r_arm", "l_leg", "r_leg", "l_hand", "r_hand"):
            on(look("human_parts_greyscale", f"{race}_{part}", skin))
        on(look("human_face", "eyes", "#2a2a2a"))
    for s, st, *t in worn:
        if s != "back":
            on(look(s, st, *t))
    if hair:
        on(look("human_face", hair[0], hair[1]))
    for b in back:
        out[1].alpha_composite(b[1])
    return out


def fallen(person4):
    im = person4[0].rotate(-90)
    out = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    out.alpha_composite(im, (0, 6), (0, 0, 32, 26))
    return out


GUN = lambda s: ("inhands/weapons/guns_righthand", s)
AIR = ("back", "oxygen")
MASK = ("mask", "gas_alt")
BREATH = ("mask", "breath")
NT, LZ, SY, FC = "~fr_nanotrasen_worn", "~fr_lizard_worn", "~fr_syndicate_clothes_worn", "~clothes_worn"
CREWS = {
    "nanotrasen_gunner": person("human", "m", "#c98d63", (NT, "nt_protection"), ("feet", "jackboots"), ("suit", "armor"), MASK, ("head", "helmet"), GUN("laser"), AIR),
    "nanotrasen_hand": person("human", "f", "#e0ac86", (NT, "nt_logistics"), ("feet", "workboots"), BREATH, ("head", "hardhat0_dblue"), GUN("shotgun"), AIR),
    "nanotrasen_officer": person("human", "f", "#8a5a3c", (NT, "nt_command"), ("feet", "laceups"), ("suit", "armoralt"), BREATH, GUN("caplaser"), AIR, hair=("hair_bun", "#2a1e1a")),
    "lizard_gunner": person("lizard", "m", "#5f8a4a", (LZ, "talon"), ("feet", "jackboots"), (LZ, "cuirass"), BREATH, (LZ, "talon_helm"), GUN("laser"), AIR),
    "lizard_hand": person("lizard", "f", "#a05a3a", (LZ, "forge"), ("feet", "workboots"), (LZ, "apron"), BREATH, ("inhands/weapons/polearms_righthand", "spearglass1"), AIR),
    "lizard_officer": person("lizard", "f", "#4a86a0", (LZ, "captain"), ("feet", "jackboots"), (LZ, "mantle"), BREATH, (LZ, "sun_crest"), GUN("caplaser"), AIR),
    "syndicate_gunner": person("human", "m", "#b98a66", (SY, "agent"), ("feet", "jackboots"), (SY, "jacket_agent"), MASK, ("head", "helmetalt"), GUN("shotgun_combat"), AIR),
    "syndicate_hand": person("human", "f", "#6b4430", (SY, "contractor"), ("feet", "jackboots"), MASK, GUN("shotgun"), AIR, hair=("hair_ponytail", "#1a1412")),
    "syndicate_officer": person("human", "m", "#e6bd9c", (SY, "director"), ("feet", "laceups"), (SY, "jacket_board"), BREATH, GUN("laser"), AIR, hair=("hair_thinningfront", "#5a5a5a")),
    "settlers_gunner": person("human", "f", "#7a4a30", (FC, "colony"), ("feet", "workboots"), ("suit", "armoralt"), BREATH, ("head", "cowboy"), GUN("shotgun_double"), AIR),
    "settlers_hand": person("ethereal", "m", "#8fe0c8", (FC, "homespun"), ("feet", "workboots"), ("suit", "hazard"), BREATH, GUN("shotgun"), AIR),
    "settlers_officer": person("human", "m", "#d8a47c", (FC, "colony_command"), ("feet", "jackboots"), ("suit", "coatcaptain"), BREATH, GUN("laser"), AIR, hair=("hair_long2", "#c9c4bd")),
}
STATES = []
for name, four in CREWS.items():
    STATES.append((name, 4, four, None, False))
    STATES.append((name + "_dead", 1, [fallen(four)], None, False))
if __name__ == "__main__":
    write("fr_crews", 32, STATES)
