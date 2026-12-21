// Drawing a ship or a building in layers (a departure, docs/2026-12-20-space.md). The plan is rows of characters, one
// a tile, that say what each tile is made of; further layers of the same size put the furniture on it, the things that
// hang on its walls, the paint on its floors, and the pipes and cables under them. What follows from the plan is
// worked out here instead of being typed: which wall a light or an alarm hangs on, the coloured border a room has
// along its walls, the hazard stripes round a marked patch, and the bends and tees of a run of pipe.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import type { MapAtom, MapJson } from "../../engine/world";
import { PlanetGrid, type Legend } from "./planet_builder";

export type Obj = string | MapAtom;
export const o = (type: string, vars: Record<string, unknown>): MapAtom => ({ type, vars });
export const paper = (name: string, info: string): MapAtom => o("/obj/item/paper", { name, info });
export const named = (type: string, name: string, desc?: string): MapAtom => o(type, desc ? { name, desc } : { name });
/** Something lying a few pixels off the middle of its tile, as a mapper nudges what shares a table */
export const at = (type: string, pixelX: number, pixelY: number, vars: Record<string, unknown> = {}): MapAtom => o(type, { ...vars, pixelX, pixelY });
export const many = (type: string, n: number): string[] => new Array<string>(n).fill(type);

/** What a character of a layer makes: a whole legend entry, or only what stands on the tile */
export type Mark = Legend | Obj | Obj[];
const isAtom = (m: Mark): m is MapAtom => typeof m === "object" && !Array.isArray(m) && typeof (m as MapAtom).type === "string";
const legendOf = (m: Mark): Legend => (typeof m === "string" ? { objs: [m] } : Array.isArray(m) ? { objs: m } : isAtom(m) ? { objs: [m] } : m);

const DIRS: [number, number, number][] = [[NORTH, 0, 1], [SOUTH, 0, -1], [EAST, 1, 0], [WEST, -1, 0]];
const ALL = NORTH | SOUTH | EAST | WEST;
const OPPOSITE: Record<number, number> = { [NORTH]: SOUTH, [SOUTH]: NORTH, [EAST]: WEST, [WEST]: EAST };

// ---- things that hang on walls ----
/** How a kind of fitting sits on each wall: pixels across and up, and the way it faces (0 to leave its own) */
type Fit = Record<number, [number, number, number]>;
const fit = (n: [number, number, number], s: [number, number, number], e: [number, number, number], w: [number, number, number]): Fit => ({ [NORTH]: n, [SOUTH]: s, [EAST]: e, [WEST]: w });
const off = (d: number): Fit => fit([0, d, 0], [0, -d, 0], [d, 0, 0], [-d, 0, 0]);
/** The original's maps hang each of these the same way every time: these are those ways */
export const FITS = {
  /** Light fixtures face the wall they are on */
  light: fit([0, 0, NORTH], [0, 0, SOUTH], [0, 0, EAST], [0, 0, WEST]),
  /** Air alarms face away from theirs */
  alarm: fit([0, 23, 0], [0, -22, NORTH], [24, 0, WEST], [-22, 0, EAST]),
  fire: fit([0, 24, 0], [0, -24, NORTH], [24, 0, WEST], [-24, 0, EAST]),
  apc: fit([0, 23, NORTH], [0, -23, 0], [24, 0, EAST], [-25, 0, WEST]),
  /** Signs, posters, status displays, newscasters: a whole tile over, on the wall itself */
  sign: off(32),
  cabinet: fit([0, 30, 0], [0, -30, 0], [27, 0, 0], [-27, 0, 0]),
  intercom: fit([0, 25, 0], [0, -29, 0], [29, 0, 0], [-29, 0, 0]),
  button: off(24),
  /** Requests consoles, telescreens, wall lockers */
  console: off(30),
  /** Mirrors, wall medical vendors */
  mirror: off(28),
  /** Sinks stand out from the wall and face into the room */
  sink: fit([0, 20, 0], [0, -20, NORTH], [11, 0, EAST], [-12, 2, WEST]),
} satisfies Record<string, Fit>;

