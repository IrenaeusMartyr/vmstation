/**
 * What atoms are drawn with. The game's code says what a thing looks like (core/looks.ts) and what's beside it joins it up
 * (core/join.ts); until an answer is in, or without the game's code, it's the icon its type has.
 */
import { EAST, NORTH, SOUTH, WEST, DMI_DIR_ORDER, type Overlay } from "@vmstation/shared";
import { Joins } from "../core/join";
import type { Look } from "../core/looks";
import { atomSignature, type Atom, type MapDoc } from "../core/map";
import { varOf } from "../core/edit";
import type { TypeTree } from "../core/types";
import type { Sheet } from "../server/files";
import { api } from "./api";

export const TILE = 32;

/** One sprite of an atom, with where it goes from its tile's bottom left corner, y up */
export interface Part {
  sheet: string;
  sx: number;
  sy: number;
  w: number;
  h: number;
  x: number;
  y: number;
  color?: string;
  alpha: number;
  turn: number;
  size: number;
  depth: number;
}

interface Base {
  look: Look;
  /** Its parts on a map, when its neighbours make no difference */
  parts: Part[] | null;
  /** Its parts on its own, in a list or under the pointer */
  alone: Part[] | null;
}

const LOOKS_AT_ONCE = 120;
const LOOKS_WAIT_MS = 25;
const ARRIVALS_EVERY_MS = 150;
const PLANE_GAME = -1;

/** "#rgb" or "#rrggbb", or a colour matrix as 20 numbers (rr,rg,rb,ra, gr,gg...). Null for no tint */
export function tintOf(c: unknown): string | undefined {
  if (Array.isArray(c) && c.length === 20 && c.every((n) => typeof n === "number")) return `matrix:${c.join(",")}`;
  if (typeof c !== "string") return undefined;
  if (c.startsWith("matrix:")) return c;
  const s = /^#[0-9a-f]{3}$/i.test(c) ? `#${[...c.slice(1)].map((x) => x + x).join("")}` : c.slice(0, 7);
  return /^#[0-9a-f]{6}$/i.test(s) && s.toLowerCase() !== "#ffffff" ? s.toLowerCase() : undefined;
}

export class Sprites {
  readonly joins: Joins;
  private names = new Map<string, string>();
  private paths = new Map<string, string>();
  private images = new Map<string, HTMLImageElement | null>();
  private loading = new Set<string>();
  private looks = new Map<string, Look | null>();
  private bases = new WeakMap<Atom, Base>();
  private tinted = new Map<string, HTMLCanvasElement>();
  private averages = new Map<string, string>();

  private asking = new Map<string, Atom>();
  private asked = new Set<string>();
  private unanswered = new Map<string, Atom>();
  private timer = 0;

  /** Sheets that have loaded and looks that are in: what was drawn without them is drawn again */
  readonly listeners = new Set<(arrived: Set<string>) => void>();

  constructor(
    private tree: TypeTree,
    private sheets: Record<string, Sheet>,
  ) {
    for (const p in sheets) this.names.set(p.toLowerCase(), p);
    this.joins = new Joins(tree, (a) => this.looks.get(atomSignature(a)) ?? null);
  }

  // ---- sheets ----
  sheetPath(icon: unknown): string {
    if (typeof icon !== "string" || !icon) return "";
    let p = this.paths.get(icon);
    if (p === undefined) {
      const clean = icon.replace(/\.dmi$/i, "").toLowerCase();
      this.paths.set(icon, (p = this.names.get(clean) ?? this.names.get(`icons/${clean}`) ?? ""));
    }
    return p;
  }
  sheet(icon: unknown): Sheet | undefined {
    return this.sheets[this.sheetPath(icon)];
  }
  sheetNames(): string[] {
    return Object.keys(this.sheets);
  }

  private image(path: string): HTMLImageElement | null {
    const img = this.images.get(path);
    if (img !== undefined) return img;
    if (!this.loading.has(path)) {
      this.loading.add(path);
      const el = new Image();
      const done = (ok: boolean) => {
        this.images.set(path, ok ? el : null);
        this.loading.delete(path);
        this.tell(new Set([path]));
      };
      el.onload = () => done(true);
      el.onerror = () => done(false);
      const from = api.sheet(path);
      if (typeof from === "string") el.src = from;
      else from.then((src) => (el.src = src), () => done(false));
    }
    return null;
  }

  private news = new Set<string>();
  private telling = 0;
  /** Sheets come in by the dozen when a map opens: what they're missing from is drawn again for a batch of them */
  private tell(arrived: Set<string>) {
    for (const a of arrived) this.news.add(a);
    this.telling ||= window.setTimeout(() => {
      this.telling = 0;
      const all = this.news;
      this.news = new Set();
      for (const fn of this.listeners) fn(all);
    }, ARRIVALS_EVERY_MS);
  }

