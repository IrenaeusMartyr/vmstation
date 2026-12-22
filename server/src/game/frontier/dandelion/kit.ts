// How the Dandelion is put together (a departure, docs/2026-12-21-frontier.md). Everything is placed by column and row
// from the top left of her drawing, from 0. Rooms are furnished from rows of characters (overmap/drafting.ts), and an
// error is thrown if a table lands in a wall. A room is then fitted out by rule, as Candlewick's are: lights until no
// corner is dark, an APC, alarms, an extinguisher, an intercom, vents and scrubbers. Last, everything that draws power
// or air is joined to the mains by the shortest way under the floors.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import type { MapAtom, MapJson } from "../../../engine/world";
import { PlanetGrid } from "../../overmap/planet_builder";
import { FITS, o, type Mount, type Obj } from "../../overmap/drafting";
import { HARBOUR_DOOR } from "../candlewick_parts";
import { A, CLOCKLAMP, DECKLIGHT, HANGARLAMP, K, SKY, type Room } from "./parts";

export type Spot = [number, number];
/** Each way as a side, and how far across and down it is */
export const DIRS: [number, number, number][] = [[NORTH, 0, -1], [WEST, -1, 0], [EAST, 1, 0], [SOUTH, 0, 1]];
const OPPOSITE: Record<number, number> = { [NORTH]: SOUTH, [SOUTH]: NORTH, [EAST]: WEST, [WEST]: EAST };
const ALL = NORTH | SOUTH | EAST | WEST;
const TILE = "/obj/effect/turf_decal/tile/";
const CORNERS: Record<number, [number, number]> = { [NORTH]: [NORTH, EAST], [EAST]: [EAST, SOUTH], [SOUTH]: [SOUTH, WEST], [WEST]: [WEST, NORTH] };
/** What of a tile's furniture stops a vent or a person: tables, machines, lockers, beds. Loose things don't */
const LOOSE = /^\/obj\/(effect|item|structure\/(sign|cable|flora\/ausbushes)|machinery\/(light|airalarm|firealarm|power\/apc))/;
const NOTHING = "/turf/template_noop";

