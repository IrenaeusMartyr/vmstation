"""
The map editor's data: the type tree the server uses, maps in the converted json format
(server/data/maps/**.json), and every edit as an undoable operation. No tkinter here, so the
selftest runs headless.
"""
import copy
import json
import re
import os
import subprocess

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
TYPES_DIR = os.path.join(ROOT, "server", "data", "types")
ASSETS = os.path.join(ROOT, "client", "public", "assets")
MAPS_DIR = os.path.join(ROOT, "server", "data", "maps")
SERVER_DIR = os.path.join(ROOT, "server")
# The types the server defines in code, written by dump_types.ts (generated, not tracked)
CODE_TYPES = os.path.join(ROOT, "tools", "map-editor", "code_types.json")
DUMP_SCRIPT = os.path.join(ROOT, "tools", "map-editor", "dump_types.ts")

# The kinds of atom on a tile, in the order the json keeps them: objs and mobs, then the turf, then the area
OBJ, TURF, AREA = "obj", "turf", "area"
# Key characters, as the dmm uses them (dmm2json.py keeps them)
KEY_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
# Undo history length, in operations
HISTORY_LIMIT = 200


def kind_of(path):
    if path.startswith("/turf"):
        return TURF
    if path.startswith("/area"):
        return AREA
    return OBJ


def is_subtype(path, parent):
    return path == parent or path.startswith(parent.rstrip("/") + "/")


# ---------------------------------------------------------------- types ----
def _hex(r, g, b):
    return "#%02x%02x%02x" % (r, g, b)


# atmos/pipes.ts HELPERS: colour name -> (colour, name)
PIPE_COLOURS = {
    "general": (None, None),
    "yellow": (_hex(255, 198, 0), None),
    "cyan": (_hex(0, 255, 249), None),
    "green": (_hex(30, 255, 0), None),
    "orange": (_hex(255, 129, 25), None),
    "purple": (_hex(128, 0, 182), None),
    "dark": (_hex(69, 69, 69), None),
    "brown": (_hex(178, 100, 56), None),
    "violet": (_hex(64, 0, 128), None),
    "scrubbers": (_hex(255, 0, 0), "scrubbers pipe"),
    "supply": (_hex(0, 0, 255), "air supply pipe"),
    "supplymain": (_hex(130, 43, 255), "main air supply pipe"),
}
PIPE_ICONBASE = {"simple": "pipe11", "manifold": "manifold", "manifold4w": "manifold4w"}
PIPE_HELPER = re.compile(r"^/obj/machinery/atmospherics/pipe/(simple|manifold4w|manifold)/(\w+?)(?:/(visible|hidden))?(?:/layer([13]))?$")
GAS_PIPE_VISIBLE_LAYER = 2.47