export interface Mount {
  type: string;
  fit: keyof typeof FITS;
  vars?: Record<string, unknown>;
  /** The wall it hangs on, where the nearest isn't the one wanted */
  side?: number;
}
export const mount = (type: string, fit: keyof typeof FITS, vars?: Record<string, unknown>, side?: number): Mount => ({ type, fit, vars, side });
export const light = (side?: number) => mount("/obj/machinery/light", "light", undefined, side);
export const bulb = (side?: number) => mount("/obj/machinery/light/small", "light", undefined, side);

// ---- paint ----
const TILE = (colour: string) => `/obj/effect/turf_decal/tile/${colour}`;
/** A tile decal colours one corner of its tile: these are the two corners along each side */
const CORNERS: Record<number, [number, number]> = { [NORTH]: [NORTH, EAST], [EAST]: [EAST, SOUTH], [SOUTH]: [SOUTH, WEST], [WEST]: [WEST, NORTH] };

/** A layered drawing with its bottom left corner at (x0, y0) of a grid */
export class Draft {
  readonly w: number;
  readonly h: number;

  constructor(readonly g: PlanetGrid, readonly x0: number, readonly y0: number, readonly plan: string[], readonly name = "a draft") {
    this.w = [...plan[0]].length;
    this.h = plan.length;
    this.check(plan, "the plan");
  }

  /** A ship drawn on a grid of its own, for a shuttle template */
  static ship(name: string, plan: string[]): Draft {
    const w = [...plan[0]].length;
    return new Draft(new PlanetGrid(w, plan.length, "/turf/template_noop", "/area/template_noop"), 1, 1, plan, name);
  }
  toMap(): MapJson {
    return this.g.toMap(this.name);
  }

  private check(rows: string[], what: string) {
    if (rows.length !== this.h) throw new Error(`${this.name}: ${what} has ${rows.length} rows, not ${this.h}`);
    rows.forEach((r, i) => {
      if ([...r].length !== this.w) throw new Error(`${this.name}: row ${i} of ${what} is ${[...r].length} wide, not ${this.w}: ${r}`);
    });
  }

  /** Where a column and row of the drawing are on the grid: both count from the top left, from 0 */
  xy(c: number, r: number): [number, number] {
    return [this.x0 + c, this.y0 + this.h - 1 - r];
  }
  /** Every tile of a layer whose character isn't a space or a dot */
  each(rows: string[], fn: (ch: string, x: number, y: number, c: number, r: number) => void) {
    rows.forEach((row, r) => {
      [...row].forEach((ch, c) => {
        if (ch !== " " && ch !== ".") fn(ch, ...this.xy(c, r), c, r);
      });
    });
  }
  /** The plan's character under a grid tile */
  planAt(x: number, y: number): string {
    const c = x - this.x0;
    const r = this.h - 1 - (y - this.y0);
    return r >= 0 && r < this.h && c >= 0 && c < this.w ? [...this.plan[r]][c] : " ";
  }

  /** A layer: the plan itself when no rows are given. A character the legend doesn't know is an error, except a space
   *  or a dot, which leave the tile alone */
  lay(legend: Record<string, Mark>, rows: string[] = this.plan, what = "a layer"): this {
    this.check(rows, what);
    const L: Record<string, Legend> = {};
    for (const [k, m] of Object.entries(legend)) L[k] = legendOf(m);
    this.each(rows, (ch) => {
      if (!L[ch]) throw new Error(`${this.name}: ${what} uses '${ch}', which its legend doesn't have`);
    });
    this.g.stamp(this.x0, this.y0, rows.map((r) => [...r].map((ch) => (ch === " " ? "." : ch))).map((r) => r.join("")), L);
    return this;
  }
  /** Things put on one tile of the drawing */
  put(c: number, r: number, ...objs: Obj[]): this {
    const [x, y] = this.xy(c, r);
    for (const ob of objs) typeof ob === "string" ? this.g.add(x, y, ob) : this.g.add(x, y, ob.type, ob.vars);
    return this;
  }

