// Icon smoothing (__HELPERS/icon_smoothing.dm, controllers/subsystem/icon_smooth.dm): walls, windows, tables, lava and
// whatever else has `smooth` draws each corner of its tile from the neighbours it joins up with. What changes is queued,
// and smoothed once everything that changed with it is in place.
import type { Overlay } from "@vmstation/shared";
import type { Atom } from "../engine/atom";
import { spaceIconState, type Turf } from "../engine/turf";
import { world } from "../engine/world";
import { isSubtype } from "../engine/typetree";
import { Master, Subsystem } from "../controllers/master";
import { turnAround, turnDir, NORTHEAST, NORTHWEST, SOUTHEAST, SOUTHWEST, PLANE_SPACE } from "@vmstation/shared";

/** Smooths with the exact types listed, or just its own */
export const SMOOTH_TRUE = 1;
/** Smooths with all subtypes of the types listed, or just its own (this value can replace SMOOTH_TRUE) */
export const SMOOTH_MORE = 2;
/** Cuts a lone corner off diagonally; in addition to one of the above */
export const SMOOTH_DIAGONAL = 4;
/** Smooths with the borders of the map */
export const SMOOTH_BORDER = 8;

const N_NORTH = 1 << 1, N_SOUTH = 1 << 2, N_EAST = 1 << 4, N_WEST = 1 << 8;
const N_NORTHEAST = 1 << 5, N_NORTHWEST = 1 << 9, N_SOUTHEAST = 1 << 6, N_SOUTHWEST = 1 << 10;

/** find_type_in_direction(): whether `source` joins up with what's on the tile beside it. An atom that isn't anchored
 *  doesn't count, and areas that only smooth with their own kind (shuttles) keep to themselves */
function smoothsTowards(source: Atom, here: Turf, dx: number, dy: number): boolean {
  const target = world.turfAt(here.x + dx, here.y + dy, here.z);
  if (!target) return !!(source.smooth & SMOOTH_BORDER);
  const ours = here.area.canSmoothWithAreas;
  const theirs = target.area.canSmoothWithAreas;
  if (ours && !isSubtype(target.area.type, ours)) return false;
  if (theirs && !isSubtype(here.area.type, theirs)) return false;
  const list = source.canSmoothWith;
  if (list) {
    const exact = !(source.smooth & SMOOTH_MORE);
    for (const path of list) {
      if (exact ? target.type === path : isSubtype(target.type, path)) return true;
      const A = target.contents.find((c) => isSubtype(c.type, path));
      if (A && (!exact || A.type === path)) return A.anchored;
    }
    return false;
  }
  if (source.isTurf()) return source.type === target.type;
  const A = target.contents.find((c) => isSubtype(c.type, source.type));
  return !!A && A.type === source.type && A.anchored;
}

/** calculate_adjacencies(): the neighbours it joins, as a bitfield. A diagonal only counts between two joined sides */
export function adjacencies(A: Atom): number {
  const here = A.getTurf();
  if (!here) return 0;
  if (!A.isTurf() && (A as Atom & { canBeUnanchored?: boolean }).canBeUnanchored && !(A as Atom & { anchored?: boolean }).anchored) return 0;
  let adj = 0;
  if (smoothsTowards(A, here, 0, 1)) adj |= N_NORTH;
  if (smoothsTowards(A, here, 0, -1)) adj |= N_SOUTH;
  if (smoothsTowards(A, here, 1, 0)) adj |= N_EAST;
  if (smoothsTowards(A, here, -1, 0)) adj |= N_WEST;
  if (adj & N_NORTH) {
    if (adj & N_WEST && smoothsTowards(A, here, -1, 1)) adj |= N_NORTHWEST;
    if (adj & N_EAST && smoothsTowards(A, here, 1, 1)) adj |= N_NORTHEAST;
  }
  if (adj & N_SOUTH) {
    if (adj & N_WEST && smoothsTowards(A, here, -1, -1)) adj |= N_SOUTHWEST;
    if (adj & N_EAST && smoothsTowards(A, here, 1, -1)) adj |= N_SOUTHEAST;
  }
  return adj;
}

/** cardinal_smooth(): the four corner states, NW NE SW SE */
export function cornerStates(adj: number): string[] {
  const corner = (n: number, v: number, h: number, diag: number, vs: string, hs: string) => {
    if (adj & v && adj & h) return adj & diag ? `${n}-f` : `${n}-${vs}${hs}`;
    if (adj & v) return `${n}-${vs}`;
    if (adj & h) return `${n}-${hs}`;
    return `${n}-i`;
  };
  return [
    corner(1, N_NORTH, N_WEST, N_NORTHWEST, "n", "w"),
    corner(2, N_NORTH, N_EAST, N_NORTHEAST, "n", "e"),
    corner(3, N_SOUTH, N_WEST, N_SOUTHWEST, "s", "w"),
    corner(4, N_SOUTH, N_EAST, N_SOUTHEAST, "s", "e"),
  ];
}

