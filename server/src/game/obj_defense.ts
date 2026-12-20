// obj_defense.dm's fire and acid: SSfire_burning burns what's alight, SSacid eats at what has acid on it, and
// items.dm's attack_hand() checks for carbons picking up something burning or acid-covered
import { Master, Subsystem } from "../controllers/master";
import { Obj, FIRE_PROOF, ON_FIRE, UNACIDABLE, ACID_PROOF, ACID_OVERLAY } from "../engine/obj";
import { Item } from "../engine/item";
import type { Mob } from "../engine/mob";
import { Trait } from "../engine/traits";
import { Carbon, Human } from "./mobs/human";

/** SSfire_burning: twenty fire damage every two seconds to whatever is still alight, and fireproof things go out */
class FireBurningSubsystem extends Subsystem {
  override name = "fire_burning";
  override wait = 2000;
  override priority = 40;
  override fire() {
    for (const O of [...Obj.burning].reverse()) {
      if (O.destroyed) {
        Obj.burning.delete(O);
        continue;
      }
      // in case an object is extinguished while still in currentrun
      if (O.resistanceFlags & ON_FIRE) {
        if (!(O.resistanceFlags & FIRE_PROOF)) O.takeDamage(20, "burn", "fire", false);
        else O.extinguish();
      }
    }
  }
}

/** SSacid: acid_processing() on everything with acid on it, until it runs out */
class AcidSubsystem extends Subsystem {
  override name = "acid";
  override wait = 2000;
  override priority = 40;
  override fire() {
    for (const O of [...Obj.acidProcessing].reverse()) {
      if (O.destroyed) {
        Obj.acidProcessing.delete(O);
        continue;
      }
      if (!(O.acidLevel && O.acidProcessing())) {
        O.cutOverlay(ACID_OVERLAY);
        Obj.acidProcessing.delete(O);
      }
    }
  }
}

export const SSfireBurning = Master.add(new FireBurningSubsystem());
export const SSacid = Master.add(new AcidSubsystem());

/** carbon/var/gloves: only humans wear any */
const glovesOf = (C: Carbon) => (C instanceof Human ? C.slots.gloves : null) as (Item & { maxHeatProtectionTemperature?: number }) | null | undefined;

/** attack_hand(): a non-carbon, heat-proof gloves, or heat resistance can handle something burning */
Item.canHandleHot = (user: Mob) => {
  if (!(user instanceof Carbon)) return true;
  const gloves = glovesOf(user);
  if (gloves && (gloves.maxHeatProtectionTemperature ?? 0) > 360) return true;
  return user.hasTrait(Trait.ResistHeat) || user.hasTrait(Trait.ResistHeatHands);
};
/** attack_hand(): a carbon without acid-proof gloves */
Item.acidReachesHand = (user: Mob) => {
  if (!(user instanceof Carbon)) return false;
  const gloves = glovesOf(user);
  return !gloves || !(gloves.resistanceFlags & (UNACIDABLE | ACID_PROOF));
};
/** 5 burn damage to the arm of the active hand */
Item.burnActiveArm = (user: Mob) => {
  if (!(user instanceof Carbon)) return;
  const affecting = user.getBodypart(user.activeHand === 0 ? "l_arm" : "r_arm");
  // 5 burn damage; update_damage_overlays() redraws the body
  if (affecting?.receiveDamage(0, 5)) user.updateIcon();
};
