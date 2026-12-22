#!/usr/bin/env python3
"""Draws a Free Colonies' town and the people in it (docs/2026-12-21-frontier.md; town_people.ts and towns.ts in
server/src/game/frontier) into client/public/assets/icons/vm/space:

  town_people.png  32x32  the two dozen sleepers, facing four ways and lying where they fell
  town.png         32x32  the crates a town comes out of, and what stands about in it once it has
  town_tall.png    32x64  the bell, the lamp posts, the travelling pods and the maypole

The people are put together from the game's own bodies and clothing, as the crews are (make_frontier_crews_icons.py),
with their hats, skirts and whatever is in their hands drawn here. Everything else is drawn here, every pixel.

Run it from anywhere: python3 tools/scripts/art/make_frontier_town_icons.py
"""
import json
import math
import os
import random
import sys

from PIL import Image, ImageOps

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_frontier_crews_icons import GUN, fallen, person  # noqa: E402
from make_frontier_hires_icons import dots, short, wide  # noqa: E402
from make_frontier_plant_icons import write_tall  # noqa: E402
from make_frontier_ship_icons import BRASS, INK, IRON, RED, STEEL, WHITE, glow, shade, vcyl  # noqa: E402
from make_space_icons import C, H, ICONS, darken, lighten, mix, write  # noqa: E402

TEAL = H("#2f9c92")
TEAL_D = H("#1c6660")
CREAM = H("#e9dfc4")
OAK = H("#96633a")
OAK_D = H("#5c3a22")
PINE = H("#b98a52")
STRAW = H("#dcb45c")
LEAF = H("#4f8a3a")
LEAF_L = H("#86bf55")
LEAF_D = H("#2f5c2a")
SOIL = H("#5a3d2a")
WARM = H("#ffd27a")
FROST = H("#a9dcea")
LINEN = H("#e8e2d2")


# ================= people =================
# One letter a colour: capital and small are the light and the dark of the same thing
PAL = {
    "K": "#1c1820", "k": "#3a3440", "W": "#f6f2e8", "w": "#c4bdb0", "G": "#9aa4b0", "g": "#5b6470",
    "S": "#e8c670", "s": "#a8803a", "T": "#3fb0a4", "t": "#1c6660", "R": "#d8483c", "r": "#8a2420",
    "B": "#a26a3a", "b": "#5e3a20", "Y": "#ffdf7a", "y": "#e0942c", "O": "#d9a640", "o": "#8c6420",
    "L": "#8cc84e", "l": "#477a30", "P": "#b86ac0", "p": "#6a3478", "U": "#6aa0e0", "u": "#2c4c88",
    "N": "#fff6d0", "J": "#e2b530", "j": "#a87c1a", "D": "#f0983c", "d": "#b4541c", "C": "#e8d8b0", "c": "#b89c68", "M": "#e88aa0",
}


def stamp(im, x, y, rows, flip=False):
    """A little picture in letters, its top left at x, y: or, flipped, where it would be in a mirror"""
    for j, row in enumerate(rows):
        for i, ch in enumerate(row):
            if ch in PAL:
                xx = 31 - (x + i) if flip else x + i
                if 0 <= xx < 32 and 0 <= y + j < 32:
                    im.putpixel((xx, y + j), H(PAL[ch]))


def wear(four, front, back=None, east=None):
    """Something with the same look on either side: (x, y, rows) for each way, the west being the east in a mirror"""
    out = [im.copy() for im in four]
    if front:
        stamp(out[0], *front)
    if back or (back is None and front):
        stamp(out[1], *(back or front))
    if east:
        stamp(out[2], *east), stamp(out[3], *east, flip=True)
    return out


def hold(four, rows, gx, gy, hand="r", side=None, up=0, fwd=0):
    """In the hand: gx, gy is where on the picture it is gripped. `side` is another picture for the side views"""
    out = [im.copy() for im in four]
    y = 19 - gy - up
    right = hand == "r"
    stamp(out[0], 9 - gx, y, rows, flip=not right)
    behind = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    stamp(behind, 9 - gx, y, rows, flip=right)
    out[1].alpha_composite(behind)
    s_rows, sx, sy = side or (rows, gx, gy)
    near, far = (2, 3) if right else (3, 2)
    # The hand nearer to whoever is looking is in front of the body; the other shows past it
    for d in (near, far):
        layer = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
        stamp(layer, (18 if d == near else 20) + fwd - sx, 19 - sy - up, s_rows, flip=d == 3)
        if d == near:
            out[d].alpha_composite(layer)
        else:
            layer.alpha_composite(out[d])
            out[d] = layer
    return out


def skirt(four, col, y0=18, y1=28, flare=3, hem=None, apron=None):
    """A long skirt: folds that fall from the waist, light on the left of each"""
    col = H(col)
    out = [im.copy() for im in four]
    for d, im in enumerate(out):
        for y in range(y0, y1 + 1):
            k = (y - y0) / (y1 - y0)
            half = (4 if d < 2 else 3) + k * flare * (1 if d < 2 else 0.8)
            a, b = round(15.5 - half), round(15.5 + half)
            for x in range(a, b + 1):
                n = (x - 15.5) / half
                v = 0.25 - abs(n + 0.35) * 0.55
                fold = (round((x - 15.5) / (0.75 + k * 0.5)) % 3 == 0)
                c = shade(col, v - (0.4 if fold and y > y0 + 2 else 0))
                if apron and y < y1 - 1 and ((d == 0 and abs(x - 15.5) < half - 2) or (d == 2 and x > 16) or (d == 3 and x < 15)):
                    c = shade(H(apron), 0.1 - (0.4 if fold else 0))
                if hem and y == y1:
                    c = H(hem)
                if x in (a, b) or (y == y1 and not hem):
                    c = darken(col, 0.55)
                im.putpixel((x, y), c)
    return out


