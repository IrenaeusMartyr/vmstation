#!/usr/bin/env python3
"""
/vm/station map editor. edits the converted map json files (server/data/maps/**.json) with the real
game sprites. pure python stdlib (tkinter), no pip install needed.

usage:
  python3 tools/map-editor/mapedit.py [path/to/map.json]
  python3 tools/map-editor/mapedit.py --selftest     # headless load/edit/save roundtrip check

controls:
  left click / drag   do the current tool (inspect, place, erase, pick)
  right click         inspect the tile
  middle drag         pan (scrollbars and mouse wheel work too, shift+wheel scrolls sideways)
  ctrl+z / ctrl+s     undo / save
  ctrl+f              jump to the type search box

placing a /turf replaces the turf, placing an /area repaints the area, anything else gets added on top.
this is basically StrongDMM if StrongDMM was written in an afternoon. be nice to it
"""
import json
import os
import sys
import copy

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TYPES_DIR = os.path.join(ROOT, "server", "data", "types")
ASSETS = os.path.join(ROOT, "client", "public", "assets")
MAPS_DIR = os.path.join(ROOT, "server", "data", "maps")
TILE = 32
# byond dir -> frame index inside a state (dmi2sheet order: S N E W SE SW NE NW)
DIR_INDEX = {2: 0, 1: 1, 4: 2, 8: 3, 6: 4, 10: 5, 5: 6, 9: 7}


# ---------------------------------------------------------------- data ----
class TypeTree:
    """the typetree json the server uses. only atoms are needed, so the datum/ folder is skipped"""

    def __init__(self):
        self.types = {}
        for root, dirs, files in os.walk(TYPES_DIR):
            dirs[:] = sorted(d for d in dirs if not (root == TYPES_DIR and d == "datum"))
            for fn in sorted(files):
                if fn.endswith(".json") and not fn.startswith("_"):
                    with open(os.path.join(root, fn)) as f:
                        self.types.update(json.load(f))
        self._resolved = {}

    def exists(self, path):
        return path in self.types

    def vars(self, path):
        hit = self._resolved.get(path)
        if hit is not None:
            return hit
        chain = []
        cur = path
        while cur:
            chain.insert(0, cur)
            d = self.types.get(cur)
            cur = d.get("parent") if d else (cur.rsplit("/", 1)[0] if cur.count("/") > 1 else None)
        out = {}
        for t in chain:
            out.update((self.types.get(t) or {}).get("vars", {}))
        self._resolved[path] = out
        return out

    def placeable(self):
        return sorted(p for p in self.types if p.startswith(("/obj", "/turf", "/area", "/mob")))


class MapData:
    """a map as a grid of atom lists. levels[z][y][x], y=0 is the TOP row (same as the json)"""

    def __init__(self, path):
        self.path = path
        with open(path) as f:
            raw = json.load(f)
        self.name = raw["name"]
        self.width, self.height = raw["size"][0], raw["size"][1]
        keys = raw["keys"]
        self.levels = []
        for rows in raw["levels"]:
            grid = []
            for row in rows:
                grid.append([copy.deepcopy(keys[k]) if k in keys else [] for k in row.split(" ")])
            self.levels.append(grid)
        self.dirty = False

    def tile(self, z, x, y):
        return self.levels[z][y][x]

    def save(self, path=None):
        path = path or self.path
        # regenerate the key table. identical tiles share a key, keys are aa, ab, ... like the dmm
        table = {}
        order = []
        alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
        levels_out = []

        def key_for(n):
            width = 2
            while len(alphabet) ** width <= n:
                width += 1
            s = ""
            for _ in range(width):
                s = alphabet[n % len(alphabet)] + s
                n //= len(alphabet)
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
        # same layout as port-scripts/dmm2json.py: one atom per line, one row per line
        with open(path, "w") as f:
            f.write("{\n")
            f.write('  "name": %s,\n' % json.dumps(self.name))
            f.write('  "size": %s,\n' % json.dumps([self.width, self.height, len(self.levels)]))
            f.write('  "keys": {\n')
            for i, (k, atoms) in enumerate(order):
                f.write("    %s: [\n" % json.dumps(k))
                for j, a in enumerate(atoms):
                    f.write("      %s%s\n" % (json.dumps(a, ensure_ascii=False), "," if j < len(atoms) - 1 else ""))
                f.write("    ]%s\n" % ("," if i < len(order) - 1 else ""))
            f.write("  },\n")
            f.write('  "levels": [\n')
            for zi, rows in enumerate(levels_out):
                f.write("    [\n")
                for ri, row in enumerate(rows):
                    f.write("      %s%s\n" % (json.dumps(row), "," if ri < len(rows) - 1 else ""))
                f.write("    ]%s\n" % ("," if zi < len(levels_out) - 1 else ""))
            f.write("  ]\n}\n")
        self.path = path
        self.dirty = False


