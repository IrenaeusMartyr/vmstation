"""
The map editor's window: maps in tabs, the real sprites, selection with copy, cut and paste, fill, the type
tree and a search, an instance var editor, find and replace across a map, new maps and resizing, layers,
zoom, a minimap and undo/redo. Standard library only (tkinter).
"""
import copy
import json
import os
import threading
import tkinter as tk
from tkinter import filedialog, messagebox, simpledialog, ttk

from .model import AREA, MAPS_DIR, OBJ, TURF, Editor, MapData, Rect, TypeTree, atom_vars, code_types_stale, dump_code_types, kind_of
from .render import DEFAULT_ZOOM, ZOOMS, Sprites, tile_size

TITLE = "/vm/station map editor"
SIDE_WIDTH = 400
SEARCH_LIMIT = 2000
RECENT_FILE = os.path.join(os.path.expanduser("~"), ".vmstation-mapedit.json")
RECENT_LIMIT = 10


class Tool:
    SELECT = "select"
    ADD = "add"
    FILL = "fill"
    ERASE = "erase"
    PICK = "pick"


TOOL_LABELS = ((Tool.SELECT, "Select"), (Tool.ADD, "Add"), (Tool.FILL, "Fill"), (Tool.ERASE, "Erase"), (Tool.PICK, "Pick"))
TOOL_KEYS = {"s": Tool.SELECT, "a": Tool.ADD, "f": Tool.FILL, "e": Tool.ERASE, "p": Tool.PICK}


class Layers:
    """What the canvas draws"""

    def __init__(self):
        self.turfs = True
        self.objs = True
        self.mobs = True
        self.areas = False
        self.grid = False


def load_settings():
    try:
        with open(RECENT_FILE) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save_settings(s):
    try:
        with open(RECENT_FILE, "w") as f:
            json.dump(s, f)
    except OSError:
        pass


