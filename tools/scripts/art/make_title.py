#!/usr/bin/env python3
"""Writes /VM/ in the place of /TG/ on the animated title screen.

    tools/scripts/art/make_title.py <icons/default_title.png> <out.png>

The two letters are drawn in the shape and the shading of the ones beside them; everything else stays as it is.
"""
import sys
from PIL import Image, ImageDraw

FRAME = 480
# Between the two slashes, in each frame
LEFT, RIGHT = 147, 181
TOP, BOTTOM = 231, 247
# The middle of the T's stem, whose shading every letter has
STEM = 155
SCALE = 16
# A stretch of the same sky, some rows further down
SKY_BELOW = 18
STROKE = 4.2


def letters() -> Image.Image:
    """How much of each pixel the V and the M cover"""
    big = Image.new("L", ((RIGHT - LEFT) * SCALE, (BOTTOM - TOP) * SCALE))
    d = ImageDraw.Draw(big)
    top, foot = 1, 13.6

    def shape(x: float, points: list[tuple[float, float]]) -> None:
        d.polygon([((x + px) * SCALE, py * SCALE) for px, py in points], fill=255)

    w = 16.5
    shape(0.3, [(0, top), (STROKE + 0.6, top), (w / 2, foot - 4), (w - STROKE - 0.6, top), (w, top), (w / 2 + 2.4, foot), (w / 2 - 2.4, foot)])
    m = 18 - STROKE / 2
    x = 17.2
    shape(x, [(0, top), (3.4, top), (3.4, foot), (0, foot)])
    shape(x, [(m - 3.4, top), (m, top), (m, foot), (m - 3.4, foot)])
    shape(x, [(0, top), (4.6, top), (m / 2, foot - 5), (m - 4.6, top), (m, top), (m / 2 + 1.6, foot - 1), (m / 2 - 1.6, foot - 1)])
    return big.resize((RIGHT - LEFT, BOTTOM - TOP), Image.Resampling.BOX)


def main(source: str, out: str) -> None:
    art = Image.open(source).convert("RGBA")
    cover = letters()
    shade = [art.getpixel((STEM, TOP + y)) for y in range(BOTTOM - TOP)]
    for fy in range(0, art.height, FRAME):
        for fx in range(0, art.width, FRAME):
            sky = art.crop((fx + LEFT, fy + TOP + SKY_BELOW, fx + RIGHT, fy + BOTTOM + SKY_BELOW))
            metal = Image.new("RGBA", sky.size)
            for y, colour in enumerate(shade):
                metal.paste(colour, (0, y, sky.width, y + 1))
            sky.paste(metal, (0, 0), cover)
            art.paste(sky, (fx + LEFT, fy + TOP))
    art.save(out, optimize=True)


if __name__ == "__main__":
    main(*sys.argv[1:3])
