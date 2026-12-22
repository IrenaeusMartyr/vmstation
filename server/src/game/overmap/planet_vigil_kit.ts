// How the wreck is drawn (a departure, docs/2026-12-21-frontier.md). A Hull is one piece of her: a shape, whose outer
// tile is plate you can walk on, whose next is wall, and whose inside is solid until rooms are cut out of it. Things
// are put in the rooms, lamps hung round them, and then she is broken: pieces are torn out of her, walks are laid
// across the gaps, and whatever can't be walked to from the barge is given a way in. All of that is drawn one way
// round; it goes onto the planet's level as it is or mirrored, and only then is it worked out which walls are hull and
// which are bulkhead, which way every torn edge faces, and how each plate is worn.
import { EAST, NORTH, SOUTH, WEST } from "@vmstation/shared";
import { resolvedVars } from "../../engine/typetree";
import { DISCOVERY, SURVEY_MARKER } from "../frontier/parts";
import { PlanetGrid, valueNoise } from "./planet_builder";
import { o, type Obj, type Zone } from "./planet_parts";
import { Dice, type Pt } from "./planet_vane_kit";
import * as V from "./planet_vigil_parts";

export { Dice, type Pt };
const DIRS: [number, number, number, string][] = [[NORTH, 0, 1, "n"], [SOUTH, 0, -1, "s"], [EAST, 1, 0, "e"], [WEST, -1, 0, "w"]];
const AROUND: Pt[] = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]];
const key = (x: number, y: number) => `${x},${y}`;
export const isWall = (t: string | null) => !!t && t.startsWith("/turf/closed");
export const isVoid = (t: string | null) => !t || t === V.VOID;
const isDoor = (type: string) => type.startsWith("/obj/structure/mineral_door") || type.startsWith("/obj/machinery/door");

const solidTypes = new Map<string, boolean>();
const isSolid = (type: string) => {
  let d = solidTypes.get(type);
  if (d === undefined) solidTypes.set(type, (d = !!resolvedVars(type).density));
  return d;
};
/** Whether something on a tile stops a walk across it. A door doesn't */
export const blocked = (g: PlanetGrid, x: number, y: number) => g.objsAt(x, y).some((a) => !isDoor(a.type) && !a.type.startsWith("/mob") && !a.type.startsWith("/obj/docking_port") && !!(a.vars?.density ?? isSolid(a.type)));
const walkable = (g: PlanetGrid, x: number, y: number) => {
  const t = g.getTurf(x, y);
  return !isVoid(t) && !isWall(t) && !blocked(g, x, y);
};

/** A room cut out of a hull, in the planet's own tiles */
export interface Room extends Zone {
  name: string;
  area: string;
  tiles: Set<string>;
}
/** Somewhere a small thing could be hidden, and what the place is called */
export interface Hide {
  x: number;
  y: number;
  where: string;
}
/** What a character of a room's drawing puts there. "?" is always a hiding place */
export type Pieces = Record<string, Obj | Obj[]>;

/** Everything the pieces of the wreck share while they are being drawn */
export class Wreck {
  readonly g = new PlanetGrid(V.SIZE, V.SIZE, V.VOID, V.OUT);
  readonly hides: Hide[] = [];
  /** Tiles nothing may tear up, and the tiles of rooms that hold air */
  readonly vital = new Set<string>();
  readonly sealed = new Set<string>();
  /** Tiles behind a door that only the ship opens: nobody is given another way in */
  readonly shut = new Set<string>();
  readonly lamps: { x: number; y: number }[] = [];
  constructor(readonly dice: Dice, readonly seed: number) {}