def kind_of(path):
    return "turf" if path.startswith("/turf") else "area" if path.startswith("/area") else "obj"


def place(atoms, path, vars_=None):
    """put a type on a tile. turfs and areas replace, everything else stacks. returns the new list"""
    atom = {"type": path}
    if vars_:
        atom["vars"] = vars_
    k = kind_of(path)
    if k in ("turf", "area"):
        out = [a for a in atoms if kind_of(a["type"]) != k]
        # keep the original order: objs, then turf, then area
        if k == "turf":
            areas = [a for a in out if kind_of(a["type"]) == "area"]
            out = [a for a in out if kind_of(a["type"]) == "obj"] + [atom] + areas
        else:
            out.append(atom)
        return out
    objs = [a for a in atoms if kind_of(a["type"]) == "obj"]
    rest = [a for a in atoms if kind_of(a["type"]) != "obj"]
    return objs + [atom] + rest


def erase_top(atoms):
    """removes the topmost obj (never the turf/area, use place for those)"""
    for i in range(len(atoms) - 1, -1, -1):
        if kind_of(atoms[i]["type"]) == "obj":
            return atoms[:i] + atoms[i + 1:]
    return atoms


# ---------------------------------------------------------------- gui -----
def run_gui(start_path):
    import tkinter as tk
    from tkinter import ttk, filedialog, messagebox, simpledialog

    tree = TypeTree()
    with open(os.path.join(ASSETS, "icons", "_index.json")) as f:
        icon_index = {p.lower(): p for p in json.load(f)}

    root = tk.Tk()
    root.title("/vm/station map editor")
    root.geometry("1400x900")

    state = {"map": None, "z": 0, "zoom": 1, "tool": "inspect", "sel": (None, None), "undo": [], "areas": False}
    sheets = {}
    frames = {}
    metas = {}

    def icon_path(icon):
        if not isinstance(icon, str):
            return None
        p = icon.replace(".dmi", "").lower()
        return icon_index.get(p)

    def sprite(icon, st, d, zoom):
        """the first frame of a state as a tk image, cached. None if it doesnt exist"""
        ip = icon_path(icon)
        if not ip:
            return None
        key = (ip, st, d, zoom)
        if key in frames:
            return frames[key]
        meta = metas.get(ip)
        if meta is None:
            try:
                with open(os.path.join(ASSETS, ip + ".json")) as f:
                    meta = json.load(f)
            except OSError:
                meta = {}
            metas[ip] = meta
        s = meta.get("states", {}).get(st if isinstance(st, str) else "")
        if not s:
            frames[key] = None
            return None
        if ip not in sheets:
            sheets[ip] = tk.PhotoImage(file=os.path.join(ASSETS, ip + ".png"))
        w, h, cols = meta["width"], meta["height"], meta["columns"]
        idx = s["offset"] + (DIR_INDEX.get(d, 0) if s.get("dirs", 1) > 1 else 0)
        if s.get("dirs", 1) == 4 and DIR_INDEX.get(d, 0) > 3:
            idx = s["offset"]
        x, y = (idx % cols) * w, (idx // cols) * h
        img = tk.PhotoImage(width=w, height=h)
        img.tk.call(img, "copy", sheets[ip], "-from", x, y, x + w, y + h, "-to", 0, 0)
        if zoom == 2:
            img = img.subsample(2)
        frames[key] = img
        return img

    # ---- layout ----
    main = ttk.Frame(root)
    main.pack(fill="both", expand=True)
    canvas_frame = ttk.Frame(main)
    canvas_frame.pack(side="left", fill="both", expand=True)
    canvas = tk.Canvas(canvas_frame, background="#111", highlightthickness=0)
    hbar = ttk.Scrollbar(canvas_frame, orient="horizontal", command=lambda *a: (canvas.xview(*a), redraw()))
    vbar = ttk.Scrollbar(canvas_frame, orient="vertical", command=lambda *a: (canvas.yview(*a), redraw()))
    canvas.configure(xscrollcommand=hbar.set, yscrollcommand=vbar.set)
    hbar.pack(side="bottom", fill="x")
    vbar.pack(side="right", fill="y")
    canvas.pack(side="left", fill="both", expand=True)

    side = ttk.Frame(main, width=380)
    side.pack(side="right", fill="y")
    side.pack_propagate(False)

    tools = ttk.LabelFrame(side, text="Tool")
    tools.pack(fill="x", padx=4, pady=4)
    tool_var = tk.StringVar(value="inspect")
    for t, label in (("inspect", "Inspect"), ("place", "Place"), ("erase", "Erase top obj"), ("pick", "Pick type")):
        ttk.Radiobutton(tools, text=label, value=t, variable=tool_var, command=lambda: state.update(tool=tool_var.get())).pack(side="left", padx=2)

    opts = ttk.Frame(side)
    opts.pack(fill="x", padx=4)
    ttk.Label(opts, text="z:").pack(side="left")
    z_var = tk.IntVar(value=1)
    z_spin = ttk.Spinbox(opts, from_=1, to=1, width=3, textvariable=z_var, command=lambda: (state.update(z=z_var.get() - 1), full_redraw()))
    z_spin.pack(side="left")
    zoom_var = tk.BooleanVar(value=False)
    ttk.Checkbutton(opts, text="zoom out", variable=zoom_var, command=lambda: (state.update(zoom=2 if zoom_var.get() else 1), full_redraw())).pack(side="left", padx=6)
    area_var = tk.BooleanVar(value=False)
    ttk.Checkbutton(opts, text="show areas", variable=area_var, command=lambda: (state.update(areas=area_var.get()), full_redraw())).pack(side="left")

    search = ttk.LabelFrame(side, text="Types (ctrl+f)")
    search.pack(fill="both", expand=True, padx=4, pady=4)
    q_var = tk.StringVar()
    q_entry = ttk.Entry(search, textvariable=q_var)
    q_entry.pack(fill="x")
    types_list = tk.Listbox(search, height=18, exportselection=False)
    types_list.pack(fill="both", expand=True)
    all_types = tree.placeable()
    selected_type = tk.StringVar(value="")
    ttk.Label(search, textvariable=selected_type, foreground="#06c").pack(fill="x")

    def refilter(*_):
        q = q_var.get().lower().strip()
        types_list.delete(0, "end")
        n = 0
        for p in all_types:
            if not q or q in p.lower() or q in str(tree.vars(p).get("name", "")).lower():
                types_list.insert("end", p)
                n += 1
                if n >= 2000:
                    break

    def pick_type(*_):
        sel = types_list.curselection()
        if sel:
            selected_type.set(types_list.get(sel[0]))
            tool_var.set("place")
            state["tool"] = "place"

    q_var.trace_add("write", refilter)
    types_list.bind("<<ListboxSelect>>", pick_type)
    refilter()

    tile_box = ttk.LabelFrame(side, text="Tile")
    tile_box.pack(fill="both", padx=4, pady=4)
    tile_label = ttk.Label(tile_box, text="-")
    tile_label.pack(fill="x")
    contents = tk.Listbox(tile_box, height=8, exportselection=False)
    contents.pack(fill="both", expand=True)
    btns = ttk.Frame(tile_box)
    btns.pack(fill="x")

    status = ttk.Label(root, text="open a map with File > Open", anchor="w")
    status.pack(fill="x", side="bottom")

    # ---- drawing ----
    def ts():
        return TILE // state["zoom"]

    def layer_of(atom):
        v = tree.vars(atom["type"])
        try:
            return float(atom.get("vars", {}).get("layer", v.get("layer", 3)))
        except (TypeError, ValueError):
            return 3.0

    def draw_tile(x, y):
        m = state["map"]
        tag = "t%d_%d" % (x, y)
        canvas.delete(tag)
        atoms = m.tile(state["z"], x, y)
        px, py = x * ts(), y * ts()
        drawn = False
        for a in sorted(atoms, key=lambda a: (0 if kind_of(a["type"]) == "turf" else 1, layer_of(a))):
            k = kind_of(a["type"])
            if k == "area":
                continue
            v = dict(tree.vars(a["type"]))
            v.update(a.get("vars", {}))
            img = sprite(v.get("icon"), v.get("iconState", ""), v.get("dir", 2), state["zoom"])
            if img is None:
                if k == "turf":
                    canvas.create_rectangle(px, py, px + ts(), py + ts(), fill="#303030", outline="", tags=(tag,))
                    drawn = True
                continue
            ox = int(v.get("pixelX", 0) or 0) // state["zoom"]
            oy = int(v.get("pixelY", 0) or 0) // state["zoom"]
            canvas.create_image(px + ox, py + ts() - img.height() - oy, image=img, anchor="nw", tags=(tag,))
            drawn = True
        if state["areas"]:
            area = next((a["type"] for a in atoms if kind_of(a["type"]) == "area"), "")
            h = abs(hash(area)) % 0xFFFFFF
            canvas.create_rectangle(px, py, px + ts(), py + ts(), fill="#%06x" % h, stipple="gray25", outline="", tags=(tag,))
        if not drawn:
            canvas.create_rectangle(px, py, px + ts(), py + ts(), fill="#000", outline="", tags=(tag,))
        sx, sy = state["sel"]
        if (sx, sy) == (x, y):
            canvas.create_rectangle(px, py, px + ts() - 1, py + ts() - 1, outline="#ff0", width=2, tags=(tag,))

    drawn_tiles = set()

    def redraw(*_):
        m = state["map"]
        if not m:
            return
        x0 = max(0, int(canvas.canvasx(0)) // ts())
        y0 = max(0, int(canvas.canvasy(0)) // ts())
        x1 = min(m.width - 1, int(canvas.canvasx(canvas.winfo_width())) // ts() + 1)
        y1 = min(m.height - 1, int(canvas.canvasy(canvas.winfo_height())) // ts() + 1)
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                if (x, y) not in drawn_tiles:
                    draw_tile(x, y)
                    drawn_tiles.add((x, y))

    def full_redraw():
        canvas.delete("all")
        drawn_tiles.clear()
        m = state["map"]
        if m:
            canvas.configure(scrollregion=(0, 0, m.width * ts(), m.height * ts()))
        redraw()

    def refresh_tile(x, y):
        if (x, y) in drawn_tiles:
            draw_tile(x, y)

    # ---- tile panel ----
    def show_tile(x, y):
        m = state["map"]
        old = state["sel"]
        state["sel"] = (x, y)
        if old[0] is not None:
            refresh_tile(*old)
        refresh_tile(x, y)
        tile_label.configure(text="x=%d y=%d (dm coords %d,%d,%d)" % (x, y, x + 1, m.height - y, state["z"] + 1))
        contents.delete(0, "end")
        for a in m.tile(state["z"], x, y):
            contents.insert("end", a["type"] + ("  " + json.dumps(a["vars"]) if a.get("vars") else ""))

    def change_tile(x, y, new_atoms):
        m = state["map"]
        old = m.tile(state["z"], x, y)
        if old == new_atoms:
            return
        state["undo"].append((state["z"], x, y, copy.deepcopy(old)))
        if len(state["undo"]) > 500:
            state["undo"].pop(0)
        m.levels[state["z"]][y][x] = new_atoms
        m.dirty = True
        refresh_tile(x, y)
        if state["sel"] == (x, y):
            show_tile(x, y)
        root.title("/vm/station map editor - %s *" % os.path.basename(m.path))

    def selected_atom_index():
        sel = contents.curselection()
        return sel[0] if sel else None

    def delete_atom():
        x, y = state["sel"]
        i = selected_atom_index()
        if x is None or i is None:
            return
        atoms = list(state["map"].tile(state["z"], x, y))
        if kind_of(atoms[i]["type"]) != "obj":
            messagebox.showinfo("nope", "every tile needs a turf and an area. place a different one to replace it")
            return
        del atoms[i]
        change_tile(x, y, atoms)

    def edit_vars():
        x, y = state["sel"]
        i = selected_atom_index()
        if x is None or i is None:
            return
        atoms = copy.deepcopy(state["map"].tile(state["z"], x, y))
        cur = json.dumps(atoms[i].get("vars", {}))
        txt = simpledialog.askstring("Edit vars", "vars for %s (json, camelCase names like iconState, dir, pixelX):" % atoms[i]["type"], initialvalue=cur, parent=root)
        if txt is None:
            return
        try:
            v = json.loads(txt or "{}")
            assert isinstance(v, dict)
        except Exception:
            messagebox.showerror("bad json", "that's not a json object")
            return
        if v:
            atoms[i]["vars"] = v
        else:
            atoms[i].pop("vars", None)
        change_tile(x, y, atoms)

    def move_atom(delta):
        x, y = state["sel"]
        i = selected_atom_index()
        if x is None or i is None:
            return
        atoms = list(state["map"].tile(state["z"], x, y))
        j = i + delta
        if not (0 <= j < len(atoms)) or kind_of(atoms[i]["type"]) != "obj" or kind_of(atoms[j]["type"]) != "obj":
            return
        atoms[i], atoms[j] = atoms[j], atoms[i]
        change_tile(x, y, atoms)
        contents.selection_set(j)

    ttk.Button(btns, text="Delete", command=delete_atom).pack(side="left")
    ttk.Button(btns, text="Edit vars", command=edit_vars).pack(side="left")
    ttk.Button(btns, text="Up", command=lambda: move_atom(-1)).pack(side="left")
    ttk.Button(btns, text="Down", command=lambda: move_atom(1)).pack(side="left")

    # ---- mouse ----
    def tile_at(ev):
        m = state["map"]
        if not m:
            return None
        x = int(canvas.canvasx(ev.x)) // ts()
        y = int(canvas.canvasy(ev.y)) // ts()
        if 0 <= x < m.width and 0 <= y < m.height:
            return x, y
        return None

    last = {"tile": None}

    def use_tool(ev, dragging=False):
        t = tile_at(ev)
        if not t or (dragging and t == last["tile"]):
            return
        last["tile"] = t
        x, y = t
        tool = state["tool"]
        m = state["map"]
        if tool == "inspect":
            show_tile(x, y)
        elif tool == "place":
            p = selected_type.get()
            if not p:
                status.configure(text="pick a type on the right first")
                return
            # dragging only paints turfs/areas, otherwise u get 40 fire extinguishers in a row by accident
            if dragging and kind_of(p) == "obj":
                return
            change_tile(x, y, place(m.tile(state["z"], x, y), p))
        elif tool == "erase":
            change_tile(x, y, erase_top(m.tile(state["z"], x, y)))
        elif tool == "pick":
            objs = [a for a in m.tile(state["z"], x, y) if kind_of(a["type"]) == "obj"]
            atom = objs[-1] if objs else next((a for a in m.tile(state["z"], x, y) if kind_of(a["type"]) == "turf"), None)
            if atom:
                selected_type.set(atom["type"])
                tool_var.set("place")
                state["tool"] = "place"

    def motion(ev):
        t = tile_at(ev)
        if t:
            m = state["map"]
            atoms = m.tile(state["z"], t[0], t[1])
            area = next((a["type"] for a in atoms if kind_of(a["type"]) == "area"), "?")
            status.configure(text="(%d, %d, %d)  %s  |  %s" % (t[0] + 1, m.height - t[1], state["z"] + 1, area, ", ".join(a["type"].split("/")[-1] for a in atoms if kind_of(a["type"]) != "area")))

    canvas.bind("<Button-1>", lambda e: (last.update(tile=None), use_tool(e)))
    canvas.bind("<B1-Motion>", lambda e: use_tool(e, True))
    canvas.bind("<Button-3>", lambda e: (lambda t: t and show_tile(*t))(tile_at(e)))
    canvas.bind("<ButtonPress-2>", lambda e: canvas.scan_mark(e.x, e.y))
    canvas.bind("<B2-Motion>", lambda e: (canvas.scan_dragto(e.x, e.y, gain=1), redraw()))
    canvas.bind("<Motion>", motion)
    canvas.bind("<Configure>", redraw)
    canvas.bind("<MouseWheel>", lambda e: (canvas.yview_scroll(-1 if e.delta > 0 else 1, "units"), redraw()))
    canvas.bind("<Shift-MouseWheel>", lambda e: (canvas.xview_scroll(-1 if e.delta > 0 else 1, "units"), redraw()))
    canvas.bind("<Button-4>", lambda e: (canvas.yview_scroll(-3, "units"), redraw()))
    canvas.bind("<Button-5>", lambda e: (canvas.yview_scroll(3, "units"), redraw()))
    canvas.bind("<Shift-Button-4>", lambda e: (canvas.xview_scroll(-3, "units"), redraw()))
    canvas.bind("<Shift-Button-5>", lambda e: (canvas.xview_scroll(3, "units"), redraw()))

    # ---- files ----
    def load(path):
        try:
            m = MapData(path)
        except Exception as e:
            messagebox.showerror("couldnt open", str(e))
            return
        state.update(map=m, z=0, sel=(None, None), undo=[])
        z_spin.configure(to=len(m.levels))
        z_var.set(1)
        root.title("/vm/station map editor - %s" % os.path.basename(path))
        full_redraw()
        status.configure(text="loaded %s (%dx%dx%d)" % (m.name, m.width, m.height, len(m.levels)))

    def open_dialog():
        if state["map"] and state["map"].dirty and not messagebox.askyesno("unsaved", "throw away ur changes?"):
            return
        p = filedialog.askopenfilename(initialdir=MAPS_DIR, filetypes=[("map json", "*.json")])
        if p:
            load(p)

    def save(as_new=False):
        m = state["map"]
        if not m:
            return
        p = m.path
        if as_new:
            p = filedialog.asksaveasfilename(initialdir=os.path.dirname(m.path), defaultextension=".json")
            if not p:
                return
        m.save(p)
        root.title("/vm/station map editor - %s" % os.path.basename(p))
        status.configure(text="saved %s" % p)

    def undo(*_):
        if not state["undo"]:
            return
        z, x, y, atoms = state["undo"].pop()
        state["map"].levels[z][y][x] = atoms
        state["map"].dirty = True
        if z == state["z"]:
            refresh_tile(x, y)
            if state["sel"] == (x, y):
                show_tile(x, y)

    def quit_():
        if state["map"] and state["map"].dirty and not messagebox.askyesno("unsaved", "quit without saving?"):
            return
        root.destroy()

    menu = tk.Menu(root)
    fm = tk.Menu(menu, tearoff=0)
    fm.add_command(label="Open...", command=open_dialog, accelerator="Ctrl+O")
    fm.add_command(label="Save", command=save, accelerator="Ctrl+S")
    fm.add_command(label="Save as...", command=lambda: save(True))
    fm.add_separator()
    fm.add_command(label="Quit", command=quit_)
    menu.add_cascade(label="File", menu=fm)
    em = tk.Menu(menu, tearoff=0)
    em.add_command(label="Undo", command=undo, accelerator="Ctrl+Z")
    menu.add_cascade(label="Edit", menu=em)
    root.config(menu=menu)
    root.bind("<Control-z>", undo)
    root.bind("<Control-s>", lambda e: save())
    root.bind("<Control-o>", lambda e: open_dialog())
    root.bind("<Control-f>", lambda e: q_entry.focus_set())
    root.protocol("WM_DELETE_WINDOW", quit_)

    if start_path:
        root.after(50, lambda: load(start_path))
    root.mainloop()


# ---------------------------------------------------------------- tests ---
def selftest():
    import tempfile
    src = os.path.join(MAPS_DIR, "RandomRuins", "SpaceRuins", "DJstation.json")
    m = MapData(src)
    assert m.width == 18 and m.height == 23, "size"
    before = json.dumps(m.levels)
    tmp = tempfile.mktemp(suffix=".json")
    m.save(tmp)
    again = MapData(tmp)
    assert json.dumps(again.levels) == before, "lossless roundtrip"
    # edits: add an obj, swap the turf, repaint the area, erase the obj
    t = again.tile(0, 5, 5)
    t = place(t, "/obj/item/toy/crayon/red")
    t = place(t, "/turf/open/floor/wood")
    t = place(t, "/area/space")
    assert sum(1 for a in t if kind_of(a["type"]) == "turf") == 1 and t[-1]["type"] == "/area/space"
    assert any(a["type"] == "/obj/item/toy/crayon/red" for a in t)
    t = erase_top(t)
    assert not any(a["type"] == "/obj/item/toy/crayon/red" for a in t)
    again.levels[0][5][5] = t
    again.save(tmp)
    third = MapData(tmp)
    assert third.tile(0, 5, 5) == t, "edit saved"
    tree = TypeTree()
    assert tree.vars("/obj/item/paicard").get("name") == "personal AI device"
    os.unlink(tmp)
    print("selftest ok")


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--selftest":
        selftest()
    else:
        run_gui(sys.argv[1] if len(sys.argv) > 1 else None)