/** diagonal_smooth(): an atom joined on just two sides that meet has its other corner cut off; null if it isn't one.
 *  `towards` is reverse_ndir(), the corner it's joined at */
export function diagonalStates(adj: number): { states: string[]; towards: number } | null {
  switch (adj) {
    case N_NORTH | N_WEST:
      return { states: ["d-se", "d-se-0"], towards: NORTHWEST };
    case N_NORTH | N_EAST:
      return { states: ["d-sw", "d-sw-0"], towards: NORTHEAST };
    case N_SOUTH | N_WEST:
      return { states: ["d-ne", "d-ne-0"], towards: SOUTHWEST };
    case N_SOUTH | N_EAST:
      return { states: ["d-nw", "d-nw-0"], towards: SOUTHEAST };
    case N_NORTH | N_WEST | N_NORTHWEST:
      return { states: ["d-se", "d-se-1"], towards: NORTHWEST };
    case N_NORTH | N_EAST | N_NORTHEAST:
      return { states: ["d-sw", "d-sw-1"], towards: NORTHEAST };
    case N_SOUTH | N_WEST | N_SOUTHWEST:
      return { states: ["d-ne", "d-ne-1"], towards: SOUTHWEST };
    case N_SOUTH | N_EAST | N_SOUTHEAST:
      return { states: ["d-nw", "d-nw-1"], towards: SOUTHEAST };
  }
  return null;
}

const DEFAULT_UNDERLAY_ICON = "icons/turf/floors";
const DEFAULT_UNDERLAY_ICON_STATE = "plating";

/** The floor that shows past a wall's cut-off corner: what's out there, or the wall's own fixed_underlay */
function diagonalUnderlay(wall: Turf, towards: number): Overlay {
  const underlay: Overlay = { icon: DEFAULT_UNDERLAY_ICON, state: DEFAULT_UNDERLAY_ICON_STATE, layer: -1 };
  const fixed = wall.fixedUnderlay;
  if (fixed) {
    if (fixed.space) Object.assign(underlay, { icon: "icons/turf/space", state: spaceIconState(wall), plane: PLANE_SPACE });
    else Object.assign(underlay, { icon: String(fixed.icon ?? "").replace(/\.dmi$/, ""), state: String(fixed.icon_state ?? "") });
    return underlay;
  }
  const turned = turnAround(towards);
  // the turf past the corner, then the ones either side of it, then our own
  for (const dir of [turned, turnDir(towards, -135), turnDir(towards, -225)]) {
    if (wall.getStep(dir)?.getSmoothUnderlayIcon(underlay, wall, turned)) return underlay;
  }
  wall.getSmoothUnderlayIcon(underlay, wall, turned);
  return underlay;
}

/** smooth_icon() */
export function smoothIcon(A: Atom) {
  if (A.destroyed || !(A.smooth & (SMOOTH_TRUE | SMOOTH_MORE)) || !A.getTurf()) return;
  const adj = adjacencies(A);
  const diagonal = A.smooth & SMOOTH_DIAGONAL ? diagonalStates(adj) : null;
  A.smoothCorners = (diagonal?.states ?? cornerStates(adj)).map((state) => ({ icon: A.icon, state }));
  if (diagonal) {
    A.iconState = "";
    if (A.isTurf() && A.isType("/turf/closed/wall")) {
      A.smoothCorners.unshift(diagonalUnderlay(A, diagonal.towards));
      // Drop posters which were previously placed on this wall.
      for (const P of [...A.contents]) if (P.isType("/obj/structure/sign/poster")) (P as Atom & { rollAndDrop?(T: Turf): void }).rollAndDrop?.(A);
    }
  }
  A.updateIcon();
}

/** SSicon_smooth */
class IconSmoothSubsystem extends Subsystem {
  override name = "Icon Smoothing";
  override wait = 100;
  override priority = 35;
  /** Initialize(): everything the maps placed, all at once */
  override init() {
    this.flush();
  }
  /** Smooths whatever is queued right now */
  flush() {
    for (const A of world.smoothQueue) {
      world.smoothQueue.delete(A);
      smoothIcon(A);
    }
  }
  fire() {
    const started = performance.now();
    for (const A of world.smoothQueue) {
      world.smoothQueue.delete(A);
      smoothIcon(A);
      if (performance.now() - started > TICK_BUDGET_MS) return;
    }
  }
}
/** MC_TICK_CHECK: what's left over waits for the next tick */
const TICK_BUDGET_MS = 15;
export const SSiconSmooth = Master.add(new IconSmoothSubsystem());