  // ---- breaking her ----
  /** A piece torn out, ragged at the edge, with the deck round it buckled and the light let in */
  tear(cx: number, cy: number, rx: number, ry: number) {
    const { g } = this;
    for (let y = Math.floor(cy - ry * 1.6); y <= cy + ry * 1.6; y++) {
      for (let x = Math.floor(cx - rx * 1.6); x <= cx + rx * 1.6; x++) {
        if (!g.inside(x, y) || isVoid(g.getTurf(x, y))) continue;
        const d = Math.hypot((x - cx) / rx, (y - cy) / ry) + (valueNoise(x, y, 2.6, this.seed + 31) - 0.5) * 0.7;
        if (d > 1.5) continue;
        let safe = true;
        for (let j = -1; j <= 1 && safe; j++) for (let i = -1; i <= 1 && safe; i++) safe = !this.vital.has(key(x + i, y + j)) && !this.sealed.has(key(x + i, y + j));
        if (!safe) continue;
        if (d < 1) {
          g.clearObjs(x, y);
          g.setTurf(x, y, V.VOID);
          g.setArea(x, y, V.OUT);
        } else if (!isWall(g.getTurf(x, y))) {
          g.setArea(x, y, V.OUT);
          if (d < 1.28 && g.getTurf(x, y) !== V.SPAN) g.setTurf(x, y, V.BUCKLED);
        }
      }
    }
  }

  // ---- walks across the open ----
  private lay(path: Pt[], kind: "cable" | "rib" | "gantry") {
    for (const [x, y] of path) {
      this.g.setTurf(x, y, V.SPAN);
      this.g.setArea(x, y, V.OUT);
      this.g.add(x, y, V.DECAL, { iconState: kind });
    }
  }
  /** The cheapest way over the dark from one lot of tiles to another: it keeps off what it passes, and bends a little.
   *  False if there isn't one */
  span(from: Iterable<string>, to: Set<string>, kind: "cable" | "rib" | "gantry", far = 70): boolean {
    const { g } = this;
    const W = g.w + 1;
    const id = (x: number, y: number, d: number) => (y * W + x) * 4 + d;
    const cost = new Map<number, number>();
    const came = new Map<number, number>();
    const buckets: number[][] = [];
    const push = (c: number, s: number) => (buckets[c] ??= []).push(s);
    const barred = (x: number, y: number) => x < 6 || y < 6 || x > g.w - 5 || y > g.h - 5 || !isVoid(g.getTurf(x, y));
    const toll = (x: number, y: number) => {
      let near = 0;
      for (const [dx, dy] of AROUND) if (!isVoid(g.getTurf(x + dx, y + dy))) near++;
      return 2 + near + Math.round(valueNoise(x, y, 5, this.seed + 90) * 5);
    };
    for (const k of from) {
      const [x, y] = k.split(",").map(Number);
      if (!walkable(g, x, y)) continue;
      DIRS.forEach(([, dx, dy], d) => {
        if (barred(x + dx, y + dy)) return;
        const s = id(x + dx, y + dy, d);
        const c = toll(x + dx, y + dy);
        if (c < (cost.get(s) ?? Infinity)) cost.set(s, c), push(c, s);
      });
    }
    let end = -1;
    search: for (let c = 0; c < Math.min(buckets.length, far * 10); c++) {
      for (const s of buckets[c] ?? []) {
        if (cost.get(s) !== c) continue;
        const d = s % 4;
        const n = (s - d) / 4;
        const x = n % W;
        const y = (n - x) / W;
        for (const [, dx, dy] of DIRS) {
          if (to.has(key(x + dx, y + dy)) && walkable(g, x + dx, y + dy)) {
            end = s;
            break search;
          }
        }
        DIRS.forEach(([, ex, ey], e) => {
          const [, dx, dy] = DIRS[d];
          if ((ex && ex === -dx) || (ey && ey === -dy) || barred(x + ex, y + ey)) return;
          const m = c + toll(x + ex, y + ey) + (e === d ? 0 : 3);
          const t = id(x + ex, y + ey, e);
          if (m < (cost.get(t) ?? Infinity)) cost.set(t, m), came.set(t, s), push(m, t);
        });
      }
    }
    if (end < 0) return false;
    const path: Pt[] = [];
    for (let s: number | undefined = end; s !== undefined; s = came.get(s)) {
      const n = (s - (s % 4)) / 4;
      path.push([n % W, (n - (n % W)) / W]);
    }
    this.lay(path, kind);
    return true;
  }

