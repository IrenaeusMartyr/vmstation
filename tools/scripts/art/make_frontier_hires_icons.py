#!/usr/bin/env python3
"""Dresses the sixteen people of Candlewick's crew hall (docs/2026-12-21-frontier.md, server/src/game/frontier/hires.ts)
into client/public/assets/icons/vm/space/fr_hires.png, each facing four ways and lying where they fell. Like the crews
(make_frontier_crews_icons.py) they are put together from the game's own bodies and clothing, with what is theirs alone
drawn on: Tock's lamp, Brother Wick's candle, the soot on a shell-runner.

Run it from anywhere: python3 tools/scripts/art/make_frontier_hires_icons.py
"""
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_frontier_crews_icons import GUN, LZ, fallen, look, person  # noqa: E402
from make_space_icons import H, write  # noqa: E402

TOOL = lambda s: ("inhands/equipment/tools_righthand", s)
KIT = lambda s: ("inhands/equipment/medical_righthand", s)
BLADE = lambda s: ("inhands/weapons/swords_righthand", s)


def short(four, rows=(27, 20, 16)):
    """Somebody not done growing: a few rows taken out of the legs and the body"""
    out = []
    for im in four:
        for y in rows:
            top = im.crop((0, 0, 32, y))
            im = im.copy()
            im.paste((0, 0, 0, 0), (0, 0, 32, y + 1))
            im.paste(top, (0, 1))
        out.append(im)
    return out


def wide(four):
    """Somebody who has to turn sideways for doors: a column doubled each side of the middle"""
    out = []
    for im in four:
        new = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
        new.paste(im.crop((1, 0, 13, 32)), (0, 0))
        new.paste(im.crop((12, 0, 13, 32)), (12, 0))
        new.paste(im.crop((13, 0, 19, 32)), (13, 0))
        new.paste(im.crop((19, 0, 20, 32)), (19, 0))
        new.paste(im.crop((19, 0, 31, 32)), (20, 0))
        # And taller by one
        tall = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
        tall.paste(new.crop((0, 1, 32, 18)), (0, 0))
        tall.paste(new.crop((0, 17, 32, 32)), (0, 17))
        out.append(tall)
    return out


def dots(four, front=(), back=(), east=(), west=()):
    """Pixels of somebody's own, for each way they face: (x, y, colour)"""
    out = [im.copy() for im in four]
    for im, pts in zip(out, (front, back, east, west)):
        for x, y, c in pts:
            im.putpixel((x, y), H(c) + (255,) if len(H(c)) == 3 else H(c))
    return out


SOOT = "#3a322c"
smudge = lambda four: dots(four, front=((14, 9, SOOT), (17, 8, SOOT), (13, 17, SOOT), (18, 19, SOOT)), east=((17, 9, SOOT),), west=((14, 9, SOOT),))
FLAME = lambda x, y: ((x, y, "#ffd76a"), (x, y - 1, "#fff3c0"), (x, y - 2, "#ff9a3a"), (x, y + 1, "#efe6cf"), (x, y + 2, "#efe6cf"), (x, y + 3, "#cfc3a4"))

