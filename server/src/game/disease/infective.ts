// The infective component (datums/components/infective.dm). Atoms carrying it pass their diseases on through contact:
// walking over them, bumping into them, being buckled to them, being hit by them when thrown, being attacked with
// them, putting them on and eating them. Vomit, blood and gibs carry their source's viruses this way, and the
// sentient disease secretes it onto its host's belongings. A strong enough cleaning removes it.
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { define } from "../../engine/typetree";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { pick } from "../util";
import { contactContractDisease, forceContractDisease, diseasesOf, type Disease } from "./disease";

const CLEAN_WEAK = define<number>("CLEAN_WEAK") ?? 1;

export interface Infective {
  /** The static, non-processing copies of the diseases */
  diseases: Disease[];
  expireTime: number;
  minCleanStrength: number;
}

/** COMPONENT_DUPE_ALLOWED: an atom can hold several */
const components = new WeakMap<Atom, Infective[]>();

/** AddComponent(/datum/component/infective, diseases, expire_in) */
export function addInfective(parent: Atom, diseases: Disease | Disease[], expireIn = 0): Infective | null {
  const list = Array.isArray(diseases) ? diseases : [diseases];
  if (!list.length) return null;
  const C: Infective = { diseases: list, expireTime: expireIn ? world.time + expireIn : 0, minCleanStrength: CLEAN_WEAK };
  let arr = components.get(parent);
  if (!arr) components.set(parent, (arr = []));
  arr.push(C);
  if (expireIn) {
    parent.addTimer(() => {
      const a = components.get(parent);
      if (!a) return;
      const i = a.indexOf(C);
      if (i >= 0) a.splice(i, 1);
    }, expireIn);
  }
  return C;
}

/** The infective components still active on an atom */
export function infectivesOf(parent: Atom): Infective[] {
  const arr = components.get(parent);
  if (!arr) return [];
  const now = world.time;
  return arr.filter((C) => !C.expireTime || C.expireTime > now);
}

/** Every disease an atom carries (the gibs streak passes them on to the splatters it leaves) */
export function infectiveDiseases(parent: Atom): Disease[] {
  const out: Disease[] = [];
  for (const C of infectivesOf(parent)) for (const D of C.diseases) if (!out.includes(D)) out.push(D);
  return out;
}

/** get_static_viruses(): copies of a mob's diseases, for the blood and vomit it leaves behind */
export function getStaticViruses(m: Living): Disease[] {
  return diseasesOf(m).map((D) => D.copy());
}

/** try_infect() */
function tryInfect(parent: Atom, L: Atom | null | undefined, targetZone: string | null = null) {
  if (!(L instanceof Living)) return;
  for (const C of infectivesOf(parent)) for (const V of C.diseases) contactContractDisease(L, V, targetZone);
}

/** slot2body_zone() */
function slotToBodyZone(slot: string): string | null {
  switch (slot) {
    case "back":
    case "wear_suit":
    case "w_uniform":
    case "belt":
    case "wear_id":
      return "chest";
    case "gloves":
    case "l_hand":
    case "r_hand":
    case "handcuffed":
      return pick(["l_hand", "r_hand"]);
    case "head":
    case "neck":
    case "ears":
      return "head";
    case "wear_mask":
      return "mouth";
    case "glasses":
      return "eyes";
    case "shoes":
      return pick(["r_foot", "l_foot"]);
    case "legcuffed":
      return pick(["l_leg", "r_leg"]);
  }
  return null;
}

// clean(): a strong enough cleaning removes the component
world.events.on("cleanAct", (A: Atom, strength: number) => {
  const arr = components.get(A);
  if (!arr) return;
  components.set(
    A,
    arr.filter((C) => strength < C.minCleanStrength),
  );
});
// try_infect_crossed(): walking over it
world.events.on("movableCrossed", (parent: Atom, M: Atom) => {
  if (components.has(parent)) tryInfect(parent, M, "l_foot");
});
// try_infect_collide(): bumping into it, unless it is thrown (handled by the impact)
world.events.on("movableBump", (parent: Atom, A: Atom) => {
  if (!components.has(parent) || (parent as Atom & { throwing?: unknown }).throwing) return;
  tryInfect(parent, A);
});
// try_infect_buckle()
world.events.on("movableBuckle", (parent: Atom, M: Atom) => {
  if (components.has(parent)) tryInfect(parent, M);
});
// try_infect_impact_zone(): hit by it when it is thrown
world.events.on("thrownItemHit", (target: Living, item: Item, zone: string) => {
  if (components.has(item)) tryInfect(item, target, zone);
});
// try_infect_attack_zone() and try_infect_attack(): hitting someone with it infects both ends
world.events.on("itemAttack", (item: Item, target: Mob, user: Mob) => {
  if (!components.has(item)) return;
  if (target instanceof Carbon) tryInfect(item, target, user.zoneSelected);
  else tryInfect(item, target);
  tryInfect(item, user, "l_arm");
});
// try_infect_equipped(): something put on obviously does not protect from itself
world.events.on("itemEquipped", (item: Item, L: Mob, slot: string) => {
  if (!components.has(item)) return;
  const old = item.permeabilityCoefficient;
  item.permeabilityCoefficient = 1.01;
  tryInfect(item, L, slotToBodyZone(slot));
  item.permeabilityCoefficient = old;
});
// try_infect_eat()
world.events.on("foodEaten", (food: Item, eater: Living, feeder: Mob) => {
  if (!components.has(food)) return;
  for (const V of infectiveDiseases(food)) forceContractDisease(eater, V);
  tryInfect(food, feeder, "l_arm");
});
