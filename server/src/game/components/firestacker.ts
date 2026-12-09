// The firestacker element (datums/elements/firestacker.dm): a movable that soaks whatever living thing it's thrown at,
// hits or is used by in fire stacks, one unless it was attached with another amount
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { Movable } from "../../engine/movable";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Living } from "../mobs/living";

/** amount_by_owner, and whether it's attached at all (amount 0 means the default of one) */
const amountByOwner = new WeakMap<Atom, number>();

class FirestackerAttachment {
  constructor(public owner: Item) {}
  /** item_attack_self() */
  attackSelf(user: Mob) {
    if (user instanceof Living) stackOn(this.owner, user);
    return false;
  }
}
const attachments = new WeakMap<Item, FirestackerAttachment>();

/** AddElement(/datum/element/firestacker, amount) */
export function addFirestacker(target: Atom, amount = 0) {
  if (!(target instanceof Movable)) return false;
  amountByOwner.set(target, amount);
  if (target instanceof Item && !attachments.has(target)) {
    const A = new FirestackerAttachment(target);
    attachments.set(target, A);
    target.attachments.push(A);
  }
  return true;
}
/** RemoveElement(/datum/element/firestacker) */
export function removeFirestacker(source: Atom) {
  amountByOwner.delete(source);
  if (source instanceof Item) {
    const A = attachments.get(source);
    if (A) {
      attachments.delete(source);
      const i = source.attachments.indexOf(A);
      if (i >= 0) source.attachments.splice(i, 1);
    }
  }
}
export const hasFirestacker = (A: Atom) => amountByOwner.has(A);

/** stack_on() */
function stackOn(owner: Atom, target: Living) {
  target.adjustFireStacks(amountByOwner.get(owner) || 1);
}

// COMSIG_MOVABLE_IMPACT
world.events.on("movableImpact", (AM: Movable, hit: Atom) => {
  if (amountByOwner.has(AM) && hit instanceof Living) stackOn(AM, hit);
});
// COMSIG_ITEM_ATTACK
world.events.on("itemAttack", (I: Item, target: Atom) => {
  if (amountByOwner.has(I) && target instanceof Living) stackOn(I, target);
});
