// The aftermath of a weapon hit on a human (species.dm spec_attacked_by). A heavy brute hit bloodies the weapon and,
// sometimes, the floor, the attacker and the victim's clothes. A blunt blow to a poorly armoured head knocks the
// victim senseless and hurts their brain, and can knock a revolutionary back to their senses. One to the chest can
// knock them down.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { Human, HIT_APPENDS } from "../mobs/human";
import { getBodypart, checkZone, BODYPART_ORGANIC, BODY_ZONE_HEAD, BODY_ZONE_CHEST } from "../mobs/bodyparts";
import { addBloodDNA, bloodOf } from "../forensics";
import { addSplatterFloor } from "../objects/cleanables";
import { adjustOrganLoss } from "../medical/organs";
import { gainTrauma } from "../medical/traumas";
import { Revolutionary } from "../antag/revolution";
import { prob } from "../util";

/** The worn items a bloody hit to this area stains, and the chance for each */
const BLOODIED_SLOTS: Record<string, [string, number][]> = {
  [BODY_ZONE_HEAD]: [["wear_mask", 100], ["head", 100], ["glasses", 33]],
  [BODY_ZONE_CHEST]: [["wear_suit", 100], ["w_uniform", 100]],
};

function blunt(I: Item): boolean {
  return I.sharpness <= 0;
}

/** The head: brain damage, being knocked senseless, a concussion, and rev deconversion through blunt trauma */
function headTrauma(H: Human, I: Item, user: Mob, armorBlock: number): void {
  if (!blunt(I) || armorBlock >= 50) return;
  if (prob(I.force)) {
    adjustOrganLoss(H, "brain", 20);
    if (H.stat === Stat.Conscious) {
      H.visibleMessage(`<span class='danger'>${e(H.name)} is knocked senseless!</span>`, "<span class='userdanger'>You're knocked senseless!</span>", undefined, H);
      H.confused = Math.max(H.confused, 20);
      H.blurEyes(10);
    }
    if (prob(10)) gainTrauma(H, "/datum/brain_trauma/mild/concussion");
  } else {
    adjustOrganLoss(H, "brain", I.force * 0.2);
  }
  if (H.mind && H.stat === Stat.Conscious && H !== user && prob(I.force + (100 - H.health) * 0.5)) {
    H.mind.hasAntagDatum(Revolutionary)?.removeRevolutionary(false, user);
  }
}

/** The chest: knocked down, less so through armour */
function chestTrauma(H: Human, I: Item, armorBlock: number): void {
  if (H.stat !== Stat.Conscious || !blunt(I) || armorBlock >= 50 || !prob(I.force)) return;
  H.visibleMessage(`<span class='danger'>${e(H.name)} is knocked down!</span>`, "<span class='userdanger'>You're knocked down!</span>", undefined, H);
  // apply_effect(60, EFFECT_KNOCKDOWN, armor_block)
  const hitPercent = (100 - armorBlock) / 100;
  if (hitPercent > 0) H.knockdown(60 * hitPercent);
}

world.events.on("meleeHit", (H: Mob, I: Item, user: Mob, zone: string) => {
  if (!(H instanceof Human) || !I.force || I.damtype !== "brute" || !prob(25 + I.force * 2)) return;
  const affecting = getBodypart(H, checkZone(zone)) ?? H.bodyparts[0];
  if (!affecting) return;
  const armor = H.getArmor(affecting.bodyZone, "melee");
  const armorBlock = Math.min(90, armor > 0 && I.armourPenetration ? Math.max(0, armor - I.armourPenetration) : armor);
  const blood = bloodOf(H);
  let bloody = false;
  if (affecting.status === BODYPART_ORGANIC) {
    // The weapon gets bloody, not the person
    addBloodDNA(I, blood);
    if (prob(I.force * 2)) {
      bloody = true;
      const location = H.loc;
      if (location?.isType("/turf")) addSplatterFloor(H, H.getTurf());
      if (user.getTurf() && H.getTurf() && Math.max(Math.abs(user.x - H.x), Math.abs(user.y - H.y)) <= 1) addBloodDNA(user, blood);
    }
  }
  if (affecting.bodyZone === BODY_ZONE_HEAD) headTrauma(H, I, user, armorBlock);
  else if (affecting.bodyZone === BODY_ZONE_CHEST) chestTrauma(H, I, armorBlock);
  if (bloody) {
    for (const [slot, chance] of BLOODIED_SLOTS[affecting.bodyZone] ?? []) {
      const worn = H.getSlot(slot);
      if (worn && prob(chance)) addBloodDNA(worn, blood);
    }
  }
  if (I.force > 10 || (I.force >= 5 && prob(33))) world.events.emit("forcesay", H, HIT_APPENDS);
});