  /** All that can be walked to from a tile */
  reach(x0: number, y0: number): Set<string> {
    const seen = new Set<string>([key(x0, y0)]);
    const queue: Pt[] = [[x0, y0]];
    for (let i = 0; i < queue.length; i++) {
      const [x, y] = queue[i];
      for (const [, dx, dy] of DIRS) {
        const k = key(x + dx, y + dy);
        if (seen.has(k) || !walkable(this.g, x + dx, y + dy)) continue;
        seen.add(k);
        queue.push([x + dx, y + dy]);
      }
    }
    return seen;
  }
  /** Whatever can't be walked to from the barge is given a way: a walk if there is only the dark between, a hatch if
   *  there is only a wall. A scrap of a few tiles is wreckage, and is let go */
  mend(x0: number, y0: number) {
    const { g, dice } = this;
    for (let round = 0; round < 60; round++) {
      const seen = this.reach(x0, y0);
      const left = new Set<string>();
      for (let y = 1; y <= g.h; y++) for (let x = 1; x <= g.w; x++) if (walkable(g, x, y) && !seen.has(key(x, y))) left.add(key(x, y));
      let worst: string[] | null = null;
      for (const k of left) {
        const [x, y] = k.split(",").map(Number);
        const pocket = [k];
        left.delete(k);
        for (let i = 0; i < pocket.length; i++) {
          const [px, py] = pocket[i].split(",").map(Number);
          for (const [, dx, dy] of DIRS) if (left.delete(key(px + dx, py + dy))) pocket.push(key(px + dx, py + dy));
        }
        const matters = pocket.length >= 5 || pocket.some((p) => this.vital.has(p));
        if (matters && (!worst || pocket.length > worst.length)) worst = pocket;
        else if (!matters) {
          for (const p of pocket) {
            const [px, py] = p.split(",").map(Number);
            // Indoors a cut-off corner is filled in; out of doors it is a scrap, and drifts
            const inside = AROUND.every(([dx, dy]) => !isVoid(g.getTurf(px + dx, py + dy)));
            if (inside) continue;
            g.clearObjs(px, py);
            g.setTurf(px, py, V.VOID);
            g.setArea(px, py, V.OUT);
          }
        }
        void x, void y;
      }
      if (!worst) return;
      const pocket = new Set(worst);
      if (this.hatch(pocket, seen) || this.span(seen, pocket, dice.pick(["cable", "cable", "gantry"]))) continue;
      throw new Error(`the Vigil: no way to ${worst.length} tiles at ${worst[0]} (${g.getArea(...(worst[0].split(",").map(Number) as Pt))})`);
    }
    throw new Error("the Vigil: more holes than hatches");
  }
  /** Through one wall if that will do, or two or three; and if something is standing in the way of that, it goes */
  private hatch(pocket: Set<string>, seen: Set<string>): boolean {
    const { g } = this;
    const reached = (x: number, y: number, clearing: boolean) => seen.has(key(x, y)) || (clearing && !this.vital.has(key(x, y)) && !isWall(g.getTurf(x, y)) && !isVoid(g.getTurf(x, y)) && DIRS.some(([, dx, dy]) => seen.has(key(x + dx, y + dy))));
    for (const [thick, clearing] of [[1, false], [2, false], [1, true], [3, false], [2, true]] as [number, boolean][]) {
      for (const k of pocket) {
        const [x, y] = k.split(",").map(Number);
        if (this.sealed.has(k) || this.shut.has(k)) continue;
        for (const [, dx, dy] of DIRS) {
          let ok = true;
          for (let i = 1; i <= thick && ok; i++) ok = isWall(g.getTurf(x + dx * i, y + dy * i)) && !this.sealed.has(key(x + dx * i, y + dy * i));
          const [ex, ey] = [x + dx * (thick + 1), y + dy * (thick + 1)];
          if (!ok || this.sealed.has(key(ex, ey)) || this.shut.has(key(ex, ey)) || !reached(ex, ey, clearing)) continue;
          for (let i = 1; i <= thick; i++) {
            g.setTurf(x + dx * i, y + dy * i, V.PLATE);
            g.setArea(x + dx * i, y + dy * i, g.getArea(x, y)!);
          }
          g.add(x + dx, y + dy, V.HATCH);
          if (!seen.has(key(ex, ey))) g.clearObjs(ex, ey);
          return true;
        }
      }
    }
    return false;
  }
}

