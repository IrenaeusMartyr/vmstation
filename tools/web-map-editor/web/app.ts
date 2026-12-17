/** What the editor is doing: the open maps, the brush, what's selected, what's shown. The panels and tools share this */
import { clear, copy, type Clip, type Filter, inRect, type PasteMode, pasted, place, rectHeight, rectOf, rectWidth, removeAt, replaceAt, type Rect, withVar } from "../core/edit";
import type { Laying } from "../core/lay";
import { type Atom, atomSignature, MapDoc } from "../core/map";
import { type Turn, turnAtom, turnClip } from "../core/transform";
import { CATEGORIES, type Category, categoryOf, kindOf, type TypeTree } from "../core/types";
import { api, ApiError } from "./api";
import { ask, h } from "./dom";
import type { Sprites } from "./sprites";
import { keep, load, unsaved, type Unsaved } from "./store";
import type { Camera, MapView, Shown } from "./view";

export interface Tab {
  id: string;
  doc: MapDoc;
  /** Where it's saved, under server/data/maps; null for one that never was */
  path: string | null;
  /** When its file was last changed, as of when it was read or written */
  mtime: number | null;
  z: number;
  camera: Camera;
  selection: Rect | null;
  /** The atom in hand: its tile and its place in the tile's list */
  picked: { x: number; y: number; i: number } | null;
}

export type Topic = "tabs" | "tab" | "doc" | "brush" | "tool" | "selection" | "shown" | "looks" | "types" | "clip" | "stamps" | "busy";

export type ToolId = "select" | "brush" | "rect" | "fill" | "erase" | "pick" | "lay" | "paste";

export interface Options {
  size: number;
  rect: "filled" | "outline";
  fill: "turf" | "area" | "room";
  erase: "top" | "objects" | "brush";
  lay: Laying;
  paste: PasteMode;
}

const RECENT_BRUSHES = 24;
const RECENT_MAPS = 12;
const UNSAVED_AFTER_MS = 2500;
const ALL_ON = Object.fromEntries(CATEGORIES.map((c) => [c.id, "on"])) as Record<Category, Shown>;

export const VIEWS: { id: string; label: string; shown: Record<Category, Shown> }[] = [
  { id: "all", label: "Everything", shown: { ...ALL_ON, area: "off" } },
  { id: "under", label: "Under the floor", shown: { ...ALL_ON, turf: "dim", obj: "dim", mob: "off", decal: "off", marker: "off", area: "off" } },
  { id: "areas", label: "Areas", shown: { ...ALL_ON, obj: "dim", mob: "off", pipe: "off", cable: "off", disposal: "off", decal: "off", marker: "off" } },
  { id: "floor", label: "Floor plan", shown: { ...ALL_ON, mob: "off", pipe: "off", cable: "off", disposal: "off", marker: "off", area: "off", obj: "dim" } },
];

export class App {
  tabs: Tab[] = [];
  tab: Tab | null = null;
  brush: Atom | null = load<Atom | null>("brush", { type: "/turf/open/floor/plasteel" });
  tool: ToolId = "select";
  before: ToolId = "select";
  options: Options = { size: 1, rect: "filled", fill: "turf", erase: "top", lay: { what: "cable", colour: "supply", hidden: true, layer: 2 }, paste: "everything", ...load<Partial<Options>>("options", {}) };
  clip: Clip | null = null;
  recent: Atom[] = load("recentBrushes", []);
  pinned: Atom[] = load("pinned", []);
  recentMaps: string[] = load("recentMaps", []);
  looks: { state: "starting" | "ready" | "failed"; error?: string } = { state: "starting" };
  /** Tiles that differ from the file are marked */
  showChanges = false;
  flash: { x: number; y: number; until: number } | null = null;
  view!: MapView;
  /** Run on every frame the map is drawn */
  readonly frames = new Set<() => void>();
  /** Set by the panels: opens Find on a type, and keeps the selection as a stamp */
  findType: ((type: string, here?: boolean) => void) | null = null;
  saveStamp: (() => void) | null = null;
  openPanel: ((id: "place" | "find" | "checks" | "stamps") => void) | null = null;

