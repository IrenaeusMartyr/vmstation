// How Candlewick is put together (a departure, docs/2026-12-21-frontier.md): the drawing tools for a level of forty
// rooms. A room is boxed in and floored, furnished from rows of characters (overmap/drafting.ts), and then fitted out
// by rule: lights until no corner is dark, an APC, an air alarm, a fire alarm, an extinguisher and an intercom on
// whatever wall is still bare, and a vent and a scrubber for every so many tiles. Last, everything that draws power or
// air is joined to the mains by the shortest way through the floors: cable, supply on the lower pipe layer and waste
// on the upper one, so that the three never meet.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import type { PlanetGrid } from "../overmap/planet_builder";
import { Draft, FITS, type Mark, type Mount, type Obj } from "../overmap/drafting";
import { AREAS, HARBOUR_DOOR, WALL, type AreaId } from "./candlewick_parts";

export const DIRS: [number, number, number][] = [[NORTH, 0, 1], [WEST, -1, 0], [EAST, 1, 0], [SOUTH, 0, -1]];
const OPPOSITE: Record<number, number> = { [NORTH]: SOUTH, [SOUTH]: NORTH, [EAST]: WEST, [WEST]: EAST };
const ALL = NORTH | SOUTH | EAST | WEST;
const TILE = "/obj/effect/turf_decal/tile/";
const CORNERS: Record<number, [number, number]> = { [NORTH]: [NORTH, EAST], [EAST]: [EAST, SOUTH], [SOUTH]: [SOUTH, WEST], [WEST]: [WEST, NORTH] };

/** What of a tile's furniture stops a vent or a person: tables, machines, lockers, beds. Loose things don't */
const LOOSE = /^\/obj\/(effect|item|structure\/(sign|cable)|machinery\/(light|airalarm|firealarm|power\/apc))/;

export interface Fittings {
  /** Tiles to a vent and a scrubber: 90 unless said */
  air?: number;
  /** How far a light carries: 5 unless said, 0 for none */
  lights?: number;
  /** Small lights, for somewhere meant to be dim */
  dim?: boolean;
  apc?: string;
  intercom?: boolean;
}

export class Port {
  /** Tiles the mains keep off: the pads, that ships come down on */
  readonly keepOff = new Set<number>();
  private readonly supply: [number, number][] = [];
  private readonly waste: [number, number][] = [];
  private readonly power: [number, number][] = [];
  /** What hangs where, once the rooms are furnished */
  private hung: Set<string> | null = null;
  constructor(readonly g: PlanetGrid) {}

  private k(x: number, y: number) {
    return y * 1000 + x;
  }
  wall(x: number, y: number) {
    return !!this.g.getTurf(x, y)?.startsWith("/turf/closed");
  }
  private has(x: number, y: number, prefix: string) {
    return this.g.objsAt(x, y).some((a) => a.type.startsWith(prefix));
  }