/** One piece of her, in tiles counted from its own bottom left corner */
export class Hull {
  /** How deep each tile is: 1 is the plate outside, 2 the hull, the rest inside */
  readonly depth = new Map<string, number>();
  readonly rooms: Room[] = [];
  constructor(readonly W: Wreck, readonly x0: number, readonly y0: number, readonly w: number, readonly h: number, readonly name: string, shape: (x: number, y: number) => boolean, readonly area: string, readonly section: string) {
    const { g } = W;
    let edge: Pt[] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (shape(x, y) && AROUND.some(([dx, dy]) => !shape(x + dx, y + dy) || x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= h)) edge.push([x, y]);
    for (const [x, y] of edge) this.depth.set(key(x, y), 1);
    for (let d = 2; edge.length; d++) {
      const next: Pt[] = [];
      for (const [x, y] of edge) {
        for (const [dx, dy] of AROUND) {
          const k = key(x + dx, y + dy);
          if (this.depth.has(k) || x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= h || !shape(x + dx, y + dy)) continue;
          this.depth.set(k, d);
          next.push([x + dx, y + dy]);
        }
      }
      edge = next;
    }
    for (const [k, d] of this.depth) {
      const [x, y] = k.split(",").map(Number);
      g.setTurf(x0 + x, y0 + y, d === 1 ? V.SKIN : V.INNER);
      g.setArea(x0 + x, y0 + y, d === 1 ? V.OUT : area);
    }
  }
  get g() {
    return this.W.g;
  }
  /** Everything of hers that can be stood on */
  floors(): Set<string> {
    const out = new Set<string>();
    for (let y = this.y0 - 1; y <= this.y0 + this.h; y++) for (let x = this.x0 - 1; x <= this.x0 + this.w; x++) if (walkable(this.g, x, y)) out.add(key(x, y));
    return out;
  }

