/** The tools: what a press, a drag and a let-go on the map do, and what each draws over it while it works */
import { clipRect, elbow, flood, line, paint, pasted, paste, rectHeight, rectOf, rectWidth, removeAt, tilesOf, withVar, type Rect } from "../core/edit";
import { lay } from "../core/lay";
import { atomSignature, type Atom } from "../core/map";
import { categoryOf, kindOf } from "../core/types";
import type { App, ToolId } from "./app";
import type { MapView } from "./view";

/** The pointer on the map: in tiles with fractions, and the tile it's on */
export interface Point {
  x: number;
  y: number;
  tx: number;
  ty: number;
  shift: boolean;
  alt: boolean;
  ctrl: boolean;
}

const ACCENT = "#f0b24a";
const FLOOD_PREVIEW = 4000;

export abstract class Tool {
  abstract label: string;
  abstract icon: string;
  abstract key: string;
  cursor = "crosshair";
  constructor(protected app: App) {}
  /** What to do with it, in a line */
  abstract hint(): string;
  down(_p: Point) {}
  move(_p: Point, _dragging: boolean) {}
  up(_p: Point) {}
  /** The drag was called off */
  cancel() {}
  marks(_ctx: CanvasRenderingContext2D, _view: MapView, _hover: Point | null) {}
}

export function outline(ctx: CanvasRenderingContext2D, view: MapView, r: Rect, colour = ACCENT, dash = false, fillIn = false) {
  const a = view.toView(r.x0, r.y0);
  const b = view.toView(r.x1 + 1, r.y1 + 1);
  const box: [number, number, number, number] = [Math.round(a.x) + 0.5, Math.round(a.y) + 0.5, Math.round(b.x - a.x) - 1, Math.round(b.y - a.y) - 1];
  if (fillIn) {
    ctx.fillStyle = "rgb(240 178 74 / .12)";
    ctx.fillRect(...box);
  }
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgb(0 0 0 / .55)";
  ctx.setLineDash([]);
  ctx.strokeRect(...box);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = colour;
  if (dash) ctx.setLineDash([6, 4]);
  ctx.strokeRect(...box);
  ctx.setLineDash([]);
}
function sizeLabel(ctx: CanvasRenderingContext2D, view: MapView, r: Rect) {
  const p = view.toView(r.x1 + 1, r.y1 + 1);
  const text = `${rectWidth(r)} × ${rectHeight(r)}`;
  ctx.font = "600 12px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const w = ctx.measureText(text).width;
  ctx.fillStyle = "rgb(8 9 11 / .85)";
  ctx.fillRect(p.x + 6, p.y + 6, w + 10, 20);
  ctx.fillStyle = "#fff";
  ctx.fillText(text, p.x + 11, p.y + 10);
}

const square = (x: number, y: number, size: number): Rect => ({ x0: x - Math.floor((size - 1) / 2), y0: y - Math.floor((size - 1) / 2), x1: x + Math.floor(size / 2), y1: y + Math.floor(size / 2) });

class Select extends Tool {
  label = "Select";
  icon = "select";
  key = "V";
  override cursor = "default";
  private from: Point | null = null;
  private at: Point | null = null;
  private doing: "box" | "atom" | "block" | null = null;
  private moved = false;

  hint() {
    const t = this.app.tab;
    if (t?.picked) return "Drag it to another tile, or hold Shift to shift it by pixels. Arrows move it, Alt+arrows shift it, R turns it. Click again for what's beneath.";
    if (t?.selection && rectWidth(t.selection) * rectHeight(t.selection) > 1) return "Drag the selection to move it, Alt+drag to copy it. Delete takes the objects, Shift+Delete empties the tiles.";
    return "Click a sprite to pick it, or drag a box around tiles. Alt+click takes a sprite as your brush.";
  }

