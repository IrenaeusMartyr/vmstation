// assess_threat() (mob.dm and its overrides on humans, monkeys, silicons, aliens, drones and the true devil): how much
// of a criminal a mob looks to a securitron, an ED-209 or a honkbot, judged by the criteria they are set to check.
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { securityRecordOf, CriminalStatus } from "../datacore";
import { ACCESS } from "../access";

/** JUDGE_* flags */
export const JUDGE_EMAGGED = 1 << 0;
export const JUDGE_IDCHECK = 1 << 1;
export const JUDGE_WEAPONCHECK = 1 << 2;
export const JUDGE_RECORDCHECK = 1 << 3;
export const JUDGE_IGNOREMONKEYS = 1 << 4;

/** NEEDS_PERMIT: items that need a weapons permit */
export const NEEDS_PERMIT = 1 << 3;
/** The bots' check_for_weapons() */
export function checkForWeapons(I: Item | null | undefined): boolean {
  return !!I && !!(I.itemFlags & NEEDS_PERMIT);
}

type WeaponCheck = ((I: Item | null | undefined) => boolean) | null;

export function assessThreat(M: Mob, judgementCriteria: number, lasercolor = "", weaponcheck: WeaponCheck = null): number {
  // Secbots won't hunt silicon units, aliens or maintenance drones
  if (M.isType("/mob/living/silicon") || M.isType("/mob/living/carbon/alien") || M.isType("/mob/living/simple_animal/drone")) return -10;
  if (M.isType("/mob/living/carbon/true_devil")) return 666;
  if (M instanceof Human) return humanThreat(M, judgementCriteria, lasercolor, weaponcheck);
  if (M.isType("/mob/living/carbon/monkey") && M instanceof Living) return monkeyThreat(M, judgementCriteria, lasercolor, weaponcheck);
  return 0;
}

function holding(M: Mob, path: string) {
  return M.held.some((I) => I?.isType(path));
}

function humanThreat(H: Human, criteria: number, lasercolor: string, weaponcheck: WeaponCheck): number {
  // Everyone is a criminal
  if (criteria & JUDGE_EMAGGED) return 10;
  let threatcount = 0;
  // Lasertag turrets target the opposing team
  if (lasercolor) {
    const other = lasercolor === "b" ? "red" : lasercolor === "r" ? "blue" : null;
    if (other) {
      if (H.slots.wear_suit?.isType(`/obj/item/clothing/suit/${other}tag`)) threatcount += 4;
      if (holding(H, `/obj/item/gun/energy/laser/${other}tag`)) threatcount += 4;
      if (H.slots.belt?.isType(`/obj/item/gun/energy/laser/${other}tag`)) threatcount += 2;
    }
    return threatcount;
  }
  const idcard = H.getIdCard() as (Item & { access: number[] }) | null;
  // An unidentifiable person
  if (criteria & JUDGE_IDCHECK && !idcard && H.name === "Unknown") threatcount += 4;
  // Weapons, unless their ID gives them weapons access
  if (criteria & JUDGE_WEAPONCHECK && weaponcheck) {
    if (!idcard || !idcard.access?.includes(ACCESS.weapons)) {
      for (const I of H.held) if (weaponcheck(I)) threatcount += 4;
      // Not enough to trigger look_for_perp() on its own unless they also have criminal status
      if (weaponcheck(H.slots.belt) || weaponcheck(H.slots.back)) threatcount += 2;
    }
  }
  // An arrest warrant, by the face or the ID's name
  if (criteria & JUDGE_RECORDCHECK) {
    const perpname = H.isFaceVisible() ? H.realName : H.getIdName("Unknown");
    const R = securityRecordOf(perpname);
    if (R?.fields.criminal) {
      if (R.fields.criminal === CriminalStatus.Arrest) threatcount += 5;
      else if (R.fields.criminal === CriminalStatus.Incarcerated || R.fields.criminal === CriminalStatus.Paroled) threatcount += 2;
    }
  }
  // Dresscode violations
  if (H.slots.head?.isType("/obj/item/clothing/head/wizard") || H.slots.head?.isType("/obj/item/clothing/head/helmet/space/hardsuit/wizard")) threatcount += 2;
  // Nonhumans
  if (H.speciesId && H.speciesId !== "human") threatcount += 1;
  // Mindshield implants imply trustworthiness
  if (H.hasTrait(Trait.Mindshield)) threatcount -= 1;
  // Agent cards lower the threat level
  if (idcard?.isType("/obj/item/card/id/syndicate")) threatcount -= 5;
  return threatcount;
}

function monkeyThreat(M: Living, criteria: number, lasercolor: string, weaponcheck: WeaponCheck): number {
  if (criteria & JUDGE_EMAGGED) return 10;
  let threatcount = 0;
  // Securitrons can't identify monkeys
  if (!(criteria & JUDGE_IGNOREMONKEYS) && criteria & JUDGE_IDCHECK) threatcount += 4;
  if (lasercolor) {
    if (lasercolor === "b" && holding(M, "/obj/item/gun/energy/laser/redtag")) threatcount += 4;
    if (lasercolor === "r" && holding(M, "/obj/item/gun/energy/laser/bluetag")) threatcount += 4;
    return threatcount;
  }
  if (criteria & JUDGE_WEAPONCHECK && weaponcheck) {
    for (const I of M.held) if (weaponcheck(I)) threatcount += 4;
    // Nonhuman and very likely hostile
    const back = (M as Living & { back?: Item | null }).back ?? null;
    if (weaponcheck(back)) threatcount += 4;
  }
  if (M.hasTrait(Trait.Mindshield)) threatcount -= 1;
  return threatcount;
}
