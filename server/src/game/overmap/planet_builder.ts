// Building a planet's level in memory: a grid of turfs, areas and what stands on them, made into a map json and loaded
// like a converted map (world.loadMap). Prefabs are drawn as rows of characters with a legend. Smooth noise lays out
// the woods, the mountains and the rest. Not in the original (docs/2026-12-20-space.md).
import type { MapAtom } from "../../engine/world";
import type { MapJson } from "../../engine/world";

/** One atom on a tile, its type and its vars */
export type Placed = MapAtom;

export class PlanetGrid {
  readonly turf: string[];
  readonly turfVars: (Record<string, unknown> | undefined)[];
  readonly area: string[];
  readonly objs = new Map<number, Placed[]>();

  constructor(readonly w: number, readonly h: number, turf: string, area: string) {
    this.turf = new Array(w * h).fill(turf);
    this.turfVars = new Array(w * h).fill(undefined);
    this.area = new Array(w * h).fill(area);
  }

  inside(x: number, y: number) {
    return x >= 1 && y >= 1 && x <= this.w && y <= this.h;
  }
  private i(x: number, y: number) {
    return (y - 1) * this.w + (x - 1);
  }
  getTurf(x: number, y: number) {
    return this.inside(x, y) ? this.turf[this.i(x, y)] : null;
  }
  setTurf(x: number, y: number, type: string, vars?: Record<string, unknown>) {
    if (!this.inside(x, y)) return;
    this.turf[this.i(x, y)] = type;
    this.turfVars[this.i(x, y)] = vars;
  }
  setArea(x: number, y: number, type: string) {
    if (this.inside(x, y)) this.area[this.i(x, y)] = type;
  }
  getArea(x: number, y: number) {
    return this.inside(x, y) ? this.area[this.i(x, y)] : null;
  }
  add(x: number, y: number, type: string, vars?: Record<string, unknown>) {
    if (!this.inside(x, y)) return;
    const k = this.i(x, y);
    const list = this.objs.get(k) ?? [];
    list.push(vars ? { type, vars } : { type });
    this.objs.set(k, list);
  }
  objsAt(x: number, y: number): Placed[] {
    return this.objs.get(this.i(x, y)) ?? [];
  }
  clearObjs(x: number, y: number) {
    this.objs.delete(this.i(x, y));
  }
  /** Ground with nothing on it */
  free(x: number, y: number, ground: (t: string) => boolean) {
    const t = this.getTurf(x, y);
    return !!t && ground(t) && !this.objs.has(this.i(x, y));
  }

  /** Rows of characters, the top one first, with what each character makes. Bottom left corner at (x0, y0) */
  stamp(x0: number, y0: number, rows: string[], legend: Record<string, Legend>) {
    for (let r = 0; r < rows.length; r++) {
      const y = y0 + rows.length - 1 - r;
      for (let c = 0; c < rows[r].length; c++) {
        const L = legend[rows[r][c]];
        if (!L) continue;
        const x = x0 + c;
        if (!this.inside(x, y)) continue;
        if (L.clear) this.clearObjs(x, y);
        if (L.turf) this.setTurf(x, y, L.turf, L.turfVars);
        if (L.area) this.setArea(x, y, L.area);
        for (const o of L.objs ?? []) typeof o === "string" ? this.add(x, y, o) : this.add(x, y, o.type, o.vars);
      }
    }
  }

  /** The map json world.loadMap() takes: each different stack of atoms gets a key */
  toMap(name: string): MapJson {
    const keys: Record<string, MapAtom[]> = {};
    const byStack = new Map<string, string>();
    let n = 0;
    const keyFor = (stack: MapAtom[]) => {
      const s = JSON.stringify(stack);
      let k = byStack.get(s);
      if (!k) {
        k = keyName(n++);
        byStack.set(s, k);
        keys[k] = stack;
      }
      return k;
    };
    const rows: string[] = [];
    for (let y = this.h; y >= 1; y--) {
      const row: string[] = [];
      for (let x = 1; x <= this.w; x++) {
        const i = this.i(x, y);
        const tv = this.turfVars[i];
        const stack: MapAtom[] = [...(this.objs.get(i) ?? []), tv ? { type: this.turf[i], vars: tv } : { type: this.turf[i] }, { type: this.area[i] }];
        row.push(keyFor(stack));
      }
      rows.push(row.join(" "));
    }
    return { name, size: [this.w, this.h, 1], keys, levels: [rows] };
  }
}

/** What a prefab's character makes */
export interface Legend {
  turf?: string;
  turfVars?: Record<string, unknown>;
  area?: string;
  objs?: (string | Placed)[];
  /** Whatever the generator put there goes first */
  clear?: boolean;
}

const LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
function keyName(n: number) {
  let s = "";
  do {
    s += LETTERS[n % LETTERS.length];
    n = Math.floor(n / LETTERS.length);
  } while (n > 0);
  return s.padEnd(3, "_");
}

// ---- noise ----
function hash(x: number, y: number, seed: number) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 982451653);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Smooth value noise between 0 and 1, features about `scale` tiles across */
export function valueNoise(x: number, y: number, scale: number, seed: number) {
  const fx = x / scale;
  const fy = y / scale;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  return lerp(lerp(hash(x0, y0, seed), hash(x0 + 1, y0, seed), sx), lerp(hash(x0, y0 + 1, seed), hash(x0 + 1, y0 + 1, seed), sx), sy);
}
/** Three octaves of it, still between 0 and 1 */
export function fbm(x: number, y: number, scale: number, seed: number) {
  return (valueNoise(x, y, scale, seed) * 4 + valueNoise(x, y, scale / 2, seed + 1) * 2 + valueNoise(x, y, scale / 4, seed + 2)) / 7;
}
