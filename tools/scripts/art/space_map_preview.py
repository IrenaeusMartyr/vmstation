#!/usr/bin/env python3
"""Draws what space_map_dump.ts wrote: a planet or a ship as the game shows it, fully lit, as a png.

usage: space_map_preview.py <dump.json> <out.png> [--crop x0,y0,x1,y1] [--scale n] [--grid] [--areas] [--under]
Crop is in tiles, counted from the bottom left as the game counts them. --grid numbers every tenth tile, --areas
tints each area so that what is indoors shows, --under shows the pipes and cables under the floors.
"""
import json
import os
import sys
from PIL import Image, ImageChops, ImageDraw

ICONS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "client", "public", "assets")
DIR_ORDER = [2, 1, 4, 8, 6, 10, 5, 9]
TILE = 32

_sheets = {}
_names = None


def sheet(icon):
    global _names
    if _names is None:
        index = json.load(open(os.path.join(ICONS, "icons", "_index.json")))
        _names = {p.lower(): p for p in index}
    clean = icon[:-4] if icon.lower().endswith(".dmi") else icon
    path = _names.get(clean.lower()) or _names.get("icons/" + clean.lower())
    if not path:
        return None
    if path not in _sheets:
        try:
            meta = json.load(open(os.path.join(ICONS, path + ".json")))
            _sheets[path] = (meta, Image.open(os.path.join(ICONS, path + ".png")).convert("RGBA"))
        except OSError:
            _sheets[path] = None
    return _sheets[path]


_frames = {}