  // ---- looks ----
  private ask(atom: Atom, sig: string) {
    if (this.asked.has(sig)) return;
    this.asked.add(sig);
    this.asking.set(sig, atom);
    this.timer ||= window.setTimeout(() => void this.send(), LOOKS_WAIT_MS);
  }
  private sending = false;
  private async send() {
    this.timer = 0;
    if (this.sending) return;
    this.sending = true;
    while (this.asking.size) {
      const batch = [...this.asking].slice(0, LOOKS_AT_ONCE);
      for (const [sig] of batch) this.asking.delete(sig);
      const found = await api.looks(batch.map(([, a]) => a)).catch(() => ({}) as Record<string, Look | null>);
      const arrived = new Set<string>();
      batch.forEach(([sig, atom], i) => {
        if (!(i in found)) return void this.unanswered.set(sig, atom);
        this.looks.set(sig, found[i]);
        if (found[i]) arrived.add(sig);
      });
      if (arrived.size) {
        this.bases = new WeakMap();
        this.tell(arrived);
      }
    }
    this.sending = false;
  }
  /** The game's code is up: what it couldn't say before is asked again */
  askAgain() {
    for (const [sig, atom] of this.unanswered) this.asking.set(sig, atom);
    this.unanswered.clear();
    void this.send();
  }
  /** The game's code changed: everything is asked again */
  forget(sheets?: Record<string, Sheet>) {
    if (sheets) {
      this.sheets = sheets;
      this.names.clear();
      for (const p in sheets) this.names.set(p.toLowerCase(), p);
      this.paths.clear();
      this.images.clear();
      this.tinted.clear();
      this.averages.clear();
    }
    this.looks.clear();
    this.asked.clear();
    this.unanswered.clear();
    this.bases = new WeakMap();
  }
  retype() {
    this.bases = new WeakMap();
  }

  /** An atom as its type and its own vars have it */
  private plain(atom: Atom): Look {
    const v = (name: string) => varOf(this.tree, atom, name);
    const n = (name: string, otherwise: number) => (typeof v(name) === "number" ? (v(name) as number) : otherwise);
    const s = v("iconState");
    const look: Look = { icon: this.sheetPath(v("icon")), state: typeof s === "string" ? s : "", dir: n("dir", SOUTH), layer: n("layer", 3), plane: n("plane", PLANE_GAME) };
    look.color = tintOf(v("color"));
    look.px = n("pixelX", 0);
    look.py = n("pixelY", 0);
    const alpha = n("alpha", 255);
    // Something seen through in the game is still there to be worked on
    if (alpha < 255) look.alpha = Math.max(alpha, 90);
    return look;
  }

  private base(atom: Atom): Base {
    let b = this.bases.get(atom);
    if (b) return b;
    const sig = atomSignature(atom);
    const look = this.looks.get(sig);
    if (look === undefined) this.ask(atom, sig);
    const shows = look && (this.hasFrame(look.icon, look.state) || look.overlays?.some((o) => this.hasFrame(o.icon, o.state)));
    b = { look: shows ? look : this.plain(atom), parts: null, alone: null };
    this.bases.set(atom, b);
    return b;
  }
  private hasFrame(icon: string, state: string) {
    const s = this.sheet(icon);
    return !!s && state in s[3];
  }

  /** Whether an atom's sprite has a way to face */
  faces = (atom: Atom): boolean => {
    if (atom.vars && "dir" in atom.vars) return true;
    const look = this.base(atom).look;
    const has = (icon: string, state: string) => (this.sheet(icon)?.[3][state]?.[1] ?? 1) > 1;
    return has(look.icon, look.state) || !!look.overlays?.some((o) => has(o.icon, o.state)) || !!look.pipe;
  };

