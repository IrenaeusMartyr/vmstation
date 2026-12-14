// icon smoothing. Walls, windows, tables and carpets join up with their neighbours.
// Straight port of cardinal_smooth() from __HELPERS/icon_smoothing.dm, minus the nightmares
import type { Overlay } from "@vmstation/shared";
import type { Atom } from "../engine/atom";
import type { Turf } from "../engine/turf";
import { world } from "../engine/world";
import { isSubtype } from "../engine/typetree";

export const SMOOTH_TRUE = 1;
export const SMOOTH_MORE = 2;
export const SMOOTH_DIAGONAL = 4;
export const SMOOTH_BORDER = 8;

const N_NORTH = 2, N_SOUTH = 4, N_EAST = 16, N_WEST = 256;
const N_NORTHEAST = 32, N_NORTHWEST = 512, N_SOUTHEAST = 64, N_SOUTHWEST = 1024;

export interface Smoothable extends Atom {
  smooth: number;
  canSmoothWith: string[] | null;
  smoothCorners?: Overlay[];
}

function matches(a: Smoothable, other: Atom): boolean {
  const list = a.canSmoothWith;
  if (!list || !list.length) return other.type === a.type;
  if (a.smooth & SMOOTH_MORE) return list.some((t) => isSubtype(other.type, t));
  return list.includes(other.type);
}

function smoothsWith(a: Smoothable, t: Turf | null): boolean {
  if (!t) return (a.smooth & SMOOTH_BORDER) !== 0;
  if (a.isTurf()) return matches(a, t) || t.contents.some((c) => c.anchored && (c as unknown as Smoothable).smooth !== undefined && matches(a, c));
  if (matches(a, t)) return true;
  return t.contents.some((c) => (c as Atom) !== a && c.anchored && matches(a, c));
}

/** Which neighbours we smooth with, as the original bitfield */
export function adjacencies(a: Smoothable): number {
  const here = a.getTurf();
  if (!here) return 0;
  let adj = 0;
  const at = (dx: number, dy: number) => world.turfAt(here.x + dx, here.y + dy, here.z);
  if (smoothsWith(a, at(0, 1))) adj |= N_NORTH;
  if (smoothsWith(a, at(0, -1))) adj |= N_SOUTH;
  if (smoothsWith(a, at(1, 0))) adj |= N_EAST;
  if (smoothsWith(a, at(-1, 0))) adj |= N_WEST;
  if (adj & N_NORTH && adj & N_EAST && smoothsWith(a, at(1, 1))) adj |= N_NORTHEAST;
  if (adj & N_NORTH && adj & N_WEST && smoothsWith(a, at(-1, 1))) adj |= N_NORTHWEST;
  if (adj & N_SOUTH && adj & N_EAST && smoothsWith(a, at(1, -1))) adj |= N_SOUTHEAST;
  if (adj & N_SOUTH && adj & N_WEST && smoothsWith(a, at(-1, -1))) adj |= N_SOUTHWEST;
  return adj;
}

/** The four corner states, NW NE SW SE */
export function cornerStates(adj: number): [string, string, string, string] {
  const corner = (n: string, v: number, h: number, diag: number, vs: string, hs: string, ds: string) => {
    if (adj & v && adj & h) return adj & diag ? `${n}-f` : `${n}-${ds}`;
    if (adj & v) return `${n}-${vs}`;
    if (adj & h) return `${n}-${hs}`;
    return `${n}-i`;
  };
  return [
    corner("1", N_NORTH, N_WEST, N_NORTHWEST, "n", "w", "nw"),
    corner("2", N_NORTH, N_EAST, N_NORTHEAST, "n", "e", "ne"),
    corner("3", N_SOUTH, N_WEST, N_SOUTHWEST, "s", "w", "sw"),
    corner("4", N_SOUTH, N_EAST, N_SOUTHEAST, "s", "e", "se"),
  ];
}

/** Recompute the corner overlays. Call buildOverlays() to include smoothCorners */
export function smoothIcon(a: Smoothable) {
  if (!a.smooth) return;
  const states = cornerStates(adjacencies(a));
  a.smoothCorners = states.map((s, i) => ({ icon: a.icon, state: s, layer: 0.01 * (i + 1) }));
  a.updateIcon();
}

/** smooth this and everything around it (when a wall gets built or blown up) */
export function smoothNeighbors(center: Atom) {
  const t = center.getTurf();
  if (!t) return;
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      const n = world.turfAt(t.x + dx, t.y + dy, t.z);
      if (!n) continue;
      if ((n as unknown as Smoothable).smooth) smoothIcon(n as unknown as Smoothable);
      for (const c of n.contents) if ((c as unknown as Smoothable).smooth) smoothIcon(c as unknown as Smoothable);
    }
}

/** queue_smooth() over a block that changed all at once (a shuttle landing): each smoothable turf and anchored atom on
 *  it or bordering it is smoothed once, after all of it is in place */
export function smoothArea(turfs: Iterable<Turf>) {
  const seen = new Set<Turf>();
  for (const t of turfs) {
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const n = world.turfAt(t.x + dx, t.y + dy, t.z);
        if (n) seen.add(n);
      }
  }
  for (const n of seen) {
    if ((n as unknown as Smoothable).smooth) smoothIcon(n as unknown as Smoothable);
    for (const c of n.contents) if ((c as unknown as Smoothable).smooth) smoothIcon(c as unknown as Smoothable);
  }
}
