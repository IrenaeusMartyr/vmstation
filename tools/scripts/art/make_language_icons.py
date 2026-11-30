#!/usr/bin/env python3
"""Builds client/public/assets/icons/vm/language.png/.json: language icons added by /vm/station.

States: earth (Sol Common, kept from the existing sheet) and squid (Squipple).
"""
import json
import os
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..")
OUT = os.path.join(ROOT, "client", "public", "assets", "icons", "vm", "language")

# 16x16 squid, mantle up and tentacles down. squidperson teal (#b8dfda) with darker outline
SQUID = [
    "................",
    ".......OO.......",
    "......OMMO......",
    ".....OMMMMO.....",
    "....OMMLMMMO....",
    "....OMLMMMMO....",
    "....OMMMMMMO....",
    "....OMMMMMMO....",
    "....OMEMMEMO....",
    "....OMEMMEMO....",
    "....OOMMMMOO....",
    "...OMO.MM.OMO...",
    "...OM.OMMO.MO...",
    "..OM..OM.MO.MO..",
    "..O...O...O..O..",
]
PAL = {"O": (60, 110, 110, 255), "M": (184, 223, 218, 255), "L": (230, 248, 245, 255), "E": (30, 40, 50, 255)}


def draw(rows):
    im = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    for y, row in enumerate(rows):
        for x, c in enumerate(row):
            if c in PAL:
                im.putpixel((x, y), PAL[c])
    return im


def main():
    old = Image.open(OUT + ".png").convert("RGBA")
    meta = json.load(open(OUT + ".json"))
    frames = {}
    for name, st in meta["states"].items():
        o = st["offset"]
        cols = meta["columns"]
        frames[name] = old.crop(((o % cols) * 16, (o // cols) * 16, (o % cols) * 16 + 16, (o // cols) * 16 + 16))
    frames["squid"] = draw(SQUID)
    names = list(frames)
    sheet = Image.new("RGBA", (16 * len(names), 16), (0, 0, 0, 0))
    states = {}
    for i, n in enumerate(names):
        sheet.paste(frames[n], (16 * i, 0))
        states[n] = {"offset": i, "dirs": 1, "frames": 1}
    sheet.save(OUT + ".png")
    json.dump({"width": 16, "height": 16, "columns": len(names), "states": states}, open(OUT + ".json", "w"), indent=1)
    print("wrote", OUT + ".png", names)


if __name__ == "__main__":
    main()
