#!/usr/bin/env python3
"""Draws the languages of the Lantern Reach (docs/2026-12-21-frontier.md; server/src/game/frontier/tongues.ts) into
client/public/assets/icons/vm/space:

  tongues.png      16x16  the mark each shows before a line of it in the chat
  phrasebooks.png  32x32  the four books that teach the four of them that anybody has printed

Every pixel is drawn here. Run it from anywhere: python3 tools/scripts/art/make_frontier_tongues_icons.py
"""
import json
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_space_icons import H, ICONS, darken, lighten, write  # noqa: E402

PAL = {
    "k": "#141824", "B": "#4f8fe6", "b": "#2c5ca8", "W": "#f2f5fa", "w": "#b9c4d6", "R": "#d23b3b", "r": "#7d2024", "G": "#8b93a6", "g": "#525a6c",
    "T": "#35c0b0", "t": "#1f7f76", "L": "#8cc84e", "l": "#4f8a3a", "S": "#8a5a38", "A": "#ffb84a", "a": "#c97a20", "Y": "#fff0c0", "O": "#d9a520", "o": "#8c6a14",
}
MARKS = {
    # A page with a paperclip, a bullet and a bar chart that goes up
    "memoranda": ["................", "...kkkkkkkkk....", "..kWWWWWWkkwk...", "..kWbWWWWkwkkk..", "..kWbWBBWWkkwk..", "..kWbWWWWWWWwk..", "..kWWWWWWWWWwk..", "..kWBBBBBBWWwk..",
                  "..kWWWWWWWWWwk..", "..kWWWWWWWBWwk..", "..kWWWWBWWBWwk..", "..kWBWWBWWBWwk..", "..kWBWWBWWBWwk..", "..kwwwwwwwwwwk..", "...kkkkkkkkkk...", "................"],
    # A mouth, and a hand in front of it
    "undertone": ["................", "................", ".....kkkkkk.....", "...kkRRRRRRkk...", "..kRRRrrrrRRRk..", ".kRRrrkkkkrrRRk.", ".kRrkkWWWWkkrRk.", "..kRRrrrrrrRRk..",
                  "...kkRRRRRRkk...", ".....kkkkkk.....", "....kGk.........", "...kGGkkkkkkk...", "...kGGGGGGGGGk..", "...kgGGGGGkkk...", "....kgggGk......", ".....kkkk......."],
    # Three furrows, and what came up in them
    "furrow": ["................", ".......kk.......", "...kk.kLLk.kk...", "..kLLkkLLkkLLk..", "..klLLkLLkLLlk..", "...klLkLLkLlk...", "....kklLLlkk....", "......klLk......",
               "......klLk......", "..kkkkklLkkkkk..", ".kSSSSSSSSSSSSk.", "kTTTTTTTTTTTTTTk", "kSSSSSSSSSSSSSSk", "kttttttttttttttk", ".kkkkkkkkkkkkkk.", "................"],
    # A lamp in a doorway
    "builders": ["................", ".....kkkkkk.....", "....kaaaaaak....", "...kaAAAAAAak...", "..kaAAkkkkAAak..", "..kaAkkAAkkAak..", "..kaAkAYYAkAak..", "..kaAkAYYAkAak..",
                 "..kaAkkAAkkAak..", "..kaAkkaakkAak..", "..kaAkkaakkAak..", "..kaAkkaakkAak..", "..kaAkkaakkAak..", ".kaaakkaakkaaak.", ".kkkkkkkkkkkkkk.", "................"],
}


def mark(rows):
    im = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            if ch != ".":
                im.putpixel((x, y), H(PAL[ch]))
    return im


def book(cover, id_, band, worn=0):
    """Lying at a slant, its pages to the right and below, with its mark on the front"""
    im = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    ink = darken(cover, 0.55)
    for y in range(4, 28):
        lean = (27 - y) // 8
        x0, x1 = 6 + lean, 23 + lean
        for x in range(x0, x1 + 1):
            edge = x in (x0, x1) or y in (4, 27)
            c = lighten(cover, 0.18) if y < 7 or x == x0 + 4 else darken(cover, 0.2) if x < x0 + 4 else cover
            if y in (22, 23) and x > x0 + 4:
                c = band
            im.putpixel((x, y), ink if edge else c)
        # The pages
        for k in (1, 2):
            if 5 <= y <= 27:
                im.putpixel((x1 + k, y), H("#e9dfc4") if (y + k) % 2 else H("#c8b98e"))
        im.putpixel((x1 + 3, y), ink)
    for x in range(7, 27):
        for k, c in ((28, H("#e9dfc4") if x % 2 else H("#c8b98e")), (29, ink)):
            im.putpixel((x, k), c)
    small = mark(MARKS[id_]) if id_ in MARKS else fang()
    small = small.resize((12, 12), Image.NEAREST)
    im.alpha_composite(small, (11, 8))
    for i in range(worn):
        im.putpixel((7 + (i * 7) % 14, 26 - (i * 5) % 9), lighten(cover, 0.35))
    return im


def fang():
    """The Empire's: a row of teeth under a sun"""
    return mark(["................", ".......kk.......", ".....kkOOkk.....", "....kOOOOOOk....", "...kOOOOOOOOk...", "...kOOoooOOOk...", "...kOOOOOOOOk...", "....kOOOOOOk....", "kkkkkkkkkkkkkkkk", "kWWkWWkWWkWWkWWk", "kWWkWWkWWkWWkWWk",
                 "kwwkwwkwwkwwkwwk", ".kwk.kwk.kwk.kk.", "..k...k...k.....", "................", "................"])


def main():
    names = [
        write("tongues", 16, [(k, 1, [mark(v)], None, False) for k, v in MARKS.items()]),
        write("phrasebooks", 32, [
            ("memoranda", 1, [book(H("#33415f"), "memoranda", H("#4f8fe6"))], None, False),
            ("draconic", 1, [book(H("#7a3a1c"), "draconic", H("#d9a520"), 5)], None, False),
            ("undertone", 1, [book(H("#24242c"), "undertone", H("#3a3a46"), 2)], None, False),
            ("furrow", 1, [book(H("#1f7f76"), "furrow", H("#e8c670"), 3)], None, False),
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
