// How a town is hung in the sky (a departure, docs/2026-12-21-frontier.md): a Site is a platform being drawn, in tiles
// counted from its own bottom left corner, with decks, rooms, doors and fittings. When every platform stands, bridges
// are found between them across the open cloud, and then what follows from the shape of it all is worked out here:
// rails and the gaps in them, girders under every edge, the lip where the gold gives way to the deep, balloons where
// there is room for one, and which of its drawings each plate wears.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { resolvedVars } from "../../engine/typetree";
import { FITS, light, bulb, type Mount } from "./drafting";
import { valueNoise, type PlanetGrid } from "./planet_builder";
import { o, type Obj, type Zone } from "./planet_parts";
import { ABYSS, ALOFT, BALLOON, BANK, BOLLARD, BOTTLES_SPENT, BRIDGE, BUILT, CABLE_DRUM, CANVAS, COAMING, COWL, DECAL, GANTRY, LIT, MURK, NET, OUT, PALLET, PIPESTACK, PLANKS, PLATE, RAIL, ROPE, SKY, STORM, TROUGH, VARIANTS, skyState } from "./planet_vane_parts";

export type Pt = [number, number];
const DIRS: [number, number, number, string][] = [[NORTH, 0, 1, "n"], [SOUTH, 0, -1, "s"], [EAST, 1, 0, "e"], [WEST, -1, 0, "w"]];

/** Dice of its own, so that one seed is one Vane */
export class Dice {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 1;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(a: number, b: number): number {
    return a + Math.floor(this.next() * (b - a + 1));
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.next() * list.length)];
  }
  shuffle<T>(list: T[]): T[] {
    for (let i = list.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }
}

export const isSky = (t: string | null) => !!t && (t === SKY || t === ABYSS);
export const isBridge = (t: string | null) => t === BRIDGE || t === GANTRY;
const solidTypes = new Map<string, boolean>();
const isSolid = (type: string) => {
  let d = solidTypes.get(type);
  if (d === undefined) solidTypes.set(type, (d = !!resolvedVars(type).density));
  return d;
};
/** Whether something on a tile stops a walk across it */
const blocked = (g: PlanetGrid, x: number, y: number) => g.objsAt(x, y).some((a) => !a.type.startsWith("/obj/machinery/door") && !a.type.startsWith("/obj/structure/mineral_door") && !a.type.startsWith("/mob") && !a.type.startsWith("/obj/docking_port") && !!(a.vars?.density ?? isSolid(a.type)));

/** A platform being drawn */
export class Site {
  /** Its open deck, where a bridge may land */
  readonly deckTiles = new Set<string>();
  /** Which of its sides a bridge may not land on */
  closed = "";
  constructor(readonly g: PlanetGrid, readonly x0: number, readonly y0: number, readonly w: number, readonly h: number, readonly name: string) {}