  private hearers = new Map<Topic, Set<() => void>>();
  private news = new Set<Topic>();
  private timers = new Map<string, number>();

  constructor(
    readonly tree: TypeTree,
    readonly sprites: Sprites,
  ) {}

  // ---- telling the panels ----
  on(topics: Topic[], fn: () => void) {
    for (const t of topics) (this.hearers.get(t) ?? this.hearers.set(t, new Set()).get(t)!).add(fn);
  }
  emit(...topics: Topic[]) {
    if (!this.news.size)
      requestAnimationFrame(() => {
        const run = new Set<() => void>();
        for (const t of this.news) for (const fn of this.hearers.get(t) ?? []) run.add(fn);
        this.news.clear();
        for (const fn of run) fn();
      });
    for (const t of topics) this.news.add(t);
    this.view?.refresh();
  }

  toast(text: string, kind: "info" | "error" = "info", action?: { label: string; run: () => void }) {
    const host = document.querySelector(".toasts")!;
    const el = h("div", { class: `toast ${kind}`, role: kind === "error" ? "alert" : "status" }, h("span", null, text), action ? h("button", { type: "button", onclick: () => (el.remove(), action.run()) }, action.label) : null);
    host.append(el);
    while (host.children.length > 3) host.firstElementChild!.remove();
    setTimeout(() => el.remove(), kind === "error" || action ? 9000 : 3500);
  }
  fail(e: unknown) {
    this.toast((e as Error).message, "error");
    if (!(e instanceof ApiError)) console.error(e);
  }

  // ---- maps ----
  name(tab: Tab) {
    return tab.path ? tab.path.slice(tab.path.lastIndexOf("/") + 1).replace(/\.json$/, "") : tab.doc.name;
  }

  addTab(doc: MapDoc, path: string | null, mtime: number | null, id: string = crypto.randomUUID()): Tab {
    const tab: Tab = { id, doc, path, mtime, z: 0, camera: { x: doc.width / 2, y: doc.height / 2, zoom: 0 }, selection: null, picked: null };
    this.tabs.push(tab);
    doc.listeners.add((tiles) => {
      this.view.changed(doc, tiles);
      if (tiles === null) {
        tab.z = Math.min(tab.z, doc.depth - 1);
        tab.selection = tab.picked = null;
        this.emit("tab", "tabs", "selection");
      }
      if (tab.picked && !doc.atoms(tab.picked.x, tab.picked.y, tab.z)[tab.picked.i]) tab.picked = null;
      this.emit("doc");
      this.keepUnsaved(tab);
    });
    this.show(tab);
    return tab;
  }

  show(tab: Tab | null) {
    this.tab?.doc.commit();
    this.tab = tab;
    this.view.scene = tab;
    if (tab && !tab.camera.zoom)
      // Once the page has made room for it: the first map opened takes the welcome's place
      requestAnimationFrame(() => requestAnimationFrame(() => !tab.camera.zoom && this.tab === tab && this.view.fit()));
    this.remember();
    this.emit("tab", "tabs", "doc", "selection");
  }

  async open(path: string): Promise<Tab | null> {
    const there = this.tabs.find((t) => t.path === path);
    if (there) {
      this.show(there);
      return there;
    }
    try {
      const { text, mtime } = await api.maps.read(path);
      const tab = this.addTab(MapDoc.parse(text), path, mtime);
      this.recentMaps = [path, ...this.recentMaps.filter((p) => p !== path)].slice(0, RECENT_MAPS);
      keep("recentMaps", this.recentMaps);
      return tab;
    } catch (e) {
      this.fail(e);
      return null;
    }
  }

