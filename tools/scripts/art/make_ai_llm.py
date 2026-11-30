#!/usr/bin/env python3
"""
make_ai_llm.py - draws the LLM AI core displays (claude, chatgpt, gemini, grok) as a dmi-style sheet.
pure pixel art drawn here, no logos copied. the AI picks one from character setup (AI core display).
output: client/public/assets/icons/vm/ai_llm.png + .json
"""
import json
import math
import os
from PIL import Image, ImageDraw

S = 32
OUT = os.path.join(os.path.dirname(__file__), "../../../client/public/assets/icons/vm")


def frame(screen):
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rectangle((2, 4, 29, 29), fill=(60, 64, 72, 255), outline=(30, 32, 36, 255))
    d.rectangle((5, 7, 26, 24), fill=screen)
    d.rectangle((12, 26, 19, 28), fill=(40, 42, 48, 255))
    return img, d


def claude():
    img, d = frame((204, 120, 70, 255))
    cx, cy = 15.5, 15.5
    for i in range(12):  # a little sunburst
        a = i * math.pi / 6
        d.line((cx + math.cos(a) * 2, cy + math.sin(a) * 2, cx + math.cos(a) * 7, cy + math.sin(a) * 7), fill=(250, 240, 225, 255), width=1)
    return img


def chatgpt():
    img, d = frame((24, 32, 30, 255))
    cx, cy = 15.5, 15.5
    for i in range(6):  # interlocking petals
        a = i * math.pi / 3
        x, y = cx + math.cos(a) * 4, cy + math.sin(a) * 4
        d.ellipse((x - 3, y - 3, x + 3, y + 3), outline=(220, 235, 230, 255))
    return img


def gemini():
    img, d = frame((16, 20, 44, 255))
    cx, cy = 15.5, 15.5
    for r in range(8, 0, -1):  # four point sparkle, blue fading to purple
        t = r / 8
        col = (int(90 + 100 * (1 - t)), int(120 * t + 60), 255, 255)
        d.polygon([(cx, cy - r), (cx + r * 0.3, cy - r * 0.3), (cx + r, cy), (cx + r * 0.3, cy + r * 0.3), (cx, cy + r), (cx - r * 0.3, cy + r * 0.3), (cx - r, cy), (cx - r * 0.3, cy - r * 0.3)], fill=col)
    return img


def grok():
    img, d = frame((8, 8, 8, 255))
    d.line((10, 22, 21, 9), fill=(240, 240, 240, 255), width=2)
    d.line((10, 9, 14, 14), fill=(240, 240, 240, 255), width=2)
    return img


def dead(img):
    g = img.convert("LA").convert("RGBA")
    d = ImageDraw.Draw(g)
    d.line((7, 9, 24, 22), fill=(200, 40, 40, 255), width=2)
    d.line((24, 9, 7, 22), fill=(200, 40, 40, 255), width=2)
    return g


states = [("claude", claude()), ("chatgpt", chatgpt()), ("gemini", gemini()), ("grok", grok())]
frames = []
for name, im in states:
    frames.append((name, im))
    frames.append((name + "_dead", dead(im)))
sheet = Image.new("RGBA", (S * len(frames), S), (0, 0, 0, 0))
meta = {"width": S, "height": S, "columns": len(frames), "states": {}}
for i, (name, im) in enumerate(frames):
    sheet.paste(im, (i * S, 0))
    meta["states"][name] = {"offset": i, "dirs": 1, "frames": 1}
os.makedirs(OUT, exist_ok=True)
sheet.save(os.path.join(OUT, "ai_llm.png"))
json.dump(meta, open(os.path.join(OUT, "ai_llm.json"), "w"), indent=1)
print("drew", len(frames), "ai displays")