  /** The sprites of an atom on a map, or of one on its own (in a list) when there is no map */
  parts(atom: Atom, doc: MapDoc | null = null, x = 0, y = 0, z = 0): Part[] {
    const b = this.base(atom);
    const known = doc ? b.parts : b.alone;
    if (known) return known;
    const { look } = b;
    const joined = doc ? this.joins.join(doc, x, y, z, atom, look.icon) : null;
    const out: Part[] = [];
    const depth = look.plane * 1000 + look.layer * 10 + (atom.type.startsWith("/turf") ? 0 : 0.5);
    const px = look.px ?? 0;
    const py = look.py ?? 0;
    const alpha = (look.alpha ?? 255) / 255;
    const isPipe = atom.type.startsWith("/obj/machinery/atmospherics/pipe/");

    type Layer = Overlay & { main?: boolean };
    const overlays = [...(joined?.overlays ?? []), ...(joined && isPipe ? [] : (look.overlays ?? []))];
    const layers: Layer[] = [{ icon: look.icon, state: joined?.state ?? look.state, dir: look.dir, color: look.color, layer: 0, main: true }, ...overlays];
    layers.sort((p, q) => (p.layer ?? 0) - (q.layer ?? 0));
    for (const l of layers) {
      const part = this.part(l.icon, l.state, l.dir || look.dir, !!l.main && !joined);
      if (!part) continue;
      part.x = px + (l.px ?? 0);
      part.y = py + (l.py ?? 0);
      part.color = tintOf(l.color) ?? (isPipe ? look.color : undefined);
      part.alpha = alpha * ((l.main ? 255 : (l.alpha ?? 255)) / 255);
      part.turn = (look.turn ?? 0) + (l.main ? 0 : (l.turn ?? 0));
      part.size = (look.resize ?? 1) * (l.main ? 1 : (l.resize ?? 1));
      part.depth = l.over !== undefined ? depth + (l.over - look.layer) * 10 : depth;
      out.push(part);
    }
    if (!doc) b.alone = out;
    else if (!joined) b.parts = out;
    return out;
  }

  private part(icon: string, state: string, dir: number, orAny: boolean): Part | null {
    const path = this.sheetPath(icon);
    const sheet = this.sheets[path];
    if (!sheet) return null;
    const [w, h, columns, states] = sheet;
    // BYOND draws the nameless state where the named one is missing
    const def = states[state] ?? (orAny ? states[""] : undefined);
    if (!def) return null;
    const [offset, dirs] = def;
    let d = 0;
    if (dirs === 4) d = dir & EAST ? 2 : dir & WEST ? 3 : dir & NORTH ? 1 : 0;
    else if (dirs > 4) d = Math.max(0, DMI_DIR_ORDER.indexOf(dir as never));
    const i = offset + d;
    return { sheet: path, sx: (i % columns) * w, sy: Math.floor(i / columns) * h, w, h, x: 0, y: 0, alpha: 1, turn: 0, size: 1, depth: 0 };
  }

  // ---- drawing ----
  /** Draws a part with its tile's bottom left corner at (x, y). What it still waits for goes in `missing` */
  draw(ctx: CanvasRenderingContext2D, p: Part, x: number, y: number, scale: number, missing?: Set<string>) {
    const img = this.image(p.sheet);
    if (!img) {
      if (this.images.get(p.sheet) === undefined) missing?.add(p.sheet);
      return;
    }
    let source: HTMLImageElement | HTMLCanvasElement = img;
    let { sx, sy } = p;
    if (p.color) {
      source = this.tint(img, p);
      sx = sy = 0;
    }
    // Far off, from a copy that's small already: quicker, and every pixel counts towards it
    if (!p.turn && p.size === 1 && (scale === 1 / 2 || scale === 1 / 4 || scale === 1 / 8) && p.w % 8 === 0 && p.h % 8 === 0) {
      if (p.alpha !== 1) ctx.globalAlpha *= p.alpha;
      const w = p.w * scale;
      const h = p.h * scale;
      ctx.drawImage(this.shrunk(source, scale), sx * scale, sy * scale, w, h, Math.round(x + p.x * scale), Math.round(y - p.y * scale - h), w, h);
      if (p.alpha !== 1) ctx.globalAlpha /= p.alpha;
      return;
    }
    if (p.alpha !== 1) ctx.globalAlpha *= p.alpha;
    const dw = p.w * scale;
    const dh = p.h * scale;
    const dx = x + p.x * scale;
    const dy = y - p.y * scale - dh;
    if (p.turn || p.size !== 1) {
      ctx.save();
      ctx.translate(dx + dw / 2, dy + dh / 2);
      ctx.rotate((p.turn * Math.PI) / 180);
      ctx.scale(p.size, p.size);
      ctx.drawImage(source, sx, sy, p.w, p.h, -dw / 2, -dh / 2, dw, dh);
      ctx.restore();
    } else ctx.drawImage(source, sx, sy, p.w, p.h, dx, dy, dw, dh);
    if (p.alpha !== 1) ctx.globalAlpha /= p.alpha;
  }