  /** Back as it was left: the same maps open, with what wasn't saved of them */
  async restore(wanted: string | null) {
    const left = new Map((await unsaved.all()).map((u) => [u.id, u]));
    const session = load<{ open: { id: string; path: string | null; z: number; camera: Camera }[]; at: number }>("session", { open: [], at: 0 });
    for (const s of session.open) {
      const u = left.get(s.id);
      left.delete(s.id);
      const tab = u ? await this.bringBack(u) : s.path ? await this.open(s.path) : null;
      if (tab && s.camera.zoom) Object.assign(tab, { z: Math.min(s.z, tab.doc.depth - 1), camera: s.camera });
    }
    for (const u of left.values()) await this.bringBack(u);
    if (wanted) await this.open(wanted);
    else if (this.tabs[session.at]) this.show(this.tabs[session.at]);
    this.view.refresh();
  }
  private async bringBack(u: Unsaved): Promise<Tab | null> {
    try {
      const doc = MapDoc.parse(u.text);
      doc.markUnsaved();
      const tab = this.addTab(doc, u.path, u.mtime, u.id);
      if (u.path) {
        const file = await api.maps.read(u.path).catch(() => null);
        if (file) doc.compareWith(MapDoc.parse(file.text));
      }
      this.toast(`${this.name(tab)} is back with the changes you hadn't saved`);
      return tab;
    } catch (e) {
      this.fail(e);
      return null;
    }
  }
  remember() {
    keep("session", { open: this.tabs.map((t) => ({ id: t.id, path: t.path, z: t.z, camera: t.camera })), at: this.tab ? this.tabs.indexOf(this.tab) : 0 });
  }
  private keepUnsaved(tab: Tab) {
    clearTimeout(this.timers.get(tab.id));
    this.timers.set(
      tab.id,
      window.setTimeout(() => {
        if (!this.tabs.includes(tab)) return;
        if (tab.doc.editing) return this.keepUnsaved(tab);
        if (tab.doc.dirty) void unsaved.put({ id: tab.id, path: tab.path, mtime: tab.mtime, text: tab.doc.serialize(), when: Date.now() });
        else void unsaved.remove(tab.id);
      }, UNSAVED_AFTER_MS),
    );
  }

