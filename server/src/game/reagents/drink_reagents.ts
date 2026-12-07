// The soft drinks (modules/reagents/chemistry/reagents/drink_reagents.dm): juices, milk, coffee, tea and sodas. Most
// wake you up or cool you down; a few are made for one job.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Trait } from "../../engine/traits";
import { REM, registerReagent } from "./reagent";
import { ConsumableReagent } from "./food_reagents";
import type { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Monkey } from "../mobs/monkey";
import { healBodypartDamage } from "../mobs/bodyparts";
import { EYE_DAMAGE } from "../medical/internal_organs/eyes";
import { BODYTEMP_NORMAL, TEMPERATURE_DAMAGE_COEFFICIENT } from "../atmos/breathing";
import { mindOf } from "../mind";
import { prob, pick } from "../util";

/** MIMEDRINK_SILENCE_DURATION: ends up being 60 seconds given 1 tick every 2 seconds */
const MIMEDRINK_SILENCE_DURATION = 30;

/** /datum/reagent/consumable/orangejuice */
class OrangejuiceReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/orangejuice";

  override onMobLife(M: Carbon): void {
    if (M.getOxyLoss() && prob(30)) {
      M.adjustOxyLoss(-1, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(OrangejuiceReagent);

/** /datum/reagent/consumable/tomatojuice */
class TomatojuiceReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/tomatojuice";

  override onMobLife(M: Carbon): void {
    if (M.getFireLoss() && prob(20)) {
      healBodypartDamage(M, 0, 1, 0);
    }
    super.onMobLife(M);
  }
}
registerReagent(TomatojuiceReagent);

/** /datum/reagent/consumable/limejuice */
class LimejuiceReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/limejuice";

  override onMobLife(M: Carbon): void {
    if (M.getToxLoss() && prob(20)) {
      M.adjustToxLoss(-1 * REM, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(LimejuiceReagent);

/** /datum/reagent/consumable/carrotjuice */
class CarrotjuiceReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/carrotjuice";

  override onMobLife(M: Carbon): void {
    M.adjustBlurriness(-1);
    M.adjustBlindness(-1);
    if (this.currentCycle >= 21) {
      if (prob(this.currentCycle - 10)) {
        M.cureNearsighted(EYE_DAMAGE);
      }
    }
    super.onMobLife(M);
  }
}
registerReagent(CarrotjuiceReagent);

/** /datum/reagent/consumable/poisonberryjuice */
class PoisonberryjuiceReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/poisonberryjuice";

  override onMobLife(M: Carbon): void {
    M.adjustToxLoss(1, false);
    super.onMobLife(M);
  }
}
registerReagent(PoisonberryjuiceReagent);

/** /datum/reagent/consumable/banana */
class BananaReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/banana";

  override onMobLife(M: Carbon): void {
    if ((M instanceof Human && M.job === "Clown") || M instanceof Monkey) {
      healBodypartDamage(M, 1, 1, 0);
    }
    super.onMobLife(M);
  }
}
registerReagent(BananaReagent);

/** /datum/reagent/consumable/nothing */
class NothingReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/nothing";

  override onMobLife(M: Carbon): void {
    if (M instanceof Human && M.job === "Mime") {
      M.silent = Math.max(M.silent, MIMEDRINK_SILENCE_DURATION);
      healBodypartDamage(M, 1, 1, 0);
    }
    super.onMobLife(M);
  }
}
registerReagent(NothingReagent);

/** /datum/reagent/consumable/laughter */
class LaughterReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/laughter";

  override onMobLife(M: Carbon): void {
    M.emote("laugh");
    world.events.emit("moodEvent", M, "chemical_laughter", "chemical_laughter");
    super.onMobLife(M);
  }
}
registerReagent(LaughterReagent);

