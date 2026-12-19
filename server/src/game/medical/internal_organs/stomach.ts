// The stomach (modules/surgery/organs/stomach.dm). A working stomach is what digests food (the species'
// handle_digestion()) and works through disgust; a damaged one can't keep a full meal down.
import { registerType } from "../../../engine/registry";
import { Human, type Carbon } from "../../mobs/human";
import { addMoodEvent, clearMoodEvent } from "../../mood";
import { Organ, STANDARD_ORGAN_HEALING, STANDARD_ORGAN_DECAY } from "../organs";
import { prob } from "../../util";

import { DISGUST_LEVEL_MAXEDOUT, DISGUST_LEVEL_DISGUSTED, DISGUST_LEVEL_VERYGROSS, DISGUST_LEVEL_GROSS } from "../../mobs/human";
export { DISGUST_LEVEL_MAXEDOUT, DISGUST_LEVEL_DISGUSTED, DISGUST_LEVEL_VERYGROSS, DISGUST_LEVEL_GROSS };

export class Stomach extends Organ {
  override type = "/obj/item/organ/stomach";
  override slot = "stomach";
  override healingFactor = STANDARD_ORGAN_HEALING;
  override decayFactor = STANDARD_ORGAN_DECAY;
  disgustMetabolism = 1;

  override onLife() {
    super.onLife();
    const H = this.owner;
    if (!(H instanceof Human)) return;
    if (!this.failing) H.species.handleDigestion(H);
    this.handleDisgust(H);
    if (this.damage < this.lowThreshold) return;
    const nutri = H.reagents.get("/datum/reagent/consumable/nutriment");
    if (nutri && prob((this.damage / 40) * nutri.volume * nutri.volume)) {
      H.vomit(this.damage);
      H.toChat("<span class='warning'>Your stomach reels in pain as you're incapable of holding down all that food!</span>");
    }
  }

  /** handle_disgust(): the worse they feel, the more likely they are to throw up */
  handleDisgust(H: Human) {
    if (H.disgust) {
      const pukeprob = 5 + 0.05 * H.disgust;
      if (H.disgust >= DISGUST_LEVEL_GROSS) {
        if (prob(10)) {
          H.stuttering += 1;
          H.confused += 2;
        }
        if (prob(10) && !H.stat) H.toChat("<span class='warning'>You feel kind of iffy...</span>");
        H.jitteriness = Math.max(H.jitteriness - 3, 0);
      }
      if (H.disgust >= DISGUST_LEVEL_VERYGROSS) {
        // It handles more than puking
        if (prob(pukeprob)) {
          H.confused += 2.5;
          H.stuttering += 1;
          H.vomit(10, false, true);
        }
        H.dizziness = Math.max(H.dizziness, 5);
      }
      if (H.disgust >= DISGUST_LEVEL_DISGUSTED && prob(25)) H.eyeBlurry = Math.max(H.eyeBlurry, 3);
      H.disgust = Math.max(0, Math.min(H.disgust - 0.5 * this.disgustMetabolism, DISGUST_LEVEL_MAXEDOUT));
    }
    if (H.disgust < DISGUST_LEVEL_GROSS) {
      H.clearAlert("disgust");
      clearMoodEvent(H, "disgust");
    } else if (H.disgust < DISGUST_LEVEL_VERYGROSS) {
      H.throwAlert("disgust", "/obj/screen/alert/gross");
      addMoodEvent(H, "disgust", "/datum/mood_event/gross");
    } else if (H.disgust < DISGUST_LEVEL_DISGUSTED) {
      H.throwAlert("disgust", "/obj/screen/alert/verygross");
      addMoodEvent(H, "disgust", "/datum/mood_event/verygross");
    } else {
      H.throwAlert("disgust", "/obj/screen/alert/disgusted");
      addMoodEvent(H, "disgust", "/datum/mood_event/disgusted");
    }
  }

  override remove(M: Carbon, special = false) {
    if (M instanceof Human) {
      M.clearAlert("disgust");
      clearMoodEvent(M, "disgust");
    }
    super.remove(M, special);
  }
}

registerType("/obj/item/organ/stomach", Stomach);