  /** Writes a map to its file, or to `path`. False if it wasn't */
  async save(tab: Tab, path = tab.path): Promise<boolean> {
    if (!path) return false;
    tab.doc.commit();
    const { head } = tab.doc;
    const levels = tab.doc.levels.map((l) => l.slice());
    const text = tab.doc.serialize();
    const write = async (expect: number | null | "any"): Promise<boolean> => {
      try {
        const { mtime } = await api.maps.write(path, text, expect);
        Object.assign(tab, { path, mtime });
        tab.doc.markSaved(head, levels);
        void unsaved.remove(tab.id);
        this.recentMaps = [path, ...this.recentMaps.filter((p) => p !== path)].slice(0, RECENT_MAPS);
        keep("recentMaps", this.recentMaps);
        this.remember();
        this.emit("tabs", "doc");
        this.toast(api.hosted ? `Saved ${path} in this browser` : `Saved ${path}`);
        return true;
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 409) {
          this.fail(e);
          return false;
        }
        const answer = await ask("The file has changed", `${e.message}. Saving now would write over that.`, [
          { label: "Keep both: don't save", value: "no", primary: true },
          { label: "Write over it", value: "yes", danger: true },
        ]);
        return answer === "yes" ? write("any") : false;
      }
    };
    return write(path === tab.path ? tab.mtime : null);
  }

  /** Looks whether something else changed the open maps' files: git, another editor */
  async checkFiles() {
    for (const tab of this.tabs) {
      if (!tab.path) continue;
      const now = await api.maps.mtime(tab.path).catch(() => null);
      if (!now || now.mtime === null || now.mtime === tab.mtime || !this.tabs.includes(tab)) continue;
      if (tab.doc.dirty) {
        this.toast(`${this.name(tab)} was changed on the disk while you have unsaved changes. Saving will ask first.`, "error");
        continue;
      }
      await this.reread(tab);
      this.toast(`${this.name(tab)} changed on the disk and was read again`);
    }
  }
  async reread(tab: Tab) {
    try {
      const { text, mtime } = await api.maps.read(tab.path!);
      const fresh = this.addTab(MapDoc.parse(text), tab.path, mtime);
      Object.assign(fresh, { z: Math.min(tab.z, fresh.doc.depth - 1), camera: tab.camera });
      this.tabs.pop();
      this.tabs[this.tabs.indexOf(tab)] = fresh;
      this.view.forget(tab.doc);
      void unsaved.remove(tab.id);
      this.show(fresh);
    } catch (e) {
      this.fail(e);
    }
  }

  /** Shuts a map, asking first if it isn't saved. `saveAs` is for one with no file yet */
  async close(tab: Tab, saveAs: (t: Tab) => Promise<boolean>) {
    if (tab.doc.dirty) {
      this.show(tab);
      const answer = await ask(`Save ${this.name(tab)}?`, "It has changes that aren't in its file.", [
        { label: "Cancel", value: "cancel" },
        { label: "Don't save", value: "drop", danger: true },
        { label: "Save", value: "save", primary: true },
      ]);
      if (!answer || answer === "cancel") return;
      if (answer === "save" && !(await (tab.path ? this.save(tab) : saveAs(tab)))) return;
    }
    const at = this.tabs.indexOf(tab);
    this.tabs.splice(at, 1);
    this.view.forget(tab.doc);
    void unsaved.remove(tab.id);
    this.show(this.tabs[Math.min(at, this.tabs.length - 1)] ?? null);
  }

  // ---- what may be touched ----
  /** What's hidden or dimmed is left alone by every tool */
  touchable: Filter = (a) => this.view.shown[categoryOf(a.type)] === "on" || (kindOf(a.type) === "area" && this.view.shown.area === "off" && this.view.shown.turf === "on");
  setShown(shown: Partial<Record<Category, Shown>>) {
    Object.assign(this.view.shown, shown);
    keep("shown", this.view.shown);
    this.view.stale();
    this.emit("shown");
  }
  /** Whether the brush may be put down: not on a layer that isn't shown */
  brushShown(): boolean {
    return !!this.brush && (kindOf(this.brush.type) === "area" || this.view.shown[categoryOf(this.brush.type)] === "on");
  }

  // ---- brush ----
  setBrush(atom: Atom, use = true) {
    this.brush = atom;
    const sig = atomSignature(atom);
    this.recent = [atom, ...this.recent.filter((a) => atomSignature(a) !== sig)].slice(0, RECENT_BRUSHES);
    keep("brush", atom);
    keep("recentBrushes", this.recent);
    // Something to put down is in hand: take up a tool that puts things down
    if (use && !["brush", "rect", "fill"].includes(this.tool)) this.setTool("brush");
    // A brush on a layer that's hidden would do nothing
    const cat = categoryOf(atom.type);
    if (this.view && this.view.shown[cat] !== "on" && (cat !== "area" || use)) this.setShown({ [cat]: "on" });
    this.emit("brush");
  }
  isPinned(atom: Atom) {
    const sig = atomSignature(atom);
    return this.pinned.some((a) => atomSignature(a) === sig);
  }
  pin(atom: Atom) {
    const sig = atomSignature(atom);
    this.pinned = this.isPinned(atom) ? this.pinned.filter((a) => atomSignature(a) !== sig) : [...this.pinned, atom];
    keep("pinned", this.pinned);
    this.emit("brush");
  }
  setTool(tool: ToolId) {
    if (tool === this.tool) return;
    this.tab?.doc.cancel();
    this.before = this.tool === "pick" || this.tool === "paste" ? this.before : this.tool;
    this.tool = tool;
    this.emit("tool");
  }
  setOption(o: Partial<Options>) {
    Object.assign(this.options, o);
    keep("options", this.options);
    this.emit("tool");
  }

  // ---- selection ----
  select(rect: Rect | null, picked: Tab["picked"] = null) {
    if (!this.tab) return;
    this.tab.selection = rect;
    this.tab.picked = picked;
    this.emit("selection");
  }
  pickedAtom(): Atom | null {
    const t = this.tab;
    return t?.picked ? (t.doc.atoms(t.picked.x, t.picked.y, t.z)[t.picked.i] ?? null) : null;
  }
  /** Goes to a tile and shows which it is */
  goTo(x: number, y: number, z: number, atom?: Atom) {
    const t = this.tab;
    if (!t) return;
    t.z = z;
    const i = atom ? t.doc.atoms(x, y, z).indexOf(atom) : -1;
    this.select(rectOf(x, y, x, y), i < 0 ? null : { x, y, i });
    this.flash = { x, y, until: performance.now() + 1200 };
    this.view.goTo(x, y);
    this.emit("tab");
  }
  setLevel(z: number) {
    const t = this.tab;
    if (!t || z < 0 || z >= t.doc.depth) return;
    t.doc.cancel();
    t.z = z;
    t.picked = null;
    this.emit("tab", "selection");
  }

  // ---- changes ----
  step(label: string, change: (doc: MapDoc, z: number) => void): boolean {
    const t = this.tab;
    return !!t && t.doc.step(label, () => change(t.doc, t.z));
  }
  undo() {
    const s = this.tab?.doc.undo();
    if (s) this.toast(`Undid: ${s.label}`);
  }
  redo() {
    const s = this.tab?.doc.redo();
    if (s) this.toast(`Did again: ${s.label}`);
  }

  /** What's picked, or every tile selected, on the clipboard */
  copySelection(): boolean {
    const t = this.tab;
    if (!t?.selection) {
      this.toast("Select something to copy first");
      return false;
    }
    const atom = this.pickedAtom();
    const one = atom && rectWidth(t.selection) * rectHeight(t.selection) === 1;
    this.clip = one ? { width: 1, height: 1, cells: [[atom]] } : copy(t.doc, t.selection, t.z, this.touchable);
    this.emit("clip");
    this.toast(one ? `Copied ${this.tree.name(atom.type)}` : `Copied ${this.clip.width} × ${this.clip.height} tiles`);
    return true;
  }
  deleteSelection(ground = false, label = "Delete") {
    const t = this.tab;
    if (!t?.selection) return;
    const p = t.picked;
    if (p && !ground && rectWidth(t.selection) * rectHeight(t.selection) === 1) return this.deleteAtom(p.x, p.y, p.i);
    const r = t.selection;
    this.step(label, (doc, z) => clear(doc, r, z, ground, this.touchable));
  }
  deleteAtom(x: number, y: number, i: number) {
    const atom = this.tab?.doc.atoms(x, y, this.tab.z)[i];
    if (!atom) return;
    if (kindOf(atom.type) === "turf" || kindOf(atom.type) === "area") return this.toast(`A tile always has a ${kindOf(atom.type)}. Paint another over it, or press Shift+Delete to empty the tile.`);
    this.step(`Delete ${this.tree.name(atom.type)}`, (doc, z) => doc.set(x, y, z, removeAt(doc.atoms(x, y, z), i)));
    this.select(rectOf(x, y, x, y));
  }
  /** Changes the atom that's picked */
  changePicked(label: string, change: (a: Atom) => Atom) {
    const p = this.tab?.picked;
    const atom = this.pickedAtom();
    if (p && atom) this.step(label, (doc, z) => doc.set(p.x, p.y, z, replaceAt(doc.atoms(p.x, p.y, z), p.i, change(atom))));
  }
  setVar(name: string, value: unknown) {
    this.changePicked(`Set ${name}`, (a) => withVar(this.tree, a, name, value));
  }
  /** Moves an atom to another tile, on top of what's there */
  moveAtom(from: { x: number; y: number; i: number }, x: number, y: number) {
    const t = this.tab;
    const atom = t?.doc.atoms(from.x, from.y, t.z)[from.i];
    if (!t || !atom || !t.doc.inside(x, y) || (x === from.x && y === from.y)) return;
    if (kindOf(atom.type) === "turf" || kindOf(atom.type) === "area") return;
    this.step(`Move ${this.tree.name(atom.type)}`, (doc, z) => {
      doc.set(from.x, from.y, z, removeAt(doc.atoms(from.x, from.y, z), from.i));
      doc.set(x, y, z, place(doc.atoms(x, y, z), atom));
    });
    this.select(rectOf(x, y, x, y), { x, y, i: t.doc.atoms(x, y, t.z).lastIndexOf(atom) });
  }
  /** Moves (or copies) a block of tiles. What it leaves behind is empty */
  moveBlock(r: Rect, dx: number, dy: number, leave: boolean) {
    const t = this.tab;
    if (!t || (!dx && !dy)) return;
    this.step(leave ? "Copy tiles" : "Move tiles", (doc, z) => {
      const clip = copy(doc, r, z, this.touchable);
      if (!leave) clear(doc, r, z, true, this.touchable);
      clip.cells.forEach((atoms, i) => {
        const x = r.x0 + dx + (i % clip.width);
        const y = r.y0 + dy + Math.floor(i / clip.width);
        if (atoms && doc.inside(x, y, z)) doc.set(x, y, z, pasted(doc.atoms(x, y, z), atoms, "everything", this.touchable));
      });
    });
    const to = { x0: Math.max(0, r.x0 + dx), y0: Math.max(0, r.y0 + dy), x1: Math.min(t.doc.width - 1, r.x1 + dx), y1: Math.min(t.doc.height - 1, r.y1 + dy) };
    this.select(to.x0 <= to.x1 && to.y0 <= to.y1 ? to : null);
  }

  /** Turns whatever is in hand: the block being pasted, what's picked, the selection, or the brush */
  turn(how: Turn) {
    const { faces } = this.sprites;
    const t = this.tab;
    const names: Record<Turn, string> = { right: "Turn right", left: "Turn left", across: "Mirror across", down: "Mirror down" };
    if (this.tool === "paste" && this.clip) {
      this.clip = turnClip(this.tree, this.clip, how, faces);
      return this.emit("clip");
    }
    if (this.tool === "select" && t) {
      if (t.picked) return this.changePicked(names[how], (a) => turnAtom(this.tree, a, how, faces));
      const r = t.selection;
      if (!r) return;
      const w = rectWidth(r);
      const hgt = rectHeight(r);
      if ((how === "left" || how === "right") && w !== hgt) return this.toast("Only a square can be turned where it is. Copy it, and turn it while you paste.");
      return void this.step(names[how], (doc, z) => {
        const clip = turnClip(this.tree, copy(doc, r, z, this.touchable), how, faces);
        clear(doc, r, z, true, this.touchable);
        clip.cells.forEach((atoms, i) => {
          const x = r.x0 + (i % w);
          const y = r.y0 + Math.floor(i / w);
          if (atoms) doc.set(x, y, z, pasted(doc.atoms(x, y, z), atoms, "everything", this.touchable));
        });
      });
    }
    if (this.brush) this.setBrush(turnAtom(this.tree, this.brush, how, faces), false);
  }
  nudge(dx: number, dy: number, pixels: boolean) {
    const t = this.tab;
    if (!t) return;
    if (t.picked) {
      if (!pixels) return this.moveAtom(t.picked, t.picked.x + dx, t.picked.y + dy);
      return this.changePicked("Nudge", (a) => {
        const v = (n: string) => Number(a.vars?.[n] ?? this.tree.vars(a.type)[n] ?? 0) || 0;
        return withVar(this.tree, withVar(this.tree, a, "pixelX", v("pixelX") + dx), "pixelY", v("pixelY") - dy);
      });
    }
    if (t.selection && !pixels) this.moveBlock(t.selection, dx, dy, false);
  }
  /** Where a tile is as the game counts: from 1, y up from the bottom */
  coords(x: number, y: number, z = this.tab?.z ?? 0) {
    return { x: x + 1, y: (this.tab?.doc.height ?? 0) - y, z: z + 1 };
  }
  isSelected(x: number, y: number) {
    return !!this.tab?.selection && inRect(this.tab.selection, x, y);
  }
}
