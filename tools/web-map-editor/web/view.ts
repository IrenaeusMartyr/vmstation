/**
 * The map on the screen. The map is cut into blocks of tiles that are drawn once, at the size nearest the zoom, and kept
 * until something in them changes; a frame only puts blocks and the marks over them (selection, ghosts, names) on the
 * screen. Blocks are drawn a few milliseconds at a time, the middle of the screen first, so panning never waits.
 */
import { atomSignature, type Atom, type Cell, type MapDoc } from "../core/map";
import { categoryOf, type Category, type TypeTree } from "../core/types";
import { TILE, type Part, type Sprites } from "./sprites";

const BLOCK = 16;
/** Pixels to a tile blocks are drawn at */
const SIZES = [32, 16, 8, 4];
const DRAW_BUDGET_MS = 10;
/** With nothing moving there is no hurry to show the next frame */
const IDLE_BUDGET_MS = 40;
const IDLE_AFTER_MS = 150;
const KEEP_PIXELS = 48_000_000;
/** How far off a tile a sprite on it can reach: the singularity and the big ships of lavaland are the widest */
const FAR = 8;
export const MIN_ZOOM = 2;
export const MAX_ZOOM = 128;
const DIM = 0.2;

export type Shown = "on" | "dim" | "off";

export interface Camera {
  /** The tile in the middle of the screen, with fractions */
  x: number;
  y: number;
  /** Screen pixels to a tile */
  zoom: number;
}
/** What the view draws: one open map */
export interface Scene {
  doc: MapDoc;
  z: number;
  camera: Camera;
}

interface Block {
  canvas: HTMLCanvasElement;
  stale: boolean;
  /** Whether there's anything on it yet */
  drawn: boolean;
  /** The looks and sheets it was drawn with or without: news of one draws it again */
  uses: Set<string>;
  used: number;
}
interface Sprite {
  part: Part;
  x: number;
  y: number;
  depth: number;
  cat: Category;
  atom: Atom;
  i: number;
}
export interface Found {
  x: number;
  y: number;
  i: number;
  atom: Atom;
}
interface Region {
  name: string;
  x: number;
  y: number;
  size: number;
}

const hue = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % 360;
};
const areaOf = (c: Cell | null) => c?.atoms.find((a) => a.type.startsWith("/area"));

export class MapView {
  readonly canvas = document.createElement("canvas");
  readonly marks = document.createElement("canvas");
  scene: Scene | null = null;
  shown: Record<Category, Shown>;
  grid = false;
  /** Draws what the tools put over the map */
  paintMarks: ((ctx: CanvasRenderingContext2D, view: MapView) => void) | null = null;
  onFrame: (() => void) | null = null;

  private ctx = this.canvas.getContext("2d", { alpha: false })!;
  private over = this.marks.getContext("2d")!;
  private blocks = new WeakMap<MapDoc, Map<string, Block>>();
  private all: Map<string, Block>[] = [];
  private pixels = 0;
  private clock = 0;
  private asked = false;
  private width = 1;
  private height = 1;
  private ratio = 1;
  private reach = new WeakMap<Cell, number>();
  private regions = new WeakMap<MapDoc, Map<number, Region[]>>();
  private regionTimer = 0;
  private where = "";
  private movedAt = 0;

  constructor(
    private host: HTMLElement,
    private sprites: Sprites,
    private tree: TypeTree,
    shown: Record<Category, Shown>,
  ) {
    this.shown = shown;
    this.canvas.className = this.marks.className = "map-canvas";
    host.append(this.canvas, this.marks);
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    sprites.listeners.add((arrived) => {
      if ([...arrived].some((a) => a.startsWith("/"))) this.reach = new WeakMap();
      let any = false;
      for (const map of this.all) for (const b of map.values()) if ([...b.uses].some((u) => arrived.has(u))) any = b.stale = true;
      if (any) this.refresh();
    });
  }

  private resize() {
    const r = this.host.getBoundingClientRect();
    this.ratio = window.devicePixelRatio || 1;
    this.width = Math.max(1, r.width);
    this.height = Math.max(1, r.height);
    for (const c of [this.canvas, this.marks]) {
      c.width = Math.round(this.width * this.ratio);
      c.height = Math.round(this.height * this.ratio);
    }
    // At once: a canvas that changed size is empty until it's drawn on
    this.frame();
  }

  refresh() {
    if (this.asked) return;
    this.asked = true;
    requestAnimationFrame(() => {
      this.asked = false;
      this.frame();
    });
  }