  override down(p: Point) {
    const t = this.app.tab!;
    this.from = this.at = p;
    this.moved = false;
    this.doing = "box";
    if (t.picked && this.app.view.under(p.x, p.y).some((f) => f.x === t.picked!.x && f.y === t.picked!.y && f.i === t.picked!.i) && !["turf", "area"].includes(kindOf(this.app.pickedAtom()!.type)!)) this.doing = "atom";
    else if (t.selection && rectWidth(t.selection) * rectHeight(t.selection) > 1 && this.app.isSelected(p.tx, p.ty) && !p.shift) this.doing = "block";
  }
  override move(p: Point, dragging: boolean) {
    if (!dragging || !this.from) return;
    this.at = p;
    // A hand that shakes isn't a drag
    if (Math.hypot(p.x - this.from.x, p.y - this.from.y) * this.app.view.scene!.camera.zoom > 4) this.moved = true;
  }
  override up(p: Point) {
    const { from, app, doing } = this;
    this.doing = this.from = null;
    const t = app.tab;
    if (!from || !t) return;
    if (!this.moved) return this.click(p);
    if (doing === "atom" && t.picked) {
      if (p.shift) {
        const [dx, dy] = this.pixels(from, p);
        const atom = app.pickedAtom()!;
        const v = (n: string) => Number(atom.vars?.[n] ?? app.tree.vars(atom.type)[n] ?? 0) || 0;
        app.changePicked("Shift", (a) => withVar(app.tree, withVar(app.tree, a, "pixelX", v("pixelX") + dx), "pixelY", v("pixelY") + dy));
      } else app.moveAtom(t.picked, t.picked.x + p.tx - from.tx, t.picked.y + p.ty - from.ty);
    } else if (doing === "block" && t.selection) app.moveBlock(t.selection, p.tx - from.tx, p.ty - from.ty, p.alt);
    else {
      const r = clipRect(rectOf(from.tx, from.ty, p.tx, p.ty), t.doc);
      app.select(r);
    }
  }
  private pixels(a: Point, b: Point): [number, number] {
    return [Math.round((b.x - a.x) * 32), Math.round((a.y - b.y) * 32)];
  }
  /** The topmost sprite under the pointer, or the next one down if that's the one already picked */
  private click(p: Point) {
    const { app } = this;
    const t = app.tab!;
    if (!t.doc.inside(p.tx, p.ty)) return app.select(null);
    const found = app.view.under(p.x, p.y);
    const at = t.picked ? found.findIndex((f) => f.x === t.picked!.x && f.y === t.picked!.y && f.i === t.picked!.i) : -1;
    const next = found.length ? found[(at + 1) % found.length] : null;
    // A wall lamp is drawn over the tile beside its own: the one that's picked is the one it's on
    if (next) app.select(rectOf(next.x, next.y, next.x, next.y), { x: next.x, y: next.y, i: next.i });
    else app.select(rectOf(p.tx, p.ty, p.tx, p.ty));
  }
  override cancel() {
    this.from = this.doing = null;
  }
  override marks(ctx: CanvasRenderingContext2D, view: MapView) {
    const { from, at, app } = this;
    const t = app.tab;
    if (!from || !at || !this.moved || !t) return;
    const dx = at.tx - from.tx;
    const dy = at.ty - from.ty;
    if (this.doing === "atom" && t.picked) {
      const atom = app.pickedAtom();
      if (!atom) return;
      if (at.shift) {
        const [px, py] = this.pixels(from, at);
        view.ghost(ctx, atom, t.picked.x + px / 32, t.picked.y - py / 32, 0.8);
      } else {
        view.ghost(ctx, atom, t.picked.x + dx, t.picked.y + dy, 0.8);
        outline(ctx, view, rectOf(t.picked.x + dx, t.picked.y + dy, t.picked.x + dx, t.picked.y + dy));
      }
    } else if (this.doing === "block" && t.selection) {
      const r = { x0: t.selection.x0 + dx, y0: t.selection.y0 + dy, x1: t.selection.x1 + dx, y1: t.selection.y1 + dy };
      outline(ctx, view, r, ACCENT, true, true);
    } else {
      const r = clipRect(rectOf(from.tx, from.ty, at.tx, at.ty), t.doc);
      if (!r) return;
      outline(ctx, view, r, ACCENT, false, true);
      sizeLabel(ctx, view, r);
    }
  }
}

/** Anything that changes tiles as it's dragged over them, all of it one step */
abstract class Stroke extends Tool {
  protected last: Point | null = null;
  protected abstract name(): string;
  protected abstract ready(): boolean;
  protected abstract touch(x: number, y: number, p: Point, first: boolean): void;
  private done = new Set<number>();

  override down(p: Point) {
    const t = this.app.tab!;
    if (!this.ready()) return;
    t.doc.begin(this.name());
    this.done.clear();
    const from = p.shift && this.last && t.doc.inside(this.last.tx, this.last.ty) ? this.last : p;
    this.along(from, p, true);
    this.last = p;
  }
  override move(p: Point, dragging: boolean) {
    if (!dragging || !this.app.tab?.doc.editing) return;
    this.along(this.last ?? p, p, false);
    this.last = p;
  }
  private along(a: Point, b: Point, first: boolean) {
    const { doc } = this.app.tab!;
    for (const [x, y] of line(a.tx, a.ty, b.tx, b.ty)) {
      const i = doc.index(x, y, 0);
      if (!doc.inside(x, y) || this.done.has(i)) continue;
      this.done.add(i);
      this.touch(x, y, b, first);
    }
  }
  override up() {
    this.app.tab?.doc.commit();
  }
  override cancel() {
    this.app.tab?.doc.cancel();
  }
}