  add(x: number, y: number, ob: Obj) {
    typeof ob === "string" ? this.g.add(this.x0 + x, this.y0 + y, ob) : this.g.add(this.x0 + x, this.y0 + y, ob.type, ob.vars);
  }
  put(x: number, y: number, ...objs: Obj[]): this {
    for (const ob of objs) this.add(x, y, ob);
    return this;
  }
  /** The same thing on each of these tiles */
  each(at: Pt[], ...objs: Obj[]): this {
    for (const [x, y] of at) this.put(x, y, ...objs);
    return this;
  }
  turf(x: number, y: number, t: string, area = OUT, vars?: Record<string, unknown>) {
    const X = this.x0 + x;
    const Y = this.y0 + y;
    this.g.setTurf(X, Y, t, vars);
    this.g.setArea(X, Y, area);
    const k = `${X},${Y}`;
    if (area === OUT && !isSky(t) && !t.startsWith("/turf/closed")) this.deckTiles.add(k);
    else this.deckTiles.delete(k);
  }
  /** A deck with its corners cut off by `cut` tiles */
  deck(x: number, y: number, w: number, h: number, t = PLATE, cut = 0): this {
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const c = Math.min(i, w - 1 - i) + Math.min(j, h - 1 - j);
        if (c >= cut) this.turf(x + i, y + j, t);
      }
    }
    return this;
  }
  disc(cx: number, cy: number, r: number, t = PLATE, area = OUT): this {
    for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) if (Math.hypot(x - cx, y - cy) <= r + 0.3) this.turf(x, y, t, area);
    return this;
  }
  /** A hole through the deck to the cloud */
  hole(x: number, y: number, w: number, h: number, t = SKY): this {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.turf(x + i, y + j, t);
    return this;
  }
  /** A room: walls round the outside of the rectangle and a floor inside */
  room(x: number, y: number, w: number, h: number, wall: string, floor: string, area = LIT, cut = 0): this {
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const c = Math.min(i, w - 1 - i) + Math.min(j, h - 1 - j);
        if (c < cut) continue;
        const edge = i === 0 || j === 0 || i === w - 1 || j === h - 1 || (cut > 0 && c <= cut);
        this.turf(x + i, y + j, edge ? wall : floor, area);
      }
    }
    return this;
  }
  wall(x0: number, y0: number, x1: number, y1: number, wall: string, area = LIT): this {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) this.turf(x, y, wall, area);
    return this;
  }
  floor(x: number, y: number, w: number, h: number, t: string, area = LIT): this {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.turf(x + i, y + j, t, area);
    return this;
  }
  /** Something set in a wall, with a floor under it: a door, or a window */
  door(x: number, y: number, floor: string, type: Obj, area = LIT): this {
    this.turf(x, y, floor, area);
    return this.put(x, y, type);
  }
  windows(at: Pt[], type = "/obj/effect/spawner/structure/window", area = LIT): this {
    for (const [x, y] of at) this.door(x, y, PLATE, type, area);
    return this;
  }
  /** Something hung on the wall beside this tile: north if there is one there, then west, east and south */
  hang(x: number, y: number, ...mounts: Mount[]): this {
    for (const m of mounts) {
      const X = this.x0 + x;
      const Y = this.y0 + y;
      const wallAt = (dx: number, dy: number) => (this.g.getTurf(X + dx, Y + dy) ?? "").startsWith("/turf/closed") || this.g.objsAt(X + dx, Y + dy).some((a) => a.type.startsWith("/obj/effect/spawner/structure/window"));
      const side = m.side ?? [DIRS[0], DIRS[3], DIRS[2], DIRS[1]].find(([, dx, dy]) => wallAt(dx, dy))?.[0];
      if (!side) throw new Error(`${this.name}: nothing at ${x},${y} to hang ${m.type} on`);
      const [px, py, dir] = FITS[m.fit][side];
      const vars: Record<string, unknown> = { ...m.vars };
      if (px) vars.pixelX = px;
      if (py) vars.pixelY = py;
      if (dir) vars.dir = dir;
      this.add(x, y, o(m.type, vars));
    }
    return this;
  }
  lights(...at: [number, number, number?][]): this {
    for (const [x, y, side] of at) this.hang(x, y, light(side));
    return this;
  }
  bulbs(...at: [number, number, number?][]): this {
    for (const [x, y, side] of at) this.hang(x, y, bulb(side));
    return this;
  }
  middle(): Pt {
    return [this.x0 + this.w / 2, this.y0 + this.h / 2];
  }
}

// ================= bridges =================
/** Where a bridge can leave a platform: open deck with sky beside it */
function rim(S: Site): Set<string> {
  const out = new Set<string>();
  for (const k of S.deckTiles) {
    const [x, y] = k.split(",").map(Number);
    if (!blocked(S.g, x, y) && DIRS.some(([, dx, dy, side]) => !S.closed.includes(side) && isSky(S.g.getTurf(x + dx, y + dy)))) out.add(k);
  }
  return out;
}

/** The cheapest way over the cloud from one platform to another: straight if it can be, and clear of the rest. Lays it
 *  in planks or in steel, with a landing halfway if it is a long one. False if there is no way */
