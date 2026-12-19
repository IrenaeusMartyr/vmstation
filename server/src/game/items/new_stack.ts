// Making stacks of a given size. Apart from items.ts, so that what containers come with can be read before any item
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Stack } from "./items";

/** Initialize()'s merge argument: whether a new stack merges into one of its kind where it appears */
let merging = true;
export const mergesOnSpawn = (): boolean => merging;

/** new type(loc, new_amount, merge): a stack of a given size, which (unless told not to) merges into a stack of its kind
 * where it appears, and splits into full stacks past its maximum */
export function newStack<T extends Stack = Stack>(type: string, loc: Atom | null, amount?: number, merge = true): T {
  const was = merging;
  merging = merge;
  try {
    return world.spawn<T>(type, loc, amount === undefined ? undefined : { amount });
  } finally {
    merging = was;
  }
}