class TypeTree:
    """The typetree json the server uses. Only atoms are needed, so the datum/ folder is skipped."""

    def __init__(self, types_dir=TYPES_DIR):
        self.types = {}
        for root, dirs, files in os.walk(types_dir):
            dirs[:] = sorted(d for d in dirs if not (root == types_dir and d == "datum"))
            for fn in sorted(files):
                if fn.endswith(".json") and not fn.startswith("_"):
                    with open(os.path.join(root, fn)) as f:
                        self.types.update(json.load(f))
        self._resolved = {}
        self._children = None
        self.load_code_types()

    def load_code_types(self):
        """Adds the server's code-defined types (defineType, patchType) from code_types.json, if it was dumped"""
        try:
            with open(CODE_TYPES) as f:
                self.types.update(json.load(f))
        except (OSError, ValueError):
            return False
        self._resolved = {}
        self._children = None
        return True

    def exists(self, path):
        return path in self.types or self._fallback(path)

    def _fallback(self, path):
        """The server's addTypeFallback types (atmos/pipes.ts): the pipe colour, visibility and layer helpers
        like /pipe/simple/supply/hidden/layer1, which have no typetree entry. Adds the type when it matches."""
        m = PIPE_HELPER.match(path) if isinstance(path, str) else None
        if not m:
            return False
        shape, colour_name, vis, layer = m.groups()
        helper = PIPE_COLOURS.get(colour_name)
        if helper is None:
            return False
        colour, name = helper
        parent = path.rsplit("/", 1)[0]
        v = {}
        if not vis:
            v["pipeColor"] = colour
            v["color"] = colour
            if name:
                v["name"] = name
        elif not layer:
            if vis == "visible":
                v["level"] = 2
                v["layer"] = GAS_PIPE_VISIBLE_LAYER
            else:
                v["level"] = 1
        else:
            v["pipingLayer"] = int(layer)
            v["iconState"] = "%s-%s" % (PIPE_ICONBASE[shape], layer)
        if not self.exists(parent):
            parent = "/obj/machinery/atmospherics/pipe/" + shape
        self.types[path] = {"vars": v, "parent": parent}
        return True

    def parent_of(self, path):
        if path not in self.types:
            self._fallback(path)
        d = self.types.get(path)
        if d and d.get("parent"):
            return d["parent"]
        return path.rsplit("/", 1)[0] if path.count("/") > 1 else None

    def vars(self, path):
        """Every var of a type with its parents' defaults, as the server resolves them"""
        hit = self._resolved.get(path)
        if hit is not None:
            return hit
        chain = []
        cur = path
        while cur:
            chain.insert(0, cur)
            cur = self.parent_of(cur)
        out = {}
        for t in chain:
            out.update((self.types.get(t) or {}).get("vars", {}))
        self._resolved[path] = out
        return out

    def placeable(self):
        return sorted(p for p in self.types if p.startswith(("/obj", "/turf", "/area", "/mob")))

    def children(self, path):
        """The direct subtypes of a path, for the type tree view"""
        if self._children is None:
            self._children = {}
            for p in self.placeable():
                parent = p.rsplit("/", 1)[0] if p.count("/") > 1 else ""
                self._children.setdefault(parent, []).append(p)
        return self._children.get(path, [])

    def roots(self):
        return [p for p in ("/area", "/mob", "/obj", "/turf") if p in self.types or self.children(p)]


def _newest_mtime(*dirs):
    newest = 0.0
    for d in dirs:
        for root, _dirs, files in os.walk(d):
            for fn in files:
                if fn.endswith((".ts", ".json")):
                    newest = max(newest, os.path.getmtime(os.path.join(root, fn)))
    return newest


def code_types_stale():
    """True when code_types.json is missing or older than the server's code or typetree"""
    try:
        made = os.path.getmtime(CODE_TYPES)
    except OSError:
        return True
    return made < max(_newest_mtime(os.path.join(SERVER_DIR, "src"), TYPES_DIR), os.path.getmtime(DUMP_SCRIPT))


def dump_code_types():
    """Runs dump_types.ts with the server's tsx. Returns an error message, or None when it worked"""
    try:
        r = subprocess.run(["npx", "tsx", DUMP_SCRIPT], cwd=SERVER_DIR, capture_output=True, text=True, timeout=300)
    except (OSError, subprocess.TimeoutExpired) as e:
        return str(e)
    if r.returncode != 0:
        lines = (r.stderr or r.stdout).strip().splitlines()
        return lines[-1] if lines else "exit %d" % r.returncode
    return None


def atom_vars(tree, atom):
    """An instance's vars: the type's defaults with the instance's own on top"""
    v = dict(tree.vars(atom["type"]))
    v.update(atom.get("vars", {}))
    return v