const BRUSH_FIRST = "Choose something to put down on the left, or Alt+click something on the map.";

class Brush extends Stroke {
  label = "Brush";
  icon = "brush";
  key = "B";
  hint() {
    return this.app.brush ? "Drag to paint. Shift+click draws a line from where you stopped. R turns the brush, [ and ] change its size, Alt+click picks up what's there." : BRUSH_FIRST;
  }
  name() {
    return `Paint ${this.app.tree.name(this.app.brush!.type)}`;
  }
  ready() {
    return this.app.brushShown();
  }
  touch(x: number, y: number) {
    const { doc, z } = this.app.tab!;
    const r = clipRect(square(x, y, this.app.options.size), doc);
    if (r) for (const [tx, ty] of tilesOf(r)) doc.set(tx, ty, z, paint(doc.atoms(tx, ty, z), this.app.brush!));
  }
  override marks(ctx: CanvasRenderingContext2D, view: MapView, hover: Point | null) {
    const { app } = this;
    if (!hover || !app.brush || !app.tab) return;
    const r = clipRect(square(hover.tx, hover.ty, app.options.size), app.tab.doc);
    if (!r) return;
    if (!app.tab.doc.editing) for (const [x, y] of tilesOf(r)) view.ghost(ctx, app.brush, x, y);
    outline(ctx, view, r);
  }
}

class Rectangle extends Tool {
  label = "Rectangle";
  icon = "rect";
  key = "U";
  private from: Point | null = null;
  private at: Point | null = null;
  hint() {
    return this.app.brush ? "Drag a rectangle to fill it with the brush, or only its edge with Outline (or hold Alt)." : BRUSH_FIRST;
  }
  override down(p: Point) {
    if (this.app.brushShown()) this.from = this.at = p;
  }
  override move(p: Point) {
    if (this.from) this.at = p;
  }
  private tiles(r: Rect, alt: boolean): [number, number][] {
    const all = [...tilesOf(r)];
    return (this.app.options.rect === "outline") !== alt ? all.filter(([x, y]) => x === r.x0 || x === r.x1 || y === r.y0 || y === r.y1) : all;
  }
  override up(p: Point) {
    const { from, app } = this;
    this.from = null;
    if (!from || !app.brush || !app.tab) return;
    const r = clipRect(rectOf(from.tx, from.ty, p.tx, p.ty), app.tab.doc);
    if (r) app.step(`Rectangle of ${app.tree.name(app.brush.type)}`, (doc, z) => this.tiles(r, p.alt).forEach(([x, y]) => doc.set(x, y, z, paint(doc.atoms(x, y, z), app.brush!))));
  }
  override cancel() {
    this.from = null;
  }
  override marks(ctx: CanvasRenderingContext2D, view: MapView, hover: Point | null) {
    const { app } = this;
    const a = this.from ?? hover;
    const b = this.from ? this.at : hover;
    if (!a || !b || !app.brush || !app.tab) return;
    const r = clipRect(rectOf(a.tx, a.ty, b.tx, b.ty), app.tab.doc);
    if (!r) return;
    const tiles = this.tiles(r, b.alt);
    if (tiles.length <= 600) for (const [x, y] of tiles) view.ghost(ctx, app.brush, x, y);
    outline(ctx, view, r, ACCENT, false, tiles.length > 600);
    if (this.from) sizeLabel(ctx, view, r);
  }
}

