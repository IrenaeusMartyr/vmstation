// How Carrow's city is drawn (a departure, docs/2026-12-21-frontier.md). A site is a rectangle with its door on the
// right, drawn by rooms, rows and runs counted from its top left; in the eastern half of the city the same drawing is
// turned over, so that every door is on the street. What a tile's floor looks like, where the masonry has come down,
// and the shadows, are worked out here.
import type { MapAtom } from "../../engine/world";
import { fbm, type PlanetGrid } from "./planet_builder";
import { pick, prob, rand } from "../util";
import * as P from "./planet_carrow_parts";
import { cast, SHADE, STRIP } from "./planet_carrow_parts";

export type Pt = [number, number];
type Obj = string | MapAtom;
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export const within = (r: Rect, x: number, y: number, pad = 0) => x >= r.x0 - pad && x <= r.x1 + pad && y >= r.y0 - pad && y <= r.y1 + pad;
export const fixed = (t: string | null) => !t || (t.startsWith("/turf/closed/indestructible") && t !== P.WALL);
export const isDust = (t: string | null) => t === P.DUST || t === P.MARE || t === P.PALE;

export function put(g: PlanetGrid, x: number, y: number, ...objs: Obj[]) {
  for (const ob of objs) typeof ob === "string" ? g.add(x, y, ob) : g.add(x, y, ob.type, ob.vars);
}
/** Something tall under the open sky, and the shadow it throws */
export function stand(g: PlanetGrid, x: number, y: number, ob: MapAtom | string, shadow: string) {
  put(g, x, y, cast(shadow), ob);
}

/** One tile of a floor, in one of the ways it is drawn. Paving can be cracked, drifted over, or lost */
export function floor(g: PlanetGrid, x: number, y: number, type: string, wear = 0.12) {
  if (fixed(g.getTurf(x, y))) return;
  const look = P.LOOKS[type];
  let state = look ? `${look[0]}${rand(0, look[1] - 1)}` : undefined;
  if (type === P.SLAB && prob(wear * 100)) state = prob(50) ? `slab_cracked${rand(0, 5)}` : `slab_drift${rand(0, 5)}`;
  if (type === P.DARK && state === "dark5" && prob(60)) state = "dark1";
  g.setTurf(x, y, type, state ? { iconState: state } : undefined);
}
/** Open paving: sound where it is trodden, and under the dust where the noise is high */
export function street(g: PlanetGrid, seed: number, x: number, y: number, keep = 0) {
  if (fixed(g.getTurf(x, y))) return;
  const n = fbm(x, y, 7, seed + 77) - keep;
  g.clearObjs(x, y);
  g.setArea(x, y, P.OUT);
  if (n > 0.6) return g.setTurf(x, y, P.DUST);
  floor(g, x, y, P.SLAB, n > 0.52 ? 0.95 : n > 0.44 ? 0.4 : 0.1);
  if (n > 0.52 && n <= 0.6) g.setTurf(x, y, P.SLAB, { iconState: `slab_drift${rand(0, 5)}` });
}

const BIT: Record<string, number> = { n: 1, s: 2, e: 4, w: 8 };
const sidesOf = (bits: number) => (bits & 1 ? "n" : "") + (bits & 2 ? "s" : "") + (bits & 4 ? "e" : "") + (bits & 8 ? "w" : "");
/** Strips let into the floor: runs are added corner by corner, and each tile gets the piece that joins its neighbours */
export class Strips {
  private links = new Map<string, number>();
  private join(x: number, y: number, side: string) {
    const k = `${x},${y}`;
    this.links.set(k, (this.links.get(k) ?? 0) | BIT[side]);
  }
  run(...pts: Pt[]): this {
    for (let i = 0; i + 1 < pts.length; i++) {
      let [x, y] = pts[i];
      const [bx, by] = pts[i + 1];
      while (x !== bx || y !== by) {
        const dx = Math.sign(bx - x);
        const dy = dx ? 0 : Math.sign(by - y);
        this.join(x, y, dx > 0 ? "e" : dx < 0 ? "w" : dy > 0 ? "n" : "s");
        x += dx;
        y += dy;
        this.join(x, y, dx > 0 ? "w" : dx < 0 ? "e" : dy > 0 ? "s" : "n");
      }
    }
    return this;
  }
  lay(g: PlanetGrid, kind: "inlay" | "vein") {
    for (const [k, bits] of this.links) {
      const [x, y] = k.split(",").map(Number);
      const t = g.getTurf(x, y);
      if (t && t.startsWith("/turf/open") && !isDust(t)) g.add(x, y, STRIP(kind, sidesOf(bits)));
    }
  }
}

