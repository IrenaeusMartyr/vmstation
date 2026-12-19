/**
 * What an atom looks like because of what's beside it: walls and tables that smooth into each other, cables that link
 * up, pipes that meet. The rules are the game's (server/src/game/smoothing.ts, power/power.ts, atmos/pipes.ts), worked
 * out here on the map's tiles so they follow every edit at once.
 */
import type { Overlay } from "@vmstation/shared";
import { CARDINALS, EAST, NORTH, NORTHEAST, NORTHWEST, SOUTH, SOUTHEAST, SOUTHWEST, WEST, dirOffset, turnAround, turnDir } from "@vmstation/shared";
import type { Look, PipeEnds } from "./looks";
import type { Atom, Cell, MapDoc } from "./map";
import { numberOf, varOf } from "./edit";
import { pathOf, type TypeTree } from "./types";

const SMOOTH_TRUE = 1;
const SMOOTH_MORE = 2;
const SMOOTH_DIAGONAL = 4;
const SMOOTH_BORDER = 8;
const N = 1 << 1, S = 1 << 2, E = 1 << 4, W = 1 << 8, NE = 1 << 5, NW = 1 << 9, SE = 1 << 6, SW = 1 << 10;

const SPACE = "icons/turf/space";
const PLANE_SPACE = -95;
const PIPE_SHIFT = 5;

/** A tile's star field, which goes by where it is on its level */
export function spaceState(doc: MapDoc, x: number, y: number, z: number): string {
  const gx = x + 1;
  const gy = doc.height - y;
  return String(Math.abs((gx + gy) ^ (~(gx * gy) + z + 1)) % 25);
}

/** What's drawn in place of an atom's own icon state, and over it */
export interface Joined {
  state?: string;
  overlays: Overlay[];
}

interface Smooths {
  flags: number;
  list: string[] | null;
}

export class Joins {
  private smooths = new Map<string, Smooths | null>();
  private joinable = new Map<string, WeakMap<Cell, boolean>>();
  private areas = new Map<string, string | null>();

  constructor(
    private tree: TypeTree,
    private looks: (a: Atom) => Look | null,
  ) {}

  /** What an atom on a tile looks like for its neighbours, or null if they make no difference to it */
  join(doc: MapDoc, x: number, y: number, z: number, atom: Atom, icon: string): Joined | null {
    if (atom.type.startsWith("/obj/structure/cable")) return this.tree.isType(atom.type, "/obj/structure/cable") ? this.cable(doc, x, y, z) : null;
    if (atom.type.startsWith("/obj/machinery/atmospherics/pipe/")) return this.pipe(doc, x, y, z, atom, icon);
    if (this.isSpace(atom.type)) return { state: spaceState(doc, x, y, z), overlays: [] };
    const smooths = this.smoothsOf(atom.type);
    return smooths && this.smooth(doc, x, y, z, atom, smooths, icon);
  }

  isSpace(type: string) {
    return type === "/turf/open/space" || type === "/turf/open/space/basic";
  }

  // ---- smoothing ----
  private smoothsOf(type: string): Smooths | null {
    let s = this.smooths.get(type);
    if (s === undefined) {
      const vars = this.tree.vars(type);
      const flags = typeof vars.smooth === "number" ? vars.smooth : 0;
      const list = Array.isArray(vars.canSmoothWith) ? vars.canSmoothWith.map(pathOf).filter((p): p is string => !!p) : null;
      s = flags & (SMOOTH_TRUE | SMOOTH_MORE) ? { flags, list } : null;
      this.smooths.set(type, s);
    }
    return s;
  }

  private areaOf(cell: Cell): string {
    for (const a of cell.atoms) if (a.type.startsWith("/area")) return a.type;
    return "/area/space";
  }
  private areaRule(area: string): string | null {
    let r = this.areas.get(area);
    if (r === undefined) this.areas.set(area, (r = pathOf(this.tree.vars(area).canSmoothWithAreas)));
    return r;
  }