class Fill extends Tool {
  label = "Fill";
  icon = "fill";
  key = "G";
  private shown: { key: string; tiles: [number, number][] } | null = null;
  hint() {
    return this.app.brush ? "Click to fill every joined tile with the brush. With a selection, it stays inside that." : BRUSH_FIRST;
  }
  private tiles(p: Point): [number, number][] {
    const t = this.app.tab!;
    const s = t.selection;
    const within = s && rectWidth(s) * rectHeight(s) > 1 && this.app.isSelected(p.tx, p.ty) ? s : null;
    return flood(t.doc, p.tx, p.ty, t.z, this.app.options.fill, within);
  }
  override down(p: Point) {
    const { app } = this;
    if (!app.brushShown()) return;
    const tiles = this.tiles(p);
    app.step(`Fill with ${app.tree.name(app.brush!.type)}`, (doc, z) => tiles.forEach(([x, y]) => doc.set(x, y, z, paint(doc.atoms(x, y, z), app.brush!))));
    this.shown = null;
  }
  override marks(ctx: CanvasRenderingContext2D, view: MapView, hover: Point | null) {
    const t = this.app.tab;
    if (!hover || !t || !this.app.brush) return;
    const key = `${t.id}/${t.z}/${hover.tx}/${hover.ty}/${this.app.options.fill}/${t.doc.undoStack.length}/${t.doc.redoStack.length}`;
    if (this.shown?.key !== key) this.shown = { key, tiles: this.tiles(hover) };
    const { tiles } = this.shown;
    ctx.fillStyle = "rgb(240 178 74 / .3)";
    const zoom = view.scene!.camera.zoom;
    const seen = view.bounds();
    for (const [x, y] of tiles.slice(0, FLOOD_PREVIEW)) {
      if (x < seen.x0 || x > seen.x1 || y < seen.y0 || y > seen.y1) continue;
      const p = view.toView(x, y);
      ctx.fillRect(p.x, p.y, zoom, zoom);
    }
    outline(ctx, view, rectOf(hover.tx, hover.ty, hover.tx, hover.ty));
  }
}

class Erase extends Stroke {
  label = "Erase";
  icon = "erase";
  key = "E";
  hint() {
    return { top: "Click a sprite to take it off, or drag to take the top object off each tile. Turfs and areas stay.", objects: "Drag to take every object off. Hidden and dimmed layers are left alone.", brush: "Drag to take off only what's the same type as the brush." }[this.app.options.erase];
  }
  name() {
    return "Erase";
  }
  ready() {
    return this.app.options.erase !== "brush" || !!this.app.brush;
  }
  touch(x: number, y: number, p: Point, first: boolean) {
    const { doc, z } = this.app.tab!;
    const loose = (a: Atom) => !["turf", "area"].includes(kindOf(a.type)!) && this.app.touchable(a);
    if (this.app.options.erase === "top") {
      const hit = first ? this.app.view.under(p.x, p.y).find((f) => loose(f.atom)) : undefined;
      if (hit) return doc.set(hit.x, hit.y, z, removeAt(doc.atoms(hit.x, hit.y, z), hit.i));
      const i = doc.atoms(x, y, z).findLastIndex(loose);
      if (i >= 0 && !first) doc.set(x, y, z, removeAt(doc.atoms(x, y, z), i));
      return;
    }
    const type = this.app.options.erase === "brush" ? this.app.brush!.type : null;
    const r = clipRect(square(x, y, this.app.options.size), doc);
    if (r) for (const [tx, ty] of tilesOf(r)) doc.set(tx, ty, z, doc.atoms(tx, ty, z).filter((a) => !loose(a) || (type !== null && a.type !== type)));
  }
  override marks(ctx: CanvasRenderingContext2D, view: MapView, hover: Point | null) {
    if (!hover || !this.app.tab) return;
    const size = this.app.options.erase === "top" ? 1 : this.app.options.size;
    const r = clipRect(square(hover.tx, hover.ty, size), this.app.tab.doc);
    if (r) outline(ctx, view, r, "#f0707a");
  }
}

class Pick extends Tool {
  label = "Pick up";
  icon = "pick";
  key = "I";
  hint() {
    return "Click a sprite to take it as your brush, with everything that's set on it.";
  }
  override down(p: Point) {
    const atom = pickAt(this.app, p);
    if (atom) this.app.setBrush(atom);
  }
  override marks(ctx: CanvasRenderingContext2D, view: MapView, hover: Point | null) {
    if (hover) outline(ctx, view, rectOf(hover.tx, hover.ty, hover.tx, hover.ty));
  }
}
/** The sprite under the pointer. With only the areas up to be worked on, the area */
export function pickAt(app: App, p: Point): Atom | null {
  const t = app.tab;
  if (!t) return null;
  if (app.view.shown.area === "on") return t.doc.atoms(p.tx, p.ty, t.z).find((a) => kindOf(a.type) === "area") ?? null;
  return app.view.under(p.x, p.y)[0]?.atom ?? null;
}