  put(x: number, y: number, ...objs: Obj[]): this {
    for (const ob of objs) typeof ob === "string" ? this.g.add(this.x0 + x, this.y0 + y, ob) : this.g.add(this.x0 + x, this.y0 + y, ob.type, ob.vars);
    return this;
  }
  each(at: Pt[], ...objs: Obj[]): this {
    for (const [x, y] of at) this.put(x, y, ...objs);
    return this;
  }
  turf(x: number, y: number, t: string, area = this.area) {
    this.g.setTurf(this.x0 + x, this.y0 + y, t);
    this.g.setArea(this.x0 + x, this.y0 + y, area);
  }
  /** A room, cut wherever she is deep enough to hold one */
  room(name: string, x: number, y: number, w: number, h: number, floor: string, area = this.area, inside: (x: number, y: number) => boolean = () => true): Room {
    const R: Room = { name, area, x0: this.x0 + x, y0: this.y0 + y, x1: this.x0 + x + w - 1, y1: this.y0 + y + h - 1, tiles: new Set() };
    const air = area.startsWith(V.KEPTAREA);
    for (let j = y; j < y + h; j++) {
      for (let i = x; i < x + w; i++) {
        if ((this.depth.get(key(i, j)) ?? 0) < 3 || !inside(i, j)) continue;
        this.turf(i, j, air ? V.kept(floor) : floor, area);
        R.tiles.add(key(this.x0 + i, this.y0 + j));
        if (air) this.W.sealed.add(key(this.x0 + i, this.y0 + j));
      }
    }
    // The walls of a room with air in it are of it too
    if (air) for (const k of [...R.tiles]) for (const [dx, dy] of AROUND) { const [a, b] = k.split(",").map(Number); this.W.sealed.add(key(a + dx, b + dy)); }
    this.rooms.push(R);
    return R;
  }
  /** Another floor on part of a room */
  floor(x: number, y: number, w: number, h: number, t: string): this {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
      const was = this.g.getTurf(this.x0 + i, this.y0 + j);
      if (was && !isWall(was) && !isVoid(was)) this.g.setTurf(this.x0 + i, this.y0 + j, was.endsWith("/kept") ? V.kept(t) : t);
    }
    return this;
  }
  wall(x: number, y: number, w: number, h: number, t = V.INNER): this {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.g.setTurf(this.x0 + i, this.y0 + j, t);
    return this;
  }
  /** A way through a wall, with a door in it or without */
  door(x: number, y: number, floor: string, door: Obj | null, area = this.area): this {
    this.turf(x, y, area.startsWith(V.KEPTAREA) ? V.kept(floor) : floor, area);
    if (door) this.put(x, y, door);
    return this;
  }
  /** Two doors with a tile between them, each shutting when the other opens. (x, y) is the outer door, and `way` the
   *  way in. With no air behind them they are only two hatches, and the inner one was left open */
  lock(x: number, y: number, way: number, held: boolean, area: string, sign: Pt): this {
    const [, dx, dy] = DIRS.find(([d]) => d === way)!;
    const back = way === NORTH ? SOUTH : way === SOUTH ? NORTH : way === EAST ? WEST : EAST;
    // The walls of the chamber, then the chamber through them
    for (let i = 1; i <= 2; i++) for (const s of [-1, 1]) this.wall(x + dx * i + (dy ? s : 0), y + dy * i + (dx ? s : 0), 1, 1);
    const name = held ? "salvor's airlock" : "";
    const inner = held ? area : this.area;
    for (let i = 0; i <= 2; i++) this.g.clearObjs(this.x0 + x + dx * i, this.y0 + y + dy * i);
    for (let i = 0; i <= 2; i++) this.door(x + dx * i, y + dy * i, V.PLATE, null, inner);
    if (held) {
      this.put(x, y, o(V.LOCK, { name }), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir: way }));
      this.put(x + dx * 2, y + dy * 2, o(V.LOCK, { name }), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir: back }));
      for (let i = 0; i <= 2; i++) for (let s = -1; s <= 1; s++) this.W.sealed.add(key(this.x0 + x + dx * i + (dy ? s : 0), this.y0 + y + dy * i + (dx ? s : 0)));
    } else this.put(x, y, V.HATCH);
    for (let i = 0; i <= 2; i++) this.W.vital.add(key(this.x0 + x + dx * i, this.y0 + y + dy * i));
    return this.sign(...sign, held ? "air" : "noair");
  }
  /** A plate on the wall beside a tile: north of it if there is one there */
  sign(x: number, y: number, kind: string): this {
    return this.hang(x, y, V.SIGN(kind), 28);
  }
  /** Something hung on the nearest wall */
  hang(x: number, y: number, type: string, off = 26, vars: Record<string, unknown> = {}): this {
    const side = [DIRS[0], DIRS[3], DIRS[2], DIRS[1]].find(([, dx, dy]) => isWall(this.g.getTurf(this.x0 + x + dx, this.y0 + y + dy)));
    if (!side) throw new Error(`${this.name}: nothing at ${x},${y} to hang ${type} on`);
    const [, dx, dy] = side;
    return this.put(x, y, o(type, { ...vars, ...(dx ? { pixelX: dx * off } : {}), ...(dy ? { pixelY: dy * off } : {}) }));
  }
  /** What a room is furnished with: rows of characters, the top one first, its bottom left corner at (x, y) */
  fit(x: number, y: number, rows: string[], pieces: Pieces, where: string): this {
    rows.forEach((row, r) => {
      [...row].forEach((ch, c) => {
        if (ch === "." || ch === " ") return;
        const X = x + c;
        const Y = y + rows.length - 1 - r;
        const t = this.g.getTurf(this.x0 + X, this.y0 + Y);
        if (isVoid(t) || isWall(t) || t === V.SKIN || this.g.objsAt(this.x0 + X, this.y0 + Y).length) return;
        if (ch === "?") return void this.W.hides.push({ x: this.x0 + X, y: this.y0 + Y, where });
        const P = pieces[ch];
        if (!P) throw new Error(`${this.name}: ${where} uses '${ch}', which it doesn't have`);
        const list = Array.isArray(P) ? P : [P];
        this.put(X, Y, ...list);
        // Whatever the log and the round depend on is never torn out
        if (list.some((a) => { const n = typeof a === "string" ? a : a.type; return n === DISCOVERY || n === SURVEY_MARKER || typeof a === "object" && !!a.vars?.vital; })) this.W.vital.add(key(this.x0 + X, this.y0 + Y));
      });
    });
    return this;
  }
  /** A room that is only to be got into by its own door */
  shut(R: Room): this {
    for (const k of R.tiles) this.W.shut.add(k);
    return this;
  }
  /** A large thing painted on the deck, or let into it (vigil_paint), its middle at (x, y) */
  paint(name: string, x: number, y: number, w: number, h: number): this {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const [X, Y] = [x - (w - 1) / 2 + i, y - (h - 1) / 2 + j];
      const t = this.g.getTurf(this.x0 + X, this.y0 + Y);
      if (!isWall(t) && !isVoid(t)) this.put(X, Y, o(V.DECAL, { icon: V.PAINT, iconState: `${name}_${i}_${j}` }));
    }
    return this;
  }
  /** Trunk pipe over the floor, from point to point */
  pipe(...pts: Pt[]): this {
    const on = new Set<string>();
    for (let i = 1; i < pts.length; i++) {
      const [[ax, ay], [bx, by]] = [pts[i - 1], pts[i]];
      for (let k = 0; k <= Math.max(Math.abs(bx - ax), Math.abs(by - ay)); k++) on.add(key(ax + Math.sign(bx - ax) * k, ay + Math.sign(by - ay) * k));
    }
    for (const k of on) {
      const [x, y] = k.split(",").map(Number);
      this.put(x, y, o(V.DECAL, { iconState: `pipe_${DIRS.map(([, dx, dy, s]) => [s, on.has(key(x + dx, y + dy))] as const).filter(([, h]) => h).map(([s]) => s).sort((a, b) => "nsew".indexOf(a) - "nsew".indexOf(b)).join("")}` }));
    }
    return this;
  }
  /** Something the round can't do without, on a tile nothing may tear up */
  must(x: number, y: number, ...objs: Obj[]): this {
    const k = key(this.x0 + x, this.y0 + y);
    if (isWall(this.g.getTurf(this.x0 + x, this.y0 + y)) || isVoid(this.g.getTurf(this.x0 + x, this.y0 + y))) throw new Error(`${this.name}: nowhere at ${x},${y} for ${objs.map((a) => (typeof a === "string" ? a : a.type)).join(", ")}`);
    this.W.vital.add(k);
    return this.put(x, y, ...objs);
  }
  /** Lamps along a room's walls, one to every `every` tiles or so, where nothing tall stands */
  light(R: Room, every: number, vars: Record<string, unknown> = {}, broken = 0.12): this {
    const spots: [number, number, number][] = [];
    for (const k of R.tiles) {
      const [x, y] = k.split(",").map(Number);
      if (this.g.objsAt(x, y).some((a) => isDoor(a.type) || a.vars?.pixelY || a.vars?.pixelX || !!resolvedVars(a.type).density)) continue;
      for (const [d, dx, dy] of DIRS) if (isWall(this.g.getTurf(x + dx, y + dy))) spots.push([x, y, d]);
    }
    const hung: Pt[] = [];
    // The wall that faces you first
    const order = [...this.W.dice.shuffle(spots.filter((s) => s[2] === NORTH)), ...this.W.dice.shuffle(spots.filter((s) => s[2] !== NORTH))];
    for (const [x, y, d] of order) {
      if (hung.some(([a, b]) => Math.hypot(a - x, b - y) < every)) continue;
      hung.push([x, y]);
      this.W.lamps.push({ x, y });
      const off = d === NORTH ? { pixelY: 26 } : d === SOUTH ? { pixelY: -8 } : { pixelX: d === EAST ? 11 : -11 };
      this.g.add(x, y, V.LAMP, { dir: d, section: this.section, ...off, ...vars, ...(!vars.lit && this.W.dice.chance(broken) ? { dead: true } : {}) });
    }
    return this;
  }
  /** Frost, dust, paper and the marks of a very long time, over floors nobody has swept */
  age(R: Room, much = 0.22): this {
    for (const k of R.tiles) {
      const [x, y] = k.split(",").map(Number);
      if (isVoid(this.g.getTurf(x, y)) || !this.W.dice.chance(much)) continue;
      const frosty = valueNoise(x, y, 5, this.W.seed + 12) > 0.52;
      this.g.add(x, y, V.DECAL, { iconState: `${frosty ? "frost" : this.W.dice.chance(0.4) ? "litter" : "dust"}${this.W.dice.int(0, 5)}` });
    }
    return this;
  }
}