/** The same numbers every time: she was laid out once, and doesn't move her trees about */
export function dice(seed: number) {
  let n = seed >>> 0;
  return () => {
    n = (n + 0x6d2b79f5) >>> 0;
    let t = n;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What a character of a room's rows makes */
export type Mark = Obj | Obj[] | { turf: string; vars?: Record<string, unknown>; area?: string; objs?: Obj[] };
const isAtom = (m: Mark): m is MapAtom => typeof m === "object" && "type" in m;

export interface Fittings {
  /** Tiles to a vent and a scrubber: 80 unless said */
  air?: number;
  /** How far a light carries: 5 unless said, 0 for none */
  lights?: number;
  /** Small lights, for somewhere meant to be dim */
  dim?: boolean;
  apc?: string;
  access?: number;
  intercom?: boolean;
  /** The lamp let into the deck where the walls' light doesn't reach */
  lamp?: string;
  /** The least light any tile is left with, of 1: 0.4 unless said, 0.25 where it is dim */
  least?: number;
}

export class Keel {
  readonly g: PlanetGrid;
  /** Tiles the mains keep off: the landing floors, that ships come down on */
  readonly keepOff = new Set<number>();
  /** Where the mains themselves run: no vent or scrubber may stand there */
  readonly mains = new Set<number>();
  private readonly supply: Spot[] = [];
  private readonly waste: Spot[] = [];
  private readonly power: Spot[] = [];
  private hung: Set<string> | null = null;

  constructor(readonly w: number, readonly h: number) {
    this.g = new PlanetGrid(w, h, NOTHING, "/area/template_noop");
  }
  private k(c: number, r: number) {
    return r * 1000 + c;
  }

  // ---- the plates ----
  turf(c: number, r: number) {
    return this.g.getTurf(c + 1, this.h - r);
  }
  area(c: number, r: number) {
    return this.g.getArea(c + 1, this.h - r);
  }
  things(c: number, r: number) {
    return this.g.objsAt(c + 1, this.h - r);
  }
  set(c: number, r: number, turf: string | null, room?: Room, vars?: Record<string, unknown>) {
    if (turf) this.g.setTurf(c + 1, this.h - r, turf, vars);
    if (room) this.g.setArea(c + 1, this.h - r, K[room]);
    return this;
  }
  fill(c0: number, r0: number, c1: number, r1: number, turf: string | null, room?: Room, vars?: Record<string, unknown>) {
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) this.set(c, r, turf, room, vars);
    return this;
  }
  /** New flooring, only where there is floor already: walls, doorways and the dark are left alone */
  cover(c0: number, r0: number, c1: number, r1: number, turf: string, room?: Room, vars?: Record<string, unknown>) {
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (!this.space(c, r) && !this.wall(c, r) && !this.has(c, r, "/obj/machinery/door/")) this.set(c, r, turf, room, vars);
    return this;
  }
  space(c: number, r: number) {
    const t = this.turf(c, r);
    return !t || t === NOTHING;
  }
  wall(c: number, r: number) {
    return !!this.turf(c, r)?.startsWith("/turf/closed");
  }
  has(c: number, r: number, prefix: string) {
    return this.things(c, r).some((a) => a.type.startsWith(prefix));
  }
  busy(c: number, r: number) {
    return this.things(c, r).some((a) => !LOOSE.test(a.type));
  }
  put(c: number, r: number, ...objs: Obj[]) {
    for (const ob of objs) typeof ob === "string" ? this.g.add(c + 1, this.h - r, ob) : this.g.add(c + 1, this.h - r, ob.type, ob.vars && Object.keys(ob.vars).length ? { ...ob.vars } : undefined);
    return this;
  }
  /** A way through a wall */
  door(c: number, r: number, room: Room, floor: string, ...objs: Obj[]) {
    this.set(c, r, floor, room);
    return this.put(c, r, ...objs);
  }
  /** Furniture, from rows of characters whose top left is at (c, r). A dot or a space is left alone, and so is a #,
   *  which is only there to show the wall */
  furnish(name: string, c0: number, r0: number, legend: Record<string, Mark>, rows: string[]) {
    const wrong: string[] = [];
    rows.forEach((row, i) =>
      [...row].forEach((ch, j) => {
        if (ch === "." || ch === " " || ch === "#") return;
        const m = legend[ch];
        if (m === undefined) throw new Error(`${name}: no '${ch}' in its legend`);
        const [c, r] = [c0 + j, r0 + i];
        if (typeof m === "object" && !Array.isArray(m) && !isAtom(m)) {
          this.g.setTurf(c + 1, this.h - r, m.turf, m.vars);
          if (m.area) this.g.setArea(c + 1, this.h - r, m.area);
          this.put(c, r, ...(m.objs ?? []));
          return;
        }
        if (this.wall(c, r) || this.space(c, r) || this.has(c, r, "/obj/machinery/door/")) wrong.push(`'${ch}' at ${j},${i} (${c},${r})`);
        this.put(c, r, ...(Array.isArray(m) ? m : [m]));
      }),
    );
    if (wrong.length) throw new Error(`${name}: in a wall: ${wrong.join("; ")}`);
    return this;
  }
  /** Something on the wall to one side of a tile, set where the original's maps set it */
  hang(c: number, r: number, side: number, ...mounts: (Mount | string)[]) {
    const [, dc, dr] = DIRS.find(([d]) => d === side)!;
    if (!this.wall(c + dc, r + dr)) throw new Error(`the Dandelion: nothing to hang ${JSON.stringify(mounts[0])} on at ${c},${r}`);
    if (this.wall(c, r)) throw new Error(`the Dandelion: ${JSON.stringify(mounts[0])} hangs inside a wall at ${c},${r}`);
    for (const m of mounts) {
      const M: Mount = typeof m === "string" ? { type: m, fit: "sign" } : m;
      const [px, py, dir] = FITS[M.fit][side];
      const vars: Record<string, unknown> = { ...M.vars };
      if (px) vars.pixelX = px;
      if (py) vars.pixelY = py;
      if (dir) vars.dir = dir;
      this.put(c, r, o(M.type, vars));
    }
    this.hung = null;
    return this;
  }
  /** Every floor tile of a room that isn't a doorway */
  tiles(room: Room): Spot[] {
    const out: Spot[] = [];
    for (let r = 0; r < this.h; r++) for (let c = 0; c < this.w; c++) if (this.area(c, r) === K[room] && !this.wall(c, r) && !this.has(c, r, "/obj/machinery/door/") && !this.has(c, r, "/obj/effect/spawner/structure/window")) out.push([c, r]);
    return out;
  }
  /** A border of paint along the walls of a room */
  trim(room: Room, colour: string) {
    for (const [c, r] of this.tiles(room)) {
      const corners = new Set<number>();
      for (const [d, dc, dr] of DIRS) if (this.wall(c + dc, r + dr)) for (const q of CORNERS[d]) corners.add(q);
      for (const q of corners) this.put(c, r, o(TILE + colour, { dir: q }));
    }
    return this;
  }
  /** Stripes round the outside of a rectangle, on its outermost tiles */
  stripes(c0: number, r0: number, c1: number, r1: number, kind = "") {
    const line = `/obj/effect/turf_decal/stripes${kind ? `/${kind}` : ""}/line`;
    for (let c = c0; c <= c1; c++) this.put(c, r0, o(line, { dir: NORTH })).put(c, r1, o(line, { dir: SOUTH }));
    for (let r = r0; r <= r1; r++) this.put(c0, r, o(line, { dir: WEST })).put(c1, r, o(line, { dir: EAST }));
    return this;
  }
  /** Chairs that weren't told which way to face turn to the table or the screen beside them */
  seat() {
    for (let r = 0; r < this.h; r++)
      for (let c = 0; c < this.w; c++)
        for (const a of this.things(c, r)) {
          if (!a.type.startsWith("/obj/structure/chair") || a.vars?.dir) continue;
          const to = DIRS.find(([, dc, dr]) => ["/obj/structure/table", "/obj/machinery/computer", "/obj/structure/piano", "/obj/structure/dandelion/desk"].some((p) => this.has(c + dc, r + dr, p)));
          if (to) a.vars = { ...a.vars, dir: to[0] };
        }
  }

  // ---- fitting out ----
  private taken(): Set<string> {
    if (this.hung) return this.hung;
    const t = (this.hung = new Set<string>());
    for (let r = 0; r < this.h; r++)
      for (let c = 0; c < this.w; c++)
        for (const a of this.things(c, r)) {
          const px = Number(a.vars?.pixelX ?? 0);
          const py = Number(a.vars?.pixelY ?? 0);
          if (a.type.startsWith("/obj/machinery/light") && !a.type.endsWith("/floor")) t.add(`${c},${r},${a.vars?.dir ?? SOUTH}`);
          else if (!a.type.startsWith("/obj/item") || a.type.startsWith("/obj/item/radio/intercom")) {
            const side = py >= 18 ? NORTH : py <= -18 ? SOUTH : px >= 18 ? EAST : px <= -18 ? WEST : 0;
            if (!side) continue;
            t.add(`${c},${r},${side}`);
            const [, dc, dr] = DIRS.find(([d]) => d === side)!;
            t.add(`wall ${c + dc},${r + dr}`);
          }
        }
    return t;
  }
  /** Whether a tile stops light: a wall, or a door without a window in it */
  private shut(c: number, r: number) {
    return this.wall(c, r) || this.things(c, r).some((a) => /^\/obj\/(machinery\/door\/airlock|structure\/mineral_door)/.test(a.type) && !a.type.includes("glass"));
  }
  private sees(ac: number, ar: number, bc: number, br: number) {
    const n = Math.max(Math.abs(bc - ac), Math.abs(br - ar));
    for (let i = 1; i < n; i++) if (this.shut(Math.round(ac + ((bc - ac) * i) / n), Math.round(ar + ((br - ar) * i) / n))) return false;
    return true;
  }
  /** Light in the middle of a room: lamps in the deck, each where it lights the most of what is still dark */
  private glow(tiles: Spot[], lamp: string, power: number, least: number) {
    const REACH = 8;
    const lum = new Map<number, number>();
    const near = (c: number, r: number, range: number) => tiles.filter(([tc, tr]) => (tc - c) ** 2 + (tr - r) ** 2 < range * range && this.sees(c, r, tc, tr));
    // As the client reckons it (lighting.ts), with every light a tile off the floor
    const at = (c: number, r: number, tc: number, tr: number, range: number, much: number) => Math.max(0, 1 - Math.sqrt((tc - c) ** 2 + (tr - r) ** 2 + 1) / range) * much;
    const shine = (c: number, r: number, range: number, much: number) => {
      for (const [tc, tr] of near(c, r, range)) lum.set(this.k(tc, tr), (lum.get(this.k(tc, tr)) ?? 0) + at(c, r, tc, tr, range, much));
    };
    for (const [c, r] of tiles) {
      if (this.turf(c, r) === HANGARLAMP) shine(c, r, REACH, 0.7);
      for (const a of this.things(c, r)) {
        if (a.type.startsWith(DECKLIGHT)) shine(c, r, REACH, power);
        else if (a.type.startsWith("/obj/machinery/light")) /\/(small|floor)/.test(a.type) ? shine(c, r, 4, 1) : shine(c, r, REACH, 1);
        else if (a.type === CLOCKLAMP) shine(c, r, 5, 0.9);
      }
    }
    const short = (c: number, r: number) => Math.max(0, least - (lum.get(this.k(c, r)) ?? 0));
    const spots = tiles.filter(([c, r]) => !this.keepOff.has(this.k(c, r)) && !this.has(c, r, "/obj/machinery/door/") && !this.has(c, r, "/obj/machinery/light") && !this.has(c, r, "/obj/structure/window") && !this.turf(c, r)!.startsWith("/turf/open/water"));
    const reach = new Map(spots.map(([c, r]) => [this.k(c, r), near(c, r, REACH)]));
    for (;;) {
      let best: Spot | null = null;
      let most = 0;
      for (const [c, r] of spots) {
        // Bare floor before floor under a table
        let n = this.busy(c, r) ? -0.6 : 0;
        for (const [tc, tr] of reach.get(this.k(c, r))!) {
          const s = short(tc, tr);
          if (s) n += Math.min(s, at(c, r, tc, tr, REACH, power));
        }
        if (n > most) [best, most] = [[c, r], n];
      }
      if (!best || most < 0.4) return;
      this.put(best[0], best[1], lamp);
      shine(best[0], best[1], REACH, power);
    }
  }
  /** Everything a room has to have on its walls and under its floor */
  equip(room: Room, F: Fittings = {}) {
    const tiles = this.tiles(room);
    if (!tiles.length) throw new Error(`the Dandelion has no ${room}`);
    const taken = this.taken();
    const spots: [number, number, number][] = [];
    for (const [c, r] of tiles)
      for (const [d, dc, dr] of DIRS) if (this.wall(c + dc, r + dr) && this.turf(c + dc, r + dr) !== HARBOUR_DOOR && !taken.has(`${c},${r},${d}`)) spots.push([c, r, d]);
    const free = () => spots.filter(([c, r, d]) => !taken.has(`${c},${r},${d}`));
    const behind = ([c, r, d]: [number, number, number]) => {
      const [, dc, dr] = DIRS.find(([s]) => s === d)!;
      return `wall ${c + dc},${r + dr}`;
    };
    const fix = ([c, r, d]: [number, number, number], type: string, fitting: keyof typeof FITS, vars?: Record<string, unknown>) => {
      this.hang(c, r, d, { type, fit: fitting, vars });
      this.hung = taken;
      taken.add(`${c},${r},${d}`);
      if (fitting !== "light") taken.add(behind([c, r, d]));
    };
    // Lights: the spot that lights the most dark floor, until little is left dark
    const reach = F.lights ?? 5;
    if (reach) {
      const dark = new Set(tiles.map(([c, r]) => this.k(c, r)));
      const seen = new Map<number, Spot[]>();
      const lit = (c: number, r: number) => {
        const k = this.k(c, r);
        let near = seen.get(k);
        if (!near) seen.set(k, (near = tiles.filter(([tc, tr]) => (tc - c) ** 2 + (tr - r) ** 2 <= reach * reach && this.sees(c, r, tc, tr))));
        return near.filter(([tc, tr]) => dark.has(this.k(tc, tr)));
      };
      for (const [c, r] of tiles) if (this.has(c, r, "/obj/machinery/light") || this.has(c, r, "/obj/structure/dandelion/clocklamp")) for (const [tc, tr] of lit(c, r)) dark.delete(this.k(tc, tr));
      while (dark.size > tiles.length * 0.03) {
        let best: [number, number, number] | null = null;
        let most: Spot[] = [];
        for (const s of free()) {
          const n = lit(s[0], s[1]);
          if (n.length > most.length) [best, most] = [s, n];
        }
        if (!best || most.length < 4) break;
        fix(best, F.dim ? "/obj/machinery/light/small" : "/obj/machinery/light", "light");
        for (const [tc, tr] of most) dark.delete(this.k(tc, tr));
      }
    }
    if (reach) this.glow(tiles, F.lamp ?? (F.dim ? `${DECKLIGHT}/low` : DECKLIGHT), F.lamp || F.dim ? 0.6 : 0.9, F.least ?? (F.dim ? 0.25 : 0.4));
    // The rest: spread out, on a north wall where there is one
    const placed: Spot[] = [];
    const next = (): [number, number, number] => {
      let best: [number, number, number] | null = null;
      let score = -Infinity;
      for (const s of free()) {
        if (taken.has(behind(s))) continue;
        const near = placed.length ? Math.min(...placed.map(([c, r]) => Math.abs(c - s[0]) + Math.abs(r - s[1]))) : 0;
        const v = Math.min(near, 9) * 2 + (s[2] === NORTH ? 5 : s[2] === SOUTH ? 0 : 3) - (this.busy(s[0], s[1]) ? 4 : 0);
        if (v > score) [best, score] = [s, v];
      }
      if (!best) throw new Error(`the Dandelion: no bare wall left in ${room}`);
      placed.push([best[0], best[1]]);
      return best;
    };
    const apc = next();
    fix(apc, F.apc ?? "/obj/machinery/power/apc", "apc", { reqAccess: [F.access ?? A.engineering] });
    this.power.push([apc[0], apc[1]]);
    fix(next(), "/obj/machinery/airalarm/all_access", "alarm");
    fix(next(), "/obj/machinery/firealarm", "fire");
    fix(next(), "/obj/structure/extinguisher_cabinet", "cabinet");
    if (F.intercom !== false) fix(next(), "/obj/item/radio/intercom", "intercom", { name: "ship's intercom" });
    // Air: on bare floor, by a wall for preference, as far from each other as they will go
    const n = Math.max(1, Math.round(tiles.length / (F.air ?? 80)));
    const bare = tiles.filter(([c, r]) => !this.busy(c, r) && !this.keepOff.has(this.k(c, r)) && !this.mains.has(this.k(c, r)) && !this.turf(c, r)!.startsWith("/turf/open/water"));
    const byWall = bare.filter(([c, r]) => DIRS.some(([, dc, dr]) => this.wall(c + dc, r + dr)) && !DIRS.some(([, dc, dr]) => this.has(c + dc, r + dr, "/obj/machinery/door/")));
    const from = byWall.length >= n * 2 ? byWall : bare;
    const down: Spot[] = [];
    for (let i = 0; i < n * 2; i++) {
      let best = from[Math.floor(from.length / 3)];
      let far = -1;
      if (down.length)
        for (const [c, r] of from) {
          const d = Math.min(...down.map(([ac, ar]) => Math.abs(ac - c) + Math.abs(ar - r)));
          if (d > far) [best, far] = [[c, r], d];
        }
      down.push(best);
      (i % 2 ? this.waste : this.supply).push(best);
    }
    return this;
  }

  // ---- the mains ----
  /** The shortest way from a tile to anything of a net: through floors for preference, walls if it must */
  private route(net: Set<number>, c0: number, r0: number, ends: Set<number>): Spot[] {
    const cost = new Map<number, number>();
    const back = new Map<number, number>();
    const start = this.k(c0, r0);
    const heap: [number, number][] = [[0, start]];
    cost.set(start, 0);
    while (heap.length) {
      const [d, at] = pop(heap);
      if (d > (cost.get(at) ?? Infinity)) continue;
      if (net.has(at) && at !== start) {
        const path: Spot[] = [];
        for (let p = at; p !== start; p = back.get(p)!) path.push([p % 1000, Math.floor(p / 1000)]);
        return path;
      }
      const [c, r] = [at % 1000, Math.floor(at / 1000)];
      const came = back.get(at);
      for (const [, dc, dr] of DIRS) {
        const [nc, nr] = [c + dc, r + dr];
        const n = this.k(nc, nr);
        if (nc < 0 || nr < 0 || this.space(nc, nr) || this.turf(nc, nr) === HARBOUR_DOOR || this.keepOff.has(n) || ends.has(n)) continue;
        const t = this.turf(nc, nr)!;
        const step = t.startsWith("/turf/closed") ? (DIRS.some(([, a, b]) => this.space(nc + a, nr + b)) ? 12 : 2.5) : t.startsWith("/turf/open/water") ? 6 : t.endsWith("/airless") ? 5 : 1;
        const cc = d + step + (came !== undefined && at - came !== n - at ? 0.6 : 0);
        if (cc >= (cost.get(n) ?? Infinity)) continue;
        cost.set(n, cc);
        back.set(n, at);
        push(heap, [cc, n]);
      }
    }
    throw new Error(`the Dandelion: nothing reaches ${c0},${r0}`);
  }
  /** Cable along the trunks, and from them to every breaker and source of power */
  cable(trunk: Spot[], sources: Spot[]) {
    const net = new Set(trunk.map(([c, r]) => this.k(c, r)));
    for (const [c, r] of [...sources, ...this.power]) {
      if (!net.has(this.k(c, r))) for (const [pc, pr] of this.route(net, c, r, new Set())) net.add(this.k(pc, pr));
      net.add(this.k(c, r));
    }
    for (const n of net) this.put(n % 1000, Math.floor(n / 1000), "/obj/structure/cable");
  }
  /** A pipe main and its branches: every vent or scrubber aboard on one layer, and what is at the other end */
  pipe(kind: "supply" | "waste", trunk: Spot[], plant: { c: number; r: number; type: string; vars?: Record<string, unknown> }[]) {
    const layer = kind === "supply" ? 1 : 3;
    const colour = kind === "supply" ? "supply" : "scrubbers";
    const ends = [
      ...plant,
      ...(kind === "supply" ? this.supply : this.waste).map(([c, r]) => ({ c, r, type: `/obj/machinery/atmospherics/components/unary/${kind === "supply" ? "vent_pump" : "vent_scrubber"}/on/layer${layer}`, vars: {} })),
    ];
    const net = new Set(trunk.map(([c, r]) => this.k(c, r)));
    const endTiles = new Set(ends.map((E) => this.k(E.c, E.r)));
    for (const n of endTiles) if (net.has(n)) throw new Error(`the Dandelion: a ${kind} end stands on its main at ${n % 1000},${Math.floor(n / 1000)}`);
    const facing = new Map<number, number>();
    for (const E of ends) {
      const path = this.route(net, E.c, E.r, endTiles);
      for (const [c, r] of path) net.add(this.k(c, r));
      const [fc, fr] = path[path.length - 1];
      const dir = DIRS.find(([, dc, dr]) => E.c + dc === fc && E.r + dr === fr)![0];
      facing.set(this.k(E.c, E.r), dir);
      this.put(E.c, E.r, o(E.type, { ...E.vars, dir }));
    }
    const P = "/obj/machinery/atmospherics/pipe/";
    const tail = `${colour}/hidden/layer${layer}`;
    for (const n of net) {
      const [c, r] = [n % 1000, Math.floor(n / 1000)];
      let dirs = 0;
      for (const [d, dc, dr] of DIRS) if (net.has(this.k(c + dc, r + dr)) || facing.get(this.k(c + dc, r + dr)) === OPPOSITE[d]) dirs |= d;
      const count = DIRS.filter(([d]) => dirs & d).length;
      if (count === 4) this.put(c, r, `${P}manifold4w/${tail}`);
      else if (count === 3) this.put(c, r, o(`${P}manifold/${tail}`, { dir: ALL & ~dirs }));
      else this.put(c, r, o(`${P}simple/${tail}`, { dir: !(dirs & (EAST | WEST)) ? SOUTH : !(dirs & (NORTH | SOUTH)) ? EAST : dirs }));
    }
  }
  /** Where the vents and scrubbers went, so that a trunk can be kept off them */
  toMap(name: string): MapJson {
    return this.g.toMap(name);
  }
  /** Whether this wall is the painted sky */
  sky(c: number, r: number) {
    return this.turf(c, r) === SKY;
  }
}

/** Tiles from one to the next by square steps, so that cable and pipe join up */
export function along(...points: Spot[]): Spot[] {
  const out: Spot[] = [points[0]];
  for (const [c1, r1] of points.slice(1)) {
    let [c, r] = out[out.length - 1];
    while (c !== c1 || r !== r1) {
      if (Math.abs(c1 - c) > Math.abs(r1 - r)) c += Math.sign(c1 - c);
      else r += Math.sign(r1 - r);
      out.push([c, r]);
    }
  }
  return out;
}

function push(h: [number, number][], v: [number, number]) {
  h.push(v);
  let i = h.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (h[p][0] <= h[i][0]) break;
    [h[p], h[i]] = [h[i], h[p]];
    i = p;
  }
}
function pop(h: [number, number][]): [number, number] {
  const top = h[0];
  const last = h.pop()!;
  if (h.length) {
    h[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      let s = i;
      if (l < h.length && h[l][0] < h[s][0]) s = l;
      if (l + 1 < h.length && h[l + 1][0] < h[s][0]) s = l + 1;
      if (s === i) break;
      [h[s], h[i]] = [h[i], h[s]];
      i = s;
    }
  }
  return top;
}