class Lay extends Tool {
  label = "Cables and pipes";
  icon = "lay";
  key = "P";
  private from: Point | null = null;
  private at: Point | null = null;
  hint() {
    const what = { cable: "cable", pipe: "pipe", disposal: "disposal pipe" }[this.app.options.lay.what];
    return `Drag to lay ${what}. Corners are made for you${this.app.options.lay.what === "pipe" ? ", and manifolds where it meets another pipe on the same layer" : ""}.`;
  }
  override down(p: Point) {
    const { what } = this.app.options.lay;
    if (this.app.view.shown[what] !== "on") this.app.setShown({ [what]: "on" });
    this.from = this.at = p;
  }
  override move(p: Point) {
    if (this.from) this.at = p;
  }
  private laid(a: Point, b: Point) {
    const { app } = this;
    const path = elbow(a.tx, a.ty, b.tx, b.ty);
    return { path, tiles: lay(app.tab!.doc, app.tab!.z, path, app.options.lay, app.sprites.joins) };
  }
  override up(p: Point) {
    const { from, app } = this;
    this.from = null;
    if (!from || !app.tab) return;
    const { path, tiles } = this.laid(from, p);
    app.step(`Lay ${app.options.lay.what}`, (doc, z) => tiles.forEach((atoms, i) => atoms && doc.set(path[i][0], path[i][1], z, atoms)));
  }
  override cancel() {
    this.from = null;
  }
  override marks(ctx: CanvasRenderingContext2D, view: MapView, hover: Point | null) {
    const { app } = this;
    if (!app.tab) return;
    if (this.from && this.at) {
      const { path, tiles } = this.laid(this.from, this.at);
      const zoom = view.scene!.camera.zoom;
      path.forEach(([x, y], i) => {
        const p = view.toView(x, y);
        ctx.fillStyle = tiles[i] ? "rgb(240 178 74 / .3)" : "rgb(255 255 255 / .14)";
        ctx.fillRect(p.x, p.y, zoom, zoom);
        const atom = tiles[i]?.find((a) => categoryOf(a.type) === app.options.lay.what);
        if (atom && app.options.lay.what !== "cable") view.ghost(ctx, atom, x, y, 0.9);
      });
    } else if (hover) outline(ctx, view, rectOf(hover.tx, hover.ty, hover.tx, hover.ty));
  }
}

class Paste extends Tool {
  label = "Paste";
  icon = "paste";
  key = "";
  hint() {
    return "Click to put it down, Shift+click to put down several. R turns it, F mirrors it, Esc stops.";
  }
  private corner(p: Point): [number, number] {
    const c = this.app.clip!;
    return [p.tx - Math.floor((c.width - 1) / 2), p.ty - Math.floor((c.height - 1) / 2)];
  }
  override down(p: Point) {
    const { app } = this;
    const { clip, tab } = app;
    if (!clip || !tab) return;
    const [x, y] = this.corner(p);
    app.step("Paste", (doc, z) => paste(doc, clip, x, y, z, app.options.paste, app.touchable));
    if (p.shift) return;
    app.setTool("select");
    app.select(clipRect({ x0: x, y0: y, x1: x + clip.width - 1, y1: y + clip.height - 1 }, tab.doc));
  }
  override marks(ctx: CanvasRenderingContext2D, view: MapView, hover: Point | null) {
    const { clip, tab, options, sprites } = this.app;
    if (!hover || !clip || !tab) return;
    const [x0, y0] = this.corner(hover);
    const r = { x0, y0, x1: x0 + clip.width - 1, y1: y0 + clip.height - 1 };
    if (clip.cells.length <= 2500) {
      const parts: { part: ReturnType<typeof sprites.parts>[number]; x: number; y: number }[] = [];
      clip.cells.forEach((atoms, i) => {
        if (!atoms) return;
        const x = x0 + (i % clip.width);
        const y = y0 + Math.floor(i / clip.width);
        const own = new Set(atoms.map(atomSignature));
        for (const a of pasted([], atoms, options.paste, this.app.touchable)) if (own.has(atomSignature(a)) && !a.type.startsWith("/area")) for (const part of sprites.parts(a)) parts.push({ part, x, y });
      });
      parts.sort((a, b) => a.part.depth - b.part.depth || a.y - b.y);
      const zoom = view.scene!.camera.zoom;
      ctx.globalAlpha = 0.75;
      ctx.imageSmoothingEnabled = zoom < 32;
      for (const s of parts) {
        const p = view.toView(s.x, s.y + 1);
        sprites.draw(ctx, s.part, p.x, p.y, zoom / 32);
      }
      ctx.globalAlpha = 1;
    }
    outline(ctx, view, r, ACCENT, true, clip.cells.length > 2500);
  }
}

export function makeTools(app: App): Record<ToolId, Tool> {
  return { select: new Select(app), brush: new Brush(app), rect: new Rectangle(app), fill: new Fill(app), erase: new Erase(app), pick: new Pick(app), lay: new Lay(app), paste: new Paste(app) };
}