  /** find_type_in_direction() */
  private towards(doc: MapDoc, here: Cell, x: number, y: number, z: number, type: string, s: Smooths): boolean {
    const there = doc.cell(x, y, z);
    if (!there) return !!(s.flags & SMOOTH_BORDER);
    const ha = this.areaOf(here);
    const ta = this.areaOf(there);
    if (ha !== ta) {
      const ours = this.areaRule(ha);
      const theirs = this.areaRule(ta);
      if ((ours && !this.tree.isType(ta, ours)) || (theirs && !this.tree.isType(ha, theirs))) return false;
    }
    let known = this.joinable.get(type);
    if (!known) this.joinable.set(type, (known = new WeakMap()));
    let yes = known.get(there);
    if (yes === undefined) known.set(there, (yes = this.hasJoin(there, type, s)));
    return yes;
  }
  private hasJoin(cell: Cell, type: string, s: Smooths): boolean {
    const turf = cell.atoms.find((a) => a.type.startsWith("/turf"))?.type ?? "/turf/open/space";
    const anchored = (a: Atom) => varOf(this.tree, a, "anchored") !== false && varOf(this.tree, a, "anchored") !== 0;
    const things = cell.atoms.filter((a) => a.type.startsWith("/obj") || a.type.startsWith("/mob"));
    if (s.list) {
      const exact = !(s.flags & SMOOTH_MORE);
      for (const path of s.list) {
        if (exact ? turf === path : this.tree.isType(turf, path)) return true;
        const a = things.find((t) => this.tree.isType(t.type, path));
        if (a && (!exact || a.type === path)) return anchored(a);
      }
      return false;
    }
    if (type.startsWith("/turf")) return turf === type;
    const a = things.find((t) => this.tree.isType(t.type, type));
    return !!a && a.type === type && anchored(a);
  }

  private smooth(doc: MapDoc, x: number, y: number, z: number, atom: Atom, s: Smooths, icon: string): Joined {
    const here = doc.cell(x, y, z)!;
    const to = (dx: number, dy: number) => this.towards(doc, here, x + dx, y - dy, z, atom.type, s);
    let adj = 0;
    if (to(0, 1)) adj |= N;
    if (to(0, -1)) adj |= S;
    if (to(1, 0)) adj |= E;
    if (to(-1, 0)) adj |= W;
    if (adj & N && adj & W && to(-1, 1)) adj |= NW;
    if (adj & N && adj & E && to(1, 1)) adj |= NE;
    if (adj & S && adj & W && to(-1, -1)) adj |= SW;
    if (adj & S && adj & E && to(1, -1)) adj |= SE;

    const cut = s.flags & SMOOTH_DIAGONAL ? DIAGONALS[adj] : undefined;
    if (cut) {
      const overlays: Overlay[] = cut.states.map((state) => ({ icon, state }));
      if (this.tree.isType(atom.type, "/turf/closed/wall")) overlays.unshift(this.underlay(doc, x, y, z, atom, cut.towards));
      return { state: "", overlays };
    }
    const corner = (n: number, v: number, h: number, diagonal: number, vs: string, hs: string) => {
      if (adj & v && adj & h) return adj & diagonal ? `${n}-f` : `${n}-${vs}${hs}`;
      return adj & v ? `${n}-${vs}` : adj & h ? `${n}-${hs}` : `${n}-i`;
    };
    return { overlays: [corner(1, N, W, NW, "n", "w"), corner(2, N, E, NE, "n", "e"), corner(3, S, W, SW, "s", "w"), corner(4, S, E, SE, "s", "e")].map((state) => ({ icon, state })) };
  }

  /** The floor that shows past a wall's cut-off corner */
  private underlay(doc: MapDoc, x: number, y: number, z: number, wall: Atom, towards: number): Overlay {
    const stars = (): Overlay => ({ icon: SPACE, state: spaceState(doc, x, y, z), plane: PLANE_SPACE, layer: -1 });
    const fixed = varOf(this.tree, wall, "fixedUnderlay") as { space?: unknown; icon?: string; icon_state?: string } | null;
    if (fixed) return fixed.space ? stars() : { icon: String(fixed.icon ?? ""), state: String(fixed.icon_state ?? ""), layer: -1 };
    const turned = turnAround(towards);
    for (const dir of [turned, turnDir(towards, -135), turnDir(towards, -225)]) {
      const [dx, dy] = dirOffset(dir);
      const turf = doc.atoms(x + dx, y - dy, z).find((a) => a.type.startsWith("/turf"));
      if (!turf) continue;
      if (this.tree.isType(turf.type, "/turf/open/space")) return stars();
      let shows = turf;
      if (this.tree.isType(turf.type, "/turf/closed/mineral")) shows = { type: pathOf(varOf(this.tree, turf, "turfType")) ?? turf.type };
      else if (this.tree.isType(turf.type, "/turf/closed")) continue;
      return { icon: String(varOf(this.tree, shows, "icon") ?? ""), state: String(varOf(this.tree, shows, "iconState") ?? ""), dir: turned, layer: -1 };
    }
    return { icon: "icons/turf/floors", state: "plating", layer: -1 };
  }