export const SITE_W = 35;
export const SITE_H = 23;
/** A place in the city, drawn with its door on the right at row 11 */
export class Site {
  constructor(readonly g: PlanetGrid, readonly x0: number, readonly y0: number, readonly flip: boolean, readonly seed: number) {}
  xy(c: number, r: number): Pt {
    return [this.flip ? this.x0 + SITE_W - 1 - c : this.x0 + c, this.y0 + SITE_H - 1 - r];
  }
  add(c: number, r: number, ...objs: Obj[]): this {
    put(this.g, ...this.xy(c, r), ...objs);
    return this;
  }
  /** The same thing at each of these places */
  each(at: Pt[], ob: Obj | (() => Obj)): this {
    for (const [c, r] of at) this.add(c, r, typeof ob === "function" ? ob() : ob);
    return this;
  }
  stand(c: number, r: number, ob: Obj, shadow: string): this {
    stand(this.g, ...this.xy(c, r), ob, shadow);
    return this;
  }
  /** Floor over a rectangle, in an area */
  fill(c0: number, r0: number, c1: number, r1: number, type: string, area: string = P.INSIDE, wear = 0.1): this {
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const [x, y] = this.xy(c, r);
        this.g.clearObjs(x, y);
        this.g.setArea(x, y, area);
        floor(this.g, x, y, type, wear);
      }
    }
    return this;
  }
  wall(c0: number, r0: number, c1: number, r1: number): this {
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const [x, y] = this.xy(c, r);
        if (fixed(this.g.getTurf(x, y))) continue;
        this.g.clearObjs(x, y);
        this.g.setArea(x, y, P.INSIDE);
        this.g.setTurf(x, y, P.WALL);
      }
    }
    return this;
  }
  /** Walls round a rectangle, and its floor */
  room(c0: number, r0: number, c1: number, r1: number, type: string, area: string = P.INSIDE): this {
    return this.wall(c0, r0, c1, r0).wall(c0, r1, c1, r1).wall(c0, r0, c0, r1).wall(c1, r0, c1, r1).fill(c0 + 1, r0 + 1, c1 - 1, r1 - 1, type, area);
  }
  /** A way through a wall, with a door in it or none */
  door(c: number, r: number, ob: Obj | null = P.DOOR, type = P.DARK): this {
    this.fill(c, r, c, r, type);
    return ob ? this.add(c, r, ob) : this;
  }
  /** Where the masonry has come down: a bite out of whatever is there, with the pieces lying in it */
  breach(c: number, r: number, rad: number): this {
    for (let dr = -rad; dr <= rad; dr++) {
      for (let dc = -rad; dc <= rad; dc++) {
        const [x, y] = this.xy(c + dc, r + dr);
        const d = Math.hypot(dc, dr) + (fbm(x, y, 3, this.seed) - 0.5) * 1.6;
        if (d > rad || fixed(this.g.getTurf(x, y))) continue;
        const was = this.g.getTurf(x, y) === P.WALL;
        if (was) {
          this.g.setTurf(x, y, P.DUST);
          if (prob(75)) put(this.g, x, y, P.RUBBLE(rand(0, 4)));
        } else if (!this.g.objsAt(x, y).length) {
          if (d < rad * 0.75) this.g.setTurf(x, y, P.DUST);
          else if (this.g.getTurf(x, y) === P.SLAB) this.g.setTurf(x, y, P.SLAB, { iconState: `slab_drift${rand(0, 5)}` });
          if (prob(28)) put(this.g, x, y, P.RUBBLE(rand(3, 4)));
        }
      }
    }
    return this;
  }
  strips(kind: "inlay" | "vein", ...runs: Pt[][]): this {
    const S = new Strips();
    for (const run of runs) S.run(...run.map(([c, r]) => this.xy(c, r)));
    S.lay(this.g, kind);
    return this;
  }
  /** Loose things dropped here and there on free floor */
  litter(c0: number, r0: number, c1: number, r1: number, n: number, what: () => Obj): this {
    for (let i = 0; i < n * 6 && n > 0; i++) {
      const c = rand(c0, c1);
      const r = rand(r0, r1);
      const [x, y] = this.xy(c, r);
      const t = this.g.getTurf(x, y);
      if (!t || t.startsWith("/turf/closed") || this.g.objsAt(x, y).length) continue;
      this.add(c, r, what());
      n--;
    }
    return this;
  }
}

/** The Lantern stands low over the west, and there is no air to soften anything: whatever is solid throws a hard slant
 *  of ink down and to the right, and indoors a lighter one, a step long */
export function shadows(g: PlanetGrid, skip: Rect) {
  const solid = (x: number, y: number) => {
    const t = g.getTurf(x, y);
    return !!t && t.startsWith("/turf/closed");
  };
  const out: [number, number, "full" | "low" | "high", boolean][] = [];
  for (let y = 4; y <= g.h - 3; y++) {
    for (let x = 4; x <= g.w - 3; x++) {
      const t = g.getTurf(x, y)!;
      if (!t.startsWith("/turf/open") || within(skip, x, y)) continue;
      const open = g.getArea(x, y) === P.OUT;
      const reach = open ? 3 : 1;
      let low = false;
      let high = false;
      for (let k = 1; k <= reach; k++) {
        const corner = solid(x - k, y + k);
        low ||= corner || solid(x - k, y + k - 1);
        high ||= corner || solid(x - k + 1, y + k);
      }
      if (low || high) out.push([x, y, low && high ? "full" : low ? "low" : "high", open]);
    }
  }
  for (const [x, y, how, open] of out) g.add(x, y, SHADE(how), open ? undefined : { alpha: 120 });
}

/** The ways a colossus has lasted, the sound ones likelier */
export const worn = () => pick(["whole", "whole", "cracked", "cracked", "headless", "half", "feet"] as const);
export const oldColumn = () => pick(["whole", "whole", "tall", "mid", "stub"] as const);
