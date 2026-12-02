// What a human's limbs do in play, on top of the bodyparts in mobs/bodyparts.ts: weapons and explosions cutting
// limbs off (carbon_defense.dm, species.dm spec_attacked_by, human_defense.dm ex_act, items.dm
// get_dismemberment_chance), no hand to hold things with, legs needed to stand (get_num_legs/get_num_arms in
// helpers.dm and update_mobility), robotic limbs mended with welders and cable (item_heal_robotic), and the limb
// procs other modules call by zone name.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { type Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import type { Item } from "../../engine/item";
import { WEIGHT_CLASS_NORMAL } from "../../engine/item";
import { Human, Carbon } from "./human";
import { Bodypart, getBodypart, checkZone, BODYPART_ROBOTIC, BODYPART_ORGANIC, BODY_ZONE_HEAD, BODY_ZONE_CHEST } from "./bodyparts";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";

export { Bodypart };
export const LIMBS = ["head", "l_arm", "r_arm", "l_leg", "r_leg"] as const;

/** get_num_legs(): legs that are there (and, by default, not disabled) */
export function getNumLegs(C: Carbon, checkDisabled = true) {
  return C.bodyparts.filter((B) => (B.bodyZone === "l_leg" || B.bodyZone === "r_leg") && (!checkDisabled || !B.disabled)).length;
}
/** get_num_arms() */
export function getNumArms(C: Carbon, checkDisabled = true) {
  return C.bodyparts.filter((B) => (B.bodyZone === "l_arm" || B.bodyZone === "r_arm") && (!checkDisabled || !B.disabled)).length;
}

/** Cuts a limb off by zone (dismember()), for modules that work with zone names. `cause` goes in the log */
export function dismember(h: Carbon, limb: string, cause: string, damType = "brute") {
  const BP = getBodypart(h, limb);
  if (!BP) return false;
  const ok = BP.dismember(damType);
  if (ok) log(LogCategory.Attack, `${h.ckey ?? "npc"}/${h.realName} lost their ${limb} (${cause})`);
  return ok;
}

/** Puts a dropped limb on (attach_limb()) if its zone is empty */
export function attachLimb(h: Carbon, part: Bodypart, user: Mob | null) {
  if (!part.bodyZone || getBodypart(h, part.bodyZone)) return false;
  user?.unequip(part, true);
  part.attachLimb(h);
  return true;
}

/** A limb's brute and burn damage, by zone */
export function limbDamage(h: Carbon, part: string): { brute: number; burn: number } {
  const BP = getBodypart(h, part);
  return BP ? { brute: BP.bruteDam, burn: BP.burnDam } : { brute: 0, burn: 0 };
}
/** heal_damage() on a limb by zone; returns whether anything was healed */
export function healLimb(h: Carbon, part: string, brute: number, burn: number, requiredStatus: number | null = null): boolean {
  const BP = getBodypart(h, part);
  if (!BP || (BP.bruteDam <= 0 && BP.burnDam <= 0)) return false;
  BP.healDamage(brute, burn, 0, requiredStatus);
  h.updateIcon();
  return true;
}
/** Whether the limb in a zone is disabled */
export function isLimbDisabled(h: Carbon, part: string) {
  return !!getBodypart(h, part)?.disabled;
}

/**
 * item_heal_robotic(): cable coils mend burnt wiring and welders mend dents on the robotic limb being aimed at.
 */