export function bridge(g: PlanetGrid, a: Site, b: Site, kind: "plank" | "steel", keepOff: Zone[], dice: Dice): boolean {
  const from = rim(a);
  const to = rim(b);
  const W = g.w + 1;
  const id = (x: number, y: number, d: number) => (y * W + x) * 4 + d;
  const cost = new Map<number, number>();
  const came = new Map<number, number>();
  const buckets: number[][] = [];
  const push = (c: number, s: number) => (buckets[c] ??= []).push(s);
  const toll = (x: number, y: number) => {
    if (g.getTurf(x, y) === ABYSS) return 5;
    let near = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const t = g.getTurf(x + dx, y + dy);
        if (isSky(t)) continue;
        const k = `${x + dx},${y + dy}`;
        near += a.deckTiles.has(k) || b.deckTiles.has(k) ? 0.4 : 3;
      }
    }
    return 1 + Math.round(near);
  };
  const barred = (x: number, y: number) => x < 6 || y < 6 || x > g.w - 5 || y > g.h - 5 || !isSky(g.getTurf(x, y)) || g.objsAt(x, y).length > 0 || keepOff.some((z) => x >= z.x0 && x <= z.x1 && y >= z.y0 && y <= z.y1);
  for (const k of from) {
    const [x, y] = k.split(",").map(Number);
    DIRS.forEach(([, dx, dy, side], d) => {
      if (a.closed.includes(side) || barred(x + dx, y + dy)) return;
      // Leaving from the middle of a side is better than from its corner
      const s = id(x + dx, y + dy, d);
      const c = 2 + toll(x + dx, y + dy);
      if (c < (cost.get(s) ?? Infinity)) {
        cost.set(s, c);
        push(c, s);
      }
    });
  }
  let end = -1;
  search: for (let c = 0; c < buckets.length; c++) {
    for (const s of buckets[c] ?? []) {
      if (cost.get(s) !== c) continue;
      const d = s % 4;
      const x = ((s - d) / 4) % W;
      const y = ((s - d) / 4 - x) / W;
      const [, dx, dy] = DIRS[d];
      if (to.has(`${x + dx},${y + dy}`)) {
        end = s;
        break search;
      }
      DIRS.forEach(([, ex, ey], e) => {
        if ((ex && ex === -dx) || (ey && ey === -dy)) return;
        const X = x + ex;
        const Y = y + ey;
        if (barred(X, Y)) return;
        const n = c + toll(X, Y) + (e === d ? 0 : 7);
        const t = id(X, Y, e);
        if (n >= (cost.get(t) ?? Infinity)) return;
        cost.set(t, n);
        came.set(t, s);
        push(n, t);
      });
    }
  }
  if (end < 0) return false;
  const path: Pt[] = [];
  for (let s: number | undefined = end; s !== undefined; s = came.get(s)) {
    const x = ((s - (s % 4)) / 4) % W;
    path.push([x, ((s - (s % 4)) / 4 - x) / W]);
  }
  for (const [x, y] of path) {
    g.setTurf(x, y, kind === "plank" ? BRIDGE : GANTRY, { iconState: skyState(g.getTurf(x, y) === ABYSS ? "deep" : "sky", x, y) });
    g.setArea(x, y, OUT);
  }
  // A long one is hung from something in the middle
  if (path.length >= 15) {
    const [mx, my] = path[Math.floor(path.length / 2) + dice.int(-2, 2)];
    let room = true;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (!isSky(g.getTurf(mx + dx, my + dy)) && !isBridge(g.getTurf(mx + dx, my + dy))) room = false;
    if (room) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) g.setTurf(mx + dx, my + dy, kind === "plank" ? PLANKS : PLATE);
  }
  return true;
}

// ================= what stands about on it =================
/** Freight, ventilators and mooring posts about a platform's open deck: one to every `every` tiles, and never where it
 *  would part one piece of deck from another, or stand in front of a door or a bridge */