  // ---- building ----
  fill(x0: number, y0: number, x1: number, y1: number, turf: string | null, area?: AreaId) {
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        if (turf) this.g.setTurf(x, y, turf);
        if (area) this.g.setArea(x, y, AREAS[area]);
      }
  }
  /** A room: its floor from corner to corner, and a wall round the outside of that */
  room(area: AreaId, x0: number, y0: number, x1: number, y1: number, floor: string, wall = WALL) {
    for (let y = y0 - 1; y <= y1 + 1; y++)
      for (let x = x0 - 1; x <= x1 + 1; x++) {
        const inside = x >= x0 && x <= x1 && y >= y0 && y <= y1;
        if (!inside && this.g.getArea(x, y) !== AREAS.rock) continue;
        this.g.setTurf(x, y, inside ? floor : wall);
        this.g.setArea(x, y, AREAS[area]);
      }
  }
  /** A way through a wall: a door with its firelock, or an open arch */
  gap(x: number, y: number, floor: string, area: AreaId, ...objs: Obj[]) {
    this.g.setTurf(x, y, floor);
    this.g.setArea(x, y, AREAS[area]);
    this.add(x, y, ...objs, "/obj/machinery/door/firedoor");
  }
  add(x: number, y: number, ...objs: Obj[]) {
    for (const ob of objs) typeof ob === "string" ? this.g.add(x, y, ob) : this.g.add(x, y, ob.type, ob.vars);
    return this;
  }
  /** A shop window let into a wall */
  window(floor: string, area: AreaId, ...at: [number, number][]) {
    for (const [x, y] of at) {
      this.g.setTurf(x, y, floor);
      this.g.setArea(x, y, AREAS[area]);
      this.add(x, y, "/obj/effect/spawner/structure/window/reinforced");
    }
  }
  /** Furniture, from rows of characters whose top left is at (x, top) */
  furnish(x: number, top: number, legend: Record<string, Mark>, rows: string[], name = "a room"): Draft {
    return new Draft(this.g, x, top - rows.length + 1, rows, name).lay(legend);
  }
  /** Something on the wall to one side of a tile, set where the original's maps set it */
  hang(x: number, y: number, side: number, ...mounts: Mount[]) {
    const [, dx, dy] = DIRS.find(([d]) => d === side)!;
    if (!this.wall(x + dx, y + dy)) throw new Error(`Candlewick: nothing to hang ${mounts[0].type} on at ${x},${y}`);
    for (const m of mounts) {
      const [px, py, dir] = FITS[m.fit][side];
      const vars: Record<string, unknown> = { ...m.vars };
      if (px) vars.pixelX = px;
      if (py) vars.pixelY = py;
      if (dir) vars.dir = dir;
      this.g.add(x, y, m.type, vars);
    }
    return this;
  }
  /** Every floor tile of an area that isn't a doorway */
  tiles(area: AreaId): [number, number][] {
    const out: [number, number][] = [];
    for (let y = 1; y <= this.g.h; y++)
      for (let x = 1; x <= this.g.w; x++) if (this.g.getArea(x, y) === AREAS[area] && !this.wall(x, y) && !this.has(x, y, "/obj/machinery/door/")) out.push([x, y]);
    return out;
  }
  /** A border of paint along the walls of an area, on this kind of floor */
  trim(area: AreaId, colour: string, floor?: string) {
    for (const [x, y] of this.tiles(area)) {
      if (floor && this.g.getTurf(x, y) !== floor) continue;
      const corners = new Set<number>();
      for (const [d, dx, dy] of DIRS) if (this.wall(x + dx, y + dy)) for (const c of CORNERS[d]) corners.add(c);
      for (const c of corners) this.g.add(x, y, TILE + colour, { dir: c });
    }
    return this;
  }
  /** Paint on the corners of a tile: all four, or two opposite */
  paint(x: number, y: number, colour: string, how: "full" | "checker" = "full") {
    for (const c of how === "full" ? [NORTH, EAST, SOUTH, WEST] : [NORTH, SOUTH]) this.g.add(x, y, TILE + colour, { dir: c });
  }
  /** Stripes round the outside of a rectangle, on its outermost tiles */
  stripes(x0: number, y0: number, x1: number, y1: number, kind = "") {
    const line = `/obj/effect/turf_decal/stripes${kind ? `/${kind}` : ""}/line`;
    for (let x = x0; x <= x1; x++) this.add(x, y1, { type: line, vars: { dir: NORTH } }).add(x, y0, { type: line, vars: { dir: SOUTH } });
    for (let y = y0; y <= y1; y++) this.add(x0, y, { type: line, vars: { dir: WEST } }).add(x1, y, { type: line, vars: { dir: EAST } });
  }

  // ---- fitting out ----
  /** The walls that already have something on them, as tile and side */
  private taken(): Set<string> {
    if (this.hung) return this.hung;
    const t = (this.hung = new Set<string>());
    for (let y = 1; y <= this.g.h; y++)
      for (let x = 1; x <= this.g.w; x++)
        for (const a of this.g.objsAt(x, y)) {
          const px = Number(a.vars?.pixelX ?? 0);
          const py = Number(a.vars?.pixelY ?? 0);
          if (a.type.startsWith("/obj/machinery/light") && !a.type.endsWith("/floor")) t.add(`${x},${y},${a.vars?.dir ?? SOUTH}`);
          else if (!a.type.startsWith("/obj/item") || a.type.startsWith("/obj/item/radio/intercom")) {
            const side = py >= 18 ? NORTH : py <= -18 ? SOUTH : px >= 18 ? EAST : px <= -18 ? WEST : 0;
            if (!side) continue;
            t.add(`${x},${y},${side}`);
            const [, dx, dy] = DIRS.find(([d]) => d === side)!;
            t.add(`wall ${x + dx},${y + dy}`);
          }
        }
    return t;
  }
  private sees(ax: number, ay: number, bx: number, by: number) {
    const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
    for (let i = 1; i < n; i++) if (this.wall(Math.round(ax + ((bx - ax) * i) / n), Math.round(ay + ((by - ay) * i) / n))) return false;
    return true;
  }
  equip(area: AreaId, F: Fittings = {}) {
    const tiles = this.tiles(area);
    if (!tiles.length) throw new Error(`Candlewick has no ${area}`);
    const taken = this.taken();
    const spots: [number, number, number][] = [];
    for (const [x, y] of tiles)
      for (const [d, dx, dy] of DIRS) {
        const w = this.g.getTurf(x + dx, y + dy);
        if (w?.startsWith("/turf/closed") && w !== HARBOUR_DOOR && (area === "mine" || !w.startsWith("/turf/closed/mineral")) && !taken.has(`${x},${y},${d}`)) spots.push([x, y, d]);
      }
    const free = () => spots.filter(([x, y, d]) => !taken.has(`${x},${y},${d}`));
    // What isn't a light covers the wall it hangs on, and there may be something on that from the other side
    const behind = ([x, y, d]: [number, number, number]) => {
      const [, dx, dy] = DIRS.find(([s]) => s === d)!;
      return `wall ${x + dx},${y + dy}`;
    };
    const fix = ([x, y, d]: [number, number, number], type: string, fitting: keyof typeof FITS, vars?: Record<string, unknown>) => {
      taken.add(`${x},${y},${d}`);
      if (fitting !== "light") taken.add(behind([x, y, d]));
      this.hang(x, y, d, { type, fit: fitting, vars });
    };
    // Lights: the spot that lights the most dark floor, until little is left dark
    const reach = F.lights ?? 5;
    const dark = new Set(tiles.map(([x, y]) => this.k(x, y)));
    const seen = new Map<number, [number, number][]>();
    const lit = (x: number, y: number) => {
      const k = this.k(x, y);
      let near = seen.get(k);
      if (!near) seen.set(k, (near = tiles.filter(([tx, ty]) => (tx - x) ** 2 + (ty - y) ** 2 <= reach * reach && this.sees(x, y, tx, ty))));
      return near.filter(([tx, ty]) => dark.has(this.k(tx, ty)));
    };
    for (const [x, y] of tiles) if (this.has(x, y, "/obj/machinery/light")) for (const [tx, ty] of lit(x, y)) dark.delete(this.k(tx, ty));
    while (reach && dark.size > tiles.length * 0.03) {
      let best: [number, number, number] | null = null;
      let most: [number, number][] = [];
      for (const s of free()) {
        const n = lit(s[0], s[1]);
        if (n.length > most.length) [best, most] = [s, n];
      }
      if (!best || most.length < 4) break;
      fix(best, F.dim ? "/obj/machinery/light/small" : "/obj/machinery/light", "light");
      for (const [tx, ty] of most) dark.delete(this.k(tx, ty));
    }
    // The rest of what a room has to have: spread out, on a north wall where there is one
    const placed: [number, number][] = [];
    const next = (): [number, number, number] => {
      let best: [number, number, number] | null = null;
      let score = -Infinity;
      for (const s of free()) {
        if (taken.has(behind(s))) continue;
        const near = placed.length ? Math.min(...placed.map(([x, y]) => Math.abs(x - s[0]) + Math.abs(y - s[1]))) : 0;
        const v = Math.min(near, 9) * 2 + (s[2] === NORTH ? 5 : s[2] === SOUTH ? 0 : 3) - (this.busy(s[0], s[1]) ? 4 : 0);
        if (v > score) [best, score] = [s, v];
      }
      if (!best) throw new Error(`Candlewick: no bare wall left in ${area}`);
      placed.push([best[0], best[1]]);
      return best;
    };
    const apc = next();
    fix(apc, F.apc ?? "/obj/machinery/power/apc/highcap/ten_k", "apc", { reqAccess: [290] });
    this.power.push([apc[0], apc[1]]);
    fix(next(), "/obj/machinery/airalarm/all_access", "alarm");
    fix(next(), "/obj/machinery/firealarm", "fire");
    fix(next(), "/obj/structure/extinguisher_cabinet", "cabinet");
    if (F.intercom !== false) fix(next(), "/obj/item/radio/intercom", "intercom", { name: "port intercom" });
    // Air: on bare floor, by a wall for preference, as far from each other as they will go
    const n = Math.max(1, Math.round(tiles.length / (F.air ?? 90)));
    const bare = tiles.filter(([x, y]) => !this.busy(x, y) && !this.keepOff.has(this.k(x, y)));
    const byWall = bare.filter(([x, y]) => DIRS.some(([, dx, dy]) => this.wall(x + dx, y + dy)) && !DIRS.some(([, dx, dy]) => this.has(x + dx, y + dy, "/obj/machinery/door/")));
    const from = byWall.length >= n * 2 ? byWall : bare;
    const down: [number, number][] = [];
    for (let i = 0; i < n * 2; i++) {
      let best = from[Math.floor(from.length / 3)];
      let far = -1;
      if (down.length)
        for (const [x, y] of from) {
          const d = Math.min(...down.map(([ax, ay]) => Math.abs(ax - x) + Math.abs(ay - y)));
          if (d > far) [best, far] = [[x, y], d];
        }
      down.push(best);
      (i % 2 ? this.waste : this.supply).push(best);
    }
    return this;
  }
  private busy(x: number, y: number) {
    return this.g.objsAt(x, y).some((a) => !LOOSE.test(a.type));
  }

  // ---- the mains ----
  /** The shortest way from a tile to anything of a net: through floors for preference, walls if it must, rock last */
  private route(net: Set<number>, x0: number, y0: number, ends: Set<number>): [number, number][] {
    const cost = new Map<number, number>();
    const back = new Map<number, number>();
    const start = this.k(x0, y0);
    const heap: [number, number][] = [[0, start]];
    cost.set(start, 0);
    while (heap.length) {
      const [c, at] = pop(heap);
      if (c > (cost.get(at) ?? Infinity)) continue;
      if (net.has(at) && at !== start) {
        const path: [number, number][] = [];
        for (let p = at; p !== start; p = back.get(p)!) path.push([p % 1000, Math.floor(p / 1000)]);
        return path;
      }
      const [x, y] = [at % 1000, Math.floor(at / 1000)];
      const came = back.get(at);
      for (const [, dx, dy] of DIRS) {
        const [nx, ny] = [x + dx, y + dy];
        const t = this.g.getTurf(nx, ny);
        const n = this.k(nx, ny);
        if (!t || t.startsWith("/turf/open/space") || t === HARBOUR_DOOR || this.keepOff.has(n) || ends.has(n)) continue;
        const turn = came !== undefined && at - came !== n - at ? 0.6 : 0;
        const nc = c + turn + (t.startsWith("/turf/closed/mineral") ? 9 : t.startsWith("/turf/closed") ? 2.5 : 1);
        if (nc >= (cost.get(n) ?? Infinity)) continue;
        cost.set(n, nc);
        back.set(n, at);
        push(heap, [nc, n]);
      }
    }
    throw new Error(`Candlewick: nothing reaches ${x0},${y0}`);
  }
  /** Cable from a trunk to every APC and source. The feed is what is laid by hand in the plant: it is joined to the
   *  trunk from the tile outside its door */
  cable(trunk: [number, number][], feed: [number, number][], door: [number, number], sources: [number, number][]) {
    const net = new Set(trunk.map(([x, y]) => this.k(x, y)));
    for (const [x, y] of this.route(net, door[0], door[1], new Set())) net.add(this.k(x, y));
    for (const [x, y] of [...feed, door]) net.add(this.k(x, y));
    for (const [x, y] of [...sources, ...this.power]) {
      if (!net.has(this.k(x, y))) for (const [px, py] of this.route(net, x, y, new Set())) net.add(this.k(px, py));
      net.add(this.k(x, y));
    }
    for (const n of net) this.g.add(n % 1000, Math.floor(n / 1000), "/obj/structure/cable");
  }
  /** A pipe main and its branches: every vent or scrubber of the port on one layer, and what is at the other end */
  pipe(kind: "supply" | "waste", trunk: [number, number][], plant: { x: number; y: number; type: string; vars?: Record<string, unknown> }[]) {
    const layer = kind === "supply" ? 1 : 3;
    const colour = kind === "supply" ? "supply" : "scrubbers";
    const ends = [
      ...plant,
      ...(kind === "supply" ? this.supply : this.waste).map(([x, y]) => ({ x, y, type: `/obj/machinery/atmospherics/components/unary/${kind === "supply" ? "vent_pump" : "vent_scrubber"}/on/layer${layer}`, vars: {} })),
    ];
    const net = new Set(trunk.map(([x, y]) => this.k(x, y)));
    const endTiles = new Set(ends.map((E) => this.k(E.x, E.y)));
    for (const n of endTiles) net.delete(n);
    const facing = new Map<number, number>();
    for (const E of ends) {
      const path = this.route(net, E.x, E.y, endTiles);
      for (const [x, y] of path) net.add(this.k(x, y));
      const [fx, fy] = path[path.length - 1];
      const dir = DIRS.find(([, dx, dy]) => E.x + dx === fx && E.y + dy === fy)![0];
      facing.set(this.k(E.x, E.y), dir);
      this.g.add(E.x, E.y, E.type, { ...E.vars, dir });
    }
    const P = "/obj/machinery/atmospherics/pipe/";
    const tail = `${colour}/hidden/layer${layer}`;
    for (const n of net) {
      const [x, y] = [n % 1000, Math.floor(n / 1000)];
      let dirs = 0;
      for (const [d, dx, dy] of DIRS) if (net.has(this.k(x + dx, y + dy)) || facing.get(this.k(x + dx, y + dy)) === OPPOSITE[d]) dirs |= d;
      const count = DIRS.filter(([d]) => dirs & d).length;
      if (count === 4) this.g.add(x, y, `${P}manifold4w/${tail}`);
      else if (count === 3) this.g.add(x, y, `${P}manifold/${tail}`, { dir: ALL & ~dirs });
      else this.g.add(x, y, `${P}simple/${tail}`, { dir: !(dirs & (EAST | WEST)) ? SOUTH : !(dirs & (NORTH | SOUTH)) ? EAST : dirs });
    }
  }

  /** Chairs that weren't told which way to face turn to the table or the screen beside them */
  seat() {
    for (const [n, list] of this.g.objs) {
      const x = (n % this.g.w) + 1;
      const y = Math.floor(n / this.g.w) + 1;
      for (const a of list) {
        if (!a.type.startsWith("/obj/structure/chair") || a.vars?.dir) continue;
        const to = DIRS.find(([, dx, dy]) => ["/obj/structure/table", "/obj/machinery/computer", "/obj/structure/reach_table", "/obj/structure/piano"].some((p) => this.has(x + dx, y + dy, p)));
        if (to) a.vars = { ...a.vars, dir: to[0] };
      }
    }
  }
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