  // ---- where things are ----
  /** A point on the screen as a place on the map, in tiles */
  toMap(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.host.getBoundingClientRect();
    const c = this.scene!.camera;
    return { x: c.x + (clientX - r.left - this.width / 2) / c.zoom, y: c.y + (clientY - r.top - this.height / 2) / c.zoom };
  }
  /** Where a tile's top left corner is in the view, in css pixels */
  toView(x: number, y: number): { x: number; y: number } {
    const c = this.scene!.camera;
    return { x: (x - c.x) * c.zoom + this.width / 2, y: (y - c.y) * c.zoom + this.height / 2 };
  }
  /** The tiles in sight */
  bounds() {
    const c = this.scene!.camera;
    const { doc } = this.scene!;
    const w = this.width / 2 / c.zoom;
    const h = this.height / 2 / c.zoom;
    return { x0: Math.max(0, Math.floor(c.x - w)), y0: Math.max(0, Math.floor(c.y - h)), x1: Math.min(doc.width - 1, Math.floor(c.x + w)), y1: Math.min(doc.height - 1, Math.floor(c.y + h)) };
  }
  /** Zooms with the point under the pointer staying where it is */
  zoomAt(factor: number, clientX?: number, clientY?: number) {
    const c = this.scene?.camera;
    if (!c) return;
    const r = this.host.getBoundingClientRect();
    const px = clientX ?? r.left + this.width / 2;
    const py = clientY ?? r.top + this.height / 2;
    const at = this.toMap(px, py);
    c.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, c.zoom * factor));
    const now = this.toMap(px, py);
    c.x += at.x - now.x;
    c.y += at.y - now.y;
    this.clamp();
  }
  pan(dx: number, dy: number) {
    const c = this.scene?.camera;
    if (!c) return;
    c.x -= dx / c.zoom;
    c.y -= dy / c.zoom;
    this.clamp();
  }
  fit() {
    if (!this.scene) return;
    // The page may have only just been laid out
    const r = this.host.getBoundingClientRect();
    if (Math.abs(r.width - this.width) > 1 || Math.abs(r.height - this.height) > 1) this.resize();
    const { doc, camera } = this.scene;
    camera.x = doc.width / 2;
    camera.y = doc.height / 2;
    camera.zoom = Math.min(MAX_ZOOM / 2, Math.max(MIN_ZOOM, Math.min(this.width / (doc.width + 2), this.height / (doc.height + 2))));
    this.refresh();
  }
  /** Brings a tile to the middle, near enough to see what's on it */
  goTo(x: number, y: number) {
    const c = this.scene?.camera;
    if (!c) return;
    c.x = x + 0.5;
    c.y = y + 0.5;
    c.zoom = Math.max(c.zoom, TILE);
    this.refresh();
  }
  private clamp() {
    const { doc, camera } = this.scene!;
    camera.x = Math.min(doc.width, Math.max(0, camera.x));
    camera.y = Math.min(doc.height, Math.max(0, camera.y));
    this.refresh();
  }

  // ---- keeping blocks ----
  /** Tiles changed: the blocks they're in, or reach into, are drawn again */
  changed(doc: MapDoc, tiles: number[] | null) {
    const map = this.blocks.get(doc);
    if (tiles === null) {
      this.regions.delete(doc);
      if (map) {
        for (const b of map.values()) this.pixels -= b.canvas.width * b.canvas.height;
        map.clear();
      }
      return this.refresh();
    }
    if (!tiles.length) return this.refresh();
    const hit = new Set<string>();
    for (const i of tiles) {
      const p = doc.place(i);
      const far = Math.max(1, this.reachOf(doc, p.x, p.y, p.z));
      for (let by = Math.floor((p.y - far) / BLOCK); by <= Math.floor((p.y + far) / BLOCK); by++) for (let bx = Math.floor((p.x - far) / BLOCK); bx <= Math.floor((p.x + far) / BLOCK); bx++) hit.add(`${p.z}/${bx}/${by}`);
    }
    if (map) for (const [key, b] of map) if (hit.has(key.slice(0, key.lastIndexOf("/")))) b.stale = true;
    this.regionTimer ||= window.setTimeout(() => {
      this.regionTimer = 0;
      this.regions.delete(doc);
      this.refresh();
    }, 250);
    this.refresh();
  }
  /** Everything is drawn again: another choice of what to show, or new types */
  stale() {
    for (const map of this.all) for (const b of map.values()) b.stale = true;
    this.reach = new WeakMap();
    this.refresh();
  }
  forget(doc: MapDoc) {
    this.changed(doc, null);
    this.all = this.all.filter((m) => m !== this.blocks.get(doc));
    this.blocks.delete(doc);
  }

  private reachOf(doc: MapDoc, x: number, y: number, z: number): number {
    const cell = doc.cell(x, y, z);
    if (!cell) return 0;
    let far = this.reach.get(cell);
    if (far === undefined) {
      far = 0;
      for (const atom of cell.atoms) {
        if (atom.type.startsWith("/area")) continue;
        for (const p of this.sprites.parts(atom)) far = Math.max(far, Math.ceil(-p.x / TILE), Math.ceil(-p.y / TILE), Math.ceil((p.x + p.w) / TILE) - 1, Math.ceil((p.y + p.h) / TILE) - 1);
      }
      far = Math.min(FAR, far);
      this.reach.set(cell, far);
    }
    return far;
  }

  /** The sprites over a block of tiles, in the order they're drawn */
  private gather(doc: MapDoc, z: number, x0: number, y0: number, x1: number, y1: number, uses: Set<string> | null): Sprite[] {
    const out: Sprite[] = [];
    for (let y = Math.max(0, y0 - FAR); y <= Math.min(doc.height - 1, y1 + FAR); y++)
      for (let x = Math.max(0, x0 - FAR); x <= Math.min(doc.width - 1, x1 + FAR); x++) {
        const off = Math.max(x0 - x, x - x1, y0 - y, y - y1, 0);
        if (off && this.reachOf(doc, x, y, z) < off) continue;
        const { atoms } = doc.cell(x, y, z)!;
        for (let i = 0; i < atoms.length; i++) {
          const atom = atoms[i];
          const cat = categoryOf(atom.type);
          if (cat === "area" || this.shown[cat] === "off") continue;
          uses?.add(atomSignature(atom));
          // As the game sorts them: by plane and layer, then the lower on the map and the later on the tile on top
          for (const part of this.sprites.parts(atom, doc, x, y, z)) out.push({ part, x, y, i, atom, cat, depth: part.depth + y * 0.0001 + i * 0.000001 });
        }
      }
    return out.sort((a, b) => a.depth - b.depth);
  }

  private block(doc: MapDoc, z: number, bx: number, by: number, size: number): Block {
    let map = this.blocks.get(doc);
    if (!map) {
      this.blocks.set(doc, (map = new Map()));
      this.all.push(map);
    }
    const key = `${z}/${bx}/${by}/${size}`;
    let b = map.get(key);
    if (!b) {
      b = { canvas: document.createElement("canvas"), stale: true, drawn: false, uses: new Set(), used: 0 };
      b.canvas.width = Math.min(BLOCK, doc.width - bx * BLOCK) * size;
      b.canvas.height = Math.min(BLOCK, doc.height - by * BLOCK) * size;
      this.pixels += b.canvas.width * b.canvas.height;
      map.set(key, b);
    }
    return b;
  }

  private drawBlock(doc: MapDoc, z: number, bx: number, by: number, size: number) {
    const b = this.block(doc, z, bx, by, size);
    b.stale = false;
    b.drawn = true;
    b.uses.clear();
    const x0 = bx * BLOCK;
    const y0 = by * BLOCK;
    const x1 = Math.min(doc.width, x0 + BLOCK) - 1;
    const y1 = Math.min(doc.height, y0 + BLOCK) - 1;
    const ctx = b.canvas.getContext("2d")!;
    const scale = size / TILE;
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#08090b";
    ctx.fillRect(0, 0, b.canvas.width, b.canvas.height);
    ctx.imageSmoothingEnabled = size < TILE;
    for (const s of this.gather(doc, z, x0, y0, x1, y1, b.uses)) {
      ctx.globalAlpha = this.shown[s.cat] === "dim" ? DIM : 1;
      this.sprites.draw(ctx, s.part, (s.x - x0) * size, (s.y - y0 + 1) * size, scale, b.uses);
    }
    ctx.globalAlpha = 1;
    if (this.shown.area !== "off") this.drawAreas(ctx, doc, z, x0, y0, x1, y1, size);
  }

  private drawAreas(ctx: CanvasRenderingContext2D, doc: MapDoc, z: number, x0: number, y0: number, x1: number, y1: number, size: number) {
    const strong = this.shown.area === "on";
    const sig = (x: number, y: number) => {
      const a = areaOf(doc.cell(x, y, z));
      return a ? atomSignature(a) : "";
    };
    const edge = Math.max(1, size / 16);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const here = sig(x, y);
        if (!here || here === "/area/space" || here === "/area/template_noop") continue;
        const h = hue(here);
        const px = (x - x0) * size;
        const py = (y - y0) * size;
        ctx.fillStyle = `hsl(${h} 75% 55% / ${strong ? 0.28 : 0.1})`;
        ctx.fillRect(px, py, size, size);
        ctx.fillStyle = `hsl(${h} 85% 68% / ${strong ? 0.9 : 0.4})`;
        if (sig(x, y - 1) !== here) ctx.fillRect(px, py, size, edge);
        if (sig(x, y + 1) !== here) ctx.fillRect(px, py + size - edge, size, edge);
        if (sig(x - 1, y) !== here) ctx.fillRect(px, py, edge, size);
        if (sig(x + 1, y) !== here) ctx.fillRect(px + size - edge, py, edge, size);
      }
  }

  // ---- a frame ----
  private frame() {
    const { ctx, scene } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#15171a";
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.over.setTransform(1, 0, 0, 1, 0, 0);
    this.over.clearRect(0, 0, this.marks.width, this.marks.height);
    if (!scene) return;
    const { doc, z, camera } = scene;
    const real = camera.zoom * this.ratio;
    const size = [...SIZES].reverse().find((s) => s >= real * 0.8) ?? SIZES[0];
    const left = this.canvas.width / 2 - camera.x * real;
    const top = this.canvas.height / 2 - camera.y * real;
    const seen = this.bounds();
    this.clock++;

    const list: { bx: number; by: number; far: number }[] = [];
    for (let by = Math.floor(seen.y0 / BLOCK); by <= Math.floor(seen.y1 / BLOCK); by++)
      for (let bx = Math.floor(seen.x0 / BLOCK); bx <= Math.floor(seen.x1 / BLOCK); bx++) list.push({ bx, by, far: Math.hypot((bx + 0.5) * BLOCK - camera.x, (by + 0.5) * BLOCK - camera.y) });
    list.sort((a, b) => a.far - b.far);

    const where = `${camera.x},${camera.y},${camera.zoom}`;
    if (where !== this.where) [this.where, this.movedAt] = [where, performance.now()];
    const until = performance.now() + (performance.now() - this.movedAt > IDLE_AFTER_MS ? IDLE_BUDGET_MS : DRAW_BUDGET_MS);
    let late = false;
    for (const { bx, by } of list) {
      const b = this.block(doc, z, bx, by, size);
      b.used = this.clock;
      if (!b.stale) continue;
      if (performance.now() < until) this.drawBlock(doc, z, bx, by, size);
      else late = true;
    }
    const map = this.blocks.get(doc)!;
    for (const { bx, by } of list) {
      let b = map.get(`${z}/${bx}/${by}/${size}`)!;
      // One that was never drawn shows what another zoom had of it
      if (!b.drawn) b = SIZES.map((s) => map.get(`${z}/${bx}/${by}/${s}`)).find((o) => o?.drawn) ?? b;
      const x0 = Math.round(left + bx * BLOCK * real);
      const y0 = Math.round(top + by * BLOCK * real);
      const x1 = Math.round(left + Math.min(doc.width, (bx + 1) * BLOCK) * real);
      const y1 = Math.round(top + Math.min(doc.height, (by + 1) * BLOCK) * real);
      ctx.imageSmoothingEnabled = real < b.canvas.width / Math.min(BLOCK, doc.width - bx * BLOCK);
      ctx.drawImage(b.canvas, x0, y0, x1 - x0, y1 - y0);
    }
    if (this.pixels > KEEP_PIXELS) this.drop();

    const over = this.over;
    over.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    if (this.grid && camera.zoom >= 8) this.drawGrid(over, seen);
    if (this.shown.area !== "off") this.drawNames(over, seen);
    this.paintMarks?.(over, this);
    this.onFrame?.();
    if (late) this.refresh();
  }

  /** The blocks not looked at for longest make room */
  private drop() {
    const old = this.all.flatMap((map) => [...map].map(([key, b]) => ({ map, key, b }))).sort((a, b) => a.b.used - b.b.used);
    for (const { map, key, b } of old) {
      if (this.pixels < KEEP_PIXELS * 0.7 || b.used === this.clock) return;
      this.pixels -= b.canvas.width * b.canvas.height;
      b.canvas.width = b.canvas.height = 0;
      map.delete(key);
    }
  }

  private drawGrid(ctx: CanvasRenderingContext2D, r: { x0: number; y0: number; x1: number; y1: number }) {
    ctx.lineWidth = 1;
    const a = this.toView(r.x0, r.y0);
    const b = this.toView(r.x1 + 1, r.y1 + 1);
    for (const strong of [false, true]) {
      ctx.beginPath();
      for (let x = r.x0; x <= r.x1 + 1; x++)
        if ((x % 10 === 0) === strong) {
          const p = Math.round(this.toView(x, 0).x) + 0.5;
          ctx.moveTo(p, a.y);
          ctx.lineTo(p, b.y);
        }
      for (let y = r.y0; y <= r.y1 + 1; y++)
        if ((y % 10 === 0) === strong) {
          const p = Math.round(this.toView(0, y).y) + 0.5;
          ctx.moveTo(a.x, p);
          ctx.lineTo(b.x, p);
        }
      ctx.strokeStyle = strong ? "rgb(255 255 255 / .28)" : "rgb(255 255 255 / .11)";
      ctx.stroke();
    }
  }

  /** Each patch of an area, with the tile its name goes on: the one nearest the patch's middle */
  private regionsOf(doc: MapDoc, z: number): Region[] {
    let levels = this.regions.get(doc);
    if (!levels) this.regions.set(doc, (levels = new Map()));
    let out = levels.get(z);
    if (out) return out;
    levels.set(z, (out = []));
    const { width, height } = doc;
    const seen = new Uint8Array(width * height);
    const sigs = doc.levels[z].map((c) => areaOf(c));
    for (let start = 0; start < sigs.length; start++) {
      const area = sigs[start];
      if (seen[start] || !area || area.type === "/area/space" || area.type === "/area/template_noop") continue;
      const sig = atomSignature(area);
      const tiles = [start];
      seen[start] = 1;
      for (let n = 0; n < tiles.length; n++) {
        const x = tiles[n] % width;
        for (const i of [x > 0 ? tiles[n] - 1 : -1, x < width - 1 ? tiles[n] + 1 : -1, tiles[n] - width, tiles[n] + width])
          if (i >= 0 && i < sigs.length && !seen[i] && sigs[i] && atomSignature(sigs[i]!) === sig) {
            seen[i] = 1;
            tiles.push(i);
          }
      }
      const mx = tiles.reduce((t, i) => t + (i % width), 0) / tiles.length;
      const my = tiles.reduce((t, i) => t + Math.floor(i / width), 0) / tiles.length;
      let best = start;
      let near = Infinity;
      for (const i of tiles) {
        const d = (i % width - mx) ** 2 + (Math.floor(i / width) - my) ** 2;
        if (d < near) [near, best] = [d, i];
      }
      const name = typeof area.vars?.name === "string" ? area.vars.name : this.tree.name(area.type);
      out.push({ name, x: best % width, y: Math.floor(best / width), size: tiles.length });
    }
    return out;
  }

  private drawNames(ctx: CanvasRenderingContext2D, r: { x0: number; y0: number; x1: number; y1: number }) {
    const { doc, z, camera } = this.scene!;
    ctx.font = "600 11px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    for (const g of this.regionsOf(doc, z)) {
      if (g.x < r.x0 || g.x > r.x1 || g.y < r.y0 || g.y > r.y1) continue;
      // A name that wouldn't fit its patch is left out until it's zoomed in on
      if (Math.sqrt(g.size) * camera.zoom < Math.min(90, g.name.length * 5)) continue;
      const p = this.toView(g.x + 0.5, g.y + 0.5);
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgb(8 9 11 / .85)";
      ctx.strokeText(g.name, p.x, p.y);
      ctx.fillStyle = "#fff";
      ctx.fillText(g.name, p.x, p.y);
    }
  }

  /** What's drawn under a point of the map, the topmost first, pixel by pixel. Only what can be touched */
  under(x: number, y: number): Found[] {
    const { doc, z } = this.scene!;
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    const out: Found[] = [];
    const list = this.gather(doc, z, tx, ty, tx, ty, null);
    for (let n = list.length - 1; n >= 0; n--) {
      const s = list[n];
      if (this.shown[s.cat] !== "on" || out.some((f) => f.x === s.x && f.y === s.y && f.i === s.i)) continue;
      if (this.sprites.covers(s.part, (x - s.x) * TILE, (s.y + 1 - y) * TILE)) out.push({ x: s.x, y: s.y, i: s.i, atom: s.atom });
    }
    return out;
  }

  /** Draws an atom as it would be on a tile, over the map */
  ghost(ctx: CanvasRenderingContext2D, atom: Atom, x: number, y: number, alpha = 0.65) {
    const zoom = this.scene!.camera.zoom;
    const p = this.toView(x, y + 1);
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = zoom < TILE;
    if (atom.type.startsWith("/area")) {
      ctx.fillStyle = `hsl(${hue(atomSignature(atom))} 75% 55%)`;
      ctx.fillRect(p.x, p.y - zoom, zoom, zoom);
    } else for (const part of this.sprites.parts(atom)) this.sprites.draw(ctx, part, p.x, p.y, zoom / TILE);
    ctx.globalAlpha = 1;
  }
}