export function furnish(S: Site, dice: Dice, every: number, keepOff: (x: number, y: number) => boolean = () => false) {
  const { g } = S;
  const RING: Pt[] = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]];
  const free = (x: number, y: number) => {
    const t = g.getTurf(x, y);
    return !!t && !isSky(t) && t !== STORM && !t.startsWith("/turf/closed") && !blocked(g, x, y);
  };
  let n = Math.floor(S.deckTiles.size / every);
  for (const k of dice.shuffle([...S.deckTiles])) {
    if (n <= 0) return;
    const [x, y] = k.split(",").map(Number);
    if (keepOff(x, y) || g.getTurf(x, y)!.startsWith(BUILT) || !free(x, y) || g.objsAt(x, y).some((a) => !a.type.startsWith("/obj/effect/decal/cleanable"))) continue;
    const ring = RING.map(([dx, dy]) => free(x + dx, y + dy));
    if (ring.filter((r, i) => r && !ring[(i + 7) % 8]).length !== 1 || ring.filter(Boolean).length < 4) continue;
    if (RING.some(([dx, dy]) => isBridge(g.getTurf(x + dx, y + dy)) || g.objsAt(x + dx, y + dy).some((a) => a.type.includes("door") || a.type.startsWith("/obj/docking_port")))) continue;
    const edge = RING.some(([dx, dy], i) => i % 2 === 0 && isSky(g.getTurf(x + dx, y + dy)));
    const wall = RING.some(([dx, dy], i) => i % 2 === 0 && (g.getTurf(x + dx, y + dy) ?? "").startsWith("/turf/closed"));
    const wood = g.getTurf(x, y) === PLANKS;
    if (!edge && !wall && dice.chance(0.6)) {
      if (!wood) g.add(x, y, DECAL, { iconState: "hatch" });
    } else g.add(x, y, edge && dice.chance(0.6) ? BOLLARD : dice.pick(wood ? [...PALLET, BOLLARD] : [COWL, COWL, COWL, ...PALLET, PIPESTACK, CABLE_DRUM, BOTTLES_SPENT]));
    n--;
  }
}

// ================= what follows from the shape of it =================
export interface Dressing {
  /** Where every rail is whole */
  safe: (x: number, y: number) => boolean;
  /** Where there are no rails at all, and none wanted */
  bare: (x: number, y: number) => boolean;
}
export function dress(g: PlanetGrid, seed: number, dice: Dice, how: Dressing) {
  const decal = (x: number, y: number, state: string) => g.add(x, y, DECAL, { iconState: state });
  // A skirt goes on after a rail, and a decal on the sky is only paint
  for (let y = 1; y <= g.h; y++) {
    for (let x = 1; x <= g.w; x++) {
      const t = g.getTurf(x, y)!;
      const at = (dx: number, dy: number) => g.getTurf(x + dx, y + dy);
      if (t === STORM) {
        g.setTurf(x, y, STORM, { iconState: skyState("storm", x, y) });
        continue;
      }
      if (isSky(t)) {
        const above = at(0, 1);
        if (above && !isSky(above) && !isBridge(above) && above !== STORM && above !== CANVAS) decal(x, y, `skirt${dice.chance(0.62) ? 0 : dice.int(1, 4)}`);
        for (const [, dx, dy, s] of DIRS) {
          if (t === ABYSS && at(dx, dy) === SKY) decal(x, y, `lip_${s}${dice.int(0, 3)}`);
          if (at(dx, dy) === STORM) decal(x, y, `stormlip_${s}${dice.int(0, 3)}`);
        }
        // and round the corners the edges leave
        for (const [dx, dy, s] of [[1, 1, "ne"], [-1, 1, "nw"], [1, -1, "se"], [-1, -1, "sw"]] as [number, number, string][]) {
          const only = (o: string) => at(dx, dy) === o && at(dx, 0) !== o && at(0, dy) !== o;
          if (t === ABYSS && only(SKY)) decal(x, y, `lipc_${s}`);
          if (only(STORM)) decal(x, y, `stormlipc_${s}`);
        }
        continue;
      }
      if (isBridge(t)) {
        const on = (dx: number, dy: number) => !!at(dx, dy) && !isSky(at(dx, dy)) && at(dx, dy) !== STORM;
        const ns = on(0, 1) || on(0, -1);
        const ew = on(1, 0) || on(-1, 0);
        g.objs.set((y - 1) * g.w + x - 1, [{ type: DECAL, vars: { iconState: `${t === BRIDGE ? "plank" : "steel"}_${ns && ew ? "nsew" : ns ? "ns" : "ew"}` } }, ...g.objsAt(x, y)]);
      } else if (VARIANTS[t]) {
        const [state, n] = VARIANTS[t];
        const worn = valueNoise(x, y, 6, seed + 77);
        const v = n < 2 || !dice.chance(worn > 0.68 ? 0.55 : 0.07) ? 0 : dice.int(1, n - 1);
        let edge = false;
        if (t === PLATE) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) edge ||= isSky(at(dx, dy));
        if (edge) g.setTurf(x, y, t, { iconState: COAMING });
        else if (v) g.setTurf(x, y, t, { iconState: `${state}${v}` });
      }
      // Rails
      if (t.startsWith("/turf/closed") || how.bare(x, y)) continue;
      const roped = t === BRIDGE || t === PLANKS || t === NET;
      for (const [d, dx, dy, s] of DIRS) {
        if (!isSky(at(dx, dy))) continue;
        // A rail gives way in stretches, not one length here and there
        const gone = !how.safe(x, y) && valueNoise(x + (dx ? 0 : 0.3) + d * 40, y, 3.2, seed + 78) > (isBridge(t) ? 0.84 : 0.76);
        g.add(x, y, `${roped ? ROPE : RAIL}${gone ? "/broken" : ""}`, { dir: d });
        if (t === PLATE && at(dx, dy) === ABYSS) decal(x, y, `rim_${s}`);
      }
    }
  }
}