export function itemHealRobotic(H: Human, user: Mob, bruteHeal: number, burnHeal: number): boolean {
  const affecting = getBodypart(H, checkZone(user.zoneSelected));
  if (!affecting || affecting.status !== BODYPART_ROBOTIC) return false;
  const dmgType = bruteHeal > burnHeal ? "brute" : "burn";
  if ((bruteHeal > 0 && affecting.bruteDam > 0) || (burnHeal > 0 && affecting.burnDam > 0)) {
    if (affecting.healDamage(bruteHeal, burnHeal, 0, BODYPART_ROBOTIC)) H.updateIcon();
    user.visibleMessage(`${escapeHtml(user.name)} has fixed some of the ${dmgType === "brute" ? "dents on" : "burnt wires in"} ${escapeHtml(H.name)}'s ${escapeHtml(affecting.name)}.`, `<span class='notice'>You fix some of the ${dmgType === "brute" ? "dents on" : "burnt wires in"} ${H === user ? "your" : `${escapeHtml(H.name)}'s`} ${escapeHtml(affecting.name)}.</span>`);
    return true;
  }
  user.toChat(`<span class='warning'>${escapeHtml(affecting.name)} is already in good condition!</span>`);
  return false;
}

/** get_dismemberment_chance(): sharp or burning things of normal size and 10 force, scaled by the limb's damage */
export function getDismembermentChance(I: Item, affecting: Bodypart): number {
  if (!affecting.canDismember(I)) return 0;
  if ((I.sharpness > 0 || I.damtype === "fire") && I.wClass >= WEIGHT_CLASS_NORMAL && I.force >= 10) return I.force * (affecting.getDamage() / affecting.maxDamage);
  return 0;
}
/** get_dismember_sound() */
function dismemberSound(I: Item) {
  return I.damtype === "fire" ? "sound/weapons/sear.ogg" : pick(["sound/misc/desceration-01.ogg", "sound/misc/desceration-02.ogg", "sound/misc/desceration-03.ogg"]);
}

// A weapon hit can take the limb off (twice the chance with TRAIT_EASYDISMEMBER)
world.events.on("meleeHit", (target: Atom, I: Item, _user: Mob, zone: string) => {
  if (!(target instanceof Carbon) || !I.force) return;
  const affecting = getBodypart(target, checkZone(zone));
  if (!affecting) return;
  const probability = getDismembermentChance(I, affecting);
  if (prob(probability) || (target.hasTrait("easydismember" as Trait) && prob(probability))) {
    if (affecting.dismember(I.damtype === "fire" ? "burn" : String(I.damtype))) target.playSound(dismemberSound(I), 80, true);
  }
});

// Explosions can tear off arms and legs; never more than four at the worst, fewer at weaker blasts
world.events.on("mobExploded", (m: Atom, severity: number) => {
  if (!(m instanceof Human) || m.destroyed) return;
  const bombArmor = m.getArmor("chest", "bomb");
  if (!(severity <= 2 || !bombArmor)) return;
  let maxLimbLoss = Math.round(4 / severity);
  for (const BP of [...m.bodyparts]) {
    if (prob(50 / severity) && !prob(m.getArmor(BP.bodyZone, "bomb")) && BP.bodyZone !== BODY_ZONE_HEAD && BP.bodyZone !== BODY_ZONE_CHEST) {
      BP.bruteDam = BP.maxDamage;
      BP.dismember();
      maxLimbLoss--;
      if (!maxLimbLoss) break;
    }
  }
});

// has_hand_for_held_index(): no arm, or a disabled one, can't hold anything
world.events.on("tryPutInHand", (h: Mob, hand: number, result: { blocked: boolean }) => {
  if (!(h instanceof Carbon) || !h.bodyparts.length) return;
  const arm = getBodypart(h, hand === 0 ? "l_arm" : "r_arm");
  if (!arm || arm.disabled) result.blocked = true;
});

// The health analyzer's limb lines
world.events.on("healthScan", (m: Atom, lines: string[]) => {
  if (!(m instanceof Human)) return;
  const missing = [...m.missingLimbs];
  if (missing.length) lines.push(`<span class='danger'>Missing limbs: ${missing.map((l) => l.replace("l_", "left ").replace("r_", "right ")).join(", ")}.</span>`);
  const hurt: string[] = [];
  for (const BP of m.bodyparts) {
    if (BP.bruteDam + BP.burnDam < 1) continue;
    hurt.push(`${escapeHtml(BP.name)}${BP.status === BODYPART_ROBOTIC ? " (robotic)" : ""}: <font color='red'>${Math.round(BP.bruteDam)}</font>/<font color='#FF8000'>${Math.round(BP.burnDam)}</font>${BP.disabled ? " <span class='danger'>(disabled)</span>" : ""}`);
  }
  if (hurt.length) lines.push(`<span class='info'>Localized damage, brute/burn:</span><br>${hurt.join("<br>")}`);
});

/** change_bodypart_status() by zone: make a limb robotic (an augment) or organic again */
export function setLimbStatus(h: Carbon, zone: string, robotic: boolean, heal = false) {
  getBodypart(h, zone)?.changeBodypartStatus(robotic ? BODYPART_ROBOTIC : BODYPART_ORGANIC, heal, true);
}

// update_body(): a new species (or husking) changes how each attached limb looks
world.events.on("speciesChanged", (h: Human) => {
  for (const BP of h.bodyparts) BP.updateLimb();
});
