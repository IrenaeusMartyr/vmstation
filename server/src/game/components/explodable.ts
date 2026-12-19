// The explodable component (datums/components/explodable.dm): something that goes off when it touches a hot item
// (hitting with it, being hit, bumping, being thrown at it, going into storage with it), when caught in an explosion,
// or, worn, when the part of the body it covers is burnt
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { explosion } from "../explosion";

export class Explodable {
  devastationRange = 0;
  heavyImpactRange = 0;
  lightImpactRange = 2;
  flashRange = 3;

  constructor(public parent: Atom, devastationRangeOverride = 0, heavyImpactRangeOverride = 0, lightImpactRangeOverride = 0, flashRangeOverride = 0) {
    if (devastationRangeOverride) this.devastationRange = devastationRangeOverride;
    if (heavyImpactRangeOverride) this.heavyImpactRange = heavyImpactRangeOverride;
    if (lightImpactRangeOverride) this.lightImpactRange = lightImpactRangeOverride;
    if (flashRangeOverride) this.flashRange = flashRangeOverride;
  }

  /** check_if_detonate(): touching a hot item */
  checkIfDetonate(target: Atom | null | undefined) {
    if (!(target instanceof Item)) return;
    if (!target.isHot()) return;
    this.detonate();
  }

  /** explodable_attack_zone(): burns on a covered part of whoever wears it */
  attackZone(damage: number, damagetype: string, defZone: string | null) {
    if (!defZone) return;
    if (damagetype !== "burn") return;
    if (!this.isHittingZone(defZone)) return;
    this.detonate();
  }

  /** is_hitting_zone(): something worn over the hit bodypart covers it (the original checks every worn item) */
  isHittingZone(defZone: string) {
    const item = this.parent as Item;
    const L = item.loc as (Mob & { getBodypart?(z: string): { bodyPart: number } | null; slots?: Record<string, Item | null> }) | null;
    if (!L || !L.isType("/mob/living")) return false;
    const bodypart = L.getBodypart?.(checkZone(defZone));
    if (!bodypart) return false;
    const slots = L.slots ?? {};
    const carbonSlots = ["head", "wear_mask", "back", "gloves", "shoes", "glasses", "ears"];
    const humanSlots = ["wear_suit", "w_uniform", "belt", "s_store", "wear_id"];
    const equipment = [...carbonSlots, ...(L.isType("/mob/living/carbon/human") ? humanSlots : [])].map((s) => slots[s]);
    for (const I of equipment) if (I && ((I as Item & { bodyPartsCovered?: number }).bodyPartsCovered ?? 0) & bodypart.bodyPart) return true;
    return false;
  }

  /** detonate(): explode and remove the object */
  detonate() {
    const A = this.parent;
    explosion(A, this.devastationRange, this.heavyImpactRange, this.lightImpactRange, this.flashRange);
    A.qdel();
  }
}

/** check_zone(): the eyes and mouth count as the head, the hands and feet as their limbs */
function checkZone(zone: string) {
  switch (zone) {
    case "eyes":
    case "mouth":
      return "head";
    case "l_hand":
      return "l_arm";
    case "r_hand":
      return "r_arm";
    case "l_foot":
      return "l_leg";
    case "r_foot":
      return "r_leg";
    case "groin":
      return "chest";
  }
  return zone;
}

const explodables = new WeakMap<Atom, Explodable>();

/** AddComponent(/datum/component/explodable, ...) */
export function addExplodable(parent: Atom, devastation = 0, heavy = 0, light = 0, flash = 0) {
  const E = new Explodable(parent, devastation, heavy, light, flash);
  explodables.set(parent, E);
  return E;
}
/** qdel(GetComponent(/datum/component/explodable)) */
export function removeExplodable(parent: Atom) {
  explodables.delete(parent);
}
export const getExplodable = (parent: Atom) => explodables.get(parent) ?? null;

const live = (A: Atom | null | undefined) => {
  if (!A) return null;
  const E = explodables.get(A);
  return E && !A.destroyed ? E : null;
};

// COMSIG_PARENT_ATTACKBY: hit with a hot item
world.events.on("itemUsedOn", (I: Item, _user: Mob, target: Atom) => live(target)?.checkIfDetonate(I));
// COMSIG_TRY_STORAGE_INSERT: a hot item going in with it
world.events.on("storageInserted", (storage: Atom, thing: Atom) => live(storage)?.checkIfDetonate(thing));
// COMSIG_ATOM_EX_ACT
world.events.on("atomExAct", (A: Atom) => live(A)?.detonate());
// COMSIG_MOVABLE_IMPACT and COMSIG_MOVABLE_BUMP: whatever it hit
world.events.on("movableImpact", (AM: Movable, hit: Atom) => live(AM)?.checkIfDetonate(hit));
world.events.on("movableBump", (AM: Movable, thing: Atom) => live(AM)?.checkIfDetonate(thing));
// COMSIG_ITEM_ATTACK, COMSIG_ITEM_ATTACK_OBJ, COMSIG_ITEM_HIT_REACT: what it hit, or (hit_react) what hit it
world.events.on("itemAttack", (I: Item, target: Atom) => live(I)?.checkIfDetonate(target));
world.events.on("itemAttackObj", (I: Item, target: Atom) => live(I)?.checkIfDetonate(target));
world.events.on("itemHitReact", (I: Item, _owner: Mob, hitby: Atom) => live(I)?.checkIfDetonate(hitby));
// COMSIG_MOB_APPLY_DAMGE on whoever wears it (on_equip)
world.events.on("damageApplied", (L: Mob, damagetype: string, damage: number, defZone: string | null) => {
  const all = (L as Mob & { allItems?(): Item[] }).allItems?.() ?? [];
  for (const I of all) {
    const E = live(I);
    if (E && !I.destroyed && I.loc === L) E.attackZone(damage, damagetype, defZone);
  }
});