  /** Whether something can hang here: a wall, or a tile that is all window */
  isWall(x: number, y: number): boolean {
    const t = this.g.getTurf(x, y);
    if (!t) return false;
    if (t.startsWith("/turf/closed")) return true;
    return this.g.objsAt(x, y).some((a) => a.type.startsWith("/obj/effect/spawner/structure/window") || a.type.startsWith("/obj/structure/window/shuttle") || a.type.startsWith("/obj/structure/window/plastitanium") || a.type.startsWith("/obj/structure/window/fulltile") || a.type.startsWith("/obj/structure/window/reinforced/fulltile"));
  }
  /** The wall beside a tile: north first, then west, east and south */
  wallBeside(x: number, y: number): number {
    for (const [d, dx, dy] of [DIRS[0], DIRS[3], DIRS[2], DIRS[1]]) if (this.isWall(x + dx, y + dy)) return d;
    return 0;
  }

  /** A layer of what hangs on the walls. Each character is on the floor tile in front of its wall */
  hang(legend: Record<string, Mount | Mount[]>, rows: string[], what = "the fittings"): this {
    this.check(rows, what);
    this.each(rows, (ch, x, y) => {
      const M = legend[ch];
      if (!M) throw new Error(`${this.name}: ${what} uses '${ch}', which its legend doesn't have`);
      for (const m of Array.isArray(M) ? M : [M]) {
        const side = m.side ?? this.wallBeside(x, y);
        if (!side) throw new Error(`${this.name}: '${ch}' of ${what} at column ${x - this.x0}, row ${this.h - 1 - (y - this.y0)} has no wall beside it`);
        const [px, py, dir] = FITS[m.fit][side];
        const vars: Record<string, unknown> = { ...m.vars };
        if (px) vars.pixelX = px;
        if (py) vars.pixelY = py;
        if (dir) vars.dir = dir;
        this.g.add(x, y, m.type, Object.keys(vars).length ? vars : undefined);
      }
    });
    return this;
  }

  /** The plan's tiles of these characters */
  private tilesOf(chars: string, rows = this.plan): Set<string> {
    const set = new Set<string>();
    this.each(rows, (ch, x, y) => {
      if (chars.includes(ch)) set.add(`${x},${y}`);
    });
    return set;
  }

  /** A coloured border along the walls of the rooms these plan characters floor: neutral, blue, red, yellow, green,
   *  purple, brown or bar. `against` says what counts as an edge: "wall" (the default), or "other" for wherever the
   *  floor of another character begins */
  trim(chars: string, colour: string, against: "wall" | "other" = "wall", rows = this.plan): this {
    const mine = this.tilesOf(chars, rows);
    for (const k of mine) {
      const [x, y] = k.split(",").map(Number);
      const corners = new Set<number>();
      for (const [d, dx, dy] of DIRS) {
        const edge = against === "wall" ? this.isWall(x + dx, y + dy) : !mine.has(`${x + dx},${y + dy}`);
        if (edge) for (const c of CORNERS[d]) corners.add(c);
      }
      for (const c of corners) this.g.add(x, y, TILE(colour), c === SOUTH ? undefined : { dir: c });
    }
    return this;
  }
  /** Tiles painted all over, or in "checker": two opposite corners of each */
  paint(chars: string, colour: string, how: "full" | "checker" | "half" = "full", rows = this.plan): this {
    for (const k of this.tilesOf(chars, rows)) {
      const [x, y] = k.split(",").map(Number);
      const corners = how === "full" ? [NORTH, EAST, SOUTH, WEST] : how === "checker" ? [NORTH, SOUTH] : (x + y) % 2 ? [NORTH, EAST] : [SOUTH, WEST];
      for (const c of corners) this.g.add(x, y, TILE(colour), c === SOUTH ? undefined : { dir: c });
    }
    return this;
  }
  /** Hazard stripes round the outside of every patch of these characters in a layer: `kind` is "", "white" or "red" */
  stripes(chars: string, rows: string[], kind = ""): this {
    this.check(rows, "the stripes");
    const mine = this.tilesOf(chars, rows);
    const line = `/obj/effect/turf_decal/stripes${kind ? `/${kind}` : ""}/line`;
    for (const k of mine) {
      const [x, y] = k.split(",").map(Number);
      for (const [d, dx, dy] of DIRS) if (!mine.has(`${x + dx},${y + dy}`)) this.g.add(x, y, line, d === SOUTH ? undefined : { dir: d });
    }
    return this;
  }
  /** One decal on every tile of these characters in a layer */
  decal(chars: string, rows: string[], type: string, vars?: Record<string, unknown>): this {
    this.check(rows, "the decals");
    for (const k of this.tilesOf(chars, rows)) {
      const [x, y] = k.split(",").map(Number);
      this.g.add(x, y, type, vars);
    }
    return this;
  }