  // ---- cables ----
  private hasCable(doc: MapDoc, x: number, y: number, z: number) {
    return doc.atoms(x, y, z).some((a) => a.type.startsWith("/obj/structure/cable"));
  }
  cableDirs(doc: MapDoc, x: number, y: number, z: number): number[] {
    return CARDINALS.filter((d) => {
      const [dx, dy] = dirOffset(d);
      return this.hasCable(doc, x + dx, y - dy, z);
    });
  }
  private cable(doc: MapDoc, x: number, y: number, z: number): Joined {
    const dirs = this.cableDirs(doc, x, y, z);
    if (!dirs.length) return { state: "noconnection", overlays: [] };
    const node = dirs.length > 1 && doc.atoms(x, y, z).some((a) => a.type === "/obj/structure/grille" || this.looks(a)?.node);
    return { state: dirs.join("-") + (node ? "-node" : ""), overlays: [] };
  }

  // ---- pipes ----
  /** The ways a piece of atmos machinery opens. The plain pipes are known without the game's code */
  ends(atom: Atom): PipeEnds | null {
    if (!atom.type.startsWith("/obj/machinery/atmospherics/")) return null;
    const look = this.looks(atom);
    if (look) return look.pipe ?? null;
    const shape = /^\/obj\/machinery\/atmospherics\/pipe\/(simple|manifold4w|manifold)(\/|$)/.exec(atom.type)?.[1];
    if (!shape) return null;
    const dir = numberOf(this.tree, atom, "dir", SOUTH);
    const layer = numberOf(this.tree, atom, "pipingLayer", 2);
    const all = NORTH | SOUTH | EAST | WEST;
    if (shape === "manifold4w") return { dirs: all, layer, all: false };
    if (shape === "manifold") return { dirs: all & ~dir, layer, all: false };
    return { dirs: [NORTHEAST, NORTHWEST, SOUTHEAST, SOUTHWEST].includes(dir) ? dir : dir & (NORTH | SOUTH) ? NORTH | SOUTH : EAST | WEST, layer, all: false };
  }
  /** What a pipe meets on one side */
  meets(doc: MapDoc, x: number, y: number, z: number, ends: PipeEnds, dir: number): Atom | null {
    const [dx, dy] = dirOffset(dir);
    for (const a of doc.atoms(x + dx, y - dy, z)) {
      const e = this.ends(a);
      if (e && e.dirs & turnAround(dir) && (e.all || ends.all || e.layer === ends.layer)) return a;
    }
    return null;
  }
  private pipe(doc: MapDoc, x: number, y: number, z: number, atom: Atom, icon: string): Joined | null {
    const ends = this.ends(atom);
    if (!ends) return null;
    const met = CARDINALS.filter((d) => ends.dirs & d).map((d) => ({ d, met: !!this.meets(doc, x, y, z, ends, d) }));
    if (atom.type.startsWith("/obj/machinery/atmospherics/pipe/simple")) return { state: `pipe${met.map((m) => (m.met ? 1 : 0)).join("")}-${ends.layer}`, overlays: [] };
    if (!atom.type.startsWith("/obj/machinery/atmospherics/pipe/manifold")) return null;
    const shift = (ends.layer - 2) * PIPE_SHIFT;
    const four = atom.type.startsWith("/obj/machinery/atmospherics/pipe/manifold4w");
    const overlays: Overlay[] = [{ icon, state: four ? "manifold4w_center" : "manifold_center", px: shift, py: shift }];
    for (const m of met) if (m.met) overlays.push({ icon, state: `pipe-${ends.layer}`, dir: m.d, px: m.d & (NORTH | SOUTH) ? shift : 0, py: m.d & (EAST | WEST) ? shift : 0 });
    return { state: "", overlays };
  }
}

/** diagonal_smooth(): an atom joined on just two sides that meet */
const DIAGONALS: Record<number, { states: string[]; towards: number } | undefined> = {
  [N | W]: { states: ["d-se", "d-se-0"], towards: NORTHWEST },
  [N | E]: { states: ["d-sw", "d-sw-0"], towards: NORTHEAST },
  [S | W]: { states: ["d-ne", "d-ne-0"], towards: SOUTHWEST },
  [S | E]: { states: ["d-nw", "d-nw-0"], towards: SOUTHEAST },
  [N | W | NW]: { states: ["d-se", "d-se-1"], towards: NORTHWEST },
  [N | E | NE]: { states: ["d-sw", "d-sw-1"], towards: NORTHEAST },
  [S | W | SW]: { states: ["d-ne", "d-ne-1"], towards: SOUTHWEST },
  [S | E | SE]: { states: ["d-nw", "d-nw-1"], towards: SOUTHEAST },
};