# ---------------------------------------------------------------- maps -----
class MapData:
    """A map as a grid of atom lists: levels[z][y][x], y=0 the TOP row (as the json keeps it)."""

    def __init__(self, name, width, height, levels, path=None):
        self.name = name
        self.width = width
        self.height = height
        self.levels = levels
        self.path = path
        self.dirty = False

    @classmethod
    def load(cls, path):
        with open(path) as f:
            raw = json.load(f)
        keys = raw["keys"]
        levels = []
        for rows in raw["levels"]:
            levels.append([[copy.deepcopy(keys[k]) if k in keys else [] for k in row.split(" ")] for row in rows])
        return cls(raw["name"], raw["size"][0], raw["size"][1], levels, path)

    @classmethod
    def new(cls, name, width, height, depth, turf, area):
        levels = [[[[{"type": turf}, {"type": area}] for _ in range(width)] for _ in range(height)] for _ in range(depth)]
        m = cls(name, width, height, levels)
        m.dirty = True
        return m

    @property
    def depth(self):
        return len(self.levels)

    def tile(self, z, x, y):
        return self.levels[z][y][x]

    def in_bounds(self, x, y):
        return 0 <= x < self.width and 0 <= y < self.height

    def dm_coords(self, x, y, z):
        """The game's coordinates: 1-based, y counted from the bottom"""
        return x + 1, self.height - y, z + 1

    def unknown_types(self, tree):
        seen = set()
        for grid in self.levels:
            for row in grid:
                for atoms in row:
                    for a in atoms:
                        if not tree.exists(a["type"]):
                            seen.add(a["type"])
        return sorted(seen)

    def to_json(self):
        """The json text: identical tiles share a key (aa, ab, ... like the dmm), one atom per line, one row per line"""
        table = {}
        order = []
        levels_out = []

        def key_for(n):
            width = 2
            while len(KEY_ALPHABET) ** width <= n:
                width += 1
            s = ""
            for _ in range(width):
                s = KEY_ALPHABET[n % len(KEY_ALPHABET)] + s
                n //= len(KEY_ALPHABET)
            return s

        for grid in self.levels:
            rows = []
            for row in grid:
                ks = []
                for atoms in row:
                    sig = json.dumps(atoms, sort_keys=True)
                    k = table.get(sig)
                    if k is None:
                        k = table[sig] = key_for(len(order))
                        order.append((k, atoms))
                    ks.append(k)
                rows.append(" ".join(ks))
            levels_out.append(rows)
        out = ["{\n", '  "name": %s,\n' % json.dumps(self.name), '  "size": %s,\n' % json.dumps([self.width, self.height, self.depth]), '  "keys": {\n']
        for i, (k, atoms) in enumerate(order):
            out.append("    %s: [\n" % json.dumps(k))
            for j, a in enumerate(atoms):
                out.append("      %s%s\n" % (json.dumps(a, ensure_ascii=False), "," if j < len(atoms) - 1 else ""))
            out.append("    ]%s\n" % ("," if i < len(order) - 1 else ""))
        out.append("  },\n")
        out.append('  "levels": [\n')
        for zi, rows in enumerate(levels_out):
            out.append("    [\n")
            for ri, row in enumerate(rows):
                out.append("      %s%s\n" % (json.dumps(row), "," if ri < len(rows) - 1 else ""))
            out.append("    ]%s\n" % ("," if zi < len(levels_out) - 1 else ""))
        out.append("  ]\n}\n")
        return "".join(out)

    def save(self, path=None):
        path = path or self.path
        if not path:
            raise ValueError("no path to save to")
        text = self.to_json()
        tmp = path + ".tmp"
        with open(tmp, "w") as f:
            f.write(text)
        os.replace(tmp, path)
        self.path = path
        self.dirty = False


# ---------------------------------------------------------------- tiles ----
def place(atoms, path, vars_=None):
    """A type put on a tile: a turf or an area replaces the tile's, anything else goes on top of the objs"""
    atom = {"type": path}
    if vars_:
        atom["vars"] = copy.deepcopy(vars_)
    k = kind_of(path)
    objs = [a for a in atoms if kind_of(a["type"]) == OBJ]
    turfs = [a for a in atoms if kind_of(a["type"]) == TURF]
    areas = [a for a in atoms if kind_of(a["type"]) == AREA]
    if k == TURF:
        return objs + [atom] + areas
    if k == AREA:
        return objs + turfs + [atom]
    return objs + [atom] + turfs + areas


def erase_top(atoms):
    """The topmost obj taken off (never the turf or the area: place another to replace those)"""
    for i in range(len(atoms) - 1, -1, -1):
        if kind_of(atoms[i]["type"]) == OBJ:
            return atoms[:i] + atoms[i + 1:]
    return atoms


def erase_objs(atoms):
    return [a for a in atoms if kind_of(a["type"]) != OBJ]


def matches(atom, path, subtypes=True, vars_=None):
    if not (is_subtype(atom["type"], path) if subtypes else atom["type"] == path):
        return False
    if vars_:
        own = atom.get("vars", {})
        return all(own.get(k) == v for k, v in vars_.items())
    return True


class Rect:
    """Tiles x0..x1, y0..y1 inclusive on one level"""

    def __init__(self, z, x0, y0, x1, y1):
        self.z = z
        self.x0, self.x1 = min(x0, x1), max(x0, x1)
        self.y0, self.y1 = min(y0, y1), max(y0, y1)

    @property
    def width(self):
        return self.x1 - self.x0 + 1

    @property
    def height(self):
        return self.y1 - self.y0 + 1

    def tiles(self):
        for y in range(self.y0, self.y1 + 1):
            for x in range(self.x0, self.x1 + 1):
                yield x, y

    def __contains__(self, xy):
        return self.x0 <= xy[0] <= self.x1 and self.y0 <= xy[1] <= self.y1


