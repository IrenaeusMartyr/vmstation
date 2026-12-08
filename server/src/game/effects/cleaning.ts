// The cleaning element (datums/elements/cleaning.dm): whatever has it scrubs each tile it moves onto, the tile itself,
// the mess on it, the items there, and anyone lying on it, their headwear, outer clothes and shoes too
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { Mob } from "../../engine/mob";
import { Human } from "../mobs/human";
import { CLEAN_STRENGTH_BLOOD } from "../forensics";

/** is_cleanable() */
export function isCleanable(A: Atom): boolean {
  return A.isType("/obj/effect/decal/cleanable") || A.isType("/obj/effect/rune");
}

/** Clean(): on each move, the tile it's now on scrubbed */
export function cleaningElementClean(AM: Movable) {
  const tile = AM.loc;
  if (!tile?.isTurf()) return;
  world.events.emit("cleanAct", tile, CLEAN_STRENGTH_BLOOD);
  for (const A of [...tile.contents]) {
    if (isCleanable(A)) A.qdel();
    else if (A instanceof Item) {
      world.events.emit("cleanAct", A, CLEAN_STRENGTH_BLOOD);
      if (A.loc instanceof Mob) A.loc.updateIcon();
    } else if (A instanceof Human && A.lying) {
      const s = A.slots;
      if (s.head) world.events.emit("cleanAct", s.head, CLEAN_STRENGTH_BLOOD);
      if (s.wear_suit) world.events.emit("cleanAct", s.wear_suit, CLEAN_STRENGTH_BLOOD);
      else if (s.w_uniform) world.events.emit("cleanAct", s.w_uniform, CLEAN_STRENGTH_BLOOD);
      if (s.shoes) world.events.emit("cleanAct", s.shoes, CLEAN_STRENGTH_BLOOD);
      // Washing them takes any cream off too (wash_cream())
      world.events.emit("cleanAct", A, CLEAN_STRENGTH_BLOOD);
      A.updateIcon();
      A.toChat(`<span class='danger'>${escapeHtml(AM.name)} cleans your face!</span>`);
    }
  }
}