def stoop(four):
    """Bent with years: the head and shoulders go forward, and down"""
    out = []
    for d, im in enumerate(four):
        new = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
        new.paste(im.crop((0, 12, 32, 32)), (0, 12))
        dx = {2: 2, 3: -2}.get(d, 0)
        head = im.crop((0, 0, 32, 13))
        layer = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
        layer.paste(head, (dx, 1))
        mid = im.crop((0, 13, 32, 16))
        layer2 = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
        layer2.paste(mid, (dx // 2, 13))
        new.alpha_composite(layer2), new.alpha_composite(layer)
        out.append(new)
    return out


def flecks(four, col, pts):
    """Mud, soot, flour: only where there is somebody for it to stick to"""
    out = [im.copy() for im in four]
    for im in out:
        for x, y in pts:
            if im.getpixel((x, y))[3] == 255:
                im.putpixel((x, y), mix(im.getpixel((x, y)), H(col), 0.75))
    return out


STRAW_HAT = dict(
    front=(9, 1, ["....SSSSSS....", "...SSsSSsSs...", "...STTTTTts...", "SSSSSSSSSSSSss", ".ssbbbbbbbbss."]),
    back=(9, 1, ["....SSSSSS....", "...SSsSSsSs...", "...STTTTTts...", "SSSSSSSSSSSSss", ".ssSsSsSsSsss."]),
    east=(9, 1, ["....SSSSSS....", "...SSsSSsSs...", "...STTTTTts...", "SSSSSSSSSSSSss", "..sssbbbbbbss."]))
SOUWESTER = dict(
    front=(9, 0, ["....JJJJJj....", "...JYJjJJJj...", "...JYJjJJJj...", "..JJYJjJJJjj..", ".JJJJJJJJJJjj.", "jjjjjjjjjjjjjo", ".o..........o."]),
    back=(9, 0, ["....JJJJJj....", "...JYJjJJJj...", "...JYJjJJJj...", "..JJYJjJJJjj..", ".JJJJJJJJJJjj.", "JJYJJJJJJJJjjo", ".JJJJJJJJJjjo.", "..jjJJJJjjjo..", "....oooooo...."]),
    east=(8, 0, [".....JJJJJj...", "....JYJjJJJj..", "....JYJjJJJj..", "...JJYJjJJJjj.", "..JJJjjjjjjjjo", ".JJJjo........", "JJjjo.........", "ojo..........."]))
VEIL = dict(
    front=(8, 0, [".....WWWWWw.....", "....WWWWWWww....", "....ssssssss....", "WWWWWWWWWWWWWwww", "..kwkwkwkwkwkw..", "..w..........k..", "..k..........w..", "..w..........k..", "..k..........w..", "..w..........k..", "..kwkwkwkwkwkw..", "...wkwkwkwkwk..."]),
    back=(8, 0, [".....WWWWWw.....", "....WWWWWWww....", "....ssssssss....", "WWWWWWWWWWWWWwww", "..kwkwkwkwkwkw..", "..wkwkwkwkwkwk..", "..kwkwkwkwkwkw..", "..wkwkwkwkwkwk..", "..kwkwkwkwkwkw..", "..wkwkwkwkwkwk..", "..kwkwkwkwkwkw..", "...wkwkwkwkwk..."]),
    east=(8, 0, [".....WWWWWw.....", "....WWWWWWww....", "....ssssssss....", "WWWWWWWWWWWWWwww", "..kwkwkwkwkwkw..", "..wkwk.......k..", "..kwkw.......w..", "..wkwk.......k..", "..kwkw.......w..", "..wkwk.......k..", "..kwkwkwkwkwkw..", "...wkwkwkwkwk..."]))
FLATCAP = lambda a, b: dict(
    front=(11, 1, ["..AAAAAa..".replace("A", a).replace("a", b), ".AAAAAAAa.".replace("A", a).replace("a", b), "AAAAAAAAaa".replace("A", a).replace("a", b), ".KKKKKKKK."]),
    back=(11, 1, ["..AAAAAa..".replace("A", a).replace("a", b), ".AAAAAAAa.".replace("A", a).replace("a", b), "AAAAAAAAaa".replace("A", a).replace("a", b), ".aaaaaaaa.".replace("a", b)]),
    east=(11, 1, ["..AAAAAa...".replace("A", a).replace("a", b), ".AAAAAAAAa..".replace("A", a).replace("a", b), "AAAAAAAAAaa.".replace("A", a).replace("a", b), ".aaaaaaKKKKK".replace("a", b)]))
KERCHIEF = lambda a, b: dict(
    front=(11, 1, [r.replace("A", a).replace("a", b) for r in ("...AAAA...", "..AAAAAa..", ".AAWAAWAa.", ".AAAAAAAa.", ".a......a.")]),
    back=(11, 1, [r.replace("A", a).replace("a", b) for r in ("...AAAA...", "..AAAAAa..", ".AAWAAWAa.", ".AAAAAAAa.", ".AWAAWAAa.", ".aAAAAAaa.", "...aAAa...", "...A..a...")]),
    east=(9, 1, [r.replace("A", a).replace("a", b) for r in (".....AAAA..", "....AAAAAa.", "...AAWAAAa.", "...AAAAAAa.", "...aAAa....", ".AAaaa.....", "Aa.a.......")]))
HEADWRAP = dict(
    front=(10, -1 + 1, ["...TTSTT....", "..TTTSTTTt..", "..TSTTTSTt..", ".TTTSTTTSTt.", ".tSTTTSTTtt.", "..tttttttt.."]),
    back=(10, 0, ["...TTSTT....", "..TTTSTTTt..", "..TSTTTSTt..", ".TTTSTTTSTt.", ".tSTTTSTTtt.", "..tTTSTTtt..", "...ttSTt...."]),
    east=(9, 0, ["..TTSTT....", ".TTTSTTTt..", "TTSTTTSTTt.", "TTTTSTTTTTt", "tSTtTSTTStt", ".tt.ttttttt"]))
SISTER = dict(
    front=(9, 0, ["....WWWWWW....", "...WWWTTWWw...", "..WWWTTTTWWw..", "..WWWWTTWWWw..", "..WWwwwwwwWw..", "..WW......Ww..", "..WW......Ww..", "..WW......Ww..", "..WWw....wWw..", ".WWWWWWWWWWww.", ".WWwWWWWWWwWw.", ".Ww.wWWWWw.ww."]),
    back=(9, 0, ["....WWWWWW....", "...WWWWWWWw...", "..WWWWWWWWWw..", "..WWWwWWwWWw..", "..WWWwWWwWWw..", "..WWWwWWwWWw..", "..WWWwWWwWWw..", "..WWWwWWwWWw..", "..WWwWWWWwWw..", ".WWWwWWWWwWww.", ".WWWwWWWWwWWw.", ".WWwWWWWWWwWw.", ".WWwWWWWWWwWw.", "..WwWWWWWWww..", "..wwwwwwwwww.."]),
    east=(8, 0, ["....WWWWWWW...", "...WWWWWWTTw..", "..WWWWWWTTTTw.", ".WWWWWWWWTTw..", ".WWWwWWwww....", ".WWwWWW.......", ".WWwWWW.......", ".WWwWWW.......", ".WWwWWWw......", ".WWwWWWWWWw...", "WWwWWWWWWw....", "WWwWWw........", "WwWWw.........", "wwww.........."]))
TALLHAT = dict(
    front=(10, -3 + 3, ["..KkkkKKKK..", "..KkKKKKKK..", "..KkKKKKKK..", "..PppppppK..", "kkkkkkKKKKKK"]),
    back=(10, 0, ["..KkkkKKKK..", "..KkKKKKKK..", "..KkKKKKKK..", "..PppppppK..", "kkkkkkKKKKKK", ".....pp.....", ".....p.p...."]),
    east=(10, 0, ["..KkkkKKKK..", "..KkKKKKKK..", "..KkKKKKKK..", "..PppppppK..", "kkkkkkKKKKKK", ".pp.........", "p.p........."]))
HARBOUR = dict(
    front=(10, 0, ["..WWWWWWWw..", ".WWWWWWWWWw.", ".wWWWOOWWww.", "..uuuOOuuu..", "..uuuuuuuu..", "..KKkkKKKK.."]),
    back=(10, 0, ["..WWWWWWWw..", ".WWWWWWWWWw.", ".wWWWWWWWww.", "..uuuuuuuu..", "..uuuuuuuu.."]),
    east=(10, 0, ["..WWWWWWWw..", ".WWWWWWWWWw.", ".wwWWWWWOOw.", "..uuuuuuOO..", "..uuuuuuuu..", "......kKKKK."]))
PITHAT = lambda a, b: dict(
    front=(11, 0, [r.replace("A", a).replace("a", b) for r in ("...AAAa...", "..AANNAa..", ".AAYNNYAa.", ".AAAYYAAa.", "aaaaaaaaaa")]),
    back=(11, 0, [r.replace("A", a).replace("a", b) for r in ("...AAAa...", "..AAAAAa..", ".AAAAAAAa.", ".AAAAAAAa.", "aaaaaaaaaa")]),
    east=(11, 0, [r.replace("A", a).replace("a", b) for r in ("...AAAa...", "..AAAAAa..", ".AAAAAAaNN", ".AAAAAAaNY", "aaaaaaaaaa")]))
BOBBLE = dict(
    front=(11, 0, ["...WWw....", "..wWWWw...", "..TTSTTt..", ".TSTTSTTt.", ".WWwWWwWw.", ".wWWwWWww."]),
    east=(11, 0, ["...WWw....", "..wWWWw...", "..TTSTTt..", ".TSTTSTTt.", ".WWwWWwWw.", ".wWWwWWww."]))
BIRDHAT = dict(
    front=(9, 0, ["......uUUu....", "......UKUUy...", "uu...UUUUUyy..", ".uUUUUuUYY....", "..uUuuUYYY....", "...pPPPyPp....", "...LPLPPLPp...", "PPPPPPPPPPPPpp", ".pppppppppppp."]),
    back=(9, 0, [".......uUUu...", "......UUUUU...", "uu...UUUUUU...", ".uUUUUuUUU....", "..uUuuUUUu....", "...pPPPyPp....", "...LPLPPLPp...", "PPPPPPPPPPPPpp", ".pppppppppppp."]),
    east=(9, 0, ["......uUUu....", "......UUKUy...", "uu...UUUUUyy..", ".uUUUUuUYY....", "..uUuuUYYY....", "...pPPPyPp....", "...LPLPPLPp...", "PPPPPPPPPPPPpp", ".pppppppppppp."]))
BIGCAP = dict(
    front=(10, 0, ["...BBcBBb...", "..BcBBBcBb..", ".BBBBcBBBBb.", ".bBcBBBBcbb.", "..KKKKKKKK.."]),
    back=(10, 0, ["...BBcBBb...", "..BcBBBcBb..", ".BBBBcBBBBb.", ".bBcBBBBcbb.", "..bbbbbbbb.."]),
    east=(10, 0, ["...BBcBBb...", "..BcBBBcBb..", ".BBBBcBBBBb.", ".bBcBBBBcbbb", "..bbbbbbKKKK"]))
GOGGLES = dict(
    front=(12, 3, ["bOObbOOb", ".Oo..Oo."]), back=(12, 3, ["bbbbbbbb"]), east=(12, 3, ["bbbbbOO.", ".....Oo."]))

BEANS = [".L.lL..", "LlL.lL.", ".lLcl..", "L.lcLl.", ".L.cl.L", "...cL..", "..BBBB.", "..bBBb.", "...bb.."]
SPADE = ["..bbb..", "..B.b..", "...B...", "...B...", "...B...", "...b...", "...B...", "...B...", "...B...", "...b...", "..gGg..", ".GGGGg.", ".GGGgg.", ".GGGgg.", "..Ggg..", "...g..."]
SHOVEL = ["...B...", "...B...", "...b...", "...B...", "...B...", "...B...", "...b...", "...B...", "..gGg..", ".GGGGg.", ".GGGgg.", ".GGGgg.", ".GGGgg.", "..ggg.."]
SMOKER = ["......gG", ".....gGg", "..k.Gg..", ".GGgG...", "BGGgg...", "BGGgg...", "bGGgg...", ".ggg...."]
TURNIP = ["..L.l.L..", "..lLLl...", "...Ll....", "..PPPp...", ".PPPPPp..", ".PMPPpp..", ".WWWWww..", "..WWww...", "...Ww....", "....w...."]
STICK = [".bBb..", "bB.B..", "b..B..", "...B..", "...b..", "...B..", "...B..", "...b..", "...B..", "...B..", "...b..", "...k.."]
PLANS = [".....UU.", "....UWUu", "...UUUu.", "..UWUu..", ".TTUu...", "UWUu....", "WUu.....", ".u......"]
HAMMER = ["kGGGg", "kgGgg", "..B..", "..B..", "..b..", "..B..", "..b.."]
SAW = [".DDd....", "DD.dG...", "D..dGG..", "DDDdGGg.", ".kkGWGg.", "...GWGg.", "...GWGg.", "....GWg.", "....GGg.", ".....Gg.", ".....g.."]
JAR = [".RRRr.", ".WWWw.", "GNNCcg", "WNWNCg", "WNCNCg", "WNNCCg", "GCCccg", ".gggg."]
STEAMER = ["...w..w..", "..w..w...", ".WWWWWWw.", "WWCWWCWWw", "SsSsSsSss", "ssssssssb", "SsSsSsSss", ".bbbbbbb."]
BAG = ["..kKKk..", ".k....k.", "KKKKKKKK", "KkWTTWKK", "KkTTTTKK", "KkWTTWKK", "KKKKKKKK"]
LANTERN = ["..gg..", ".g..g.", ".ggGg.", "gYNNYg", "gYNNYg", "gYYYyg", ".gggg."]
PICK = [".gGGGGg..", "gGgBBgGg.", "Gg.Bb..gG", "g..Bb...g", "...Bb....", "...Bb....", "...Bb....", "...Bb....", "...Bb....", "...bb...."]
CLOCKP = ["..O..O..", ".OOOOOo.", "OWWkWWWo", "OWWkWWWo", "OWWkkkWo", "OWWWWWwo", "OoWWWwoo", ".oooooo.", ".o....o."]
KETTLE = ["w.......", ".w......", "...ggg..", "..g...g.", "w..kk.g.", "G.OOOOo.", "GOOYOOoo", ".GOOOOoo", ".OOOOooo", "..ooooo."]
BOOK = ["rrrrrrr", "RWWWWWr", "RRRRRRr", "RROORRr", "RROORRr", "RRRRRRr", "rrrrrrr"]
BOOKS = ["uuuuuuu.", "UWWWWWu.", "uuuuuuu.", ".rrrrrrr", ".RWWWWWr", ".rrrrrrr", "tttttttt", "TWWWWWWt", "tttttttt"]
MUSIC = ["WWWWWWWw", "WwKwwKWw", "WwKwwKWw", "WKKwKKWw", "WWWWWWWw", "WwwKwwWw", "WwKKwwWw", "wwwwwwww"]
TANKARD = [".WWWWW..", "WWWWWWw.", "BOOOOObb", "BOYOOoBb", "BOYOOoBb", "BOYOOobb", "bbbbbbb."]
KEG = [".bBBBBb.", "gGGGGGgg", "BBcBBBbb", "BcBBBBbb", "BBcBBBbb", "gGGGGGgg", "BBcBBBbb", ".bBBBBb."]


def people():
    shoes, boots, work = ("feet", "brown"), ("feet", "jackboots"), ("feet", "workboots")
    U = lambda s, *t: ("uniform", s, *t)
    f = lambda skin, *w, **k: person("human", "f", skin, *w, **k)
    m = lambda skin, *w, **k: person("human", "m", skin, *w, **k)
    beard = lambda s, col: ("human_face", s, col)
    out = {}
    # ---- those who dig
    p = f("#eab596", U("white", "#7fae62"), work, ("suit", "suspenders", "#d8b070"), hair=("hair_pigtails", "#b8501e"))
    out["wenna"] = hold(wear(p, **STRAW_HAT), BEANS, 3, 7)
    p = m("#d79a78", U("white", "#4a5a78"), ("feet", "galoshes"), ("suit", "labcoat", "#f0c02c"), beard("facial_fullbeard", "#c8b088"), hair=("hair_shorthair3", "#c8b088"))
    out["osk"] = hold(wear(p, **SOUWESTER), SPADE, 3, 7)
    p = f("#b87a50", U("white", "#efe6cc"), shoes, ("suit", "beekeeper"), ("hands", "browngloves"), hair=("hair_shaved", "#2a1a14"))
    p = hold(wear(p, **VEIL), SMOKER, 1, 5)
    for im, pts in zip(p, (((4, 6), (26, 9), (25, 16)), ((5, 10), (27, 6)), ((6, 7), (26, 11), (24, 3)), ((25, 7), (5, 11), (7, 3)))):
        for x, y in pts:
            im.putpixel((x, y), H("#ffcc33")), im.putpixel((x + 1, y), H("#2a1c10")), im.putpixel((x, y - 1), H("#e8f0f8", 190))
    out["pilar"] = p
    p = m("#d8946c", U("white", "#b8a078"), work, ("suit", "overalls"), hair=("hair_bowlcut2", "#6a4a2c"))
    out["dob"] = hold(wide(flecks(p, "#4a3020", ((11, 21), (14, 25), (18, 23), (20, 20), (13, 27), (17, 28), (18, 9), (12, 17), (19, 26)))), TURNIP, 4, 3, up=1)
    p = f("#e6bfa6", U("white", "#8a6a80"), shoes, ("neck", "scarf", "#58b0a0"), hair=("hair_bun", "#f0ece4"))
    p = skirt(p, "#6a5470", 17, 28, 2, apron="#b8a890")
    out["hettie"] = hold(stoop(short(p, (27, 20))), STICK, 2, 0, up=0, fwd=2)
    # ---- those who build
    p = m("#d9a27c", U("white", "#d8cdb0"), work, ("accessories", "vest_brown"), ("belt", "utility"), beard("facial_walrus", "#a8481e"), hair=("hair_shorthair3", "#a8481e"))
    out["jory"] = hold(hold(wear(p, **FLATCAP("G", "g")), PLANS, 3, 4), HAMMER, 2, 4, "l")
    p = f("#6e442e", U("white", "#e8a040"), work, ("suit", "overalls"), ("belt", "utility"), ("hands", "browngloves"))
    out["ama"] = hold(wear(p, **HEADWRAP), SAW, 1, 2)
    p = m("#f0c4a4", U("white", "#f0e8d0"), U("jeansclassic"), shoes, ("belt", "suspenders"), ("neck", "scarf", "#58b0a0"), hair=("hair_messy", "#d8a848"))
    p = short(wear(p, **BIGCAP))
    out["tolly"] = hold(p, HAMMER, 2, 3, up=-3)
    # ---- those who cook
    p = f("#efbfa4", U("white", "#58a098"), shoes, ("suit", "apronchef"), hair=("hair_largebun", "#d8c08c"))
    out["rosalind"] = hold(wide(wear(p, **KERCHIEF("R", "r"))), JAR, 3, 4, up=1)
    p = m("#e2b080", U("white", "#a83830"), ("feet", "black"), ("suit", "apronchef", "#7a8a9a"), beard("facial_fumanchu", "#1c1618"), hair=("hair_topknot", "#1c1618"))
    out["bao"] = hold(p, STEAMER, 5, 6, up=0)
    p = m("#d29470", U("white", "#6a9070"), work, ("suit", "apronchef", "#a87040"), beard("facial_dwarf", "#7a3c1c"), hair=("hair_baldfade", "#7a3c1c"))
    out["bartholomew"] = hold(hold(wear(wide(p), **FLATCAP("R", "r")), KEG, 3, 4, "l"), TANKARD, 5, 4)
    # ---- those who nurse
    p = f("#a87050", U("white", "#8cc0d0"), ("feet", "white"), hair=None)
    p = skirt(p, "#7fb4c8", 17, 29, 2, apron="#f4f0e6")
    out["imelda"] = hold(wear(p, **SISTER), BAG, 4, 0, up=-1)
    p = m("#ecdcd4", U("really_black_suit"), ("feet", "laceups"), ("suit", "gothcoat"), ("hands", "wgloves"), hair=("hair_longfringe", "#241e2c"))
    out["caspian"] = hold(wear(p, **TALLHAT), [r.replace("K", "W").replace("k", "w").replace("T", "R") for r in BAG], 4, 0, up=-1)
    # ---- those who stand watch
    p = f("#cf9a78", U("white", "#3a4a6a"), boots, ("suit", "labcoat", "#4c62a4"), ("back", "shotgun"), hair=("hair_braidtail", "#8a8680"))
    out["marguerite"] = hold(wear(dots(p, front=[(x, y, "#ffd76a") for x in (14, 17) for y in (14, 17, 20)]), **HARBOUR), LANTERN, 3, 0, up=0)
    p = m("#7c4c32", U("white", "#c83c34"), U("tanpants"), boots, ("accessories", "vest_brown"), ("belt", "bandolier"), GUN("shotgun"), hair=("hair_shaved", "#181012"))
    out["emeka"] = wear(p, **BOBBLE)
    p = f("#dcae92", U("camogreen"), boots, ("suit", "labcoat", "#8a9068"), ("eyes", "eyepatch"), ("hands", "blackgloves"), GUN("shotgun_double"), hair=("hair_buzzcut", "#d8d4cc"))
    out["ilse"] = hold(p, LANTERN, 3, 0, "l", up=-1)
    # ---- those who go down
    p = m("#d8a88a", U("white", "#6a625c"), work, ("belt", "suspenders"), ("neck", "scarf", "#c84838"), beard("facial_selleck", "#1c1614"), hair=("hair_shorthair3", "#1c1614"))
    p = flecks(p, "#2a2422", ((13, 8), (18, 7), (17, 9), (12, 16), (18, 18), (14, 20), (19, 22), (11, 19), (15, 26)))
    out["gethin"] = hold(wear(p, **PITHAT("G", "g")), PICK, 3, 6)
    p = f("#f2c8ac", U("white", "#c87838"), work, ("suit", "leatherjacket", "#c0a890"), ("hands", "browngloves"), hair=("hair_braidtail", "#f0d070"))
    out["sunniva"] = hold(wear(p, **PITHAT("R", "r")), SHOVEL, 3, 5)
    # ---- those who tinker
    p = m("#6a4028", U("white", "#e8dcc0"), ("feet", "laceups"), ("accessories", "vest_brown"), ("neck", "bluetie"), hair=("hair_bigafro", "#e4e0d8"))
    out["percival"] = hold(dots(p, front=((16, 7, "#ffd76a"), (17, 7, "#ffd76a"), (17, 8, "#ffd76a"), (18, 9, "#d9a640"), (18, 10, "#d9a640")), east=((17, 7, "#ffd76a"), (18, 7, "#ffd76a"), (17, 9, "#d9a640")), west=((14, 7, "#ffd76a"), (13, 7, "#ffd76a"), (14, 9, "#d9a640"))), CLOCKP, 5, 7, up=1)
    p = f("#f0d4c4", U("white", "#5a4a78"), boots, ("suit", "apronchef", "#8a5c38"), ("hands", "ygloves"), hair=("hair_bobcut", "#c83c78"))
    out["nadezhda"] = hold(wear(p, **GOGGLES), KETTLE, 5, 3, up=0)
    # ---- those who teach
    p = m("#c08a5c", U("tan_suit"), ("feet", "laceups"), ("eyes", "circle_glasses"), ("neck", "redtie"), hair=("hair_swept", "#a8a29a"))
    out["aurelio"] = hold(p, BOOKS, 4, 7, up=1)
    p = f("#f0c8b0", U("white", "#a878b0"), ("feet", "laceups"), ("neck", "scarf", "#e8d8a0"), hair=("hair_updo", "#5a2c1c"))
    out["thisbe"] = hold(wear(short(skirt(p, "#8a4a94", 18, 28, 2, hem="#e8d8a0"), (26, 23, 15)), **BIRDHAT), BOOK, 4, 4, up=1)
    # ---- those who play
    p = m("#e8b490", U("white", "#e8dcc0"), boots, ("accessories", "vest_black", "#70e090"), ("neck", "scarf", "#d86a3a"), hair=("hair_shorthair2", "#c05a24"))
    out["corin"] = fiddle(p)
    p = f("#8a5638", U("white", "#d83c68"), ("feet", "laceups"), hair=("hair_beehive", "#241418"))
    p = skirt(p, "#d8305c", 17, 29, 4, hem="#ffd27a")
    boa = ["W.WwW..WwW.w", "WwWWWWWWWwWw", ".WwWWwWWWww.", "..w......Ww.", ".........Ww.", "........Ww..", ".........w.."]
    p = wear(p, (10, 11, boa), (10, 11, boa[:3]), (11, 11, ["WwWWwWWw", "WWwWWwWw", ".wWw....", ".Ww.....", "..W....."]))
    out["ottilie"] = hold(p, MUSIC, 4, 4, up=1)
    return out


def fiddle(four):
    """Under the chin, the bow across it"""
    out = [im.copy() for im in four]
    stamp(out[0], 13, 10, ["............kk", "...........kKk", "..kkk.....kbk.", ".kYDDk...kbk..", ".kDDDDkkkbk...", "kDDkDDDDbk....", "kDDDkDwDk.....", "kdDDDwkDk.....", ".kdDDDDDk.....", "..kdDDdk......", "...kkkk......."])
    stamp(out[0], 9, 10, ["....W......", ".....W.....", "......W....", ".......W...", "........W..", ".........W.", "..........W"])
    stamp(out[1], 3, 10, ["kk....", "kKk...", ".kbk..", "..kbk.", "...kb."])
    side = ["...........kKk", "..kkk....kkbk.", ".kYDDkkkkbbk..", "kDDDDDDbbkk...", "kDDkDDDDk.....", "kdDDkDDdk.....", ".kddDddk......", "..kkkkk......."]
    for d in (2, 3):
        stamp(out[d], 15, 10, side, flip=d == 3)
        stamp(out[d], 17, 5, [".......W", "......W.", "......W.", ".....W..", "....W...", "....W...", "...W....", "..W.....", "..W.....", ".W......", ".W......"], flip=d == 3)
    return out


# ================= what a town is made of =================
def grain(c, x0, y0, x1, y1, col, step=4, across=True, seed=1):
    """Boards: each a little off its neighbour, lit along its top or its left, with a knot here and there"""
    rnd = random.Random(seed)
    n = 0
    a0, a1 = (y0, y1) if across else (x0, x1)
    for a in range(a0, a1 + 1, step):
        tone = mix(darken(col, 0.12), lighten(col, 0.08), rnd.random())
        for k in range(step):
            if a + k > a1:
                break
            v = lighten(tone, 0.22) if k == 0 else darken(tone, 0.34) if k == step - 1 else tone
            b0, b1 = (x0, x1) if across else (y0, y1)
            for b in range(b0, b1 + 1):
                cc = darken(v, 0.12) if 0 < k < step - 1 and (b * 7 + n * 5 + k * 3) % 11 < 3 else v
                c.p(*((b, a + k) if across else (a + k, b)), cc)
        if step > 2:
            b = rnd.randint(x0 + 2, x1 - 2) if across else rnd.randint(y0 + 2, y1 - 2)
            c.p(*((b, a + 1) if across else (a + 1, b)), darken(tone, 0.45))
        n += 1


def post(c, x0, x1, y0, y1, col=OAK):
    """A squared post: lit down the left, dark down the right"""
    for x in range(x0, x1 + 1):
        k = (x - x0) / max(1, x1 - x0)
        for y in range(y0, y1 + 1):
            v = lighten(col, 0.25) if k == 0 else darken(col, 0.35) if k == 1 else col
            c.p(x, y, darken(v, 0.15) if (y * 5 + x * 3) % 13 < 2 else v)


def beam(c, x0, x1, y0, y1, col=OAK):
    for y in range(y0, y1 + 1):
        k = (y - y0) / max(1, y1 - y0)
        for x in range(x0, x1 + 1):
            v = lighten(col, 0.28) if k == 0 else darken(col, 0.38) if k == 1 else col
            c.p(x, y, darken(v, 0.15) if (x * 5 + y * 3) % 13 < 2 else v)


def floor_shadow(c, cx, cy, rx, ry):
    """What it throws on the ground: under what is drawn"""
    for y in range(c.h):
        for x in range(c.w):
            if not c.solid(x, y) and ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1:
                c.p(x, y, (0, 0, 0, 80))


def letters(c, x, y, rows, pal):
    for j, row in enumerate(rows):
        for i, ch in enumerate(row):
            if ch in pal:
                c.p(x + i, y + j, pal[ch])


def daub(c, x, y, rows, col):
    """Paint through a stencil, on wood: the grain shows, and it has worn"""
    for j, row in enumerate(rows):
        for i, ch in enumerate(row):
            if ch != ".":
                worn = 0.72 if (i * 5 + j * 3) % 9 == 0 else 1
                c.blend(x + i, y + j, H("#241a18") if ch == "x" else H("#d8382c") if ch == "r" else col, 1 if ch == "r" else worn)


STENCILS = {
    "house": [".......##..##...", "......####.##...", ".....########...", "....#########...", "...###########..", "..#############.", "...###########..", "...#xx##xxx##...", "...#xx##x#x##...", "...####.xxx##...".replace(".x", "#x"), "...#xx#######...", "...#xx#######..."],
    "hall": [".......##.......", ".......#x##.....", ".......##.......", "......####......", "......#xx#......", "..############..", ".##############.", "################", ".#x##x#xx#x##x#.", ".#x##x#xx#x##x#.", ".#x##x#xx#x##x#.", ".######xx######."],
    "works": [".....##.##......", "..##.#####.##...", "..###########...", "...####x####....", ".####xxxxx####..", ".###xx###xx###..", "..##x##x##x##...", ".###xx###xx###..", ".####xxxxx####..", "...####x####....", "..###########...", "..##.#####.##..."],
    "physic": [".......##.......", "......####......", "....########....", "..############..", "################", ".#####rrr######.".replace("#rrr#", "#rr##"), ".#####rr#######.", ".###rrrrrr#####.", ".###rrrrrr#xxx#.", ".#####rr###xxx#.", ".#####rr###xxx#.", ".##########xxx#."],
}


def kit(kind):
    """A building, folded, in a box with straps round it"""
    c = C()
    paint, strap = {"house": (CREAM, TEAL), "hall": (H("#ffd873"), H("#a83c34")), "works": (H("#e4ebf0"), IRON), "physic": (H("#ffffff"), H("#3f78b8"))}[kind]
    wood = {"house": PINE, "hall": H("#a8683c"), "works": H("#8c7050"), "physic": H("#c49a68")}[kind]
    # The lid, seen from a little above, and the front
    grain(c, 2, 4, 29, 10, lighten(wood, 0.18), 3, True, 3)
    grain(c, 2, 11, 29, 29, darken(wood, 0.1), 5, True, 5)
    c.line(2, 11, 29, 11, darken(wood, 0.55))
    # Battens at the corners, nailed
    for x in (2, 27):
        post(c, x, x + 2, 11, 29, lighten(wood, 0.1))
        for y in (13, 20, 27):
            c.p(x + 1, y, darken(STEEL, 0.5)), c.p(x + 1, y - 1, lighten(STEEL, 0.4))
    beam(c, 2, 29, 27, 29, wood)
    # The stencil, on boards scrubbed dark so that it shows
    for y in range(13, 27):
        for x in range(7, 25):
            c.blend(x, y, H("#2c2220"), 0.5)
    daub(c, 8, 14, STENCILS[kind], paint)
    # Two straps over the lid, buckled at the edge of it
    for x in (5, 24):
        for y in range(3, 30):
            c.p(x, y, lighten(strap, 0.3 if y < 11 else 0.12)), c.p(x + 1, y, strap if y < 11 else darken(strap, 0.2)), c.p(x + 2, y, darken(strap, 0.4))
        c.rect(x - 1, 9, x + 3, 13, BRASS), c.rect(x, 10, x + 2, 12, darken(strap, 0.45)), c.line(x + 1, 9, x + 1, 12, lighten(BRASS, 0.5)), c.line(x - 1, 9, x + 3, 9, lighten(BRASS, 0.4))
    # A rope handle on the lid
    c.stroke([(12, 6), (12, 3), (19, 3), (19, 6)], 0.5, H("#d8c090")), c.p(13, 3, H("#9a8050")), c.p(16, 3, H("#9a8050")), c.p(19, 5, H("#9a8050"))
    c.outline(INK)
    floor_shadow(c, 16, 29, 15.5, 2.5)
    return c


def quilt():
    """The bell, as it travels: wrapped in everybody's old shirts"""
    c = C()
    cols = [H(x) for x in ("#3fa89c", "#e0b04c", "#c85a48", "#ece2c8", "#5a7ab8", "#8fae5c")]
    shape = (3, 5, 6, 6.8, 7.2, 7.5, 7.7, 7.8, 7.9, 8, 8.1, 8.2, 8.4, 8.7, 9.1, 9.7, 10.4, 11.3, 12.2, 12.9, 13.2, 13.2, 12.6)
    for i, half in enumerate(shape):
        y = 7 + i
        for x in range(32):
            n = (x - 15.5) / half
            if abs(n) > 1:
                continue
            # Patches bend round what is under them, and the hem of it hangs in folds
            u = (math.asin(n) / math.pi + 0.5) * 5
            v = (i + n * n * 2.5) / 5.6
            a, b = int(u), int(v)
            col = cols[(a * 2 + b * 3) % 6]
            fu, fv = u - a, v - b
            if (a + b) % 3 == 1 and (x + i) % 3 == 0 and 0.2 < fv < 0.85:
                col = darken(col, 0.28)
            elif (a + b) % 3 == 2 and x % 4 == 0 and i % 3 == 0:
                col = lighten(col, 0.55)
            col = shade(col, 0.55 - abs(n + 0.42) * 0.95 - (0.25 if i > 15 and math.sin(u * 5) < -0.3 else 0))
            if fv < 0.18:
                col = mix(col, WHITE, 0.7) if x % 2 else darken(col, 0.35)
            c.p(x, y, col)
    # The loop it hangs by shows at the top, where nobody had a patch the right shape
    c.ellipse(15.5, 3, 2.6, 2.4, BRASS), c.rect(15, 3, 16, 3, INK), c.p(14, 1, lighten(BRASS, 0.6)), c.p(13, 2, lighten(BRASS, 0.5)), c.p(18, 4, darken(BRASS, 0.4)), c.rect(13, 5, 18, 6, darken(BRASS, 0.15)), c.line(13, 5, 16, 5, lighten(BRASS, 0.35))
    # String: tied at the neck in a bow with one long end, and twice round
    string, dark = H("#7a3a20"), H("#4e2414")
    for y0, half in ((15, 8.2), (22, 10.2)):
        for x in range(32):
            n = (x - 15.5) / half
            if abs(n) <= 1:
                y = y0 + round((1 - n * n) * 2)
                c.p(x, y, string if x % 3 else dark), c.blend(x, y + 1, INK, 0.55)
    for y in range(9, 28):
        c.p(18 + (y > 17) + (y > 24), y, string if y % 3 else dark), c.blend(19 + (y > 17) + (y > 24), y, INK, 0.5)
    letters(c, 11, 6, ["ww......ww", "w.ww..ww.w", ".wwwddwww.", "...wddw..."], {"w": string, "d": dark})
    c.outline(INK)
    floor_shadow(c, 16, 29, 14.5, 2.6)
    return c


FIRE = [H(x) for x in ("#fff6c0", "#ffd84a", "#ff9a2c", "#e2541c", "#9a2a14")]


def flames(c, x0, x1, base, high, t, seed=0):
    for x in range(x0, x1 + 1):
        n = (x - x0) / max(1, x1 - x0)
        h = high * (0.5 + 0.5 * math.sin(n * math.pi)) * (0.72 + 0.28 * math.sin(x * 2.1 + t * 2 * math.pi / 6 * (1 + (x + seed) % 2) + seed))
        for k in range(int(h) + 1):
            f = k / max(1, h)
            c.p(x, base - k, FIRE[min(4, int(f * 5))])


def hearth(lit, t=0):
    """The town's fire: a round iron stove with its front open, a hotplate and a pot, for anybody who is cold"""
    c = C()
    iron = H("#4c5058")
    # Stone it stands on
    for i, (x, w) in enumerate(((3, 6), (9, 7), (16, 6), (22, 7))):
        col = (H("#8a8478"), H("#9c9484"), H("#7c776e"), H("#948c7e"))[i]
        c.rect(x, 26, x + w - 1, 29, col), c.line(x, 26, x + w - 2, 26, lighten(col, 0.3)), c.line(x + w - 1, 26, x + w - 1, 29, darken(col, 0.45)), c.line(x, 29, x + w - 1, 29, darken(col, 0.4))
    # The drum, with bands and rivets
    vcyl(c, 10, 25, 15.5, 10, iron)
    for y in (12, 24):
        for x in range(6, 26):
            c.p(x, y, shade(iron, 0.95 - abs((x - 15.5) / 10 + 0.35) * 1.3))
        for x in range(7, 26, 4):
            c.p(x, y, lighten(STEEL, 0.4))
    # The top: a hotplate, a chimney at the back and a pot on it
    c.ellipse(15.5, 9.5, 11, 3, darken(iron, 0.1)), c.ellipse(15.5, 9, 10, 2.3, lighten(iron, 0.16))
    c.line(7, 8, 12, 7, lighten(iron, 0.5))
    vcyl(c, 0, 8, 21.5, 2, iron), c.line(19, 3, 24, 3, lighten(iron, 0.4)), c.line(19, 4, 24, 4, darken(iron, 0.5))
    c.rect(8, 4, 15, 8, H("#b0623a")), c.line(9, 9, 14, 9, H("#7a3c22")), c.line(8, 4, 8, 8, H("#e8a878")), c.line(9, 5, 9, 8, H("#cc7c50")), c.rect(14, 5, 15, 8, H("#7e4024")), c.line(8, 4, 15, 4, H("#e8a878")), c.rect(9, 3, 14, 3, H("#8a4a2c")), c.rect(11, 2, 12, 2, BRASS), c.rect(6, 5, 7, 5, H("#8a4a2c")), c.rect(16, 5, 17, 5, H("#6a3420"))
    # Its mouth, arched and barred
    c.ellipse(15.5, 18, 6, 4.6, BRASS), c.rect(10, 18, 21, 23, BRASS), c.line(9, 17, 13, 13, lighten(BRASS, 0.5)), c.line(21, 19, 21, 23, darken(BRASS, 0.45))
    c.ellipse(15.5, 18.4, 4.8, 3.8, H("#2a100a") if lit else H("#14100f")), c.rect(11, 18, 20, 22, H("#2a100a") if lit else H("#14100f"))
    for x, y, w in ((11, 21, 9), (12, 20, 6)):
        c.rect(x, y, x + w, y + 1, OAK_D if not lit else H("#6a2412")), c.line(x, y, x + w, y, OAK if not lit else H("#ff7a2a"))
    if lit:
        flames(c, 11, 20, 21, 6, t), c.rect(11, 22, 20, 22, H("#ffb03a"))
        for x in range(11, 21, 3):
            c.p(x + (t % 2), 22, H("#fff0a0"))
    else:
        for x in range(11, 21):
            c.p(x, 22, H("#6e6a68") if x % 3 else H("#a09a94"))
    for x in (12, 15, 19):
        c.line(x, 15 if x == 15 else 16, x, 22, INK if lit else darken(iron, 0.2))
    c.outline(INK)
    if lit:
        glow(c, 15.5, 20, 14, H("#ff9a3a"), 0.32 + 0.07 * math.sin(t * math.pi / 3 * 2))
        for k, x in enumerate((8, 14)):
            for y in range(3):
                if (y + t // 2 + k) % 3:
                    c.p(x + (y + t // 2) % 2, y, H("#f4f4f0", 90 + 50 * y))
    floor_shadow(c, 15.5, 28.5, 15.5, 3)
    return c


def safe(full):
    """The larder: a food safe, its mesh doors folded back flat so that anybody can see how things stand"""
    c = C()
    wood = H("#a06c40")
    c.rect(7, 4, 24, 28, H("#33231a"))
    for y in (10, 16, 22):
        beam(c, 7, 24, y, y + 1, PINE)
        c.line(7, y + 2, 24, y + 2, H("#1f1410"))
    # Doors, open, their mesh letting the light through
    for x0 in (1, 25):
        post(c, x0, x0 + 5, 4, 28, wood)
        for y in range(6, 27):
            for x in range(x0 + 1, x0 + 5):
                c.p(x, y, H("#8c9890") if (x + y) % 2 else H("#46504c"))
        for y in (12, 20):
            c.line(x0, y, x0 + 5, y, wood), c.line(x0, y + 1, x0 + 5, y + 1, darken(wood, 0.4))
    post(c, 7, 7, 4, 28, wood), post(c, 24, 24, 4, 28, darken(wood, 0.3))
    # A cornice cut in scallops, with the clock painted on it
    beam(c, 3, 28, 1, 3, lighten(wood, 0.1)), c.rect(5, 4, 26, 4, TEAL_D)
    for x in range(5, 27, 3):
        c.p(x, 5, TEAL_D), c.p(x + 1, 5, TEAL_D)
    for x in (9, 15, 16, 22):
        c.p(x, 2, lighten(BRASS, 0.3))
    beam(c, 6, 25, 27, 28, wood), c.rect(7, 29, 9, 30, OAK_D), c.rect(22, 29, 24, 30, OAK_D)
    if full:
        # Jars; loaves and a cheese; a ham and eggs; turnips and a sack
        for x, col in ((8, "#d8483c"), (11, "#e8a83a"), (14, "#7fae4a"), (17, "#a85aa0"), (20, "#e8c84a")):
            c.rect(x, 7, x + 2, 9, H(col)), c.p(x, 7, lighten(H(col), 0.6)), c.line(x + 2, 7, x + 2, 9, darken(H(col), 0.35)), c.line(x, 6, x + 2, 6, CREAM)
        for x in (8, 12):
            c.rect(x, 13, x + 3, 15, H("#c47c34")), c.line(x + 1, 12, x + 2, 12, H("#e0a050")), c.line(x, 13, x + 1, 13, H("#f4c47a")), c.p(x + 1, 14, H("#8a4c1c")), c.p(x + 2, 13, H("#8a4c1c")), c.line(x, 15, x + 3, 15, H("#8a4c1c")), c.line(x + 3, 13, x + 3, 15, H("#6e3a16"))
        c.ellipse(20.5, 14, 2.4, 1.9, H("#f0c840")), c.poly([(20, 14), (24, 13), (24, 16)], H("#fff0a8")), c.p(19, 13, H("#fff6c8")), c.p(19, 15, H("#b88a1c"))
        c.ellipse(11, 20, 3, 1.8, H("#c85a4c")), c.p(10, 19, H("#f0a090")), c.line(13, 20, 15, 19, CREAM), c.p(15, 20, CREAM), c.p(9, 21, H("#8a2e28"))
        for x, y in ((18, 21), (20, 21), (22, 21), (19, 20), (21, 20)):
            c.p(x, y, H("#f4e4cc")), c.p(x + 1, y, H("#c8a884"))
        for x in (9, 12):
            c.ellipse(x, 25.6, 1.3, 1.2, H("#f0ead8")), c.p(x - 1, 25, H("#b868b8")), c.p(x, 24, H("#b868b8")), c.p(x, 23, LEAF_L), c.p(x + 1, 25, H("#8a4490"))
        c.ellipse(19.5, 25, 3.4, 2, H("#d8c49a")), c.line(18, 23, 21, 23, H("#a88c58")), c.p(17, 24, H("#f4e8c8")), c.p(22, 26, H("#a08858")), c.p(19, 25, TEAL), c.p(20, 25, TEAL)
    else:
        c.p(11, 21, H("#d8b878")), c.p(13, 21, H("#a8803a")), c.p(18, 9, H("#8a8a8a"))
        c.line(22, 5, 24, 7, H("#a8a8a8", 255)), c.p(23, 5, H("#a8a8a8")), c.p(24, 6, H("#a8a8a8"))
        c.rect(15, 25, 18, 26, H("#8a9aa0")), c.line(15, 25, 17, 25, H("#d0dce0"))
    c.outline(INK)
    return c


def physic(full):
    """The medicine chest: teal paint, brass corners, three shelves behind two doors, on legs with a towel over the rail"""
    c = C()
    paint = H("#dfe6de")
    c.rect(7, 25, 8, 30, OAK), c.rect(23, 25, 24, 30, darken(OAK, 0.2)), c.line(9, 28, 22, 28, OAK_D)
    c.rect(6, 5, 25, 24, H("#24403e"))
    for y in (11, 17):
        beam(c, 6, 25, y, y + 1, paint)
    for x0 in (1, 26):
        for x in range(x0, x0 + 5):
            for y in range(5, 25):
                c.p(x, y, lighten(paint, 0.35) if x == x0 or y == 5 else darken(paint, 0.35) if x == x0 + 4 or y == 24 else paint)
        for k in range(-1, 2):
            c.p(x0 + 2 + k, 14, RED), c.p(x0 + 2, 14 + k, RED)
        c.p(x0 + (4 if x0 == 1 else 0), 18, BRASS), c.p(x0 + 2, 8, TEAL), c.p(x0 + 2, 21, TEAL)
    beam(c, 3, 28, 2, 4, TEAL), c.line(4, 1, 27, 1, lighten(TEAL, 0.35))
    beam(c, 5, 26, 23, 25, TEAL), c.rect(15, 24, 16, 24, BRASS)
    for x in (3, 28):
        c.rect(x, 2, x, 4, BRASS)
    if full:
        for x, h, col in ((7, 4, "#8a5a2a"), (10, 3, "#4f8fd8"), (13, 5, "#a86a30"), (16, 3, "#58b878"), (19, 4, "#c85a8a"), (22, 3, "#e0b040")):
            c.rect(x, 11 - h, x + 1, 10, H(col)), c.p(x, 11 - h, lighten(H(col), 0.6)), c.p(x + 1, 10, darken(H(col), 0.4)), c.p(x, 10 - h, CREAM), c.p(x, 9, WHITE)
        for x in (8, 12):
            c.ellipse(x, 15, 1.4, 1.4, WHITE), c.p(x, 15, H("#98a8a8")), c.p(x + 1, 16, H("#b8c4c0"))
        c.rect(15, 14, 19, 16, H("#f4f4ee")), c.line(15, 16, 19, 16, H("#a8b4b0")), c.p(17, 14, RED), c.p(17, 15, RED), c.p(16, 15, RED), c.p(18, 15, RED)
        c.line(22, 13, 22, 16, STEEL), c.line(24, 14, 24, 16, STEEL), c.p(22, 13, WHITE)
        c.poly([(8, 20), (13, 20), (12, 22), (9, 22)], H("#b8bcc4")), c.line(12, 19, 14, 18, OAK), c.p(8, 20, WHITE)
        for x in (16, 19, 22):
            c.rect(x, 20, x + 1, 22, H("#6a9a4a")), c.p(x, 19, LEAF_L), c.p(x + 1, 21, darken(LEAF, 0.3))
    else:
        c.p(10, 10, H("#8fa8a4")), c.rect(19, 15, 20, 16, H("#8a5a2a")), c.p(19, 15, H("#d0a070")), c.p(19, 14, CREAM), c.line(9, 22, 12, 22, H("#6a8884"))
    c.outline(INK)
    return c


# ---- a plot, and what comes up in it
def plot(stage, dry=False):
    r = random.Random(77)
    c = C()
    soil = H("#8a7050") if dry else SOIL
    # An earth bed with a ragged edge, four furrows across it
    edge = [r.randint(0, 1) for _ in range(64)]
    for y in range(1, 31):
        for x in range(1, 31):
            if x < 1 + edge[y] or x > 30 - edge[y + 30] or y < 1 + edge[x] or y > 30 - edge[x + 30] or (min(x, 31 - x) + min(y, 31 - y) < 5):
                continue
            k = (y - 2) % 7
            v = (0.26, 0.15, 0.02, -0.12, -0.34, -0.42, -0.1)[k] + (r.random() - 0.5) * 0.14
            c.p(x, y, lighten(soil, v) if v > 0 else darken(soil, -v))
            if r.random() < 0.02:
                c.p(x, y, H("#a89880"))
    if dry:
        for pts in ([(3, 8), (8, 10), (12, 8), (17, 11)], [(20, 3), (19, 9), (24, 13), (29, 12)], [(6, 25), (12, 22), (18, 25), (27, 22)], [(17, 11), (15, 17), (18, 25)]):
            for (ax, ay), (bx, by) in zip(pts, pts[1:]):
                c.line(ax, ay, bx, by, darken(soil, 0.6))
    rim = darken(soil, 0.65)
    c.outline(rim)
    for row in range(4):
        y = 7 + row * 7
        for i in range(5 if stage > 1 or dry else 6):
            x = int(4 + i * 5.6 if stage > 1 or dry else 3 + i * 4.8) + (row % 2)
            kind = row % 2
            if dry:
                col = H(("#a8863c", "#8a6a34", "#b89a50")[(i + row) % 3])
                s = 1 if (i * 3 + row) % 4 < 2 else -1
                if (i + row * 2) % 5 == 3:
                    # This one has given up altogether
                    c.line(x - 2, y, x + 2, y - 1, col), c.p(x - 1, y - 1, darken(col, 0.35)), c.p(x + 2, y, darken(col, 0.45))
                    continue
                c.blend(x + 1, y + 1, INK, 0.4), c.p(x, y, darken(col, 0.4)), c.p(x, y - 1, col), c.p(x, y - 2, col), c.p(x + s, y - 3, lighten(col, 0.2)), c.p(x + 2 * s, y - 3, lighten(col, 0.3)), c.p(x + 3 * s, y - 2, col), c.p(x + 3 * s, y - 1, darken(col, 0.35))
                c.p(x - s, y - 1, darken(col, 0.15)), c.p(x - 2 * s, y, darken(col, 0.4))
            elif stage == 1:
                c.p(x, y, darken(soil, 0.5)), c.p(x, y - 1, LEAF), c.p(x - 1, y - 2, LEAF_L), c.p(x + 1, y - 2, LEAF if (i + row) % 2 else LEAF_L)
            elif stage == 2:
                c.blend(x + 1, y + 1, INK, 0.5), c.blend(x, y + 1, INK, 0.5)
                if kind:
                    for dx, dy, col in ((0, 0, LEAF_D), (0, -1, LEAF), (0, -2, LEAF), (-1, -2, LEAF_L), (-2, -3, LEAF_L), (1, -1, LEAF), (2, -2, LEAF_L), (0, -3, LEAF_L), (0, -4, LEAF_L), (1, -4, LEAF)):
                        c.p(x + dx, y + dy, col)
                else:
                    c.ellipse(x, y - 1, 2, 1.4, LEAF_D), c.p(x - 1, y - 2, LEAF_L), c.p(x, y - 2, LEAF), c.p(x + 1, y - 1, LEAF), c.p(x - 2, y - 1, LEAF_L), c.p(x, y - 1, LEAF_L)
            elif stage == 3:
                c.blend(x + 2, y + 1, INK, 0.5), c.blend(x, y + 1, INK, 0.5), c.blend(x + 1, y + 1, INK, 0.5)
                if kind:
                    # Corn the colour of brass, heads down with the weight
                    for k, dx in enumerate((-2, 0, 2)):
                        top = y - 6 - (k == 1)
                        c.line(x + dx, y, x + dx, top, H("#b88a30")), c.p(x + dx, y - 1, LEAF)
                        c.rect(x + dx, top, x + dx, top + 2, H("#ffe07a")), c.p(x + dx + 1, top + 1, H("#d8a030")), c.p(x + dx + 1, top + 2, H("#a06c1c")), c.p(x + dx - 1, top + 1, H("#f0c04a"))
                else:
                    c.ellipse(x, y - 1, 2.2, 2.2, H("#24481f")), c.ellipse(x, y - 2, 1.7, 1.4, H("#6aa84a")), c.p(x - 1, y - 3, H("#c0e890")), c.p(x, y - 2, H("#a4d870")), c.p(x + 1, y - 1, LEAF_D), c.p(x - 2, y - 1, H("#8cc45c"))
                    if i % 2:
                        c.p(x, y - 1, H("#e8483c")), c.p(x + 2, y - 2, H("#e8483c")), c.p(x, y - 2, H("#ffa08c"))
    return c


def bench():
    c = C()
    # Iron ends, curled; slats of oak; one patched with new pine, and a cushion somebody left
    for i, y in enumerate((9, 13)):
        beam(c, 2, 29, y, y + 2, OAK)
    beam(c, 13, 20, 13, 15, PINE), c.p(13, 14, lighten(STEEL, 0.4)), c.p(20, 14, lighten(STEEL, 0.4))
    for y, col in ((18, lighten(OAK, 0.14)), (20, lighten(OAK, 0.05))):
        beam(c, 1, 30, y, y + 1, col)
    beam(c, 1, 30, 22, 23, darken(OAK, 0.15))
    for x in (3, 27):
        c.rect(x, 7, x + 1, 28, IRON), c.line(x, 7, x, 28, lighten(IRON, 0.35))
        s = -1 if x == 3 else 1
        c.stroke([(x, 16), (x + s, 16)], 0.4, IRON), c.p(x, 6, IRON)
        c.line(x - 1, 28, x + 2, 28, darken(IRON, 0.1)), c.line(x - 1, 27, x, 27, IRON)
    c.line(5, 26, 26, 26, darken(IRON, 0.3))
    # The clock, cut out of the middle of the back in brass
    c.ellipse(15.5, 8.5, 2.6, 2.4, TEAL_D), c.p(15, 8, CREAM), c.p(16, 7, CREAM), c.p(14, 7, CREAM), c.p(17, 9, CREAM), c.p(15, 10, BRASS), c.p(14, 9, CREAM)
    c.rect(20, 15, 25, 19, H("#c85a48")), c.line(20, 15, 24, 15, H("#f0a088")), c.line(20, 15, 20, 18, H("#e07a66")), c.line(25, 16, 25, 19, H("#8a3428")), c.line(21, 19, 25, 19, H("#8a3428")), c.p(22, 17, CREAM), c.p(23, 16, CREAM), c.p(23, 18, CREAM), c.p(24, 17, CREAM)
    c.outline(INK)
    floor_shadow(c, 16, 28, 15.5, 2.4)
    return c


def flowers():
    r = random.Random(8)
    c = C()
    c.ellipse(15.5, 17.5, 12, 9.6, darken(SOIL, 0.15))
    for _ in range(80):
        x, y = r.uniform(4, 27), r.uniform(8, 27)
        if ((x - 15.5) / 11.5) ** 2 + ((y - 17.5) / 9) ** 2 < 1:
            c.p(x, y, r.choice((darken(SOIL, 0.4), LEAF_D, H("#3c6e30"), LEAF_D, lighten(SOIL, 0.1))))

    def stone(k):
        a = math.radians(k * 30 + 15)
        x, y = 15.5 + 12 * math.cos(a), 17.5 + 9.8 * math.sin(a)
        col = H(("#a8a294", "#8e8a84", "#bcb29e", "#939a9c", "#a4988a")[k % 5])
        c.ellipse(x, y, 3.2, 2.5, H("#33281f")), c.ellipse(x, y, 2.5, 1.8, darken(col, 0.4)), c.ellipse(x - 0.4, y - 0.5, 2.1, 1.3, col), c.ellipse(x - 1, y - 1, 0.7, 0.3, lighten(col, 0.5))
    for k in (6, 7, 8, 9, 10, 11):
        stone(k)
    kinds = {"y": ("#f8d44c", "#b8641c"), "r": ("#ec5c54", "#ffe08a"), "w": ("#f8f4e8", "#e8b83a"), "b": ("#7e92f0", "#fff0a0"), "p": ("#e88ad0", "#fff0b0")}
    for x, y, k in ((10, 12, "w"), (16, 11, "r"), (22, 13, "y"), (8, 18, "b"), (15, 18, "y"), (22, 20, "p"), (12, 23, "r"), (18, 24, "w")):
        petal, eye = (H(q) for q in kinds[k])
        for dy in range(2, 5):
            c.p(x, y + dy, H("#6aa84a"))
        c.p(x - 1, y + 3, LEAF_L), c.p(x + 1, y + 4, LEAF_L), c.p(x + 2, y + 3, LEAF)
        letters(c, x - 2, y - 2, [".a.a.", "aabbb", ".bed.", "bbddd", ".b.d."], {"a": lighten(petal, 0.4), "b": petal, "d": darken(petal, 0.28), "e": eye})
    for k in (5, 0, 4, 1, 3, 2):
        stone(k)
    c.outline(INK)
    return c


def line_(t):
    """A washing line, and what the wind makes of it"""
    c = C()
    for x in (1, 28):
        post(c, x, x + 2, 4, 29, OAK)
    beam(c, 0, 5, 4, 5, OAK), beam(c, 26, 31, 4, 5, OAK)
    rope = lambda x: 6 + round(2.2 * (1 - ((x - 15.5) / 12) ** 2))
    for x in range(4, 28):
        c.p(x, rope(x), H("#efe6cc"))
    sway = lambda x, k: math.sin(t * math.pi / 3 - k * 0.32 + x * 0.35) * (k / 14) * 2.2

    def cloth(x0, x1, h, fn):
        # The bottom rows go further than the top ones; folds are lit as they turn
        for k in range(h, 0, -1):
            for x in range(x0, x1 + 1):
                col = fn(x - x0, k)
                if col:
                    v = math.sin((x - x0) * 1.25 + k * 0.22 - t * math.pi / 3)
                    c.p(x + sway(x0, k), rope(x) + k, lighten(col, 0.2) if v > 0.45 else darken(col, 0.24) if v < -0.45 else col)

    patch = lambda x, k: H("#d8a848") if 1 <= x <= 3 and 9 <= k <= 11 else H("#f2ecdc") if (x + k) % 5 == 0 else H("#3fa89c")
    cloth(5, 10, 14, patch)
    cloth(12, 18, 11, lambda x, k: (H("#d8584a") if k < 5 or 1 <= x <= 5 else None) if k < 11 else H("#d8584a") if 1 <= x <= 5 else None)
    c.p(15, rope(15) + 1, INK), c.p(15, rope(15) + 2, H("#8a2c24"))
    cloth(20, 22, 6, lambda x, k: H("#f0e8d4") if k < 5 or x else None)
    cloth(24, 27, 13, lambda x, k: H("#5a7ab8") if k < 4 or x in (0, 3) or (k < 12 and x == 1) else None)
    for x in (5, 10, 12, 18, 20, 22, 24, 27):
        c.p(x, rope(x) - 1, H("#d8b070")), c.p(x, rope(x), H("#a07838"))
    c.outline(INK)
    floor_shadow(c, 2.5, 29.5, 3, 1.4), floor_shadow(c, 29, 29.5, 3, 1.4)
    return c


def signpost():
    c = C()
    post(c, 14, 17, 2, 29, OAK)
    c.rect(13, 1, 18, 2, TEAL), c.line(13, 1, 17, 1, lighten(TEAL, 0.45)), c.p(15, 0, BRASS), c.p(16, 0, BRASS)

    def finger(y, right, col, w, marks):
        x0, x1 = (11, 11 + w) if right else (20 - w, 20)
        for k in range(5):
            tip = (0, 1, 2, 1, 0)[k]
            a, b = (x0, x1 + tip) if right else (x0 - tip, x1)
            v = lighten(col, 0.3) if k == 0 else darken(col, 0.35) if k == 4 else col
            c.line(a, y + k, b, y + k, v)
        for i, n in enumerate(marks):
            x = x0 + 2 + i * 2 + sum(marks[:i])
            c.line(x, y + 2, x + n - 1, y + 2, darken(col, 0.65) if col == PINE else CREAM)
        c.p(15, y + 1, lighten(STEEL, 0.5)), c.p(15, y + 3, darken(STEEL, 0.5))
    finger(4, True, TEAL, 17, (4, 3, 2)), finger(10, False, PINE, 17, (2, 5, 2)), finger(16, True, H("#b8503c"), 14, (3, 5)), finger(21, False, H("#5a7ab8"), 11, (4, 2))
    # Stones round its foot, and grass
    for x, y, r in ((12, 28, 2), (19, 28, 2.2), (15.5, 29, 2.4)):
        c.ellipse(x, y, r, 1.5, H("#8e8a84")), c.p(x - 1, y - 1, H("#d4cfc4")), c.p(x + 1, y + 1, H("#5c5956"))
    c.outline(INK)
    for x, h in ((9, 2), (10, 3), (22, 3), (23, 2)):
        c.line(x, 30 - h, x, 29, LEAF_L if x % 2 else LEAF)
    return c


def trough():
    c = C()
    stone = H("#96908a")
    c.rect(1, 13, 30, 27, darken(stone, 0.14))
    c.rect(1, 11, 30, 18, lighten(stone, 0.16)), c.line(1, 11, 30, 11, lighten(stone, 0.5)), c.line(1, 11, 1, 18, lighten(stone, 0.4))
    r = random.Random(4)
    for _ in range(46):
        x, y = r.randint(2, 29), r.randint(19, 26)
        c.blend(x, y, r.choice((INK, WHITE)), 0.18)
    c.line(1, 19, 30, 19, darken(stone, 0.45))
    for x in (10, 21):
        c.line(x, 20, x, 27, darken(stone, 0.45)), c.line(x + 1, 20, x + 1, 27, lighten(stone, 0.1))
    c.rect(4, 13, 27, 16, H("#2c6a86")), c.line(4, 13, 27, 13, H("#173c50")), c.line(4, 14, 27, 14, H("#235a74"))
    for x0, x1, y in ((6, 11, 15), (15, 18, 16), (20, 25, 15), (13, 14, 14)):
        c.line(x0, y, x1, y, H("#7cc8dc"))
    c.line(7, 15, 9, 15, H("#e4f8fc")), c.p(22, 15, H("#e4f8fc"))
    # A pump of brass at one end, giving its drop; moss where it drips
    c.rect(24, 4, 26, 12, BRASS), c.line(24, 4, 24, 12, lighten(BRASS, 0.5)), c.line(26, 4, 26, 12, darken(BRASS, 0.4)), c.rect(20, 6, 23, 7, BRASS), c.line(20, 6, 23, 6, lighten(BRASS, 0.4)), c.p(20, 8, darken(BRASS, 0.3))
    c.rect(23, 3, 27, 3, darken(BRASS, 0.2)), c.line(27, 5, 29, 8, IRON), c.p(29, 9, RED), c.p(29, 10, RED)
    c.p(20, 10, H("#bfeaf4")), c.p(20, 12, H("#7cc8dc"))
    for x, h in ((2, 3), (3, 2), (4, 1), (16, 2), (17, 1), (28, 2), (27, 1)):
        c.line(x, 27 - h, x, 27, LEAF if x % 2 else H("#6a9440"))
    c.rect(2, 28, 6, 29, darken(stone, 0.4)), c.rect(25, 28, 29, 29, darken(stone, 0.4))
    c.outline(INK)
    floor_shadow(c, 16, 29, 15.5, 2)
    return c


def scarecrow():
    c = C()
    c.rect(15, 12, 16, 30, OAK), c.line(15, 12, 15, 30, lighten(OAK, 0.3))
    # Arms along a broom handle, straw at the cuffs
    beam(c, 1, 30, 14, 15, OAK)
    coat, dark = H("#4a8a80"), H("#275a54")
    c.poly([(5, 12), (26, 12), (26, 17), (21, 18), (22, 26), (9, 26), (10, 18), (5, 17)], coat)
    c.line(5, 12, 25, 12, lighten(coat, 0.35)), c.line(5, 13, 13, 13, lighten(coat, 0.18)), c.line(5, 17, 10, 17, dark), c.line(21, 17, 26, 17, dark), c.line(20, 18, 21, 26, dark), c.line(19, 19, 20, 26, darken(coat, 0.2)), c.line(11, 19, 10, 26, lighten(coat, 0.22))
    c.line(15, 14, 15, 26, dark)
    for y in (16, 19, 22):
        c.p(14, y, BRASS)
    c.rect(17, 20, 19, 23, H("#d8a848")), c.p(17, 20, H("#f4d890")), c.p(19, 23, H("#8a6420")), c.p(16, 21, CREAM), c.p(20, 22, CREAM)
    c.rect(10, 22, 12, 24, H("#b8503c")), c.p(10, 22, H("#e89078")), c.p(9, 23, CREAM)
    for x in range(9, 23, 3):
        c.p(x, 27, coat), c.p(x + 1, 27, dark), c.p(x, 26, STRAW), c.p(x + 1, 28, STRAW)
    for s, x in ((-1, 4), (1, 27)):
        for k in range(-2, 3):
            c.line(x, 14 + (k > 0), x + s * 3, 14 + k * 2, STRAW if k % 2 else H("#f4dc94"))
    # A sack for a head, with a stitched smile, in somebody's good hat
    c.ellipse(15.5, 8, 4.2, 4, H("#d8c090")), c.ellipse(14.6, 7.2, 2.6, 2.4, H("#ecd8ac")), c.line(12, 12, 19, 12, H("#c85a48")), c.p(20, 13, H("#c85a48")), c.p(20, 14, H("#8a3428"))
    c.p(14, 8, INK), c.p(17, 8, INK), c.p(13, 7, INK), c.p(18, 7, INK), c.line(14, 10, 17, 10, H("#7a4a2c")), c.p(13, 9, H("#7a4a2c")), c.p(18, 9, H("#7a4a2c")), c.p(19, 9, H("#a88c58"))
    c.rect(12, 1, 19, 4, H("#5a4438")), c.line(12, 1, 18, 1, H("#94786a")), c.line(12, 1, 12, 4, H("#806456")), c.line(12, 4, 19, 4, H("#d8a848")), c.line(8, 5, 23, 5, H("#6e5446")), c.line(9, 6, 22, 6, H("#33251e")), c.p(18, 2, H("#33251e"))
    # The crow it was put there to frighten
    letters(c, 24, 8, [".kk...", "ykKk..", ".kKKk.", ".kkKkk", "..kkkk", "..y.y."], {"k": H("#22202c"), "K": H("#5a5a78"), "y": H("#e8a83a")})
    c.outline(INK)
    floor_shadow(c, 15.5, 30, 6, 1.5)
    return c


def beehive():
    """Three lifts of painted boards and a tin roof: Pilar's, and don't touch it"""
    c = C()
    for x in (6, 23):
        post(c, x, x + 2, 26, 30, OAK_D)
    for i, (y, col) in enumerate(((8, H("#f0e6cc")), (14, H("#4fb0a4")), (20, H("#ecc458")))):
        w = 9 + (i == 2)
        c.rect(15 - w, y, 16 + w, y + 5, col), c.line(15 - w, y, 16 + w, y, lighten(col, 0.4)), c.line(15 - w, y, 15 - w, y + 5, lighten(col, 0.3)), c.rect(14 + w, y + 1, 16 + w, y + 5, darken(col, 0.22)), c.line(15 - w, y + 5, 16 + w, y + 5, darken(col, 0.42))
        c.rect(13, y + 2, 18, y + 2, darken(col, 0.55)), c.line(13, y + 3, 18, y + 3, lighten(col, 0.3))
        for x in range(16 - w, 15 + w, 5):
            c.p(x, y + 3, darken(col, 0.14)), c.p(x + 1, y + 4, darken(col, 0.14))
    # The way in, with its step, and a dandelion painted by it
    c.rect(4, 26, 27, 27, PINE), c.line(4, 26, 27, 26, lighten(PINE, 0.4)), c.rect(10, 24, 21, 25, INK), c.line(11, 25, 20, 25, H("#4a3018"))
    c.ellipse(9.5, 16.5, 1.6, 1.5, CREAM), c.p(9, 19, LEAF_D), c.p(9, 18, LEAF_D)
    c.poly([(3, 8), (6, 4), (25, 4), (28, 8)], STEEL), c.line(6, 4, 25, 4, lighten(STEEL, 0.6)), c.line(5, 5, 12, 5, lighten(STEEL, 0.35)), c.line(3, 8, 28, 8, darken(STEEL, 0.5)), c.line(25, 5, 27, 7, darken(STEEL, 0.3))
    c.rect(13, 1, 18, 3, H("#8e8a84")), c.line(13, 1, 17, 1, H("#d4cfc4")), c.line(14, 3, 18, 3, H("#5c5956"))
    c.outline(INK)
    for x, y in ((12, 23), (17, 26), (21, 22), (2, 15), (29, 12), (28, 22), (3, 23)):
        c.p(x, y, H("#ffc832")), c.p(x + 1, y, H("#3a2410")), c.p(x, y - 1, H("#f0f8ff", 200))
    floor_shadow(c, 16, 30, 13, 1.8)
    return c


def woodpile():
    c = C()
    r = random.Random(5)
    for x in (1, 28):
        post(c, x, x + 2, 7, 29, OAK_D)
    for row in range(4):
        n = 5 if row % 2 == 0 else 4
        for i in range(n):
            x, y = 6.2 + i * 4.8 + (2.4 if row % 2 else 0), 26.4 - row * 4.6
            bark = mix(H("#6a4428"), H("#54331e"), r.random())
            cut = mix(H("#e0b67a"), H("#c89456"), r.random())
            c.ellipse(x, y, 2.5, 2.4, bark), c.ellipse(x, y, 1.7, 1.6, cut), c.p(x - 1, y - 1, lighten(cut, 0.4)), c.p(x, y, darken(cut, 0.4)), c.p(x + 1, y + 1, darken(cut, 0.22)), c.p(x - 2, y - 1, lighten(bark, 0.25))
    # A tarpaulin over the top, stitched, and an axe left in the block of it
    c.poly([(2, 10), (5, 6), (26, 6), (29, 10), (27, 11), (22, 10), (17, 12), (12, 10), (7, 12), (4, 11)], TEAL)
    c.line(5, 6, 26, 6, lighten(TEAL, 0.45)), c.line(4, 8, 12, 7, lighten(TEAL, 0.2)), c.line(19, 9, 28, 9, darken(TEAL, 0.3)), c.rect(20, 7, 23, 8, H("#d8a848")), c.p(19, 7, CREAM), c.p(24, 8, CREAM)
    c.stroke([(12, 5), (19, 1)], 0.5, PINE), c.line(13, 4, 18, 1, lighten(PINE, 0.4)), c.poly([(9, 3), (13, 2), (14, 6), (10, 8)], STEEL), c.line(9, 3, 10, 8, WHITE), c.line(13, 3, 14, 6, darken(STEEL, 0.4))
    c.outline(INK)
    floor_shadow(c, 16, 29, 15.5, 2)
    return c


def cartwheel():
    c = C()
    cx, cy, R = 14.5, 17, 12.4
    for k in range(10):
        a = math.radians(k * 36 + 9)
        x, y = cx + 10.5 * math.cos(a), cy + 10.5 * math.sin(a)
        c.stroke([(cx, cy), (x, y)], 0.8, OAK if k != 7 else PINE)
        c.stroke([(cx - 0.6, cy - 0.6), (x - 0.6, y - 0.6)], 0.05, lighten(OAK, 0.35) if k != 7 else lighten(PINE, 0.45))
    for y in range(32):
        for x in range(32):
            d = math.hypot(x - cx, y - cy)
            if 9.2 <= d <= R + 0.3:
                n = -((x - cx) + (y - cy)) / d / 1.42
                c.p(x, y, shade(IRON, n * 0.9 + 0.1) if d > 11.4 else shade(OAK, n * (0.8 if d > 10.3 else -0.6)))
    for k in range(5):
        a = math.radians(k * 72 - 20)
        c.line(cx + 9.4 * math.cos(a), cy + 9.4 * math.sin(a), cx + 11 * math.cos(a), cy + 11 * math.sin(a), OAK_D)
    c.ellipse(cx, cy, 3.4, 3.4, OAK), c.ellipse(cx, cy, 2.2, 2.2, BRASS), c.p(13, 16, lighten(BRASS, 0.6)), c.p(15, 18, darken(BRASS, 0.45))
    # The lantern, hung from the rim on a hook
    c.line(24, 6, 27, 6, IRON), c.line(27, 7, 27, 9, IRON)
    c.rect(24, 10, 30, 11, TEAL), c.line(24, 10, 29, 10, lighten(TEAL, 0.4)), c.rect(25, 12, 29, 17, WARM), c.rect(26, 13, 28, 16, H("#fff6d0")), c.p(27, 16, H("#ff9a3a")), c.line(25, 12, 25, 17, darken(IRON, 0.2)), c.line(29, 12, 29, 17, darken(IRON, 0.2)), c.rect(24, 18, 30, 19, TEAL_D)
    c.outline(INK)
    glow(c, 27, 14.5, 7, WARM, 0.55)
    floor_shadow(c, 14.5, 29.8, 12, 1.8)
    for x, h in ((5, 3), (6, 2), (8, 4), (21, 3), (22, 4), (24, 2)):
        c.line(x, 31 - h, x, 30, LEAF_L if x % 2 else LEAF)
    return c


def workbench():
    c = C()
    # A pegboard at the back, with what hangs on it
    grain(c, 3, 2, 28, 13, H("#8a6a4a"), 4, True, 9)
    c.line(3, 2, 28, 2, H("#c8a478"))
    c.rect(5, 4, 5, 9, PINE), c.rect(4, 4, 7, 5, STEEL), c.p(4, 4, WHITE)
    c.line(9, 4, 9, 7, STEEL), c.rect(9, 8, 9, 10, RED), c.p(9, 4, WHITE)
    c.ellipse(26, 6, 1.8, 1.8, BRASS), c.p(26, 6, H("#6a4a30")), c.p(25, 4, BRASS), c.p(28, 6, BRASS), c.p(25, 5, lighten(BRASS, 0.5))
    # The clock, four minutes fast
    c.ellipse(16.5, 8, 5, 5, BRASS), c.ellipse(16.5, 8, 3.8, 3.8, H("#f8f2e0")), c.line(13, 5, 14, 4, lighten(BRASS, 0.6)), c.line(20, 11, 21, 9, darken(BRASS, 0.5))
    c.line(16, 8, 16, 5, INK), c.line(16, 8, 19, 9, H("#a83c34")), c.p(16, 11, H("#8a8478")), c.p(13, 8, H("#8a8478")), c.p(20, 8, H("#8a8478"))
    # Top, drawers, legs
    for y in range(14, 19):
        c.line(1, y, 30, y, (lighten(PINE, 0.38), lighten(PINE, 0.18), PINE, darken(PINE, 0.08), darken(PINE, 0.5))[y - 14])
    for x in range(3, 29, 6):
        c.line(x, 16, x + 3, 16, darken(PINE, 0.2))
    c.rect(3, 19, 28, 29, H("#3a261a"))
    for y in (19, 24):
        c.rect(4, y, 15, y + 4, OAK), c.line(4, y, 15, y, lighten(OAK, 0.28)), c.line(4, y + 4, 15, y + 4, darken(OAK, 0.45)), c.rect(9, y + 2, 10, y + 2, BRASS)
    post(c, 2, 3, 19, 29, OAK), post(c, 27, 29, 19, 29, darken(OAK, 0.1)), beam(c, 16, 27, 27, 28, OAK)
    c.rect(18, 23, 24, 26, TEAL), c.line(18, 23, 24, 23, lighten(TEAL, 0.4)), c.line(24, 24, 24, 26, TEAL_D), c.rect(20, 22, 22, 22, BRASS)
    # The vice, holding something it would rather not say; a coil of solder; a screw over
    c.rect(24, 12, 29, 14, IRON), c.line(24, 12, 29, 12, lighten(IRON, 0.45)), c.rect(24, 9, 25, 12, STEEL), c.rect(28, 9, 29, 12, STEEL), c.p(24, 9, WHITE), c.p(28, 9, WHITE), c.rect(26, 8, 27, 11, H("#d07a3a")), c.p(26, 8, H("#ffc08a")), c.line(27, 15, 27, 19, STEEL), c.line(25, 19, 29, 19, lighten(STEEL, 0.4))
    c.ellipse(5.5, 14, 2, 1, STEEL), c.p(5, 14, INK), c.p(10, 15, WHITE), c.p(11, 15, STEEL)
    c.outline(INK)
    return c


def butt():
    c = C()
    for y in range(6, 28):
        half = 8.4 + 1.9 * math.sin((y - 6) / 21 * math.pi)
        for x in range(32):
            n = (x - 15.5) / half
            if abs(n) <= 1:
                stave = int((math.asin(n) / math.pi + 0.5) * 9)
                col = shade(OAK if stave % 3 else H("#a87448"), 0.75 - abs(n + 0.35) * 1.25)
                if abs((math.asin(n) / math.pi + 0.5) * 9 % 1) < 0.18:
                    col = darken(col, 0.35)
                if y in (10, 11, 22, 23):
                    col = shade(IRON, (0.95 if y in (10, 22) else 0.4) - abs(n + 0.35) * 1.3)
                c.p(x, y, col)
    c.ellipse(15.5, 6, 8.4, 3.2, OAK_D), c.ellipse(15.5, 5.4, 8.4, 3, lighten(OAK, 0.32)), c.ellipse(15.5, 5.6, 6.9, 2, H("#173c50")), c.ellipse(15.5, 6, 6.4, 1.5, H("#2c6a86")), c.line(11, 6, 15, 6, H("#7cc8dc")), c.line(12, 6, 13, 6, WHITE), c.line(17, 7, 20, 7, H("#5aa8c0"))
    c.ellipse(19, 5, 1.6, 0.6, LEAF_L), c.p(19, 5, LEAF)
    # The tap, dripping into a tin cup
    letters(c, 12, 14, ["Bbbbbbbd", "xxxBbxxx", "..xBbx..", ".xBBbbdx", ".xBbbbdx", ".xxxxBbx", "....xBdx", "....xxxx"], {"B": lighten(BRASS, 0.6), "b": BRASS, "d": darken(BRASS, 0.35), "x": H("#2a1a14")})
    c.p(17, 22, WHITE), c.p(17, 23, H("#9fe0f0")), c.p(17, 24, H("#6ab8d0"))
    c.rect(14, 25, 20, 29, STEEL), c.line(14, 25, 20, 25, H("#4a90a8")), c.rect(14, 26, 14, 29, lighten(STEEL, 0.55)), c.rect(19, 26, 20, 29, darken(STEEL, 0.35)), c.line(13, 25, 13, 29, INK), c.line(21, 25, 21, 29, INK), c.line(14, 24, 16, 24, INK), c.line(18, 24, 20, 24, INK)
    c.rect(7, 28, 11, 29, H("#8e8a84")), c.line(7, 28, 11, 28, H("#c8c2b6")), c.rect(20, 28, 24, 29, H("#7a7670")), c.line(20, 28, 24, 28, H("#b0aaa0"))
    c.outline(INK)
    floor_shadow(c, 15.5, 29.5, 12.5, 2)
    return c


def blackboard():
    c = C()
    # The easel: two legs before and one behind
    c.stroke([(15.5, 2), (15.5, 27)], 0.6, OAK_D)
    c.stroke([(9, 3), (4, 30)], 0.8, OAK), c.stroke([(22, 3), (27, 30)], 0.8, darken(OAK, 0.15)), c.line(8, 3, 3, 30, lighten(OAK, 0.3))
    c.rect(1, 4, 30, 22, OAK), c.line(1, 4, 30, 4, lighten(OAK, 0.4)), c.line(1, 4, 1, 22, lighten(OAK, 0.3)), c.line(30, 5, 30, 22, darken(OAK, 0.4)), c.line(2, 22, 30, 22, darken(OAK, 0.4))
    slate = H("#2a4540")
    r = random.Random(3)
    for y in range(6, 21):
        for x in range(3, 29):
            c.p(x, y, mix(slate, lighten(slate, 0.16), r.random() * 0.7 + (0.5 if (x + y * 2) % 23 < 4 else 0)))
    c.line(3, 6, 28, 6, darken(slate, 0.45)), c.line(3, 6, 3, 20, darken(slate, 0.45))
    chalk = {"w": H("#f4f4ec"), "y": H("#ffe08a"), "b": H("#a8d8f0"), "r": H("#f4a8a0")}
    # Three birds, a finch and two that aren't, each with a word under it
    letters(c, 4, 8, ["...ww...", "..wbbwy.", "w.wbbbw.", "wwbbbw..", ".wwww...", "..w.w..."], chalk)
    letters(c, 13, 8, ["w.....w", "bw...wb", ".bwwwb.", "..rrr..", "...w..."], chalk)
    letters(c, 21, 7, [".ww....", "ywyw...", ".wyyw.w", ".wyyyww", "..www..", "..w.w.."], chalk)
    for x0, x1, y in ((5, 9, 16), (14, 18, 16), (22, 26, 16), (5, 7, 18), (14, 19, 18), (22, 24, 18)):
        for x in range(x0, x1 + 1):
            c.blend(x, y + (x * 3 + y) % 2 * 0, chalk["w"], 0.5 if x % 3 else 0.8)
    beam(c, 2, 29, 23, 24, lighten(OAK, 0.1)), c.line(7, 22, 9, 22, WHITE), c.line(12, 22, 13, 22, chalk["y"]), c.rect(21, 21, 25, 22, H("#c85a48")), c.line(21, 21, 25, 21, H("#f0a088"))
    c.outline(INK)
    floor_shadow(c, 15.5, 30.3, 13.5, 1.2)
    return c


# ================= what stands taller =================
def clock(c):
    """A dandelion gone to seed, on the top of a thing: twelve pixels across, and round"""
    letters(c, 10, 0, ["...w.ww.w...", ".w..wWWw..w.", "..wWwWWwWw..", "w.WwWWWWwW.w", ".wWWWoOWWWw.", ".wWWWooWWWw.", "w.wWwWWwWw.w", "..w.wWWw.w..", ".w..w..w..w."],
            {"w": H("#cfc8ae"), "W": H("#fbf8ea"), "O": H("#ecc05a"), "o": H("#a87424")})
def bell(t=None):
    """The town: a brass bell in a timber frame, under a little roof, with the clock on the top of it"""
    c = C(32, 64)
    a = 0 if t is None else 17 * math.sin(t * math.pi / 3)
    # Stone feet and two posts, braced
    for x in (1, 25):
        for i, y in enumerate((58, 60)):
            col = H("#9c9484") if i == 0 else H("#827c72")
            w = 5
            c.rect(x, y, x + w, y + 2, col), c.line(x, y, x + w, y, lighten(col, 0.35)), c.line(x + w, y, x + w, y + 2, darken(col, 0.4))
        c.p(x + 2 + (x > 9), 60, H("#5c5850")), c.line(x, 62, x + 5, 62, darken(H("#827c72"), 0.45))
    post(c, 2, 5, 22, 57, OAK), post(c, 26, 29, 22, 57, darken(OAK, 0.08))
    beam(c, 5, 26, 50, 52, darken(OAK, 0.1))
    for x in (3, 28):
        c.p(x, 51, lighten(STEEL, 0.5)), c.p(x, 26, lighten(STEEL, 0.5))
    c.stroke([(6, 33), (11, 27)], 0.9, OAK_D), c.stroke([(25, 33), (20, 27)], 0.9, OAK_D), c.line(6, 32, 10, 28, OAK), c.line(25, 32, 21, 28, OAK)
    beam(c, 1, 30, 23, 26, OAK)
    # The bell itself, hung from a yoke it turns about
    px, py = 15.5, 27
    ca, sa = math.cos(math.radians(a)), math.sin(math.radians(a))
    shape = (2.6, 3.8, 4.5, 4.8, 5.0, 5.1, 5.3, 5.5, 5.8, 6.2, 6.7, 7.4, 8.2, 8.8, 8.8, 8.8)
    prof = lambda v: shape[min(15, int(v))]
    ln = 15
    swing = [(px + sa * 17, py + ca * 17)] if t is None else [(px + math.sin(math.radians(a * 1.75)) * 17, py + math.cos(math.radians(a * 1.75)) * 17)]
    c.stroke([(px, py + 9), swing[0]], 0.4, IRON), c.ellipse(swing[0][0], swing[0][1], 1.7, 1.7, IRON), c.p(swing[0][0] - 1, swing[0][1] - 1, lighten(IRON, 0.5))
    for y in range(24, 50):
        for x in range(32):
            dx, dy = x - px, y - py
            u, v = dx * ca - dy * sa, dx * sa + dy * ca
            if 0 <= v <= ln and abs(u) <= prof(v):
                n = u / prof(v)
                col = shade(H("#cf9c34"), 0.85 - abs(n + 0.4) * 1.45)
                if 3.2 < v < 4.6 or 10 < v < 11:
                    col = darken(col, 0.3)
                if v > ln - 1.2:
                    col = lighten(col, 0.25)
                if abs(n + 0.42) < 0.13 and 4 < v < 13:
                    col = mix(col, H("#fff4c0"), 0.75)
                c.p(x, y, col)
    c.rect(12, 25, 19, 27, IRON), c.line(12, 25, 18, 25, lighten(IRON, 0.5)), c.p(12, 26, BRASS), c.p(19, 26, BRASS)
    # The rope, with a teal grip
    rx = 22 + (0 if t is None else round(1.4 * math.sin((t + 1) * math.pi / 3)))
    ry = 0 if t is None else round(-1.6 * math.sin(t * math.pi / 3))
    c.line(20, 26, 22, 30, H("#e8d8a8")), c.line(22, 30, rx, 44 + ry, H("#e8d8a8"))
    c.rect(rx - 1, 44 + ry, rx, 48 + ry, TEAL), c.p(rx - 1, 44 + ry, lighten(TEAL, 0.5)), c.p(rx, 48 + ry, TEAL_D), c.p(rx, 49 + ry, H("#e8d8a8"))
    # The roof: shingles, each course over the last, in teal gone green and one mended in pine
    r = random.Random(21)
    for y in range(8, 23):
        half = 2 + (y - 8) * 0.95
        for x in range(32):
            if abs(x - 15.5) <= half:
                row, k = (y - 8) // 3, (y - 8) % 3
                i = (x + (row % 2) * 2) // 4
                col = mix(H("#3c9a8c"), H("#2c7a74"), random.Random(i * 31 + row * 7).random())
                if (i, row) in ((3, 3), (6, 4)):
                    col = PINE
                col = lighten(col, 0.28) if k == 0 else darken(col, 0.42) if k == 2 else col
                if (x + (row % 2) * 2) % 4 == 0:
                    col = darken(col, 0.3)
                c.p(x, y, darken(col, 0.25) if x > 16 + half * 0.35 else col)
    c.line(1, 22, 30, 22, darken(OAK, 0.35)), c.line(1, 21, 30, 21, lighten(OAK, 0.2))
    # Ridge cap, and the clock
    c.rect(14, 7, 17, 9, BRASS), c.p(14, 7, lighten(BRASS, 0.6)), c.p(17, 9, darken(BRASS, 0.4)), c.line(15, 5, 15, 7, darken(BRASS, 0.1)), c.line(16, 5, 16, 7, darken(BRASS, 0.4))
    c.outline(INK)
    clock(c)
    floor_shadow(c, 16, 61.5, 15.8, 2)
    return c


def lamppost(t):
    c = C(32, 64)
    for x, y, r in ((12, 60, 2.6), (19, 60, 2.6), (15.5, 61, 3)):
        c.ellipse(x, y, r, 1.7, H("#8e8a84")), c.p(x - 1, y - 1, H("#d4cfc4")), c.p(x + 1, y + 1, H("#5c5956"))
    post(c, 14, 17, 9, 59, OAK)
    # Bands, a bracket with a curl to it, a pot of flowers on the other side
    for y in (16, 40):
        c.rect(14, y, 17, y + 1, IRON), c.p(14, y, lighten(IRON, 0.5))
    c.rect(13, 7, 18, 8, TEAL), c.line(13, 7, 17, 7, lighten(TEAL, 0.45)), c.rect(14, 6, 17, 6, TEAL_D)
    beam(c, 10, 26, 11, 13, OAK), c.stroke([(18, 19), (22, 14)], 0.6, OAK_D), c.line(18, 18, 21, 14, OAK)
    c.line(10, 14, 10, 16, IRON)
    c.poly([(7, 18), (13, 18), (12, 22), (8, 22)], H("#c06a44")), c.line(7, 18, 13, 18, H("#e8a07a")), c.line(12, 19, 12, 22, H("#8a4428"))
    for x, y, col in ((7, 17, "#e85a5a"), (9, 16, "#f4d048"), (11, 17, "#f4f0e4"), (13, 16, "#e08ac8")):
        c.p(x, y, H(col)), c.p(x, y - 1, lighten(H(col), 0.4)), c.p(x + 1, y, LEAF_L), c.p(x - 1, y, LEAF)
    c.line(7, 19, 6, 21, LEAF), c.p(6, 22, LEAF_L), c.line(13, 19, 14, 22, LEAF_L)
    # The lantern
    c.line(24, 14, 24, 16, IRON)
    c.poly([(21, 20), (23, 17), (25, 17), (28, 20)], TEAL), c.line(22, 18, 23, 17, lighten(TEAL, 0.5)), c.line(21, 20, 28, 20, TEAL_D)
    c.rect(21, 21, 28, 29, WARM), c.rect(22, 22, 27, 28, H("#ffe6a0"))
    f = (0, 1, 0, 2)[t]
    c.rect(24, 24, 25, 27, WHITE), c.p(24 + (f == 1), 23, WHITE), c.p(24 if f != 2 else 25, 22, H("#ffd84a")), c.p(23, 26, H("#ffd84a")), c.p(26, 26, H("#ffb03a")), c.p(24, 28, H("#ff9a3a")), c.p(25, 28, H("#ff9a3a"))
    for x in (21, 28):
        c.line(x, 21, x, 29, darken(IRON, 0.1))
    c.line(21, 25, 22, 25, darken(IRON, 0.1)), c.line(27, 25, 28, 25, darken(IRON, 0.1))
    c.rect(20, 30, 29, 31, TEAL_D), c.line(20, 30, 28, 30, TEAL), c.p(24, 32, BRASS), c.p(25, 32, BRASS)
    # A notice, pinned
    c.rect(13, 31, 18, 37, CREAM), c.line(13, 37, 18, 37, darken(CREAM, 0.35)), c.line(14, 33, 17, 33, H("#8a7a60")), c.line(14, 35, 16, 35, H("#8a7a60")), c.p(15, 31, RED)
    c.outline(INK)
    glow(c, 24.5, 25, 13 + (f == 1) * 1.2, WARM, (0.62, 0.7, 0.6, 0.54)[t])
    for x, h in ((8, 3), (9, 2), (22, 2), (23, 3)):
        c.line(x, 62 - h, x, 61, LEAF_L if x % 2 else LEAF)
    floor_shadow(c, 15.5, 61.3, 8, 1.8)
    return c


def pod(opened, t=0):
    """A sleeper's bed for the road: a brass-bound casket stood on end, on a cart no longer than itself"""
    c = C(32, 64)
    body = H("#dcdccc")
    x0, x1 = 6, 25
    if opened:
        # The lid first: it stands behind, leaning on the side of it
        for y in range(14, 57):
            k = 26 + (y - 14) * 0.06
            for x in range(round(k) - 1, min(32, round(k) + 4)):
                c.p(x, y, lighten(body, 0.2) if x <= k - 0.5 else darken(body, 0.35) if x >= k + 3 else H("#5f9ca8") if 18 < y < 36 else body)
        c.line(26, 19, 27, 34, H("#d4f0f4"))
    # The shell: rounded at the shoulders
    for y in range(8, 56):
        cut = max(0, round(6 - math.sqrt(max(0, 36 - (14 - y) ** 2)))) if y < 14 else 0
        a, b = x0 + cut, x1 - cut
        for x in range(a, b + 1):
            n = (x - 15.5) / 10
            c.p(x, y, shade(body, 0.75 - abs(n + 0.45) * 1.15))
    # Teal bands with brass studs, and a trim down each edge
    for y in (39, 53):
        for x in range(x0, x1 + 1):
            n = (x - 15.5) / 10
            for k in range(2):
                c.p(x, y + k, shade(TEAL, (0.7 if k == 0 else 0.1) - abs(n + 0.4) * 0.9))
        for x in range(x0 + 1, x1, 5):
            c.p(x, y, lighten(BRASS, 0.4))
    c.line(x0, 15, x0, 52, lighten(TEAL, 0.25)), c.line(x1, 15, x1, 52, TEAL_D)
    # The window
    wx, wy, rx, ry = 15.5, 24, 6.6, 11
    inside = lambda x, y, g=0: ((x - wx) / (rx + g)) ** 4 + ((y - wy) / (ry + g)) ** 4 <= 1
    for y in range(10, 38):
        for x in range(6, 26):
            if inside(x, y, 1.3):
                c.p(x, y, shade(BRASS, 0.5 if (x - wx) + (y - wy) * 0.6 < -4 else -0.5 if (x - wx) + (y - wy) * 0.6 > 5 else 0))
    if not opened:
        for y in range(10, 38):
            for x in range(6, 26):
                if inside(x, y):
                    c.p(x, y, mix(H("#3f8296"), H("#1f4c60"), (y - 13) / 22))
        # Whoever it is, asleep: hair, a face the cold has turned blue, a blanket to the chin
        c.ellipse(15.5, 20, 4, 4.4, H("#3a4654")), c.ellipse(15.5, 21.5, 3, 3.6, H("#a8b8b8")), c.ellipse(14.8, 21, 1.8, 2.6, H("#c8d2cc"))
        c.line(13, 21, 14, 21, H("#4a5a68")), c.line(17, 21, 18, 21, H("#4a5a68")), c.p(15, 23, H("#8a9ea4")), c.line(15, 24, 16, 24, H("#7a7484"))
        for y in range(27, 36):
            for x in range(9, 23):
                if inside(x, y) and abs(x - 15.5) < 3 + (y - 26) * 1.6:
                    q = ((x - 9) // 3 + (y - 27) // 3) % 3
                    c.p(x, y, mix((H("#d8a848"), H("#c85a48"), H("#5fb0a4"))[q], H("#3f8296"), 0.42 + 0.08 * ((x + y) % 2)))
        # Frost: thick at the rim, in ferns at the corners, and a shine across the glass
        r = random.Random(6)
        for y in range(10, 38):
            for x in range(6, 26):
                if inside(x, y):
                    rim = ((x - wx) / rx) ** 4 + ((y - wy) / ry) ** 4
                    if r.random() < (rim - 0.25) * 1.1:
                        c.blend(x, y, H("#e8f8fc"), 0.75)
        for k in range(5):
            c.blend(10 + k, 19 - k, WHITE, 0.6), c.blend(10 + k, 20 - k, WHITE, 0.35)
    else:
        for y in range(10, 38):
            for x in range(6, 26):
                if inside(x, y):
                    c.p(x, y, H("#16282c") if y < 13 or x < 10 else H("#28484c"))
        # Quilted lining, a pillow with a dent in it, straps undone, the quilt thrown back
        for y in range(14, 36):
            for x in range(10, 22):
                if inside(x, y):
                    q = (x + y) % 6 == 0 or (x - y) % 6 == 0
                    c.p(x, y, H("#2c6a64") if q else H("#4a968c") if (x + y) % 6 < 3 else H("#3f867e"))
        c.ellipse(15.5, 18, 4.2, 2.6, H("#efe8d6")), c.ellipse(15.8, 18.4, 2.4, 1.4, H("#c4bba4")), c.line(12, 16, 16, 16, WHITE)
        for x, y in ((10, 27), (11, 28), (12, 28), (21, 27), (20, 28)):
            c.p(x, y, H("#b8864a"))
        c.rect(12, 29, 13, 30, BRASS)
        for y in range(31, 47):
            for x in range(11 - (y > 36) * 1, 22 + (y > 36) * 1):
                if (y < 36 and inside(x, y)) or (36 <= y < 44 + (x * 5) % 4):
                    q = ((x - 10) // 3 + (y - 31) // 3) % 4
                    col = (H("#d8a848"), H("#c85a48"), H("#5fb0a4"), H("#e9dfc4"))[q]
                    c.p(x, y, lighten(col, 0.2) if x % 5 == 1 else darken(col, 0.3) if x % 5 == 4 else col)
    # The plate with a name on it, the dial, a lamp
    if not opened:
        c.rect(11, 43, 20, 48, BRASS), c.line(11, 43, 20, 43, lighten(BRASS, 0.55)), c.line(11, 48, 20, 48, darken(BRASS, 0.45)), c.line(13, 45, 18, 45, H("#6a4614")), c.line(13, 47, 16, 47, H("#6a4614"))
    c.ellipse(8.5, 46, 1.5, 1.5, IRON), c.p(8, 46, WHITE), c.p(9, 45, RED)
    c.rect(22, 44, 23, 45, H("#5ce08a") if not opened else H("#ffb84a")), c.p(22, 44, WHITE)
    # A vent on the top, a rail to push it by, and the wheels
    c.rect(12, 5, 19, 7, IRON), c.line(12, 5, 18, 5, lighten(IRON, 0.5)), c.p(14, 6, INK), c.p(16, 6, INK), c.p(18, 6, INK)
    c.rect(3, 30, 4, 47, BRASS), c.line(3, 30, 3, 47, lighten(BRASS, 0.45)), c.rect(4, 31, 6, 31, darken(BRASS, 0.2)), c.rect(4, 46, 6, 46, darken(BRASS, 0.2))
    beam(c, 4, 27, 55, 57, OAK)
    for x in (7.5, 23.5):
        c.ellipse(x, 59, 3, 3, H("#33303a")), c.ellipse(x, 59, 1.8, 1.8, OAK), c.p(x, 59, BRASS), c.p(x - 1, 57, H("#8a8494"))
    c.outline(INK)
    r = random.Random(90)
    if opened:
        # Forty years of cold, let out
        for k in range(16):
            f = ((k * 0.381 + t / 4) % 1)
            x = r.uniform(4, 27) + (r.random() - 0.5) * 6 * f + 2 * math.sin(f * 5 + k)
            y = r.uniform(34, 46) + f * 17
            rr = 1.4 + 1.8 * f
            for yy in range(int(y - rr), int(y + rr) + 1):
                for xx in range(int(x - rr), int(x + rr) + 1):
                    if 0 <= xx < 32 and 0 <= yy < 64 and math.hypot(xx - x, yy - y) <= rr:
                        a = 0.42 * (1 - f * 0.7)
                        if c.get(xx, yy)[3] > 200:
                            c.blend(xx, yy, H("#e4f6fa"), a)
                        else:
                            c.p(xx, yy, H("#e4f6fa", int(min(200, c.get(xx, yy)[3] + 255 * a * 0.6))))
    floor_shadow(c, 15.5, 61.5, 13, 2)
    return c


def maypole(t):
    c = C(32, 64)
    # A round of turf, trodden, with daisies
    c.ellipse(15.5, 59.5, 13, 2.8, LEAF_D), c.ellipse(15.5, 58.8, 12.4, 2.3, LEAF)
    for x, y in ((5, 59), (9, 60), (13, 60), (20, 60), (25, 59), (22, 58), (8, 58)):
        c.p(x, y, LEAF_L), c.p(x + 1, y, WHITE if x % 2 else H("#ffe08a"))
    # The pole, wound about in two colours
    for y in range(9, 59):
        for x in range(14, 18):
            col = TEAL if (y + x * 1.5) % 8 < 4 else CREAM
            c.p(x, y, lighten(col, 0.25) if x == 14 else darken(col, 0.38) if x == 17 else col)
    cols = [H(q) for q in ("#e0503e", "#f0b83c", "#5fb05a", "#4f8fd8", "#a868c0", "#f0905a", "#f4ecd8", "#e87ab0")]
    # Ribbons: out from the crown, and round on the air
    c.outline(INK)
    for k in sorted(range(8), key=lambda k: math.sin(math.radians(k * 45 + 22))):
        a = math.radians(k * 45 + 22)
        reach, front = math.cos(a), math.sin(a)
        track = []
        for y in range(12, 50 + round(front * 5)):
            f = (y - 12) / 38
            x = 15.5 + reach * (4 + 10.5 * min(1, f * 1.08) ** 0.85) + math.sin(f * 7 - t * math.pi / 3 + k * 1.3) * 1.5 * f
            track.append((round(x), y, math.sin(f * 11 - t * math.pi / 3 + k)))
        for x, y, v in track:
            for xx in (x - 1, x + 2):
                c.p(xx, y, darken(cols[k], 0.68))
        for x, y, v in track:
            col = lighten(cols[k], 0.3) if v > 0.45 else darken(cols[k], 0.28) if v < -0.45 else cols[k]
            if front < 0:
                col = darken(col, 0.22)
            c.p(x, y, lighten(col, 0.12)), c.p(x + 1, y, darken(col, 0.14))
        x, y, _ = track[-1]
        c.p(x, y + 1, cols[k]), c.p(x + 1, y + 1, darken(cols[k], 0.68)), c.p(x, y + 2, darken(cols[k], 0.68)), c.p(x - 1, y + 1, darken(cols[k], 0.68))
    # The crown: a hoop with flowers in it, and the clock over all
    for d in range(0, 360, 12):
        x, y = 15.5 + 6 * math.cos(math.radians(d)), 11 + 1.8 * math.sin(math.radians(d))
        c.p(x, y, LEAF if d % 24 else LEAF_L), c.p(x, y + 1, LEAF_D)
    for k, x in enumerate((9, 12, 15, 18, 21)):
        y = 12 + (k in (1, 2, 3))
        c.rect(x, y, x + 1, y + 1, cols[(k * 3) % 8]), c.p(x, y, WHITE)
    c.rect(14, 7, 17, 9, BRASS), c.p(14, 7, lighten(BRASS, 0.6)), c.p(17, 9, darken(BRASS, 0.4))
    c.outline(INK)
    clock(c)
    return c


def still(name, c):
    return (name, 1, [c], None, 0)


def main():
    folk = []
    for name, four in people().items():
        folk.append((name, 4, four, None, False))
        folk.append((name + "_dead", 1, [fallen(four)], None, False))
    names = [
        write("town_people", 32, folk),
        write("town", 32, [
            *(still("kit_" + k, kit(k)) for k in ("house", "hall", "works", "physic")), still("bell_quilt", quilt()),
            still("hearth", hearth(False)), ("hearth_lit", 1, [hearth(True, t) for t in range(6)], 1.5, 0),
            still("larder", safe(False)), still("larder_full", safe(True)), still("physic", physic(False)), still("physic_full", physic(True)),
            *(still(f"plot_{k}", plot(k)) for k in range(4)), still("plot_dry", plot(2, True)),
            still("bench", bench()), still("flowers", flowers()), ("line", 1, [line_(t) for t in range(6)], 3, 0), still("signpost", signpost()),
            still("trough", trough()), still("scarecrow", scarecrow()), still("beehive", beehive()), still("woodpile", woodpile()),
            still("cartwheel", cartwheel()), still("workbench", workbench()), still("butt", butt()), still("blackboard", blackboard()),
        ]),
        write_tall("town_tall", 32, 64, [
            ("bell", [bell()], None), ("bell_ring", [bell(t) for t in range(6)], 1.5), ("lamppost", [lamppost(t) for t in range(4)], 3),
            ("pod_closed", [pod(False)], None), ("pod_open", [pod(True, t) for t in range(4)], 3), ("maypole", [maypole(t) for t in range(6)], 3),
        ]),
    ]
    path = os.path.join(ICONS, "_index.json")
    index = json.load(open(path))
    new = [n for n in names if n not in index]
    if new:
        json.dump(sorted(set(index) | set(new)), open(path, "w"), indent=0)
    print("indexed", new)


if __name__ == "__main__":
    main()
