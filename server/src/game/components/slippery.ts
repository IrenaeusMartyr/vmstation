// The slippery component (datums/components/slippery.dm): what's slippery, how hard it knocks you down, its lube
// flags and what happens after someone slips on it. Slipping itself is in slippery.ts.
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";

export const NO_SLIP_WHEN_WALKING = 1;
export const SLIDE = 2;
export const GALOSHES_DONT_HELP = 4;
export const SLIDE_ICE = 8;
export const SLIP_WHEN_CRAWLING = 16;

export interface Slippery {
  knockdown: number;
  lube: number;
  paralyze: number;
  forceDrop: boolean;
  /** signal_enabled: the bananium sword and shield only slip while they're switched on */
  enabled: boolean;
  callback?(victim: Mob): void;
}
const slippers = new WeakMap<Atom, Slippery>();
/** GetComponent(/datum/component/slippery) */
export const slipperyOf = (a: Atom) => slippers.get(a);

/** AddComponent(/datum/component/slippery, ...) */
export function makeSlippery(a: Atom, knockdown: number, lube = 0, callback?: (m: Mob) => void, paralyze = 0, forceDrop = false) {
  slippers.set(a, { knockdown: Math.max(knockdown, 0), lube, paralyze: Math.max(paralyze, 0), forceDrop, enabled: true, callback });
}
export function removeSlippery(a: Atom) {
  slippers.delete(a);
}
export function setSlipperyEnabled(a: Atom, on: boolean) {
  const s = slippers.get(a);
  if (s) s.enabled = on;
}
export const isSlippery = (a: Atom) => !!slippers.get(a)?.enabled;

