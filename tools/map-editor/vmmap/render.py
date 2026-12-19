"""
Sprites for the map editor: the client's converted icon sheets (client/public/assets/<icon>.png and .json,
dmi2sheet.py's layout) cut into tk images, at the editor's zoom levels.
"""
import json
import os

from .model import ASSETS

# byond dir -> frame index inside a state (dmi2sheet order: S N E W SE SW NE NW)
DIR_INDEX = {2: 0, 1: 1, 4: 2, 8: 3, 6: 4, 10: 5, 5: 6, 9: 7}
# The zoom levels: (multiply, divide) for tk's integer PhotoImage zoom and subsample
ZOOMS = ((1, 4), (1, 2), (1, 1), (2, 1))
DEFAULT_ZOOM = 2
TILE = 32


def parse_colour(c):
    """A color var as (r, g, b): "#rrggbb" or "#rgb". None for no tint or anything else (color matrices)"""
    if not isinstance(c, str) or not c.startswith("#"):
        return None
    h = c[1:]
    if len(h) == 3:
        h = "".join(ch * 2 for ch in h)
    if len(h) not in (6, 8):
        return None
    try:
        rgb = (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))
    except ValueError:
        return None
    return None if rgb == (255, 255, 255) else rgb


def tile_size(zoom):
    mul, div = ZOOMS[zoom]
    return TILE * mul // div


class Sprites:
    """Cached tk images of icon states. Needs a Tk root to exist first."""

    def __init__(self, tk):
        self.tk = tk
        with open(os.path.join(ASSETS, "icons", "_index.json")) as f:
            self.index = {p.lower(): p for p in json.load(f)}
        self.sheets = {}
        self.metas = {}
        self.frames = {}
        self.colours = {}

    def icon_path(self, icon):
        if not isinstance(icon, str) or not icon:
            return None
        p = icon.replace(".dmi", "").lower()
        return self.index.get(p) or self.index.get("icons/" + p)

    def meta(self, ip):
        m = self.metas.get(ip)
        if m is None:
            try:
                with open(os.path.join(ASSETS, ip + ".json")) as f:
                    m = json.load(f)
            except OSError:
                m = {}
            self.metas[ip] = m
        return m

    def _base(self, ip, state, d):
        key = (ip, state, d, None)
        if key in self.frames:
            return self.frames[key]
        meta = self.meta(ip)
        s = meta.get("states", {}).get(state if isinstance(state, str) else "")
        if not s:
            # BYOND draws the "" state when the named one is missing
            s = meta.get("states", {}).get("")
        if not s:
            self.frames[key] = None
            return None
        if ip not in self.sheets:
            self.sheets[ip] = self.tk.PhotoImage(file=os.path.join(ASSETS, ip + ".png"))
        w, h, cols = meta["width"], meta["height"], meta["columns"]
        dirs = s.get("dirs", 1)
        di = DIR_INDEX.get(d, 0) if dirs > 1 else 0
        if di >= dirs:
            di = 0
        idx = s["offset"] + di
        x, y = (idx % cols) * w, (idx // cols) * h
        img = self.tk.PhotoImage(width=w, height=h)
        img.tk.call(img, "copy", self.sheets[ip], "-from", x, y, x + w, y + h, "-to", 0, 0)
        self.frames[key] = img
        return img

    def _tinted(self, ip, state, d, colour):
        """A frame multiplied by an atom's color var, as BYOND draws it"""
        key = (ip, state, d, None, colour)
        if key in self.frames:
            return self.frames[key]
        base = self._base(ip, state, d)
        rgb = parse_colour(colour)
        img = base
        if base is not None and rgb is not None:
            w, h = base.width(), base.height()
            img = self.tk.PhotoImage(width=w, height=h)
            img.tk.call(img, "copy", base)
            cr, cg, cb = rgb
            for y in range(h):
                for x in range(w):
                    if base.transparency_get(x, y):
                        continue
                    r, g, b = base.get(x, y)
                    img.put("#%02x%02x%02x" % (r * cr // 255, g * cg // 255, b * cb // 255), (x, y))
        self.frames[key] = img
        return img

    def get(self, icon, state, d, zoom, colour=None):
        """The first frame of a state facing a dir, at a zoom level, tinted by a color var.
        None if the icon or state doesn't exist"""
        ip = self.icon_path(icon)
        if not ip:
            return None
        if parse_colour(colour) is None:
            colour = None
        key = (ip, state, d, zoom, colour)
        if key in self.frames:
            return self.frames[key]
        base = self._tinted(ip, state, d, colour) if colour else self._base(ip, state, d)
        img = None
        if base is not None:
            mul, div = ZOOMS[zoom]
            img = base
            if mul > 1:
                img = img.zoom(mul)
            if div > 1:
                img = img.subsample(div)
        self.frames[key] = img
        return img

    def colour(self, icon, state, d):
        """One colour for a sprite, for the minimap: its middle pixel, or the first opaque one along the diagonal"""
        ip = self.icon_path(icon)
        key = (ip, state, d)
        if key in self.colours:
            return self.colours[key]
        out = None
        base = self._base(ip, state, d) if ip else None
        if base is not None:
            w, h = base.width(), base.height()
            for i in [w // 2] + list(range(0, min(w, h), 4)):
                try:
                    if base.transparency_get(i, i):
                        continue
                    r, g, b = base.get(i, i)
                    out = "#%02x%02x%02x" % (r, g, b)
                    break
                except Exception:
                    continue
        self.colours[key] = out
        return out