  /** A layer of piping. Characters in `run` are pipe, joined to whatever pipe is beside them: straight, bent, a tee
   *  or a cross as it needs. Every other character is an end from `ends`: a vent, a scrubber, a tank or a connector,
   *  turned to face the pipe beside it. `colour` is the pipe's kind: supply, scrubbers, general, cyan, orange... */
  pipes(rows: string[], ends: Record<string, Obj>, opts: { run?: string; colour?: string; visible?: boolean } = {}): this {
    this.check(rows, "the pipes");
    const run = opts.run ?? "-";
    const tail = `${opts.colour ?? "supply"}/${opts.visible ? "visible" : "hidden"}`;
    const runs = this.tilesOf(run, rows);
    // The ends first: each faces the first pipe found beside it
    const facing = new Map<string, number>();
    this.each(rows, (ch, x, y) => {
      if (run.includes(ch)) return;
      const E = ends[ch];
      if (!E) throw new Error(`${this.name}: the pipes use '${ch}', which their legend doesn't have`);
      let dir = 0;
      for (const [d, dx, dy] of DIRS) {
        if (runs.has(`${x + dx},${y + dy}`)) {
          dir = d;
          break;
        }
      }
      if (!dir) throw new Error(`${this.name}: '${ch}' of the pipes has no pipe beside it`);
      facing.set(`${x},${y}`, dir);
      const ob = typeof E === "string" ? { type: E, vars: {} } : { type: E.type, vars: { ...E.vars } };
      this.g.add(x, y, ob.type, { ...ob.vars, dir });
    });
    for (const k of runs) {
      const [x, y] = k.split(",").map(Number);
      let dirs = 0;
      for (const [d, dx, dy] of DIRS) {
        const n = `${x + dx},${y + dy}`;
        if (runs.has(n) || facing.get(n) === OPPOSITE[d]) dirs |= d;
      }
      const n = DIRS.filter(([d]) => dirs & d).length;
      const P = "/obj/machinery/atmospherics/pipe/";
      if (n === 4) this.g.add(x, y, `${P}manifold4w/${tail}`);
      else if (n === 3) this.g.add(x, y, `${P}manifold/${tail}`, { dir: ALL & ~dirs });
      else {
        const dir = !(dirs & (EAST | WEST)) ? SOUTH : !(dirs & (NORTH | SOUTH)) ? EAST : dirs;
        this.g.add(x, y, `${P}simple/${tail}`, dir === SOUTH ? undefined : { dir });
      }
    }
    return this;
  }
  /** Cable under every tile of these characters in a layer: cables join whatever cable is beside them */
  cables(rows: string[], chars = "-"): this {
    return this.decal(chars, rows, "/obj/structure/cable");
  }

  /** How many of a type the drawing holds, for a check at the end */
  count(type: string): number {
    let n = 0;
    for (let y = this.y0; y < this.y0 + this.h; y++) for (let x = this.x0; x < this.x0 + this.w; x++) n += this.g.objsAt(x, y).filter((a) => a.type === type || a.type.startsWith(`${type}/`)).length;
    return n;
  }
}
