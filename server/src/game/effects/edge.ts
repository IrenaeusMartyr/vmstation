// get_edge_target_turf() and get_ranged_target_turf() (code/__HELPERS/unsorted.dm)
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { dirOffset } from "@vmstation/shared";

/** get_edge_target_turf(): the turf at the map's edge in a direction */
export function edgeTarget(from: Atom, dir: number): Turf | null {
  const L = world.level(from.z);
  if (!L) return null;
  const [dx, dy] = dirOffset(dir);
  const x = dx > 0 ? L.width : dx < 0 ? 1 : from.x;
  const y = dy > 0 ? L.height : dy < 0 ? 1 : from.y;
  return world.turfAt(x, y, from.z);
}
/** get_ranged_target_turf(): `range` tiles away in a direction, clamped to the map */
export function rangedTarget(from: Atom, dir: number, range: number): Turf | null {
  const L = world.level(from.z);
  if (!L) return null;
  const [dx, dy] = dirOffset(dir);
  const x = Math.max(1, Math.min(L.width, from.x + dx * range));
  const y = Math.max(1, Math.min(L.height, from.y + dy * range));
  return world.turfAt(x, y, from.z);
}