// ================= onto the level =================
const MIRROR: Record<number, number> = { [EAST]: WEST, [WEST]: EAST, [NORTH | EAST]: NORTH | WEST, [NORTH | WEST]: NORTH | EAST, [SOUTH | EAST]: SOUTH | WEST, [SOUTH | WEST]: SOUTH | EAST };
const BIGGER = new Map<string, number>();
/** The pixels a type is always set over by, to be kept when it is mirrored */
const setOver = (type: string) => {
  let n = BIGGER.get(type);
  if (n === undefined) BIGGER.set(type, (n = Number(resolvedVars(type).pixelX ?? 0)));
  return n;
};
export function settle(W: Wreck, g: PlanetGrid, mirrored: boolean) {
  for (let y = 1; y <= g.h; y++) {
    for (let x = 1; x <= g.w; x++) {
      const X = mirrored ? g.w + 1 - x : x;
      g.setTurf(X, y, W.g.getTurf(x, y)!);
      g.setArea(X, y, W.g.getArea(x, y)!);
      for (const a of W.g.objsAt(x, y)) {
        let vars = a.vars;
        if (mirrored && vars) {
          vars = { ...vars };
          // A picture cut into tiles is put down in the same order as before, and pipes bend the other way
          const cut = /^(\D+)_(\d+)_(\d+)$/.exec(vars.icon === V.PAINT ? String(vars.iconState) : "");
          if (cut) vars.iconState = `${cut[1]}_${V.PAINTED[cut[1]] - 1 - Number(cut[2])}_${cut[3]}`;
          const bend = /^pipe_(\w+)$/.exec(String(vars.iconState));
          if (bend) vars.iconState = `pipe_${["n", "s", "e", "w"].filter((c) => bend[1].includes(c === "e" ? "w" : c === "w" ? "e" : c)).join("")}`;
          if (typeof vars.dir === "number") vars.dir = MIRROR[vars.dir] ?? vars.dir;
          if (typeof vars.pixelX === "number" && !setOver(a.type)) vars.pixelX = -vars.pixelX;
        }
        g.add(X, y, a.type, vars);
      }
    }
  }
}