class MapTab:
    """One open map: its editor (data and history), its canvas and its view state"""

    def __init__(self, app, editor):
        self.app = app
        self.editor = editor
        self.z = 0
        self.zoom = DEFAULT_ZOOM
        self.selection = None
        self.hover = None
        self.inspected = None
        self.drawn = set()
        self.frame = ttk.Frame(app.tabs)
        self.canvas = tk.Canvas(self.frame, background="#111", highlightthickness=0)
        hbar = ttk.Scrollbar(self.frame, orient="horizontal", command=lambda *a: (self.canvas.xview(*a), self.redraw()))
        vbar = ttk.Scrollbar(self.frame, orient="vertical", command=lambda *a: (self.canvas.yview(*a), self.redraw()))
        self.canvas.configure(xscrollcommand=hbar.set, yscrollcommand=vbar.set)
        hbar.pack(side="bottom", fill="x")
        vbar.pack(side="right", fill="y")
        self.canvas.pack(side="left", fill="both", expand=True)
        editor.listeners.append(self.on_change)
        self._bind()

    @property
    def map(self):
        return self.editor.map

    def ts(self):
        return tile_size(self.zoom)

    # ---- drawing ----
    def visible(self, atom):
        k = kind_of(atom["type"])
        L = self.app.layers
        if k == TURF:
            return L.turfs
        if k == AREA:
            return False
        return L.mobs if atom["type"].startswith("/mob") else L.objs

    def layer_of(self, atom):
        v = atom_vars(self.app.tree, atom)
        try:
            return float(v.get("layer", 3))
        except (TypeError, ValueError):
            return 3.0

    def draw_tile(self, x, y):
        c = self.canvas
        tag = "t%d_%d" % (x, y)
        c.delete(tag)
        ts = self.ts()
        atoms = self.map.tile(self.z, x, y)
        px, py = x * ts, y * ts
        drawn = False
        ordered = sorted((a for a in atoms if self.visible(a)), key=lambda a: (0 if kind_of(a["type"]) == TURF else 1, self.layer_of(a)))
        for a in ordered:
            v = atom_vars(self.app.tree, a)
            img = self.app.sprites.get(v.get("icon"), v.get("iconState", ""), v.get("dir", 2), self.zoom, v.get("color"))
            if img is None:
                if kind_of(a["type"]) == TURF:
                    c.create_rectangle(px, py, px + ts, py + ts, fill="#303030", outline="", tags=(tag,))
                    drawn = True
                continue
            mul, div = ZOOMS[self.zoom]
            ox = int(v.get("pixelX", 0) or 0) * mul // div
            oy = int(v.get("pixelY", 0) or 0) * mul // div
            c.create_image(px + ox, py + ts - img.height() - oy, image=img, anchor="nw", tags=(tag,))
            drawn = True
        if not drawn:
            c.create_rectangle(px, py, px + ts, py + ts, fill="#000", outline="", tags=(tag,))
        if self.app.layers.areas:
            area = next((a["type"] for a in atoms if kind_of(a["type"]) == AREA), "")
            colour = "#%06x" % (abs(hash(area)) % 0xFFFFFF)
            c.create_rectangle(px, py, px + ts, py + ts, fill=colour, stipple="gray25", outline="", tags=(tag,))
        if self.app.layers.grid:
            c.create_rectangle(px, py, px + ts, py + ts, outline="#333", tags=(tag,))
        if self.inspected == (x, y):
            c.create_rectangle(px + 1, py + 1, px + ts - 1, py + ts - 1, outline="#ff0", width=2, tags=(tag,))
        c.tag_raise("overlay")

    def redraw(self, *_):
        m = self.map
        ts = self.ts()
        c = self.canvas
        x0 = max(0, int(c.canvasx(0)) // ts)
        y0 = max(0, int(c.canvasy(0)) // ts)
        x1 = min(m.width - 1, int(c.canvasx(c.winfo_width())) // ts + 1)
        y1 = min(m.height - 1, int(c.canvasy(c.winfo_height())) // ts + 1)
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                if (x, y) not in self.drawn:
                    self.draw_tile(x, y)
                    self.drawn.add((x, y))
        self.app.minimap_view(self)

    def full_redraw(self):
        self.canvas.delete("all")
        self.drawn.clear()
        ts = self.ts()
        self.canvas.configure(scrollregion=(0, 0, self.map.width * ts, self.map.height * ts))
        self.draw_selection()
        self.redraw()

    def refresh_tile(self, x, y):
        if (x, y) in self.drawn:
            self.draw_tile(x, y)

    def on_change(self, keys):
        if keys is None:
            self.selection = None
            self.full_redraw()
        else:
            for z, x, y in keys:
                if z == self.z:
                    self.refresh_tile(x, y)
        if self.inspected and (keys is None or any((z, x, y) == (self.z, *self.inspected) for z, x, y in keys)):
            self.app.inspect(self, *self.inspected) if keys is not None and self.map.in_bounds(*self.inspected) else self.app.clear_inspector()
        self.app.update_title()
        self.app.minimap_dirty(self)

    def draw_selection(self):
        c = self.canvas
        c.delete("selection")
        r = self.selection
        if not r or r.z != self.z:
            return
        ts = self.ts()
        c.create_rectangle(r.x0 * ts, r.y0 * ts, (r.x1 + 1) * ts, (r.y1 + 1) * ts, outline="#4af", width=2, dash=(6, 3), tags=("selection", "overlay"))

    def scroll_to(self, x, y):
        ts = self.ts()
        c = self.canvas
        w = self.map.width * ts
        h = self.map.height * ts
        c.xview_moveto(max(0, (x * ts - c.winfo_width() / 2) / w))
        c.yview_moveto(max(0, (y * ts - c.winfo_height() / 2) / h))
        self.redraw()

    def set_zoom(self, zoom):
        zoom = max(0, min(len(ZOOMS) - 1, zoom))
        if zoom == self.zoom:
            return
        c = self.canvas
        cx = (c.canvasx(c.winfo_width() / 2)) / self.ts()
        cy = (c.canvasy(c.winfo_height() / 2)) / self.ts()
        self.zoom = zoom
        self.full_redraw()
        self.scroll_to(int(cx), int(cy))
        self.app.status("zoom %d%%" % (100 * ZOOMS[zoom][0] // ZOOMS[zoom][1]))

    def set_z(self, z):
        if 0 <= z < self.map.depth and z != self.z:
            self.z = z
            self.inspected = None
            self.full_redraw()
            self.app.minimap_dirty(self)

    # ---- mouse ----
    def tile_at(self, ev):
        ts = self.ts()
        x = int(self.canvas.canvasx(ev.x)) // ts
        y = int(self.canvas.canvasy(ev.y)) // ts
        return (x, y) if self.map.in_bounds(x, y) else None

    def _bind(self):
        c = self.canvas
        c.bind("<Button-1>", self.press)
        c.bind("<B1-Motion>", self.drag)
        c.bind("<ButtonRelease-1>", self.release)
        c.bind("<Button-3>", lambda e: (lambda t: t and self.app.inspect(self, *t))(self.tile_at(e)))
        c.bind("<ButtonPress-2>", lambda e: c.scan_mark(e.x, e.y))
        c.bind("<B2-Motion>", lambda e: (c.scan_dragto(e.x, e.y, gain=1), self.redraw()))
        c.bind("<Motion>", self.motion)
        c.bind("<Configure>", self.redraw)
        c.bind("<MouseWheel>", self.wheel)
        c.bind("<Button-4>", lambda e: self.wheel(e, 1))
        c.bind("<Button-5>", lambda e: self.wheel(e, -1))

    def wheel(self, ev, delta=None):
        d = delta if delta is not None else (1 if ev.delta > 0 else -1)
        if ev.state & 0x4:
            self.set_zoom(self.zoom + d)
            return
        if ev.state & 0x1:
            self.canvas.xview_scroll(-3 * d, "units")
        else:
            self.canvas.yview_scroll(-3 * d, "units")
        self.redraw()

    def motion(self, ev):
        t = self.tile_at(ev)
        self.hover = t
        if not t:
            return
        atoms = self.map.tile(self.z, *t)
        area = next((a["type"] for a in atoms if kind_of(a["type"]) == AREA), "?")
        dx, dy, dz = self.map.dm_coords(t[0], t[1], self.z)
        names = ", ".join(a["type"].split("/")[-1] for a in atoms if kind_of(a["type"]) != AREA)
        self.app.status("(%d, %d, %d)  %s  |  %s" % (dx, dy, dz, area, names))

    def press(self, ev):
        t = self.tile_at(ev)
        self._last = None
        self._anchor = t
        if not t:
            return
        tool = self.app.tool.get()
        if tool in (Tool.SELECT, Tool.FILL):
            self.selection = Rect(self.z, t[0], t[1], t[0], t[1])
            self.draw_selection()
            if tool == Tool.SELECT:
                self.app.inspect(self, *t)
            return
        self.editor.begin(tool)
        self.apply(t, dragging=False)

    def drag(self, ev):
        t = self.tile_at(ev)
        if not t or t == self._last:
            return
        tool = self.app.tool.get()
        if tool in (Tool.SELECT, Tool.FILL) and self._anchor:
            self.selection = Rect(self.z, self._anchor[0], self._anchor[1], t[0], t[1])
            self.draw_selection()
            self.app.status("%d x %d tiles" % (self.selection.width, self.selection.height))
            return
        self.apply(t, dragging=True)

    def release(self, _ev):
        tool = self.app.tool.get()
        if tool == Tool.FILL and self.selection:
            path, vars_ = self.app.brush()
            if path:
                self.editor.fill(self.selection, path, vars_)
            else:
                self.app.status("pick a type first")
            self.selection = None
            self.draw_selection()
        elif tool not in (Tool.SELECT, Tool.FILL):
            self.editor.commit()

    def apply(self, t, dragging):
        self._last = t
        x, y = t
        tool = self.app.tool.get()
        if tool == Tool.ADD:
            path, vars_ = self.app.brush()
            if not path:
                self.app.status("pick a type on the right first")
                return
            # A drag paints turfs and areas; objs go one per click
            if dragging and kind_of(path) == OBJ:
                return
            self.editor.place(self.z, x, y, path, vars_)
        elif tool == Tool.ERASE:
            self.editor.erase_top(self.z, x, y)
        elif tool == Tool.PICK:
            atoms = self.map.tile(self.z, x, y)
            objs = [a for a in atoms if kind_of(a["type"]) == OBJ]
            atom = objs[-1] if objs else next((a for a in atoms if kind_of(a["type"]) == TURF), None)
            if atom:
                self.app.set_brush(atom["type"], atom.get("vars"))
                self.app.tool.set(Tool.ADD)


class App:
    def __init__(self, paths):
        self.root = tk.Tk()
        self.root.title(TITLE)
        self.root.geometry("1500x940")
        self.tree = TypeTree()
        self.sprites = Sprites(tk)
        self.layers = Layers()
        self.settings = load_settings()
        self.clipboard = None
        self.tabs_list = []
        self.brush_vars = None
        self._minimap = None
        self._build()
        for p in paths:
            self.root.after(50, lambda p=p: self.open_path(p))
        if code_types_stale():
            self.refresh_code_types()

    # ---- the server's code-defined types ----
    def refresh_code_types(self):
        """Dumps the types the server defines in code (dump_types.ts) in the background, then reloads them"""
        result = {}

        def work():
            result["error"] = dump_code_types()

        def poll():
            # tk isn't thread safe: the worker only sets the result, the main loop picks it up
            if worker.is_alive():
                self.root.after(200, poll)
            else:
                done()

        def done():
            err = result.get("error")
            if err:
                self.status("couldn't load the server's code types (%s); they show as unknown" % err)
                return
            self.tree.load_code_types()
            self.all_types = self.tree.placeable()
            self.refilter()
            for item in self.type_view.get_children(""):
                self.type_view.delete(item)
            for r in self.tree.roots():
                self._tree_node("", r)
            for t in self.tabs_list:
                t.full_redraw()
            self.status("loaded the server's code types")

        self.status("loading the server's code types...")
        worker = threading.Thread(target=work, daemon=True)
        worker.start()
        self.root.after(200, poll)

    # ---- layout ----
    def _build(self):
        root = self.root
        main = ttk.PanedWindow(root, orient="horizontal")
        main.pack(fill="both", expand=True)
        self.tabs = ttk.Notebook(main)
        self.tabs.bind("<<NotebookTabChanged>>", lambda e: self.tab_changed())
        main.add(self.tabs, weight=1)
        side = ttk.Frame(main, width=SIDE_WIDTH)
        main.add(side, weight=0)
        self.statusbar = ttk.Label(root, text="File > Open, or File > New", anchor="w")
        self.statusbar.pack(fill="x", side="bottom")

        tools = ttk.LabelFrame(side, text="Tool (s a f e p)")
        tools.pack(fill="x", padx=4, pady=4)
        self.tool = tk.StringVar(value=Tool.SELECT)
        for t, label in TOOL_LABELS:
            ttk.Radiobutton(tools, text=label, value=t, variable=self.tool).pack(side="left", padx=2)

        view = ttk.Frame(side)
        view.pack(fill="x", padx=4)
        ttk.Label(view, text="z:").pack(side="left")
        self.z_var = tk.IntVar(value=1)
        self.z_spin = ttk.Spinbox(view, from_=1, to=1, width=3, textvariable=self.z_var, command=lambda: self.cur() and self.cur().set_z(self.z_var.get() - 1))
        self.z_spin.pack(side="left")
        for name, label in (("turfs", "turfs"), ("objs", "objs"), ("mobs", "mobs"), ("areas", "areas"), ("grid", "grid")):
            var = tk.BooleanVar(value=getattr(self.layers, name))
            ttk.Checkbutton(view, text=label, variable=var, command=lambda n=name, v=var: self.set_layer(n, v.get())).pack(side="left")

        picker = ttk.Notebook(side)
        picker.pack(fill="both", expand=True, padx=4, pady=4)
        # The type tree, opened a level at a time
        tree_frame = ttk.Frame(picker)
        picker.add(tree_frame, text="Type tree")
        self.type_view = ttk.Treeview(tree_frame, show="tree", selectmode="browse")
        tsb = ttk.Scrollbar(tree_frame, orient="vertical", command=self.type_view.yview)
        self.type_view.configure(yscrollcommand=tsb.set)
        tsb.pack(side="right", fill="y")
        self.type_view.pack(fill="both", expand=True)
        for r in self.tree.roots():
            self._tree_node("", r)
        self.type_view.bind("<<TreeviewOpen>>", self._tree_open)
        self.type_view.bind("<<TreeviewSelect>>", lambda e: self.set_brush(self.type_view.focus(), None))
        # The search
        search_frame = ttk.Frame(picker)
        picker.add(search_frame, text="Search (ctrl+f)")
        self.picker = picker
        self.search_frame = search_frame
        self.q = tk.StringVar()
        self.q_entry = ttk.Entry(search_frame, textvariable=self.q)
        self.q_entry.pack(fill="x")
        self.results = tk.Listbox(search_frame, exportselection=False)
        self.results.pack(fill="both", expand=True)
        self.all_types = self.tree.placeable()
        self.q.trace_add("write", lambda *_: self.refilter())
        self.results.bind("<<ListboxSelect>>", lambda e: self.results.curselection() and self.set_brush(self.results.get(self.results.curselection()[0]), None))
        self.refilter()

        brush = ttk.LabelFrame(side, text="Brush")
        brush.pack(fill="x", padx=4)
        self.preview = ttk.Label(brush)
        self.preview.pack(side="left", padx=4)
        self.brush_label = ttk.Label(brush, text="(none)", foreground="#06c", wraplength=SIDE_WIDTH - 90)
        self.brush_label.pack(side="left", fill="x", expand=True)
        ttk.Button(brush, text="Vars...", command=self.edit_brush_vars).pack(side="right")
        self.brush_path = ""

        insp = ttk.LabelFrame(side, text="Tile")
        insp.pack(fill="both", padx=4, pady=4)
        self.tile_label = ttk.Label(insp, text="-")
        self.tile_label.pack(fill="x")
        self.contents = tk.Listbox(insp, height=6, exportselection=False)
        self.contents.pack(fill="x")
        self.contents.bind("<<ListboxSelect>>", lambda e: self.show_vars())
        btns = ttk.Frame(insp)
        btns.pack(fill="x")
        for label, fn in (("Delete", self.delete_atom), ("Up", lambda: self.move_atom(-1)), ("Down", lambda: self.move_atom(1)), ("Use as brush", self.atom_to_brush)):
            ttk.Button(btns, text=label, command=fn).pack(side="left")
        self.var_view = ttk.Treeview(insp, columns=("value",), height=9)
        self.var_view.heading("#0", text="var")
        self.var_view.heading("value", text="value")
        self.var_view.column("#0", width=150)
        self.var_view.tag_configure("own", foreground="#c40", font=("TkDefaultFont", 9, "bold"))
        self.var_view.tag_configure("default", foreground="#777")
        self.var_view.pack(fill="both", expand=True)
        self.var_view.bind("<Double-1>", lambda e: self.edit_var())
        vbtns = ttk.Frame(insp)
        vbtns.pack(fill="x")
        ttk.Button(vbtns, text="Edit var", command=self.edit_var).pack(side="left")
        ttk.Button(vbtns, text="Reset var", command=self.reset_var).pack(side="left")
        ttk.Button(vbtns, text="Edit as json", command=self.edit_vars_json).pack(side="left")
        self._menus()

    def _menus(self):
        root = self.root
        menu = tk.Menu(root)
        fm = tk.Menu(menu, tearoff=0)
        fm.add_command(label="New map...", command=self.new_map, accelerator="Ctrl+N")
        fm.add_command(label="Open...", command=self.open_dialog, accelerator="Ctrl+O")
        self.recent_menu = tk.Menu(fm, tearoff=0)
        fm.add_cascade(label="Open recent", menu=self.recent_menu)
        fm.add_command(label="Save", command=self.save, accelerator="Ctrl+S")
        fm.add_command(label="Save as...", command=lambda: self.save(True))
        fm.add_command(label="Save all", command=self.save_all)
        fm.add_command(label="Close map", command=self.close_tab, accelerator="Ctrl+W")
        fm.add_separator()
        fm.add_command(label="Quit", command=self.quit)
        menu.add_cascade(label="File", menu=fm)
        em = tk.Menu(menu, tearoff=0)
        em.add_command(label="Undo", command=self.undo, accelerator="Ctrl+Z")
        em.add_command(label="Redo", command=self.redo, accelerator="Ctrl+Y")
        em.add_separator()
        em.add_command(label="Cut", command=self.cut, accelerator="Ctrl+X")
        em.add_command(label="Copy", command=self.copy, accelerator="Ctrl+C")
        em.add_command(label="Paste at the mouse", command=lambda: self.paste(False), accelerator="Ctrl+V")
        em.add_command(label="Paste objs only", command=lambda: self.paste(True), accelerator="Ctrl+Shift+V")
        em.add_command(label="Delete objs in selection", command=self.delete_selection, accelerator="Del")
        em.add_command(label="Fill selection with brush", command=self.fill_selection)
        em.add_separator()
        em.add_command(label="Select all", command=self.select_all, accelerator="Ctrl+A")
        em.add_command(label="Deselect", command=self.deselect, accelerator="Esc")
        menu.add_cascade(label="Edit", menu=em)
        mm = tk.Menu(menu, tearoff=0)
        mm.add_command(label="Find and replace...", command=self.find_dialog, accelerator="Ctrl+H")
        mm.add_command(label="Go to coordinates...", command=self.goto, accelerator="Ctrl+G")
        mm.add_command(label="Rename map...", command=self.rename)
        mm.add_command(label="Resize map...", command=self.resize)
        mm.add_command(label="Unknown types", command=self.check_types)
        mm.add_command(label="Reload server types", command=self.refresh_code_types)
        menu.add_cascade(label="Map", menu=mm)
        vm = tk.Menu(menu, tearoff=0)
        vm.add_command(label="Zoom in", command=lambda: self.cur() and self.cur().set_zoom(self.cur().zoom + 1), accelerator="Ctrl+=")
        vm.add_command(label="Zoom out", command=lambda: self.cur() and self.cur().set_zoom(self.cur().zoom - 1), accelerator="Ctrl+-")
        vm.add_command(label="Level up", command=lambda: self.change_z(1), accelerator="PgUp")
        vm.add_command(label="Level down", command=lambda: self.change_z(-1), accelerator="PgDn")
        vm.add_command(label="Minimap", command=self.minimap, accelerator="Ctrl+M")
        menu.add_cascade(label="View", menu=vm)
        hm = tk.Menu(menu, tearoff=0)
        hm.add_command(label="Controls", command=self.help)
        menu.add_cascade(label="Help", menu=hm)
        root.config(menu=menu)
        self._refresh_recent()
        keys = {
            "<Control-n>": self.new_map, "<Control-o>": self.open_dialog, "<Control-s>": self.save, "<Control-w>": self.close_tab,
            "<Control-z>": self.undo, "<Control-y>": self.redo, "<Control-Z>": self.redo, "<Control-x>": self.cut, "<Control-c>": self.copy,
            "<Control-v>": lambda: self.paste(False), "<Control-V>": lambda: self.paste(True), "<Control-a>": self.select_all,
            "<Control-h>": self.find_dialog, "<Control-g>": self.goto, "<Control-m>": self.minimap,
            "<Control-equal>": lambda: self.cur() and self.cur().set_zoom(self.cur().zoom + 1),
            "<Control-minus>": lambda: self.cur() and self.cur().set_zoom(self.cur().zoom - 1),
            "<Prior>": lambda: self.change_z(1), "<Next>": lambda: self.change_z(-1),
            "<Control-f>": lambda: (self.picker.select(self.search_frame), self.q_entry.focus_set()),
        }
        for k, fn in keys.items():
            root.bind_all(k, lambda e, fn=fn: (fn(), "break")[1])
        for k in ("<Delete>", "<Escape>"):
            root.bind(k, lambda e, k=k: self._key_outside_entry(e, k))
        for key, tool in TOOL_KEYS.items():
            root.bind(key, lambda e, t=tool: self._tool_key(e, t))
        root.protocol("WM_DELETE_WINDOW", self.quit)

    def _typing(self, e):
        return isinstance(e.widget, (tk.Entry, ttk.Entry, ttk.Spinbox, tk.Text))

    def _key_outside_entry(self, e, k):
        if self._typing(e):
            return
        if k == "<Delete>":
            self.delete_selection()
        else:
            self.deselect()

    def _tool_key(self, e, tool):
        if not self._typing(e):
            self.tool.set(tool)

    # ---- tabs ----
    def cur(self):
        if not self.tabs_list:
            return None
        try:
            idx = self.tabs.index(self.tabs.select())
        except tk.TclError:
            return None
        return self.tabs_list[idx] if 0 <= idx < len(self.tabs_list) else None

    def add_tab(self, editor):
        tab = MapTab(self, editor)
        self.tabs_list.append(tab)
        self.tabs.add(tab.frame, text=self.tab_title(tab))
        self.tabs.select(tab.frame)
        self.root.after(30, tab.full_redraw)
        return tab

    def tab_title(self, tab):
        m = tab.map
        name = os.path.basename(m.path) if m.path else m.name
        return name + (" *" if m.dirty else "")

    def tab_changed(self):
        t = self.cur()
        if not t:
            return
        self.z_spin.configure(to=t.map.depth)
        self.z_var.set(t.z + 1)
        self.clear_inspector()
        self.update_title()
        self.minimap_dirty(t)

    def update_title(self):
        t = self.cur()
        for tab in self.tabs_list:
            self.tabs.tab(tab.frame, text=self.tab_title(tab))
        self.root.title("%s - %s" % (TITLE, self.tab_title(t)) if t else TITLE)

    def status(self, text):
        self.statusbar.configure(text=text)

    def set_layer(self, name, on):
        setattr(self.layers, name, on)
        for t in self.tabs_list:
            t.full_redraw()

    def change_z(self, d):
        t = self.cur()
        if t:
            t.set_z(t.z + d)
            self.z_var.set(t.z + 1)

    # ---- the type picker and the brush ----
    def _tree_node(self, parent, path):
        label = path.rsplit("/", 1)[-1] if parent else path
        name = self.tree.vars(path).get("name") if self.tree.exists(path) else None
        text = label + ("  (%s)" % name if name and name != label else "")
        self.type_view.insert(parent, "end", iid=path, text=text)
        if self.tree.children(path):
            self.type_view.insert(path, "end", iid=path + "#loading", text="...")

    def _tree_open(self, _e):
        node = self.type_view.focus()
        placeholder = node + "#loading"
        if self.type_view.exists(placeholder):
            self.type_view.delete(placeholder)
            for child in self.tree.children(node):
                self._tree_node(node, child)

    def refilter(self):
        q = self.q.get().lower().strip()
        self.results.delete(0, "end")
        n = 0
        for p in self.all_types:
            if not q or q in p.lower() or q in str(self.tree.vars(p).get("name", "")).lower():
                self.results.insert("end", p)
                n += 1
                if n >= SEARCH_LIMIT:
                    break

    def set_brush(self, path, vars_):
        if not path or path.endswith("#loading"):
            return
        self.brush_path = path
        self.brush_vars = copy.deepcopy(vars_) if vars_ else None
        self.brush_label.configure(text=path + ("\n" + json.dumps(self.brush_vars) if self.brush_vars else ""))
        v = atom_vars(self.tree, {"type": path, "vars": self.brush_vars or {}})
        img = self.sprites.get(v.get("icon"), v.get("iconState", ""), v.get("dir", 2), DEFAULT_ZOOM, v.get("color"))
        self.preview.configure(image=img or "")
        self.preview.image = img
        if self.tool.get() in (Tool.SELECT, Tool.ERASE, Tool.PICK):
            self.tool.set(Tool.ADD)

    def brush(self):
        return self.brush_path, self.brush_vars

    def edit_brush_vars(self):
        if not self.brush_path:
            return
        v = self.ask_json("Brush vars", "vars every placed %s gets (json, the camelCase names: iconState, dir, pixelX, name...):" % self.brush_path, self.brush_vars or {})
        if v is not None:
            self.set_brush(self.brush_path, v or None)

    def ask_json(self, title, prompt, current):
        txt = simpledialog.askstring(title, prompt, initialvalue=json.dumps(current), parent=self.root)
        if txt is None:
            return None
        try:
            v = json.loads(txt or "{}")
            if not isinstance(v, dict):
                raise ValueError
            return v
        except ValueError:
            messagebox.showerror("bad json", "that's not a json object")
            return None

    # ---- the tile inspector ----
    def inspect(self, tab, x, y):
        old = tab.inspected
        tab.inspected = (x, y)
        if old:
            tab.refresh_tile(*old)
        tab.refresh_tile(x, y)
        m = tab.map
        dx, dy, dz = m.dm_coords(x, y, tab.z)
        self.tile_label.configure(text="(%d, %d, %d)" % (dx, dy, dz))
        keep = self.contents.curselection()
        self.contents.delete(0, "end")
        for a in m.tile(tab.z, x, y):
            self.contents.insert("end", a["type"] + ("  *" if a.get("vars") else ""))
        if keep and keep[0] < self.contents.size():
            self.contents.selection_set(keep[0])
        self.show_vars()

    def clear_inspector(self):
        self.tile_label.configure(text="-")
        self.contents.delete(0, "end")
        self.var_view.delete(*self.var_view.get_children())

    def selected_atom(self):
        t = self.cur()
        sel = self.contents.curselection()
        if not t or not t.inspected or not sel:
            return None
        x, y = t.inspected
        atoms = t.map.tile(t.z, x, y)
        i = sel[0]
        return (t, x, y, i, atoms[i]) if i < len(atoms) else None

    def show_vars(self):
        self.var_view.delete(*self.var_view.get_children())
        s = self.selected_atom()
        if not s:
            return
        atom = s[4]
        own = atom.get("vars", {})
        defaults = self.tree.vars(atom["type"])
        for k in sorted(set(defaults) | set(own)):
            v = own.get(k, defaults.get(k))
            self.var_view.insert("", "end", iid=k, text=k, values=(json.dumps(v),), tags=("own" if k in own else "default",))

    def edit_var(self):
        s = self.selected_atom()
        k = self.var_view.focus()
        if not s or not k:
            return
        t, x, y, i, atom = s
        cur = atom.get("vars", {}).get(k, self.tree.vars(atom["type"]).get(k))
        txt = simpledialog.askstring("Edit %s" % k, "%s on %s (json: 5, \"text\", true, null, [1,2]):" % (k, atom["type"]), initialvalue=json.dumps(cur), parent=self.root)
        if txt is None:
            return
        try:
            val = json.loads(txt)
        except ValueError:
            # A bare word is a string
            val = txt
        own = dict(atom.get("vars", {}))
        own[k] = val
        t.editor.set_vars(t.z, x, y, i, own)

    def reset_var(self):
        s = self.selected_atom()
        k = self.var_view.focus()
        if not s or not k:
            return
        t, x, y, i, atom = s
        own = dict(atom.get("vars", {}))
        if own.pop(k, None) is not None or k in atom.get("vars", {}):
            t.editor.set_vars(t.z, x, y, i, own)

    def edit_vars_json(self):
        s = self.selected_atom()
        if not s:
            return
        t, x, y, i, atom = s
        v = self.ask_json("Edit vars", "vars for %s:" % atom["type"], atom.get("vars", {}))
        if v is not None:
            t.editor.set_vars(t.z, x, y, i, v)

    def delete_atom(self):
        s = self.selected_atom()
        if not s:
            return
        t, x, y, i, atom = s
        if kind_of(atom["type"]) != OBJ:
            messagebox.showinfo("every tile has one", "a tile always has a turf and an area: place another to replace it")
            return
        atoms = list(t.map.tile(t.z, x, y))
        del atoms[i]
        t.editor.set_tile(t.z, x, y, atoms)

    def move_atom(self, delta):
        s = self.selected_atom()
        if not s:
            return
        t, x, y, i, _atom = s
        if t.editor.move_in_stack(t.z, x, y, i, delta):
            self.contents.selection_clear(0, "end")
            self.contents.selection_set(i + delta)
            self.show_vars()

    def atom_to_brush(self):
        s = self.selected_atom()
        if s:
            self.set_brush(s[4]["type"], s[4].get("vars"))

    # ---- selection and clipboard ----
    def select_all(self):
        t = self.cur()
        if t:
            t.selection = Rect(t.z, 0, 0, t.map.width - 1, t.map.height - 1)
            t.draw_selection()

    def deselect(self):
        t = self.cur()
        if t:
            t.selection = None
            t.draw_selection()

    def copy(self):
        t = self.cur()
        if t and t.selection:
            self.clipboard = t.editor.copy(t.selection)
            self.status("copied %d x %d tiles" % (t.selection.width, t.selection.height))

    def cut(self):
        t = self.cur()
        if t and t.selection:
            self.copy()
            t.editor.clear(t.selection, objs_only=True)
            self.status("cut the objs (turfs and areas stay: paste brings them along)")

    def paste(self, objs_only):
        t = self.cur()
        if not t or not self.clipboard:
            return
        at = t.hover or (t.selection and (t.selection.x0, t.selection.y0)) or t.inspected
        if not at:
            self.status("point at where the top left goes")
            return
        t.editor.paste(self.clipboard, t.z, at[0], at[1], objs_only)
        t.selection = Rect(t.z, at[0], at[1], min(t.map.width - 1, at[0] + len(self.clipboard[0]) - 1), min(t.map.height - 1, at[1] + len(self.clipboard) - 1))
        t.draw_selection()

    def delete_selection(self):
        t = self.cur()
        if t and t.selection:
            t.editor.clear(t.selection, objs_only=True)

    def fill_selection(self):
        t = self.cur()
        path, vars_ = self.brush()
        if t and t.selection and path:
            t.editor.fill(t.selection, path, vars_)

    def undo(self):
        t = self.cur()
        e = t and t.editor.undo()
        if e:
            self.status("undid %s" % e.label)
            self.update_title()

    def redo(self):
        t = self.cur()
        e = t and t.editor.redo()
        if e:
            self.status("redid %s" % e.label)
            self.update_title()

    # ---- map menu ----
    def goto(self):
        t = self.cur()
        if not t:
            return
        txt = simpledialog.askstring("Go to", "x, y[, z] in game coordinates:", parent=self.root)
        if not txt:
            return
        try:
            parts = [int(p) for p in txt.replace(",", " ").split()]
            x, y = parts[0] - 1, t.map.height - parts[1]
            if len(parts) > 2:
                t.set_z(parts[2] - 1)
                self.z_var.set(t.z + 1)
        except (ValueError, IndexError):
            return
        if t.map.in_bounds(x, y):
            t.scroll_to(x, y)
            self.inspect(t, x, y)

    def rename(self):
        t = self.cur()
        if not t:
            return
        name = simpledialog.askstring("Rename", "map name:", initialvalue=t.map.name, parent=self.root)
        if name and name != t.map.name:
            t.editor.rename(name)
            self.update_title()

    def resize(self):
        t = self.cur()
        if not t:
            return
        d = ResizeDialog(self.root, t.map)
        if d.result:
            w, h, depth, ax, ay = d.result
            t.editor.resize(w, h, depth, ax, ay)
            self.z_spin.configure(to=t.map.depth)
            t.z = min(t.z, t.map.depth - 1)
            t.full_redraw()

    def check_types(self):
        t = self.cur()
        if not t:
            return
        missing = t.map.unknown_types(self.tree)
        messagebox.showinfo("Unknown types", "\n".join(missing[:60]) + ("\n..." if len(missing) > 60 else "") if missing else "every type on this map exists")

    def find_dialog(self):
        t = self.cur()
        if t:
            FindDialog(self, t)

    # ---- files ----
    def new_map(self):
        d = NewMapDialog(self.root)
        if d.result:
            name, w, h, depth, turf, area = d.result
            if not self.tree.exists(turf) or not self.tree.exists(area):
                messagebox.showerror("unknown type", "the turf and the area must be existing types")
                return
            self.add_tab(Editor(MapData.new(name, w, h, depth, turf, area)))

    def open_dialog(self):
        for p in filedialog.askopenfilenames(initialdir=MAPS_DIR, filetypes=[("map json", "*.json")]):
            self.open_path(p)

    def open_path(self, path):
        path = os.path.abspath(path)
        for t in self.tabs_list:
            if t.map.path == path:
                self.tabs.select(t.frame)
                return t
        try:
            m = MapData.load(path)
        except Exception as e:
            messagebox.showerror("couldn't open", "%s\n\n%s" % (path, e))
            return None
        tab = self.add_tab(Editor(m))
        recent = [p for p in self.settings.get("recent", []) if p != path]
        self.settings["recent"] = [path] + recent[: RECENT_LIMIT - 1]
        save_settings(self.settings)
        self._refresh_recent()
        missing = m.unknown_types(self.tree)
        self.status("opened %s (%dx%dx%d)%s" % (m.name, m.width, m.height, m.depth, "  - %d unknown types, see Map > Unknown types" % len(missing) if missing else ""))
        return tab

    def _refresh_recent(self):
        self.recent_menu.delete(0, "end")
        for p in self.settings.get("recent", []):
            self.recent_menu.add_command(label=p, command=lambda p=p: self.open_path(p))

    def save(self, as_new=False, tab=None):
        t = tab or self.cur()
        if not t:
            return False
        p = t.map.path
        if as_new or not p:
            p = filedialog.asksaveasfilename(initialdir=os.path.dirname(p) if p else MAPS_DIR, initialfile=(t.map.name + ".json") if not p else os.path.basename(p), defaultextension=".json")
            if not p:
                return False
        t.map.save(p)
        self.update_title()
        self.status("saved %s" % p)
        return True

    def save_all(self):
        for t in self.tabs_list:
            if t.map.dirty:
                self.save(tab=t)

    def close_tab(self, tab=None):
        t = tab or self.cur()
        if not t:
            return True
        if t.map.dirty:
            ans = messagebox.askyesnocancel("unsaved", "save %s first?" % self.tab_title(t))
            if ans is None or (ans and not self.save(tab=t)):
                return False
        self.tabs.forget(t.frame)
        self.tabs_list.remove(t)
        self.clear_inspector()
        self.update_title()
        return True

    def quit(self):
        for t in list(self.tabs_list):
            if not self.close_tab(t):
                return
        self.root.destroy()

    def help(self):
        messagebox.showinfo("Controls", "\n".join((
            "Tools: s select, a add, f fill, e erase, p pick (eyedropper, vars too).",
            "Select: drag a rectangle; click inspects the tile.",
            "Add: click puts the brush on a tile; dragging paints turfs and areas.",
            "Fill: drag a rectangle, release to fill it with the brush.",
            "Right click: inspect a tile. Middle drag: pan. Wheel: scroll (shift sideways, ctrl zooms).",
            "Ctrl+C / X / V: copy, cut, paste at the mouse (Ctrl+Shift+V pastes only the objs).",
            "Del: delete the objs in the selection. Esc: deselect. PgUp/PgDn: change level.",
            "Ctrl+Z / Ctrl+Y: undo and redo. Ctrl+H: find and replace. Ctrl+G: go to coordinates.",
            "A turf or an area placed replaces the tile's; anything else stacks on top.",
        )))

    # ---- minimap ----
    def minimap(self):
        if self._minimap and self._minimap.alive():
            self._minimap.win.lift()
            return
        t = self.cur()
        if t:
            self._minimap = Minimap(self, t)

    def minimap_dirty(self, tab):
        if self._minimap and self._minimap.alive():
            self._minimap.schedule(tab)

    def minimap_view(self, tab):
        if self._minimap and self._minimap.alive() and self._minimap.tab is tab:
            self._minimap.draw_view()

    def run(self):
        self.root.mainloop()


class FindDialog:
    """Find every instance of a type (subtypes and vars optional), jump to one, replace them all, or delete them"""

    def __init__(self, app, tab):
        self.app = app
        self.tab = tab
        w = self.win = tk.Toplevel(app.root)
        w.title("Find and replace - %s" % app.tab_title(tab))
        w.geometry("620x520")
        top = ttk.Frame(w)
        top.pack(fill="x", padx=6, pady=6)
        self.path = tk.StringVar(value=app.brush_path)
        self.vars_ = tk.StringVar()
        self.subtypes = tk.BooleanVar(value=True)
        self.level_only = tk.BooleanVar(value=False)
        self.in_selection = tk.BooleanVar(value=False)
        ttk.Label(top, text="type").grid(row=0, column=0, sticky="w")
        ttk.Entry(top, textvariable=self.path, width=60).grid(row=0, column=1, sticky="we")
        ttk.Label(top, text="vars (json)").grid(row=1, column=0, sticky="w")
        ttk.Entry(top, textvariable=self.vars_, width=60).grid(row=1, column=1, sticky="we")
        opts = ttk.Frame(top)
        opts.grid(row=2, column=1, sticky="w")
        ttk.Checkbutton(opts, text="subtypes", variable=self.subtypes).pack(side="left")
        ttk.Checkbutton(opts, text="this level only", variable=self.level_only).pack(side="left")
        ttk.Checkbutton(opts, text="in the selection", variable=self.in_selection).pack(side="left")
        ttk.Button(top, text="Find", command=self.find).grid(row=0, column=2, rowspan=2, padx=4)
        self.results = tk.Listbox(w)
        self.results.pack(fill="both", expand=True, padx=6)
        self.results.bind("<Double-1>", lambda e: self.jump())
        self.count = ttk.Label(w, text="")
        self.count.pack(fill="x", padx=6)
        rep = ttk.LabelFrame(w, text="Replace with")
        rep.pack(fill="x", padx=6, pady=6)
        self.new_path = tk.StringVar()
        self.keep_vars = tk.BooleanVar(value=True)
        ttk.Entry(rep, textvariable=self.new_path, width=50).pack(side="left", padx=4)
        ttk.Checkbutton(rep, text="keep vars", variable=self.keep_vars).pack(side="left")
        ttk.Button(rep, text="Replace all", command=self.replace).pack(side="left", padx=4)
        ttk.Button(w, text="Delete all found (objs)", command=self.delete_all).pack(anchor="e", padx=6, pady=(0, 6))
        self.hits = []

    def _vars(self):
        txt = self.vars_.get().strip()
        if not txt:
            return None
        try:
            v = json.loads(txt)
            return v if isinstance(v, dict) else None
        except ValueError:
            messagebox.showerror("bad json", "the vars filter must be a json object", parent=self.win)
            return None

    def _rect(self):
        t = self.tab
        if self.in_selection.get() and t.selection:
            return t.selection
        if self.level_only.get():
            return Rect(t.z, 0, 0, t.map.width - 1, t.map.height - 1)
        return None

    def find(self):
        t = self.tab
        rect = self._rect()
        hits = t.editor.find(self.path.get().strip(), self.subtypes.get(), self._vars(), rect.z if rect else None)
        self.hits = [h for h in hits if not rect or (h[1], h[2]) in rect]
        self.results.delete(0, "end")
        for z, x, y, i in self.hits[:5000]:
            a = t.map.tile(z, x, y)[i]
            dx, dy, dz = t.map.dm_coords(x, y, z)
            self.results.insert("end", "(%d, %d, %d)  %s%s" % (dx, dy, dz, a["type"], "  " + json.dumps(a["vars"]) if a.get("vars") else ""))
        self.count.configure(text="%d found" % len(self.hits))

    def jump(self):
        sel = self.results.curselection()
        if not sel:
            return
        z, x, y, _i = self.hits[sel[0]]
        t = self.tab
        t.set_z(z)
        self.app.z_var.set(z + 1)
        t.scroll_to(x, y)
        self.app.inspect(t, x, y)

    def replace(self):
        new = self.new_path.get().strip()
        if not self.app.tree.exists(new):
            messagebox.showerror("unknown type", "%s isn't a type" % new, parent=self.win)
            return
        try:
            n = self.tab.editor.replace(self.path.get().strip(), new, self.subtypes.get(), self.keep_vars.get(), self._rect())
        except ValueError as e:
            messagebox.showerror("can't", str(e), parent=self.win)
            return
        self.find()
        self.count.configure(text="replaced %d, %d left" % (n, len(self.hits)))

    def delete_all(self):
        path = self.path.get().strip()
        if not messagebox.askyesno("delete", "delete every %s%s?" % (path, " and its subtypes" if self.subtypes.get() else ""), parent=self.win):
            return
        try:
            n = self.tab.editor.delete_all(path, self.subtypes.get(), self._rect())
        except ValueError as e:
            messagebox.showerror("can't", str(e), parent=self.win)
            return
        self.find()
        self.count.configure(text="deleted %d" % n)


class FormDialog(simpledialog.Dialog):
    """A dialog of labelled entries"""

    fields = ()

    def __init__(self, parent, title, initial):
        self.initial = initial
        self.entries = {}
        self.result = None
        super().__init__(parent, title)

    def body(self, master):
        for i, (key, label) in enumerate(self.fields):
            ttk.Label(master, text=label).grid(row=i, column=0, sticky="w")
            e = ttk.Entry(master, width=40)
            e.insert(0, str(self.initial.get(key, "")))
            e.grid(row=i, column=1, sticky="we")
            self.entries[key] = e
        return self.entries[self.fields[0][0]]

    def values(self):
        return {k: e.get().strip() for k, e in self.entries.items()}


class NewMapDialog(FormDialog):
    fields = (("name", "name"), ("width", "width"), ("height", "height"), ("depth", "levels"), ("turf", "turf"), ("area", "area"))

    def __init__(self, parent):
        super().__init__(parent, "New map", {"name": "new map", "width": 100, "height": 100, "depth": 1, "turf": "/turf/open/space/basic", "area": "/area/space"})

    def validate(self):
        v = self.values()
        try:
            w, h, d = int(v["width"]), int(v["height"]), int(v["depth"])
            if not (1 <= w <= 1000 and 1 <= h <= 1000 and 1 <= d <= 20) or not v["name"]:
                raise ValueError
        except ValueError:
            messagebox.showerror("bad size", "width and height 1 to 1000, 1 to 20 levels, and a name", parent=self)
            return False
        self.result = (v["name"], w, h, d, v["turf"], v["area"])
        return True


class ResizeDialog(FormDialog):
    fields = (("width", "width"), ("height", "height"), ("depth", "levels"), ("ax", "anchor x (0 left, 0.5 centre, 1 right)"), ("ay", "anchor y (0 top, 0.5 centre, 1 bottom)"))

    def __init__(self, parent, m):
        super().__init__(parent, "Resize %s" % m.name, {"width": m.width, "height": m.height, "depth": m.depth, "ax": 0, "ay": 0})

    def validate(self):
        v = self.values()
        try:
            w, h, d, ax, ay = int(v["width"]), int(v["height"]), int(v["depth"]), float(v["ax"]), float(v["ay"])
            if not (1 <= w <= 1000 and 1 <= h <= 1000 and 1 <= d <= 20 and 0 <= ax <= 1 and 0 <= ay <= 1):
                raise ValueError
        except ValueError:
            messagebox.showerror("bad size", "width and height 1 to 1000, 1 to 20 levels, anchors 0 to 1", parent=self)
            return False
        self.result = (w, h, d, ax, ay)
        return True


class Minimap:
    """The whole level at one pixel a tile (scaled up for small maps), coloured by the top turf or obj; click to go there"""

    def __init__(self, app, tab):
        self.app = app
        self.tab = tab
        self.win = tk.Toplevel(app.root)
        self.win.title("Minimap")
        self.scale = max(1, min(4, 400 // max(tab.map.width, tab.map.height)))
        self.canvas = tk.Canvas(self.win, width=tab.map.width * self.scale, height=tab.map.height * self.scale, background="#000", highlightthickness=0)
        self.canvas.pack()
        self.canvas.bind("<Button-1>", self.click)
        self.canvas.bind("<B1-Motion>", self.click)
        self.image = None
        self._pending = None
        self.draw()

    def alive(self):
        try:
            return bool(self.win.winfo_exists())
        except tk.TclError:
            return False

    def schedule(self, tab):
        self.tab = tab
        if self._pending is None:
            self._pending = self.win.after(400, self.draw)

    def colour_of(self, atoms):
        tree = self.app.tree
        objs = [a for a in atoms if kind_of(a["type"]) == OBJ and not a["type"].startswith(("/obj/effect", "/obj/item"))]
        for a in reversed(objs):
            v = atom_vars(tree, a)
            if v.get("density"):
                c = self.app.sprites.colour(v.get("icon"), v.get("iconState", ""), v.get("dir", 2))
                if c:
                    return c
        turf = next((a for a in atoms if kind_of(a["type"]) == TURF), None)
        if turf:
            v = atom_vars(tree, turf)
            return self.app.sprites.colour(v.get("icon"), v.get("iconState", ""), v.get("dir", 2)) or "#202020"
        return "#000000"

    def draw(self):
        self._pending = None
        if not self.alive():
            return
        t = self.tab
        m = t.map
        s = self.scale
        self.canvas.configure(width=m.width * s, height=m.height * s)
        img = tk.PhotoImage(width=m.width * s, height=m.height * s)
        grid = m.levels[t.z]
        rows = []
        for row in grid:
            line = "{" + " ".join(c for atoms in row for c in [self.colour_of(atoms)] * s) + "}"
            rows.extend([line] * s)
        img.put(" ".join(rows))
        self.image = img
        self.canvas.delete("all")
        self.canvas.create_image(0, 0, image=img, anchor="nw")
        self.draw_view()

    def draw_view(self):
        if not self.alive():
            return
        t = self.tab
        c = t.canvas
        ts = t.ts()
        s = self.scale
        x0, y0 = c.canvasx(0) / ts, c.canvasy(0) / ts
        x1, y1 = c.canvasx(c.winfo_width()) / ts, c.canvasy(c.winfo_height()) / ts
        self.canvas.delete("view")
        self.canvas.create_rectangle(x0 * s, y0 * s, x1 * s, y1 * s, outline="#ff0", tags=("view",))

    def click(self, ev):
        self.tab.scroll_to(int(ev.x / self.scale), int(ev.y / self.scale))
        self.draw_view()


def run(paths):
    App(paths).run()