/** /datum/reagent/consumable/superlaughter */
class SuperlaughterReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/superlaughter";

  override onMobLife(M: Carbon): void {
    if (prob(30)) {
      M.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} bursts out into a fit of uncontrollable laughter!</span>`, "<span class='userdanger'>You burst out in a fit of uncontrollable laughter!</span>");
      M.stun(5);
      world.events.emit("moodEvent", M, "chemical_laughter", "chemical_superlaughter");
    }
    super.onMobLife(M);
  }
}
registerReagent(SuperlaughterReagent);

/** /datum/reagent/consumable/milk */
class MilkReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/milk";

  override onMobLife(M: Carbon): void {
    if (M.getBruteLoss() && prob(20)) {
      healBodypartDamage(M, 1, 0, 0);
    }
    if (this.holder!.has("/datum/reagent/consumable/capsaicin")) {
      this.holder!.remove("/datum/reagent/consumable/capsaicin", 2);
    }
    super.onMobLife(M);
  }
}
registerReagent(MilkReagent);

/** /datum/reagent/consumable/soymilk */
class SoymilkReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/soymilk";

  override onMobLife(M: Carbon): void {
    if (M.getBruteLoss() && prob(20)) {
      healBodypartDamage(M, 1, 0, 0);
    }
    super.onMobLife(M);
  }
}
registerReagent(SoymilkReagent);

/** /datum/reagent/consumable/cream */
class CreamReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/cream";

  override onMobLife(M: Carbon): void {
    if (M.getBruteLoss() && prob(20)) {
      healBodypartDamage(M, 1, 0, 0);
    }
    super.onMobLife(M);
  }
}
registerReagent(CreamReagent);

/** /datum/reagent/consumable/coffee */
class CoffeeReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/coffee";

  override overdoseProcess(M: Carbon): void {
    M.jitter(5);
    super.overdoseProcess(M);
  }

  override onMobLife(M: Carbon): void {
    M.dizziness = Math.max(0, M.dizziness - 5);
    M.drowsyness = Math.max(0, M.drowsyness - 3);
    M.adjustSleeping(-40);
    // 310.15 is the normal bodytemp.
    M.adjustBodytemperature(25 * TEMPERATURE_DAMAGE_COEFFICIENT, 0, BODYTEMP_NORMAL);
    if (this.holder!.has("/datum/reagent/consumable/frostoil")) {
      this.holder!.remove("/datum/reagent/consumable/frostoil", 5);
    }
    super.onMobLife(M);
  }
}
registerReagent(CoffeeReagent);

/** /datum/reagent/consumable/tea */
class TeaReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/tea";

  override onMobLife(M: Carbon): void {
    M.dizziness = Math.max(0, M.dizziness - 2);
    M.drowsyness = Math.max(0, M.drowsyness - 1);
    M.jitteriness = Math.max(0, M.jitteriness - 3);
    M.adjustSleeping(-20);
    if (M.getToxLoss() && prob(20)) {
      M.adjustToxLoss(-1, false);
    }
    M.adjustBodytemperature(20 * TEMPERATURE_DAMAGE_COEFFICIENT, 0, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(TeaReagent);

/** /datum/reagent/consumable/tea/arnold_palmer */
class ArnoldPalmerReagent extends TeaReagent {
  override type = "/datum/reagent/consumable/tea/arnold_palmer";

  override onMobLife(M: Carbon): void {
    if (prob(5)) {
      M.toChat(`<span class='notice'>${pick(["You remember to square your shoulders.", "You remember to keep your head down.", "You can't decide between squaring your shoulders and keeping your head down.", "You remember to relax.", "You think about how someday you'll get two strokes off your golf game."])}</span>`);
    }
    super.onMobLife(M);
  }
}
registerReagent(ArnoldPalmerReagent);

/** /datum/reagent/consumable/icecoffee */
class IcecoffeeReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/icecoffee";

  override onMobLife(M: Carbon): void {
    M.dizziness = Math.max(0, M.dizziness - 5);
    M.drowsyness = Math.max(0, M.drowsyness - 3);
    M.adjustSleeping(-40);
    M.adjustBodytemperature(-5 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    M.jitter(5);
    super.onMobLife(M);
  }
}
registerReagent(IcecoffeeReagent);

/** /datum/reagent/consumable/icetea */
class IceteaReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/icetea";

  override onMobLife(M: Carbon): void {
    M.dizziness = Math.max(0, M.dizziness - 2);
    M.drowsyness = Math.max(0, M.drowsyness - 1);
    M.adjustSleeping(-40);
    if (M.getToxLoss() && prob(20)) {
      M.adjustToxLoss(-1, false);
    }
    M.adjustBodytemperature(-5 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(IceteaReagent);

/** /datum/reagent/consumable/space_cola */
class SpaceColaReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/space_cola";

  override onMobLife(M: Carbon): void {
    M.drowsyness = Math.max(0, M.drowsyness - 5);
    M.adjustBodytemperature(-5 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(SpaceColaReagent);

/**
 * /datum/reagent/consumable/nuka_cola. Nerfed on purpose (#53): the original's speed boost, drugginess and heavy
 * jitters are gone, leaving a sugar rush
 */
class NukaColaReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/nuka_cola";

  override onMobLife(M: Carbon): void {
    M.jitteriness = Math.max(M.jitteriness, 5);
    M.dizziness += 1;
    M.adjustStaminaLoss(-1);
    if (prob(5)) {
      M.toChat("<span class='notice'>You feel a bit too wired.</span>");
    }
    super.onMobLife(M);
  }
}
registerReagent(NukaColaReagent);

/** /datum/reagent/consumable/grey_bull */
class GreyBullReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/grey_bull";

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.traits.add(Trait.ShockImmune, this.type);
  }

  override onMobEndMetabolize(L: Living): void {
    L.traits.delete(Trait.ShockImmune, this.type);
    super.onMobEndMetabolize(L);
  }

  override onMobLife(M: Carbon): void {
    M.jitter(20);
    M.dizziness += 1;
    M.drowsyness = 0;
    M.adjustSleeping(-40);
    M.adjustBodytemperature(-5 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(GreyBullReagent);

/** /datum/reagent/consumable/spacemountainwind */
class SpacemountainwindReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/spacemountainwind";

  override onMobLife(M: Carbon): void {
    M.drowsyness = Math.max(0, M.drowsyness - 7);
    M.adjustSleeping(-20);
    M.adjustBodytemperature(-5 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    M.jitter(5);
    super.onMobLife(M);
  }
}
registerReagent(SpacemountainwindReagent);

/** /datum/reagent/consumable/dr_gibb */
class DrGibbReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/dr_gibb";

  override onMobLife(M: Carbon): void {
    M.drowsyness = Math.max(0, M.drowsyness - 6);
    M.adjustBodytemperature(-5 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(DrGibbReagent);

/** /datum/reagent/consumable/space_up */
class SpaceUpReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/space_up";

  override onMobLife(M: Carbon): void {
    M.adjustBodytemperature(-8 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(SpaceUpReagent);

/** /datum/reagent/consumable/lemon_lime */
class LemonLimeReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/lemon_lime";

  override onMobLife(M: Carbon): void {
    M.adjustBodytemperature(-8 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(LemonLimeReagent);

/** /datum/reagent/consumable/pwr_game */
class PwrGameReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/pwr_game";

  override onMobLife(M: Carbon): void {
    M.adjustBodytemperature(-8 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(PwrGameReagent);

/** /datum/reagent/consumable/shamblers */
class ShamblersReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/shamblers";

  override onMobLife(M: Carbon): void {
    M.adjustBodytemperature(-8 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(ShamblersReagent);

/** /datum/reagent/consumable/sodawater */
class SodawaterReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/sodawater";

  override onMobLife(M: Carbon): void {
    M.dizziness = Math.max(0, M.dizziness - 5);
    M.drowsyness = Math.max(0, M.drowsyness - 3);
    M.adjustBodytemperature(-5 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(SodawaterReagent);

/** /datum/reagent/consumable/tonic */
class TonicReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/tonic";

  override onMobLife(M: Carbon): void {
    M.dizziness = Math.max(0, M.dizziness - 5);
    M.drowsyness = Math.max(0, M.drowsyness - 3);
    M.adjustSleeping(-40);
    M.adjustBodytemperature(-5 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(TonicReagent);

/** /datum/reagent/consumable/ice */
class IceReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/ice";

  override onMobLife(M: Carbon): void {
    M.adjustBodytemperature(-5 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(IceReagent);

/** /datum/reagent/consumable/soy_latte */
class SoyLatteReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/soy_latte";

  override onMobLife(M: Carbon): void {
    M.dizziness = Math.max(0, M.dizziness - 5);
    M.drowsyness = Math.max(0, M.drowsyness - 3);
    M.setSleeping(0);
    M.adjustBodytemperature(5 * TEMPERATURE_DAMAGE_COEFFICIENT, 0, BODYTEMP_NORMAL);
    M.jitter(5);
    if (M.getBruteLoss() && prob(20)) {
      healBodypartDamage(M, 1, 0, 0);
    }
    super.onMobLife(M);
  }
}
registerReagent(SoyLatteReagent);

/** /datum/reagent/consumable/cafe_latte */
class CafeLatteReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/cafe_latte";

  override onMobLife(M: Carbon): void {
    M.dizziness = Math.max(0, M.dizziness - 5);
    M.drowsyness = Math.max(0, M.drowsyness - 3);
    M.setSleeping(0);
    M.adjustBodytemperature(5 * TEMPERATURE_DAMAGE_COEFFICIENT, 0, BODYTEMP_NORMAL);
    M.jitter(5);
    if (M.getBruteLoss() && prob(20)) {
      healBodypartDamage(M, 1, 0, 0);
    }
    super.onMobLife(M);
  }
}
registerReagent(CafeLatteReagent);

/** /datum/reagent/consumable/doctor_delight */
class DoctorDelightReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/doctor_delight";

  override onMobLife(M: Carbon): void {
    M.adjustBruteLoss(-0.5, false);
    M.adjustFireLoss(-0.5, false);
    M.adjustToxLoss(-0.5, false);
    M.adjustOxyLoss(-0.5, false);
    if (M instanceof Human && M.nutrition && M.nutrition - 2 > 0) {
      if (!(M.mind && mindOf(M).assignedRole === "Medical Doctor")) { // Drains the nutrition of the holder. Not medical doctors though, since it's the Doctor's Delight!
        M.adjustNutrition(-2);
      }
    }
    super.onMobLife(M);
  }
}
registerReagent(DoctorDelightReagent);

/** /datum/reagent/consumable/grape_soda */
class GrapeSodaReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/grape_soda";

  override onMobLife(M: Carbon): void {
    M.adjustBodytemperature(-5 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(GrapeSodaReagent);

/** /datum/reagent/consumable/menthol */
class MentholReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/menthol";

  override onMobLife(L: Carbon): void {
    world.events.emit("applyStatus", L, "throat_soothed");
    super.onMobLife(L);
  }
}
registerReagent(MentholReagent);

/** /datum/reagent/consumable/cream_soda */
class CreamSodaReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/cream_soda";

  override onMobLife(M: Carbon): void {
    M.adjustBodytemperature(-5 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(CreamSodaReagent);

/** /datum/reagent/consumable/red_queen */
class RedQueenReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/red_queen";
  /** How much bigger or smaller it's made the drinker */
  currentSize = 1;

  override onMobLife(H: Carbon): void {
    if (prob(75)) {
      super.onMobLife(H);
    }
    const newsize = pick([0.5, 0.75, 1, 1.50, 2]);
    H.resize *= newsize / this.currentSize;
    this.currentSize = newsize;
    if (prob(40)) {
      H.emote("sneeze");
    }
    super.onMobLife(H);
  }

  override onMobEndMetabolize(M: Living): void {
    M.resize /= this.currentSize;
    super.onMobEndMetabolize(M);
  }
}
registerReagent(RedQueenReagent);