/** What follows from the shape she was left in */
export function finish(g: PlanetGrid, seed: number, dice: Dice) {
  const at = (x: number, y: number) => g.getTurf(x, y);
  const decal = (x: number, y: number, iconState: string) => g.add(x, y, V.DECAL, { iconState });
  /** Under everything already painted there */
  const under = (x: number, y: number, iconState: string) => g.objs.set((y - 1) * g.w + x - 1, [{ type: V.DECAL, vars: { iconState } }, ...g.objsAt(x, y)]);
  // A lamp or a plate whose wall has gone went with it, and a lamp gives way to a plate on the same piece of wall
  const wallOf = (x: number, y: number, a: { vars?: Record<string, unknown> }) => `${x + Math.sign(Number(a.vars?.pixelX ?? 0))},${y + Math.sign(Number(a.vars?.pixelY ?? 0))}`;
  const fitted = new Set<string>();
  for (let y = 1; y <= g.h; y++) for (let x = 1; x <= g.w; x++) for (const a of g.objsAt(x, y)) if (a.type.startsWith(V.SIGN(""))) fitted.add(wallOf(x, y, a));
  for (let y = 1; y <= g.h; y++) {
    for (let x = 1; x <= g.w; x++) {
      const here = g.objsAt(x, y);
      const kept = here.filter((a) => {
        if (a.type !== V.LAMP && !a.type.startsWith(V.SIGN(""))) return true;
        const k = wallOf(x, y, a);
        if (!isWall(at(...(k.split(",").map(Number) as Pt)))) return false;
        if (a.type !== V.LAMP) return true;
        if (fitted.has(k)) return false;
        fitted.add(k);
        return true;
      });
      if (kept.length < here.length) g.objs.set((y - 1) * g.w + x - 1, kept);
    }
  }
  // Which walls are the hull, and which tiles are only between them
  const kinds: [number, number, string, Record<string, unknown> | undefined][] = [];
  for (let y = 1; y <= g.h; y++) {
    for (let x = 1; x <= g.w; x++) {
      const t = at(x, y)!;
      if (t !== V.INNER && t !== V.HULL) continue;
      const round = AROUND.map(([dx, dy]) => at(x + dx, y + dy));
      if (round.every((n) => isWall(n))) kinds.push([x, y, V.HOLLOW, { iconState: `hollow_${x % 4}_${y % 4}` }]);
      else if (t === V.INNER && round.some((n) => isVoid(n) || n === V.SKIN)) kinds.push([x, y, V.HULL, undefined]);
    }
  }
  for (const [x, y, t, vars] of kinds) g.setTurf(x, y, t, vars);
  for (let y = 1; y <= g.h; y++) {
    for (let x = 1; x <= g.w; x++) {
      const t = at(x, y)!;
      if (isVoid(t) || t === V.SPAN) {
        // What hangs under the deck to the north, and the torn plate that sticks out from the rest
        const n = at(x, y + 1);
        if (!isVoid(n) && n !== V.SPAN) under(x, y, n!.startsWith(V.BARGE) ? `skirt${dice.int(5, 6)}` : `skirt${isWall(n) || n === V.SKIN ? dice.int(0, 1) : dice.int(2, 4)}`);
        for (const [, dx, dy, s] of DIRS) {
          const N = at(x + dx, y + dy);
          if (!isVoid(N) && N !== V.SPAN && N !== V.SKIN && !N!.includes("/barge") && s !== "n") decal(x, y, `torn_${s}${dice.int(0, 2)}`);
        }
      }
      if (t === V.SPAN) {
        // The laid thing bends to meet whatever it meets
        const sides = DIRS.filter(([, dx, dy]) => !isVoid(at(x + dx, y + dy)) && !isWall(at(x + dx, y + dy))).map(([, , , s]) => s).join("");
        for (const a of g.objsAt(x, y)) if (a.type === V.DECAL && ["cable", "rib", "gantry"].includes(String(a.vars?.iconState))) a.vars = { iconState: `${a.vars!.iconState}_${sides || "nsew"}` };
      } else if (V.LOOKS[t]) {
        const [state, n] = V.LOOKS[t];
        const v = n < 2 || !dice.chance(valueNoise(x, y, 5, seed + 77) > 0.6 ? 0.6 : 0.12) ? 0 : dice.int(1, n - 1);
        if (v) g.setTurf(x, y, t, { iconState: `${state}${v}` });
        // Plate that ends at the dark is bright along the break
        if (t !== V.SKIN && !t.startsWith(V.BARGE)) for (const [, dx, dy, s] of DIRS) if (isVoid(at(x + dx, y + dy))) decal(x, y, `lip_${s}`);
        if (t === V.SKIN) for (const [, dx, dy, s] of DIRS) if (isVoid(at(x + dx, y + dy))) decal(x, y, `rim_${s}`);
      }
    }
  }
}
