// The waddling component (datums/components/waddling.dm): a hop and a wobble with every step, unless the waddler is
// incapacitated or not standing. COMPONENT_DUPE_UNIQUE_PASSARGS: one per movable, however many things gave it
import { world } from "../../engine/world";
import type { Movable } from "../../engine/movable";
import { Living } from "../mobs/living";
import { pick } from "../util";

const waddlers = new Set<Movable>();

/** AddComponent(/datum/component/waddling) */
export function addWaddling(AM: Movable) {
  waddlers.add(AM);
}
/** QDEL_NULL(waddle): whoever gave it, it's gone */
export function removeWaddling(AM: Movable) {
  waddlers.delete(AM);
}
export function isWaddling(AM: Movable): boolean {
  return waddlers.has(AM);
}

/** Waddle() */
function waddle(AM: Movable) {
  world.fx({ kind: "animate", id: AM.id, offsets: [{ px: 0, py: 4, ms: 0 }, { px: 0, py: 0, turn: pick([-12, 0, 12]), ms: 200 }, { px: 0, py: 0, turn: 0, ms: 0 }] }, AM);
}

// COMSIG_MOVABLE_MOVED: LivingWaddle() for the living, Waddle() for anything else
world.events.on("movableMoved", (AM: Movable) => {
  if (!waddlers.has(AM)) return;
  if (AM.destroyed) return void waddlers.delete(AM);
  if (AM instanceof Living && (AM.incapacitated() || AM.lying)) return;
  waddle(AM);
});