PEOPLE = {
    "tam": smudge(person("human", "m", "#b9825a", ("uniform", "blackpants"), ("feet", "workboots"), ("suit", "bombvest", "#c9a06a"), ("hands", "fingerless"), ("neck", "stripedgreenscarf"), ("head", "beanie", "#7ab07a"), hair=("hair_messy", "#4a3020"))),
    "ottoline": smudge(person("human", "f", "#d9a884", ("uniform", "hazard"), ("feet", "jackboots"), ("hands", "browngloves"), ("neck", "headphones_on"), ("belt", "bandolier"), hair=("hair_buzzcut", "#b9b4ac"))),
    "nib": short(smudge(person("human", "m", "#8d5a3a", ("uniform", "grey", "#c9d6a8"), ("feet", "brown"), ("belt", "suspenders"), ("neck", "redtie"), ("head", "bluesoft_flipped"), hair=("hair_curls", "#1d1512")))),
    "hask": person("lizard", "m", "#8a6a3a", (LZ, "forge"), ("feet", "workboots"), (LZ, "apron"), ("neck", "talisman")),
    "quill": person("human", "f", "#e2b594", ("uniform", "engine"), ("feet", "workboots"), ("belt", "utility"), ("eyes", "welding-gup"), ("hands", "ygloves"), TOOL("wrench"), hair=("hair_bun", "#8a3a1e")),
    "bess": person("human", "f", "#6f4630", ("uniform", "atmos"), ("feet", "workboots"), ("suit", "hazard"), ("belt", "utility_ce"), ("hands", "blackgloves"), ("head", "hardhat0_white"), TOOL("exwelder"), hair=("hair_braid", "#1a1210")),
    "tock": None,
    "pell": person("human", "m", "#dcb091", ("uniform", "brown"), ("feet", "brown"), ("suit", "apron", "#a08a6a"), ("eyes", "jamjar_glasses"), ("belt", "utility"), TOOL("screwdriver"), hair=("hair_baldfade", "#d9d4cc")),
    "crake": person("human", "m", "#cfa98c", ("uniform", "black_suit"), ("feet", "laceups"), ("suit", "detsuit", "#8a8a96"), ("hands", "nitrilegloves"), ("eyes", "circle_glasses"), ("neck", "stethoscope"), KIT("firstaid"), hair=("hair_thinningfront", "#6a6a6a")),
    "maudie": person("human", "f", "#e9bfa2", ("uniform", "blue"), ("feet", "brown"), ("suit", "apronchef"), ("neck", "stripedredscarf"), KIT("firstaid-brute"), hair=("hair_largebun", "#c98a5a")),
    "sixfold": person("ethereal", "f", "#9fd8ff", ("uniform", "chemistrywhite"), ("feet", "white"), ("hands", "wgloves"), ("mask", "sterile"), KIT("scalpel")),
    "wick": person("human", "m", "#7a5238", ("uniform", "chapblack"), ("feet", "brown"), ("suit", "chaplain_hoodie"), hair=("hair_shaved", "#1a1210")),
    "dolorous": person("human", "m", "#e3c4ae", ("uniform", "greydet"), ("feet", "jackboots"), ("suit", "gothcoat"), ("head", "bowler"), GUN("laser"), hair=("hair_longfringe", "#20202a")),
    "bricks": person("human", "m", "#a8714c", ("uniform", "camogreen"), ("feet", "jackboots"), ("suit", "bulletproof"), ("hands", "fightgloves"), GUN("shotgun"), hair=("hair_skinhead", "#2a1a12")),
    "vesna": person("human", "f", "#f0d2be", ("uniform", "darkgreen"), ("feet", "winterboots"), ("suit", "coatwinter"), ("eyes", "eyepatch"), GUN("laser"), hair=("hair_braidtail", "#e6dcc0")),
    "peregrine": person("human", "m", "#dba98a", ("uniform", "black"), ("feet", "cowboy_fancy"), ("suit", "crusader-blue"), ("mask", "fake-moustache"), BLADE("claymore"), hair=("hair_quiff", "#8a5a2a")),
}


def tock():
    """A maintenance unit's shell, its one lamp, and the scarf it is saving up to go with a hat"""
    body = person("human", "m", "#8f9aa3", ("belt", "utility"), ("neck", "scarf"), TOOL("multitool"))
    dark, mid, light, lamp, core = "#3c444a", "#77828a", "#b9c4ca", "#ffb84a", "#fff0b8"
    out = [im.copy() for im in body]
    for d, im in enumerate(out):
        px = im.load()
        # A square head on the round one, a seam down the front and a joint at each knee
        for y in range(3, 11):
            for x in range(12, 20):
                edge = x in (12, 19) or y in (3, 10)
                px[x, y] = tuple(H(dark if edge else light if y < 5 else mid))[:3] + (255,)
        px[15, 2] = px[15, 1] = tuple(H(dark))[:3] + (255,)
        px[15, 0] = tuple(H(lamp))[:3] + (255,)
        eye = {0: (15, 16), 1: (), 2: (17, 18), 3: (13, 14)}[d]
        for x in eye:
            px[x, 6] = tuple(H(core))[:3] + (255,)
            px[x, 7] = tuple(H(lamp))[:3] + (255,)
        for y in range(13, 21):
            if d in (0, 1) and px[15, y][3]:
                px[15, y] = tuple(H(dark))[:3] + (255,)
        for x in range(32):
            if px[x, 26][3]:
                px[x, 26] = tuple(H(dark))[:3] + (255,)
    return out


PEOPLE["tock"] = tock()
PEOPLE["wick"] = dots(PEOPLE["wick"], front=FLAME(10, 17), east=FLAME(20, 17), west=FLAME(11, 17))
PEOPLE["bricks"] = wide(PEOPLE["bricks"])
STATES = []
for name, four in PEOPLE.items():
    STATES.append((name, 4, four, None, False))
    STATES.append((name + "_dead", 1, [fallen(four)], None, False))
if __name__ == "__main__":
    write("fr_hires", 32, STATES)