  private small = new WeakMap<HTMLImageElement | HTMLCanvasElement, Map<number, HTMLCanvasElement>>();
  /** A sheet at half, a quarter or an eighth, by halves: each pixel is exactly the four it stands for, so no frame
   *  takes anything from the one beside it */
  private shrunk(source: HTMLImageElement | HTMLCanvasElement, scale: number): HTMLCanvasElement {
    let sizes = this.small.get(source);
    if (!sizes) this.small.set(source, (sizes = new Map()));
    let c = sizes.get(scale);
    if (c) return c;
    const from = scale === 1 / 2 ? source : this.shrunk(source, scale * 2);
    c = document.createElement("canvas");
    c.width = Math.ceil(from.width / 2);
    c.height = Math.ceil(from.height / 2);
    const ctx = c.getContext("2d")!;
    ctx.imageSmoothingQuality = "low";
    ctx.drawImage(from, 0, 0, from.width / 2, from.height / 2);
    sizes.set(scale, c);
    return c;
  }

  private tint(img: HTMLImageElement, p: Part): HTMLCanvasElement {
    const key = `${p.sheet}|${p.sx}|${p.sy}|${p.color}`;
    let c = this.tinted.get(key);
    if (c) return c;
    c = document.createElement("canvas");
    c.width = p.w;
    c.height = p.h;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, p.sx, p.sy, p.w, p.h, 0, 0, p.w, p.h);
    if (p.color!.startsWith("matrix:")) {
      const m = p.color!.slice("matrix:".length).split(",").map(Number);
      const data = ctx.getImageData(0, 0, p.w, p.h);
      const d = data.data;
      for (let i = 0; i < d.length; i += 4) {
        const from = [d[i], d[i + 1], d[i + 2], d[i + 3]];
        for (let k = 0; k < 4; k++) d[i + k] = from[0] * m[k] + from[1] * m[4 + k] + from[2] * m[8 + k] + from[3] * m[12 + k] + 255 * m[16 + k];
      }
      ctx.putImageData(data, 0, 0);
    } else {
      ctx.globalCompositeOperation = "multiply";
      ctx.fillStyle = p.color!;
      ctx.fillRect(0, 0, p.w, p.h);
      ctx.globalCompositeOperation = "destination-in";
      ctx.drawImage(img, p.sx, p.sy, p.w, p.h, 0, 0, p.w, p.h);
    }
    this.tinted.set(key, c);
    return c;
  }

  private probe = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
  /** Whether a part covers a point, in pixels from the tile's bottom left corner */
  covers(p: Part, x: number, y: number): boolean {
    const px = Math.floor(x - p.x);
    const py = p.h - 1 - Math.floor(y - p.y);
    if (px < 0 || py < 0 || px >= p.w || py >= p.h) return false;
    const img = this.image(p.sheet);
    if (!img) return true;
    this.probe.clearRect(0, 0, 1, 1);
    this.probe.drawImage(img, p.sx + px, p.sy + py, 1, 1, 0, 0, 1, 1);
    return this.probe.getImageData(0, 0, 1, 1).data[3] > 20;
  }

  /** An atom's colour from far away, for the minimap; null while its sheet is on its way */
  average(atom: Atom): string | null {
    const part = this.parts(atom).find((p) => p.w <= 64);
    if (!part) return "#000000";
    const key = `${part.sheet}|${part.sx}|${part.sy}|${part.color ?? ""}`;
    const known = this.averages.get(key);
    if (known) return known;
    const img = this.image(part.sheet);
    if (!img) return this.images.get(part.sheet) === null ? "#000000" : null;
    const c = Object.assign(document.createElement("canvas"), { width: part.w, height: part.h });
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    this.draw(ctx, { ...part, x: 0, y: 0 }, 0, part.h, 1);
    const d = ctx.getImageData(0, 0, part.w, part.h).data;
    let [r, g, b, n] = [0, 0, 0, 0];
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3] / 255;
      r += d[i] * a;
      g += d[i + 1] * a;
      b += d[i + 2] * a;
      n += a;
    }
    const out = n ? `#${[r, g, b].map((v) => Math.round(v / n).toString(16).padStart(2, "0")).join("")}` : "#000000";
    this.averages.set(key, out);
    return out;
  }

  /** Draws an atom in a little square, shrunk to fit. Says what it waits for */
  thumb(canvas: HTMLCanvasElement, atom: Atom): Set<string> {
    const missing = new Set<string>();
    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const parts = this.parts(atom);
    if (!this.looks.has(atomSignature(atom))) missing.add(atomSignature(atom));
    if (!parts.length) return missing;
    const [w, h] = [Math.max(...parts.map((p) => p.w)), Math.max(...parts.map((p) => p.h))];
    const scale = Math.min(canvas.width / w, canvas.height / h);
    ctx.imageSmoothingEnabled = scale < 1;
    // Where it hangs off its tile doesn't matter here, only where its pieces are from each other
    const main = parts[0];
    for (const p of parts) this.draw(ctx, { ...p, x: p.x - main.x, y: p.y - main.y }, (canvas.width - w * scale) / 2, canvas.height - (canvas.height - h * scale) / 2, scale, missing);
    return missing;
  }
}
