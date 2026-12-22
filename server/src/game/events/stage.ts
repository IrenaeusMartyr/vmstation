// Where an event is happening. In the station game that is the station, and nothing here does anything. On the frontier
// (a departure, docs/2026-12-21-frontier.md) there is more than one place for trouble to come to, so every event has a
// stage: the old station, or one ship. While it runs, "the station" means that place to everything it asks.
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import type { Area } from "../../engine/area";
import type { Player } from "../../net/player";

export interface Stage {
  id: string;
  /** What station_name() says there */
  name: string;
  has(A: Atom): boolean;
  /** Floor that can be stood on; null where the map's own landmarks and levels do */
  floors(): Turf[] | null;
  areas(): Area[] | null;
  /** Told instead of priority_announce(); null where that will do */
  announce: ((text: string, title: string, sound: string | null) => void) | null;
}

let at: Stage | null = null;
export const stage = (): Stage | null => at;
export function onStage<T>(S: Stage | null, fn: () => T): T {
  const was = at;
  at = S;
  try {
    return fn();
  } finally {
    at = was;
  }
}
/**
 * For something that waits (a ghost role's spawn_role()). It is on its stage until it first waits, and again from when it
 * calls resume() after waiting to when it is done: only promises run between those two, and never the rest of the game
 */
export async function onStageAsync<T>(S: Stage | null, fn: () => Promise<T>): Promise<T> {
  const doing = onStage(S, fn);
  try {
    return await doing;
  } finally {
    at = null;
  }
}
export function resume(S: Stage | null) {
  at = S;
}

/** Those of a list that are where the event is; all of them when it isn't anywhere in particular */
export function here<T extends Atom>(list: Iterable<T>, S = at): T[] {
  return S ? [...list].filter((A) => S.has(A)) : [...list];
}
export const playersHere = (list: Iterable<Player>, S = at): Player[] => (S ? [...list].filter((p) => p.mob && S.has(p.mob as Mob)) : [...list]);