def frame(icon, state, direction, or_any):
    key = (icon, state, direction, or_any)
    if key in _frames:
        return _frames[key]
    s = sheet(icon) if icon else None
    img = None
    if s:
        meta, png = s
        st = meta["states"].get(state)
        if st is None and or_any:
            st = meta["states"].get("")
        if st is not None:
            dirs = st.get("dirs", 1)
            d = 0
            if dirs == 4:
                d = 2 if direction & 4 else 3 if direction & 8 else 1 if direction & 1 else 0
            elif dirs > 4:
                d = DIR_ORDER.index(direction) if direction in DIR_ORDER else 0
            i = st["offset"] + d
            w, h, cols = meta["width"], meta["height"], meta["columns"]
            img = png.crop(((i % cols) * w, (i // cols) * h, (i % cols) * w + w, (i // cols) * h + h))
    _frames[key] = img
    return img


def tint(img, color):
    if not isinstance(color, str) or not color.startswith("#"):
        return img
    c = color[1:]
    if len(c) == 3:
        c = "".join(x + x for x in c)
    try:
        r, g, b = int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)
    except ValueError:
        return img
    a = int(c[6:8], 16) if len(c) >= 8 else 255
    if (r, g, b, a) == (255, 255, 255, 255):
        return img
    return ImageChops.multiply(img, Image.new("RGBA", img.size, (r, g, b, a)))


def main():
    args = sys.argv[1:]
    if len(args) < 2:
        print(__doc__)
        sys.exit(2)
    data = json.load(open(args[0]))
    out = args[1]
    crop = None
    scale = 1.0
    if "--crop" in args:
        crop = [int(n) for n in args[args.index("--crop") + 1].split(",")]
    if "--scale" in args:
        scale = float(args[args.index("--scale") + 1])
    W, H = data["w"], data["h"]
    x0, y0, x1, y1 = crop or [1, 1, W, H]
    cw, ch = (x1 - x0 + 1) * TILE, (y1 - y0 + 1) * TILE
    canvas = Image.new("RGBA", (cw, ch), (8, 8, 20, 255))

    parts = []
    # What runs under an intact floor isn't seen in the game: --under shows it
    floors = {(d["x"], d["y"]): d["t"] for d in data["drawn"] if d["t"].startswith("/turf")}
    under = "--under" in args
    for n, d in enumerate(data["drawn"]):
        x, y, a = d["x"], d["y"], d["a"]
        t = d["t"]
        if not under and (t.startswith("/obj/structure/cable") or (t.startswith("/obj/machinery/atmospherics/pipe") and "/hidden" in t)):
            if not floors.get((x, y), "").startswith("/turf/open/floor/plating"):
                continue
        if x < x0 - 3 or x > x1 + 3 or y < y0 - 3 or y > y1 + 3:
            continue
        is_turf = d["t"].startswith("/turf")
        depth = a.get("plane", -1) * 1000 + a.get("layer", 3) * 10 + (0 if is_turf else 0.5)
        px, py = a.get("px", 0) or 0, a.get("py", 0) or 0
        alpha = (a.get("alpha", 255) if a.get("alpha") is not None else 255) / 255
        if a.get("invisible"):
            alpha *= 0.6
        layers = [dict(icon=a.get("icon"), state=a.get("state", ""), dir=a.get("dir", 2), color=a.get("color"), layer=0, main=True)]
        layers += a.get("overlays") or []
        layers.sort(key=lambda l: l.get("layer") or 0)
        for l in layers:
            if l.get("plane") not in (None, -1, 0, a.get("plane", -1)) and not l.get("main"):
                # Glow and lighting planes: drawn like the rest, which is near enough for a preview
                pass
            img = frame(l.get("icon"), l.get("state", ""), l.get("dir") or a.get("dir", 2), bool(l.get("main")))
            if img is None:
                continue
            if l.get("crop"):
                cx, cy, cwid, chei = l["crop"]
                keep = Image.new("RGBA", img.size, (0, 0, 0, 0))
                keep.paste(img.crop((cx, cy, cx + cwid, cy + chei)), (cx, cy))
                img = keep
            if l.get("flip"):
                img = img.transpose(Image.FLIP_LEFT_RIGHT)
            turn = (a.get("turn") or 0) + (0 if l.get("main") else (l.get("turn") or 0))
            if turn:
                img = img.rotate(-turn, expand=False)
            # An atom's colour tints its overlays too, as BYOND has it
            img = tint(img, l.get("color") if l.get("color") else None)
            if not l.get("main"):
                img = tint(img, a.get("color"))
            la = alpha * ((255 if l.get("main") else (l.get("alpha", 255) if l.get("alpha") is not None else 255)) / 255)
            if la < 1:
                img = img.copy()
                img.putalpha(img.getchannel("A").point(lambda v: int(v * la)))
            d2 = depth + ((l["over"] - a.get("layer", 3)) * 10 if l.get("over") is not None else 0)
            ox = (x - x0) * TILE + px + (l.get("px") or 0) - (img.width - TILE) // 2 * 0
            oy = ch - (y - y0 + 1) * TILE - py - (l.get("py") or 0) - (img.height - TILE)
            parts.append((d2, -y, x, n, img, ox, oy))
    parts.sort(key=lambda p: p[:4])
    for _, _, _, _, img, ox, oy in parts:
        canvas.alpha_composite(img, (ox, oy)) if 0 <= ox and 0 <= oy and ox + img.width <= cw and oy + img.height <= ch else paste_clipped(canvas, img, ox, oy)

    draw = ImageDraw.Draw(canvas, "RGBA")
    if "--areas" in args:
        palette = [(255, 60, 60), (60, 255, 60), (60, 120, 255), (255, 220, 60), (255, 60, 255), (60, 255, 255), (255, 140, 40), (160, 90, 255)]
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                ai = data["areaAt"][(y - 1) * W + (x - 1)]
                if ai is None:
                    continue
                r, g, b = palette[ai % len(palette)]
                draw.rectangle([(x - x0) * TILE, ch - (y - y0 + 1) * TILE, (x - x0 + 1) * TILE - 1, ch - (y - y0) * TILE - 1], fill=(r, g, b, 50))
    if "--grid" in args:
        for x in range(x0, x1 + 1):
            if x % 5 == 0:
                X = (x - x0) * TILE
                draw.line([X, 0, X, ch], fill=(255, 255, 255, 70 if x % 10 else 140))
                if x % 10 == 0:
                    draw.text((X + 2, 2), str(x), fill=(255, 255, 0, 255))
        for y in range(y0, y1 + 1):
            if y % 5 == 0:
                Y = ch - (y - y0) * TILE
                draw.line([0, Y, cw, Y], fill=(255, 255, 255, 70 if y % 10 else 140))
                if y % 10 == 0:
                    draw.text((2, Y - 12), str(y), fill=(255, 255, 0, 255))
    if scale != 1:
        canvas = canvas.resize((max(1, int(cw * scale)), max(1, int(ch * scale))), Image.LANCZOS if scale < 1 else Image.NEAREST)
    canvas.convert("RGB").save(out)
    print(f"{out}: {canvas.width}x{canvas.height}")


def paste_clipped(canvas, img, ox, oy):
    l, t = max(0, -ox), max(0, -oy)
    r, b = min(img.width, canvas.width - ox), min(img.height, canvas.height - oy)
    if r <= l or b <= t:
        return
    canvas.alpha_composite(img.crop((l, t, r, b)), (ox + l, oy + t))


if __name__ == "__main__":
    main()