/** Balloons beside a platform, where there is sky enough above the edge of it for one to stand: `n` at the most. Bigger
 *  things already aloft are in `up`, and each new one joins them */
export function balloons(g: PlanetGrid, S: { x0: number; y0: number; w: number; h: number }, n: number, dice: Dice, up: Zone[]) {
  const spots: Pt[] = [];
  for (let y = S.y0 - 1; y <= S.y0 + S.h; y++) {
    for (let x = S.x0 - 2; x <= S.x0 + S.w + 1; x++) {
      if (g.getTurf(x, y) !== SKY || g.objsAt(x, y).some((a) => a.type.startsWith(ALOFT))) continue;
      // It is made fast to a deck beside it, or below
      if (![[0, -1], [1, 0], [-1, 0]].some(([dx, dy]) => { const t = g.getTurf(x + dx, y + dy); return !!t && !isSky(t) && !isBridge(t) && t !== STORM; })) continue;
      let clear = y + 4 < g.h - 2;
      for (let dy = 0; dy < 4 && clear; dy++) for (let dx = -1; dx <= 1 && clear; dx++) clear = isSky(g.getTurf(x + dx, y + dy)) || (dy === 0 && dx !== 0);
      if (clear) spots.push([x, y]);
    }
  }
  for (const [x, y] of dice.shuffle(spots)) {
    if (n <= 0) return;
    const z: Zone = { x0: x - 1, y0: y, x1: x + 1, y1: y + 3 };
    if (up.some((u) => z.x0 <= u.x1 + 1 && z.x1 >= u.x0 - 1 && z.y0 <= u.y1 + 1 && z.y1 >= u.y0 - 1)) continue;
    up.push(z);
    g.add(x, y, dice.pick(BALLOON));
    n--;
  }
}

/** Banks of cloud over the open sky, wherever there is room for a whole one clear of every deck and bridge */
export function clouds(g: PlanetGrid, dice: Dice) {
  const taken = new Set<string>();
  const lay = (kinds: string[], on: string, n: number, apart: number) => {
    for (let tries = 0; n > 0 && tries < 6000; tries++) {
      const x = dice.int(6, g.w - 6);
      const y = dice.int(4, g.h - 7);
      let room = true;
      for (let dy = 0; dy < 4 && room; dy++) for (let dx = -3; dx <= 3 && room; dx++) room = g.getTurf(x + dx, y + dy) === on && !(dy < 4 - apart && Math.abs(dx) <= 3 - apart && taken.has(`${x + dx},${y + dy}`));
      if (!room) continue;
      for (let dy = 0; dy < 4; dy++) for (let dx = -3; dx <= 3; dx++) taken.add(`${x + dx},${y + dy}`);
      g.add(x, y, dice.pick(kinds));
      n--;
    }
  };
  lay(TROUGH, SKY, 34, 0);
  taken.clear();
  lay(BANK, SKY, 60, 1);
  lay(MURK, ABYSS, 14, 0);
}