# ---------------------------------------------------------------- edits ----
class Edit:
    """One undoable operation: the tiles it changed, before and after, or a whole-map change"""

    def __init__(self, label):
        self.label = label
        self.tiles = {}
        self.map_before = None
        self.map_after = None

    def empty(self):
        return not self.tiles and self.map_before is None


class Editor:
    """A map and its undo history. Every change goes through here so it can be undone and redone."""

    def __init__(self, data):
        self.map = data
        self.undo_stack = []
        self.redo_stack = []
        self._open = None
        self.listeners = []

    # ---- history ----
    def begin(self, label):
        if self._open is None:
            self._open = Edit(label)
        return self._open

    def commit(self):
        e = self._open
        self._open = None
        if e is None or e.empty():
            return None
        self.undo_stack.append(e)
        if len(self.undo_stack) > HISTORY_LIMIT:
            self.undo_stack.pop(0)
        self.redo_stack.clear()
        self.map.dirty = True
        return e

    def set_tile(self, z, x, y, atoms):
        m = self.map
        old = m.levels[z][y][x]
        if old == atoms:
            return False
        auto = self._open is None
        e = self.begin("edit")
        key = (z, x, y)
        if key not in e.tiles:
            e.tiles[key] = [copy.deepcopy(old), None]
        e.tiles[key][1] = copy.deepcopy(atoms)
        m.levels[z][y][x] = atoms
        self._notify([key])
        if auto:
            self.commit()
        return True

    def _notify(self, keys):
        for fn in self.listeners:
            fn(keys)

    def _snapshot(self):
        m = self.map
        return (m.name, m.width, m.height, copy.deepcopy(m.levels))

    def _restore(self, snap):
        m = self.map
        m.name, m.width, m.height, levels = snap
        m.levels = copy.deepcopy(levels)
        self._notify(None)

    def undo(self):
        if not self.undo_stack:
            return None
        e = self.undo_stack.pop()
        if e.map_before is not None:
            self._restore(e.map_before)
        else:
            for (z, x, y), (before, _after) in e.tiles.items():
                self.map.levels[z][y][x] = copy.deepcopy(before)
            self._notify(list(e.tiles))
        self.redo_stack.append(e)
        self.map.dirty = True
        return e

    def redo(self):
        if not self.redo_stack:
            return None
        e = self.redo_stack.pop()
        if e.map_after is not None:
            self._restore(e.map_after)
        else:
            for (z, x, y), (_before, after) in e.tiles.items():
                self.map.levels[z][y][x] = copy.deepcopy(after)
            self._notify(list(e.tiles))
        self.undo_stack.append(e)
        self.map.dirty = True
        return e

    # ---- tile operations ----
    def place(self, z, x, y, path, vars_=None):
        return self.set_tile(z, x, y, place(self.map.tile(z, x, y), path, vars_))

    def erase_top(self, z, x, y):
        return self.set_tile(z, x, y, erase_top(self.map.tile(z, x, y)))

    def fill(self, rect, path, vars_=None):
        """Every tile of the rect gets the type (turfs and areas replace, objs stack once per tile)"""
        self.begin("fill %s" % path)
        for x, y in rect.tiles():
            self.place(rect.z, x, y, path, vars_)
        return self.commit()

    def clear(self, rect, objs_only=True):
        self.begin("delete")
        for x, y in rect.tiles():
            self.set_tile(rect.z, x, y, erase_objs(self.map.tile(rect.z, x, y)) if objs_only else [])
        return self.commit()

    def copy(self, rect):
        """The rect's tiles, for paste"""
        return [[copy.deepcopy(self.map.tile(rect.z, x, y)) for x in range(rect.x0, rect.x1 + 1)] for y in range(rect.y0, rect.y1 + 1)]

    def paste(self, clip, z, x0, y0, objs_only=False):
        """A copied block with its top left at x0,y0. With objs_only the objs go on top of what's there"""
        self.begin("paste")
        for dy, row in enumerate(clip):
            for dx, atoms in enumerate(row):
                x, y = x0 + dx, y0 + dy
                if not self.map.in_bounds(x, y):
                    continue
                if objs_only:
                    here = self.map.tile(z, x, y)
                    new = [a for a in atoms if kind_of(a["type"]) == OBJ]
                    self.set_tile(z, x, y, [a for a in here if kind_of(a["type"]) == OBJ] + copy.deepcopy(new) + [a for a in here if kind_of(a["type"]) != OBJ])
                else:
                    self.set_tile(z, x, y, copy.deepcopy(atoms))
        return self.commit()

    def find(self, path, subtypes=True, vars_=None, z=None):
        """Every instance of a type: (z, x, y, index)"""
        out = []
        for zi, grid in enumerate(self.map.levels):
            if z is not None and zi != z:
                continue
            for y, row in enumerate(grid):
                for x, atoms in enumerate(row):
                    for i, a in enumerate(atoms):
                        if matches(a, path, subtypes, vars_):
                            out.append((zi, x, y, i))
        return out

    def replace(self, path, new_path, subtypes=False, keep_vars=True, rect=None):
        """Every instance of a type turned into another, keeping its vars if asked; turfs and areas only become their own kind"""
        if kind_of(path) != kind_of(new_path):
            raise ValueError("a %s can only be replaced by a %s" % (kind_of(path), kind_of(path)))
        self.begin("replace %s" % path)
        n = 0
        for zi, x, y, _i in self.find(path, subtypes, None, rect.z if rect else None):
            if rect and (x, y) not in rect:
                continue
            atoms = copy.deepcopy(self.map.tile(zi, x, y))
            for a in atoms:
                if matches(a, path, subtypes):
                    a["type"] = new_path
                    if not keep_vars:
                        a.pop("vars", None)
                    n += 1
            self.set_tile(zi, x, y, atoms)
        self.commit()
        return n

    def delete_all(self, path, subtypes=False, rect=None):
        """Every instance of an obj type taken off"""
        if kind_of(path) != OBJ:
            raise ValueError("turfs and areas are replaced, not deleted")
        self.begin("delete %s" % path)
        n = 0
        for zi, grid in enumerate(self.map.levels):
            if rect and zi != rect.z:
                continue
            for y, row in enumerate(grid):
                for x, atoms in enumerate(row):
                    if rect and (x, y) not in rect:
                        continue
                    kept = [a for a in atoms if not matches(a, path, subtypes)]
                    if len(kept) != len(atoms):
                        n += len(atoms) - len(kept)
                        self.set_tile(zi, x, y, kept)
        self.commit()
        return n

    def set_vars(self, z, x, y, index, vars_):
        atoms = copy.deepcopy(self.map.tile(z, x, y))
        if vars_:
            atoms[index]["vars"] = vars_
        else:
            atoms[index].pop("vars", None)
        return self.set_tile(z, x, y, atoms)

    def move_in_stack(self, z, x, y, index, delta):
        atoms = list(self.map.tile(z, x, y))
        j = index + delta
        if not (0 <= j < len(atoms)) or kind_of(atoms[index]["type"]) != OBJ or kind_of(atoms[j]["type"]) != OBJ:
            return False
        atoms[index], atoms[j] = atoms[j], atoms[index]
        return self.set_tile(z, x, y, atoms)

    # ---- whole-map operations ----
    def resize(self, width, height, depth, anchor_x=0.0, anchor_y=0.0, turf="/turf/open/space/basic", area="/area/space"):
        """A new size. anchor 0..1 says where the old map sits (0,0 top left, 0.5,0.5 centred); new tiles are the given turf and area"""
        m = self.map
        e = self.begin("resize")
        e.map_before = self._snapshot()
        ox = int(round((width - m.width) * anchor_x))
        oy = int(round((height - m.height) * anchor_y))
        levels = []
        for z in range(depth):
            grid = []
            for y in range(height):
                row = []
                for x in range(width):
                    sx, sy = x - ox, y - oy
                    if z < m.depth and 0 <= sx < m.width and 0 <= sy < m.height:
                        row.append(m.levels[z][sy][sx])
                    else:
                        row.append([{"type": turf}, {"type": area}])
                grid.append(row)
            levels.append(grid)
        m.levels, m.width, m.height = levels, width, height
        e.map_after = self._snapshot()
        self._notify(None)
        return self.commit()

    def rename(self, name):
        e = self.begin("rename")
        e.map_before = self._snapshot()
        self.map.name = name
        e.map_after = self._snapshot()
        return self.commit()
