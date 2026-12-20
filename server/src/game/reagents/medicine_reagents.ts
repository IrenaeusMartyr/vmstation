// /datum/reagent/medicine (modules/reagents/chemistry/reagents/medicine_reagents.dm): medicines stay in the body
// longer the better the patient's metabolism.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat } from "../../engine/mob";
import { Trait, GENERIC_TRAIT, SPECIES_TRAIT, ROUNDSTART_TRAIT, ORGAN_TRAIT } from "../../engine/traits";
import { Reagent, ReagentMethod, REM, REAGENTS_METABOLISM, registerReagent, type ReagentMob } from "./reagent";
import { ON_FOOT, Living } from "../mobs/living";
import { Carbon, Human, BLOOD_VOLUME_NORMAL } from "../mobs/human";
import { healBodypartDamage } from "../mobs/bodyparts";
import { getOrgan, organs } from "../medical/organs";
import { moodOf, SANITY_NEUTRAL } from "../mood";
import { EYE_DAMAGE } from "../medical/internal_organs/eyes";
import { BODYTEMP_NORMAL, BODYTEMP_HEAT_DAMAGE_LIMIT, TEMPERATURE_DAMAGE_COEFFICIENT } from "../atmos/breathing";
import { T0C } from "../atmos/gas";
import { diseasesOf, forceContractDisease, makeDisease, DISEASE_SEVERITY_POSITIVE } from "../disease/disease";
import { restoreEars } from "../medical/internal_organs/ears";
import { surgeriesOf } from "../medical/surgery";
import { gainTrauma, cureTrauma, cureTraumaType, cureAllTraumas, TRAUMA_RESILIENCE_BASIC, TRAUMA_RESILIENCE_MAGIC, TRAUMA_RESILIENCE_ABSOLUTE, type BrainTrauma } from "../medical/traumas";
import { prob, rand, pick } from "../util";
import { ToxinReagent } from "./toxin_reagents";
import { DrugReagent } from "./drug_reagents";
import { hasDNA, getDNA } from "../genetics/dna";
import { MUT_NORMAL, MUT_EXTRA } from "../genetics/mutation";
import { isHellbound } from "../antag/devil";
import { ghostOf } from "../mobs/observer";
import { log, LogCategory } from "../../log";

/** PERF_BASE_DAMAGE: perfluorodecalin's toxin damage */
const PERF_BASE_DAMAGE = 0.5;
/** RAD_MOB_SAFE: how much stored radiation a mob can have with no ill effects */
const RAD_MOB_SAFE = 500;

export class MedicineReagent extends Reagent {
  override type = "/datum/reagent/medicine";
  override name = "Medicine";
  override tasteDescription = "bitterness";

  override onMobLife(M: ReagentMob): void {
    this.currentCycle++;
    this.holder?.remove(this.type, this.metabolizationRate / (M.metabolismEfficiency ?? 1));
  }
}

registerReagent(MedicineReagent);

/** /datum/reagent/medicine/leporazine */
class LeporazineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/leporazine";

  override onMobLife(M: Carbon): void {
    if (M.bodytemperature > BODYTEMP_NORMAL) {
      M.adjustBodytemperature(-40 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    } else if (M.bodytemperature < (BODYTEMP_NORMAL + 1)) {
      M.adjustBodytemperature(40 * TEMPERATURE_DAMAGE_COEFFICIENT, 0, BODYTEMP_NORMAL);
    }
    super.onMobLife(M);
  }
}
registerReagent(LeporazineReagent);

/** /datum/reagent/medicine/adminordrazine */
class AdminordrazineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/adminordrazine";

  override onMobLife(M: Carbon): void {
    M.reagents.removeAllType("/datum/reagent/toxin", 5 * REM, false, true);
    M.setCloneLoss(0, false);
    M.setOxyLoss(0, false);
    M.radiation = 0;
    healBodypartDamage(M, 5, 5);
    M.adjustToxLoss(-5, false, true);
    M.hallucination = 0;
    M.traits.removeAllExcept([SPECIES_TRAIT, ROUNDSTART_TRAIT, ORGAN_TRAIT]);
    M.setBlurriness(0);
    M.setBlindness(0);
    M.setKnockdown(0);
    M.setStun(0);
    M.setUnconscious(0);
    M.setParalyzed(0);
    M.setImmobilized(0);
    M.silent = 0;
    M.dizziness = 0;
    M.disgust = 0;
    M.drowsyness = 0;
    M.stuttering = 0;
    M.slurring = 0;
    M.confused = 0;
    M.setSleeping(0);
    M.jitteriness = 0;
    if (M.bloodVolume < BLOOD_VOLUME_NORMAL) {
      M.bloodVolume = BLOOD_VOLUME_NORMAL;
    }
    if (M instanceof Human) cureAllTraumas(M, TRAUMA_RESILIENCE_MAGIC);
    for (const O of organs(M)) O.setDamage(0);
    for (const D of [...diseasesOf(M)]) {
      if (D.severity === DISEASE_SEVERITY_POSITIVE) continue;
      D.cure();
    }
    super.onMobLife(M);
  }
}
registerReagent(AdminordrazineReagent);

/** /datum/reagent/medicine/synaptizine */
class SynaptizineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/synaptizine";

  override onMobLife(M: Carbon): void {
    M.drowsyness = Math.max(M.drowsyness - 5, 0);
    M.adjustStun(-20);
    M.adjustKnockdown(-20);
    M.adjustUnconscious(-20);
    M.adjustImmobilized(-20);
    M.adjustParalyzed(-20);
    if (this.holder!.has("/datum/reagent/toxin/mindbreaker")) {
      this.holder!.remove("/datum/reagent/toxin/mindbreaker", 5);
    }
    M.hallucination = Math.max(0, M.hallucination - 10);
    if (prob(30)) {
      M.adjustToxLoss(1, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(SynaptizineReagent);

/** /datum/reagent/medicine/synaphydramine */
class SynaphydramineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/synaphydramine";

  override onMobLife(M: Carbon): void {
    M.drowsyness = Math.max(M.drowsyness - 5, 0);
    if (this.holder!.has("/datum/reagent/toxin/mindbreaker")) {
      this.holder!.remove("/datum/reagent/toxin/mindbreaker", 5);
    }
    if (this.holder!.has("/datum/reagent/toxin/histamine")) {
      this.holder!.remove("/datum/reagent/toxin/histamine", 5);
    }
    M.hallucination = Math.max(0, M.hallucination - 10);
    if (prob(30)) {
      M.adjustToxLoss(1, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(SynaphydramineReagent);

/** /datum/reagent/medicine/inacusiate */
class InacusiateReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/inacusiate";

  override onMobLife(M: Carbon): void {
    restoreEars(M);
    super.onMobLife(M);
  }
}
registerReagent(InacusiateReagent);

/** /datum/reagent/medicine/cryoxadone */
class CryoxadoneReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/cryoxadone";

  override onMobLife(M: Carbon): void {
    const power = -0.00003 * (M.bodytemperature ** 2) + 3;
    if (M.bodytemperature < T0C) {
      M.adjustOxyLoss(-3 * power, false);
      M.adjustBruteLoss(-power, false);
      M.adjustFireLoss(-power, false);
      M.adjustToxLoss(-power, false, true); // heals TOXINLOVERs
      M.adjustCloneLoss(-power, false);
      M.traits.delete(Trait.Disfigured, GENERIC_TRAIT); // fixes common causes for disfiguration
    }
    this.metabolizationRate = REAGENTS_METABOLISM * (0.00001 * (M.bodytemperature ** 2) + 0.5);
    super.onMobLife(M);
  }
}
registerReagent(CryoxadoneReagent);

/** /datum/reagent/medicine/clonexadone */
class ClonexadoneReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/clonexadone";

  override onMobLife(M: Carbon): void {
    if (M.bodytemperature < T0C) {
      M.adjustCloneLoss(0.00006 * (M.bodytemperature ** 2) - 6, false);
      M.traits.delete(Trait.Disfigured, GENERIC_TRAIT);
    }
    this.metabolizationRate = REAGENTS_METABOLISM * (0.000015 * (M.bodytemperature ** 2) + 0.75);
    super.onMobLife(M);
  }
}
registerReagent(ClonexadoneReagent);

/** /datum/reagent/medicine/pyroxadone */
class PyroxadoneReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/pyroxadone";

  override onMobLife(M: Carbon): void {
    if (M.bodytemperature > BODYTEMP_HEAT_DAMAGE_LIMIT) {
      let power = 0;
      if (M.bodytemperature <= 400) power = 2;
      else if (M.bodytemperature <= 460) power = 3;
      else power = 5;
      if (M.onFire) {
        power *= 2;
      }
      M.adjustOxyLoss(-2 * power, false);
      M.adjustBruteLoss(-power, false);
      M.adjustFireLoss(-1.5 * power, false);
      M.adjustToxLoss(-power, false, true);
      M.adjustCloneLoss(-power, false);
      M.traits.delete(Trait.Disfigured, GENERIC_TRAIT);
    }
    super.onMobLife(M);
  }
}
registerReagent(PyroxadoneReagent);

/** /datum/reagent/medicine/rezadone */
class RezadoneReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/rezadone";

  override onMobLife(M: Carbon): void {
    M.setCloneLoss(0); // Rezadone is almost never used in favor of cryoxadone. Hopefully this will change that.
    healBodypartDamage(M, 1, 1);
    M.traits.delete(Trait.Disfigured, GENERIC_TRAIT);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustToxLoss(1, false);
    M.dizzy(5);
    M.jitter(5);
    super.overdoseProcess(M);
  }
}
registerReagent(RezadoneReagent);

/** /datum/reagent/medicine/silver_sulfadiazine */
class SilverSulfadiazineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/silver_sulfadiazine";

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (M instanceof Carbon && M.stat !== Stat.Dead) {
      if ([ReagentMethod.Ingest, ReagentMethod.Vapor, ReagentMethod.Inject].includes(method)) {
        M.adjustToxLoss(0.5 * reacVolume);
        if (showMessage) {
          M.toChat("<span class='warning'>You don't feel so good...</span>");
        }
      } else if (M.getFireLoss()) {
        M.adjustFireLoss(-reacVolume);
        if (showMessage) {
          M.toChat("<span class='danger'>You feel your burns healing! It stings like hell!</span>");
        }
        M.emote("scream");
        world.events.emit("moodEvent", M, "painful_medicine", "painful_medicine");
      }
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }

  override onMobLife(M: Carbon): void {
    M.adjustFireLoss(-2 * REM, false);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustFireLoss(2.5 * REM, false);
    M.adjustToxLoss(0.5, false);
    super.overdoseProcess(M);
  }
}
registerReagent(SilverSulfadiazineReagent);

/** /datum/reagent/medicine/oxandrolone */
class OxandroloneReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/oxandrolone";

  override onMobLife(M: Carbon): void {
    if (M.getFireLoss() > 25) {
      M.adjustFireLoss(-4 * REM, false); // Twice as effective as silver sulfadiazine for severe burns
    } else {
      M.adjustFireLoss(-0.5 * REM, false); // But only a quarter as effective for more minor ones
    }
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    if (M.getFireLoss()) { // It only makes existing burns worse
      M.adjustFireLoss(4.5 * REM, false); // it's going to be healing either 4 or 0.5
    }
    super.overdoseProcess(M);
  }
}
registerReagent(OxandroloneReagent);

/** /datum/reagent/medicine/styptic_powder */
class StypticPowderReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/styptic_powder";

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (M instanceof Carbon && M.stat !== Stat.Dead) {
      if ([ReagentMethod.Ingest, ReagentMethod.Vapor, ReagentMethod.Inject].includes(method)) {
        M.adjustToxLoss(0.5 * reacVolume);
        if (showMessage) {
          M.toChat("<span class='warning'>You don't feel so good...</span>");
        }
      } else if (M.getBruteLoss()) {
        M.adjustBruteLoss(-reacVolume);
        if (showMessage) {
          M.toChat("<span class='danger'>You feel your bruises healing! It stings like hell!</span>");
        }
        M.emote("scream");
        world.events.emit("moodEvent", M, "painful_medicine", "painful_medicine");
      }
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }

  override onMobLife(M: Carbon): void {
    M.adjustBruteLoss(-2 * REM, false);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustBruteLoss(2.5 * REM, false);
    M.adjustToxLoss(0.5, false);
    super.overdoseProcess(M);
  }
}
registerReagent(StypticPowderReagent);

/** /datum/reagent/medicine/salglu_solution */
class SalgluSolutionReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/salglu_solution";
  lastAdded = 0;
  /** So that normal blood regeneration can continue with salglu active */
  maximumReachable = BLOOD_VOLUME_NORMAL - 10;

  override onMobLife(M: Carbon): void {
    if (this.lastAdded) {
      M.bloodVolume -= this.lastAdded;
      this.lastAdded = 0;
    }
    if (M.bloodVolume < this.maximumReachable) { // Can only up to double your effective blood level.
      const amountToAdd = Math.min(M.bloodVolume, this.volume * 5);
      const newBloodLevel = Math.min(M.bloodVolume + amountToAdd, this.maximumReachable);
      this.lastAdded = newBloodLevel - M.bloodVolume;
      M.bloodVolume = newBloodLevel;
    }
    if (prob(33)) {
      M.adjustBruteLoss(-0.5 * REM, false);
      M.adjustFireLoss(-0.5 * REM, false);
    }
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    if (prob(3)) {
      M.toChat("<span class='warning'>You feel salty.</span>");
      this.holder!.add("/datum/reagent/consumable/sodiumchloride", 1);
      this.holder!.remove("/datum/reagent/medicine/salglu_solution", 0.5);
    } else if (prob(3)) {
      M.toChat("<span class='warning'>You feel sweet.</span>");
      this.holder!.add("/datum/reagent/consumable/sugar", 1);
      this.holder!.remove("/datum/reagent/medicine/salglu_solution", 0.5);
    }
    if (prob(33)) {
      M.adjustBruteLoss(0.5 * REM, false);
      M.adjustFireLoss(0.5 * REM, false);
    }
    super.overdoseProcess(M);
  }
}
registerReagent(SalgluSolutionReagent);

/** /datum/reagent/medicine/mine_salve */
class MineSalveReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/mine_salve";

  override onMobLife(C: Carbon): void {
    C.screwyHud = "healthy";
    C.adjustBruteLoss(-0.25 * REM, false);
    C.adjustFireLoss(-0.25 * REM, false);
    super.onMobLife(C);
  }

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (M instanceof Carbon && M.stat !== Stat.Dead) {
      if ([ReagentMethod.Ingest, ReagentMethod.Vapor, ReagentMethod.Inject].includes(method)) {
        if (M instanceof Human) M.adjustNutrition(-5);
        if (showMessage) {
          M.toChat("<span class='warning'>Your stomach feels empty and cramps!</span>");
        }
      } else {
        // +10% success probability on each step, useful while operating in less-than-perfect conditions
        for (const S of surgeriesOf(M)) S.successMultiplier = Math.max(0.1, S.successMultiplier);
        if (showMessage) {
          M.toChat("<span class='danger'>You feel your wounds fade away to nothing!</span>");
        }
      }
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }

  override onMobEndMetabolize(M: Living): void {
    if (M instanceof Carbon) M.screwyHud = "";
    super.onMobEndMetabolize(M);
  }
}
registerReagent(MineSalveReagent);

/** /datum/reagent/medicine/synthflesh */
class SynthfleshReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/synthflesh";

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (M instanceof Carbon) {
      if (M.stat === Stat.Dead) showMessage = false;
      if ([ReagentMethod.Patch, ReagentMethod.Touch].includes(method)) {
        M.adjustBruteLoss(-1.25 * reacVolume);
        M.adjustFireLoss(-1.25 * reacVolume);
        if (showMessage) {
          M.toChat("<span class='danger'>You feel your burns and bruises healing! It stings like hell!</span>");
        }
        world.events.emit("moodEvent", M, "painful_medicine", "painful_medicine");
      }
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }
}
registerReagent(SynthfleshReagent);

/** /datum/reagent/medicine/charcoal */
class CharcoalReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/charcoal";

  override onMobLife(M: Carbon): void {
    M.adjustToxLoss(-2 * REM, false);
    for (const R of [...M.reagents.list]) {
      if (R !== this) {
        M.reagents.remove(R.type, 1);
      }
    }
    super.onMobLife(M);
  }

  override onTransfer(A: Atom | null, method: ReagentMethod, volume: number): void {
    // The atom, not the charcoal
    if (method === ReagentMethod.Ingest || !(A instanceof Carbon)) return;
    // We really should not be injecting an insoluble granular material
    A.reagents.remove("/datum/reagent/medicine/charcoal", this.volume);
    A.reagents.add("/datum/reagent/carbon", this.volume); // Its pores would get clogged with gunk anyway.
    super.onTransfer(A, method, volume);
  }
}
registerReagent(CharcoalReagent);

/** /datum/reagent/medicine/omnizine */
class OmnizineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/omnizine";

  override onMobLife(M: Carbon): void {
    M.adjustToxLoss(-0.5 * REM, false);
    M.adjustOxyLoss(-0.5 * REM, false);
    M.adjustBruteLoss(-0.5 * REM, false);
    M.adjustFireLoss(-0.5 * REM, false);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustToxLoss(1.5 * REM, false);
    M.adjustOxyLoss(1.5 * REM, false);
    M.adjustBruteLoss(1.5 * REM, false);
    M.adjustFireLoss(1.5 * REM, false);
    super.overdoseProcess(M);
  }
}
registerReagent(OmnizineReagent);

/** /datum/reagent/medicine/calomel */
class CalomelReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/calomel";

  override onMobLife(M: Carbon): void {
    for (const R of [...M.reagents.list]) {
      if (R !== this) {
        M.reagents.remove(R.type, 2.5);
      }
    }
    if (M.health > 20) {
      M.adjustToxLoss(2.5 * REM, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(CalomelReagent);

/** /datum/reagent/medicine/potass_iodide */
class PotassIodideReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/potass_iodide";

  override onMobLife(M: Carbon): void {
    if (M.radiation > 0) {
      M.radiation -= Math.min(M.radiation, 8);
    }
    super.onMobLife(M);
  }
}
registerReagent(PotassIodideReagent);

/** /datum/reagent/medicine/pen_acid */
class PenAcidReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/pen_acid";

  override onMobLife(M: Carbon): void {
    M.radiation -= Math.max(M.radiation - RAD_MOB_SAFE, 0) / 50;
    M.adjustToxLoss(-2 * REM, false);
    for (const R of [...M.reagents.list]) {
      if (R !== this) {
        M.reagents.remove(R.type, 2);
      }
    }
    super.onMobLife(M);
  }
}
registerReagent(PenAcidReagent);

/** /datum/reagent/medicine/sal_acid */
class SalAcidReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/sal_acid";

  override onMobLife(M: Carbon): void {
    if (M.getBruteLoss() > 25) {
      M.adjustBruteLoss(-4 * REM, false); // Twice as effective as styptic powder for severe bruising
    } else {
      M.adjustBruteLoss(-0.5 * REM, false); // But only a quarter as effective for more minor ones
    }
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    if (M.getBruteLoss()) { // It only makes existing bruises worse
      M.adjustBruteLoss(4.5 * REM, false); // it's going to be healing either 4 or 0.5
    }
    super.overdoseProcess(M);
  }
}
registerReagent(SalAcidReagent);

/** /datum/reagent/medicine/salbutamol */
class SalbutamolReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/salbutamol";

  override onMobLife(M: Carbon): void {
    M.adjustOxyLoss(-3 * REM, false);
    if (M.losebreath >= 4) {
      M.losebreath -= 2;
    }
    super.onMobLife(M);
  }
}
registerReagent(SalbutamolReagent);

/** /datum/reagent/medicine/perfluorodecalin */
class PerfluorodecalinReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/perfluorodecalin";

  override onMobLife(M: Carbon): void {
    let oxycalc = 2.5 * REM * this.currentCycle;
    if (!this.overdosed) {
      oxycalc = Math.min(oxycalc, M.getOxyLoss() + PERF_BASE_DAMAGE); // if NOT overdosing, we lower our toxdamage to only the damage we actually healed with a minimum of 0.5. IE if we only heal 10 oxygen damage but we COULD have healed 20, we will only take toxdamage for the 10. We would take the toxdamage for the extra 10 if we were overdosing.
    }
    M.adjustOxyLoss(-oxycalc, false);
    M.adjustToxLoss(oxycalc / 2.5, false);
    if (prob(this.currentCycle) && M.losebreath) {
      M.losebreath--;
    }
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    this.metabolizationRate += 1;
    super.overdoseProcess(M);
  }
}
registerReagent(PerfluorodecalinReagent);

/** /datum/reagent/medicine/ephedrine */
class EphedrineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/ephedrine";

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.addMovespeedModifier(this.type, -0.85, ON_FOOT);
  }

  override onMobEndMetabolize(L: Living): void {
    L.removeMovespeedModifier(this.type);
    super.onMobEndMetabolize(L);
  }

  override onMobLife(M: Carbon): void {
    if (prob(20) && M instanceof Carbon) {
      const I = M.getActiveHeld();
      if (I && M.dropItem(I)) {
        M.toChat("<span class='notice'>Your hands spaz out and you drop what you were holding!</span>");
        M.jitter(10);
      }
    }
    M.adjustAllImmobility(-20);
    M.adjustStaminaLoss(-1 * REM, false);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    if (prob(2) && M instanceof Carbon) {
      forceContractDisease(M, makeDisease("/datum/disease/heart_failure"));
      M.toChat("<span class='userdanger'>You're pretty sure you just felt your heart stop for a second there..</span>");
      M.playSoundLocal("sound/effects/singlebeat.ogg", 100);
    }
    if (prob(7)) {
      M.toChat(`<span class='notice'>${pick(["Your head pounds.", "You feel a tight pain in your chest.", "You find it hard to stay still.", "You feel your heart practically beating out of your chest."])}</span>`);
    }
    if (prob(33)) {
      M.adjustToxLoss(1 * REM, false);
      M.losebreath++;
    }
  }

  override addictionActStage1(M: Carbon): void {
    if (prob(3) && M instanceof Carbon) {
      M.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} starts having a seizure!</span>`, "<span class='userdanger'>You have a seizure!</span>");
      M.unconscious(10000);
      M.jitter(350);
    }
    if (prob(33)) {
      M.adjustToxLoss(2 * REM, false);
      M.losebreath += 2;
    }
    super.addictionActStage1(M);
  }

  override addictionActStage2(M: Carbon): void {
    if (prob(6) && M instanceof Carbon) {
      M.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} starts having a seizure!</span>`, "<span class='userdanger'>You have a seizure!</span>");
      M.unconscious(10000);
      M.jitter(350);
    }
    if (prob(33)) {
      M.adjustToxLoss(3 * REM, false);
      M.losebreath += 3;
    }
    super.addictionActStage2(M);
  }

  override addictionActStage3(M: Carbon): void {
    if (prob(12) && M instanceof Carbon) {
      M.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} starts having a seizure!</span>`, "<span class='userdanger'>You have a seizure!</span>");
      M.unconscious(10000);
      M.jitter(350);
    }
    if (prob(33)) {
      M.adjustToxLoss(4 * REM, false);
      M.losebreath += 4;
    }
    super.addictionActStage3(M);
  }

  override addictionActStage4(M: Carbon): void {
    if (prob(24) && M instanceof Carbon) {
      M.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} starts having a seizure!</span>`, "<span class='userdanger'>You have a seizure!</span>");
      M.unconscious(10000);
      M.jitter(350);
    }
    if (prob(33)) {
      M.adjustToxLoss(5 * REM, false);
      M.losebreath += 5;
    }
    super.addictionActStage4(M);
  }
}
registerReagent(EphedrineReagent);

/** /datum/reagent/medicine/diphenhydramine */
class DiphenhydramineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/diphenhydramine";

  override onMobLife(M: Carbon): void {
    if (prob(10)) {
      M.drowsyness += 1;
    }
    M.jitteriness -= 1;
    M.reagents.remove("/datum/reagent/toxin/histamine", 3);
    super.onMobLife(M);
  }
}
registerReagent(DiphenhydramineReagent);

/** /datum/reagent/medicine/morphine */
class MorphineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/morphine";

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.ignoreSlowdown(this.type);
  }

  override onMobEndMetabolize(L: Living): void {
    L.unignoreSlowdown(this.type);
    super.onMobEndMetabolize(L);
  }

  override onMobLife(M: Carbon): void {
    if (this.currentCycle >= 5) {
      world.events.emit("moodEvent", M, "numb", "narcotic_medium", this.name);
    }
    if (this.currentCycle === 11) M.toChat("<span class='warning'>You start to feel tired...</span>");
    else if (this.currentCycle >= 12 && this.currentCycle <= 24) M.drowsyness += 1;
    else if (this.currentCycle >= 24) M.sleeping(4000);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    if (prob(33)) {
      M.dropAllHeld();
      M.dizzy(2);
      M.jitter(2);
    }
    super.overdoseProcess(M);
  }

  override addictionActStage1(M: Carbon): void {
    if (prob(33)) {
      M.dropAllHeld();
      M.jitter(2);
    }
    super.addictionActStage1(M);
  }

  override addictionActStage2(M: Carbon): void {
    if (prob(33)) {
      M.dropAllHeld();
      M.adjustToxLoss(1 * REM, false);
      M.dizzy(3);
      M.jitter(3);
    }
    super.addictionActStage2(M);
  }

  override addictionActStage3(M: Carbon): void {
    if (prob(33)) {
      M.dropAllHeld();
      M.adjustToxLoss(2 * REM, false);
      M.dizzy(4);
      M.jitter(4);
    }
    super.addictionActStage3(M);
  }

  override addictionActStage4(M: Carbon): void {
    if (prob(33)) {
      M.dropAllHeld();
      M.adjustToxLoss(3 * REM, false);
      M.dizzy(5);
      M.jitter(5);
    }
    super.addictionActStage4(M);
  }
}
registerReagent(MorphineReagent);

/** /datum/reagent/medicine/oculine */
class OculineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/oculine";

  override onMobLife(M: Carbon): void {
    const eyes = getOrgan(M, "eye_sight");
    if (!eyes) return;
    eyes.applyDamage(-2);
    if (M.traits.hasFrom(Trait.Blind, EYE_DAMAGE)) {
      if (prob(20)) {
        M.toChat("<span class='warning'>Your vision slowly returns...</span>");
        M.cureBlind(EYE_DAMAGE);
        M.cureNearsighted(EYE_DAMAGE);
        M.blurEyes(35);
      }
    } else if (M.traits.hasFrom(Trait.Nearsight, EYE_DAMAGE)) {
      M.toChat("<span class='warning'>The blackness in your peripheral vision fades.</span>");
      M.cureNearsighted(EYE_DAMAGE);
      M.blurEyes(10);
    } else if (M.eyeBlind || M.eyeBlurry) {
      M.setBlindness(0);
      M.setBlurriness(0);
    }
    super.onMobLife(M);
  }
}
registerReagent(OculineReagent);

/** /datum/reagent/medicine/atropine */
class AtropineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/atropine";

  override onMobLife(M: Carbon): void {
    if (M.health <= M.critThreshold) {
      M.adjustToxLoss(-2 * REM, false);
      M.adjustBruteLoss(-2 * REM, false);
      M.adjustFireLoss(-2 * REM, false);
      M.adjustOxyLoss(-5 * REM, false);
    }
    M.losebreath = 0;
    if (prob(20)) {
      M.dizzy(5);
      M.jitter(5);
    }
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustToxLoss(0.5 * REM, false);
    M.dizzy(1);
    M.jitter(1);
    super.overdoseProcess(M);
  }
}
registerReagent(AtropineReagent);

/** /datum/reagent/medicine/epinephrine */
class EpinephrineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/epinephrine";

  override onMobMetabolize(M: Living): void {
    super.onMobMetabolize(M);
    M.traits.add(Trait.NoCritDamage, this.type);
  }

  override onMobEndMetabolize(M: Living): void {
    M.traits.delete(Trait.NoCritDamage, this.type);
    super.onMobEndMetabolize(M);
  }

  override onMobLife(M: Carbon): void {
    if (M.health <= M.critThreshold) {
      M.adjustToxLoss(-0.5 * REM, false);
      M.adjustBruteLoss(-0.5 * REM, false);
      M.adjustFireLoss(-0.5 * REM, false);
      M.adjustOxyLoss(-0.5 * REM, false);
    }
    if (M.losebreath >= 4) {
      M.losebreath -= 2;
    }
    if (M.losebreath < 0) {
      M.losebreath = 0;
    }
    M.adjustStaminaLoss(-0.5 * REM, false);
    if (prob(20)) {
      M.adjustAllImmobility(-20);
    }
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    if (prob(33)) {
      M.adjustStaminaLoss(2.5 * REM, false);
      M.adjustToxLoss(1 * REM, false);
      M.losebreath++;
    }
    super.overdoseProcess(M);
  }
}
registerReagent(EpinephrineReagent);

/** /datum/reagent/medicine/strange_reagent */
class StrangeReagentReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/strange_reagent";

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (M.stat === Stat.Dead) {
      // They are never coming back
      if (M.suiciding || isHellbound(M)) {
        M.visibleMessage(`<span class='warning'>${escapeHtml(M.name)}'s body does not react...</span>`);
        return true;
      }
      // The body is too damaged to be revived
      if (M.getBruteLoss() >= 100 || M.getFireLoss() >= 100 || M.hasTrait(Trait.Husk)) {
        M.visibleMessage(`<span class='warning'>${escapeHtml(M.name)}'s body convulses a bit, and then falls still once more.</span>`);
        M.doJitterAnimation(10);
        return true;
      }
      M.visibleMessage(`<span class='warning'>${escapeHtml(M.name)}'s body starts convulsing!</span>`);
      ghostOf(M)?.notifyCloning("Someone is trying to revive you. Re-enter your corpse if you want to be revived!", "sound/effects/genetics.ogg", M);
      // Jitter immediately, then again after 4 and 8 seconds
      M.doJitterAnimation(10);
      M.addTimer(() => M.doJitterAnimation(10), 4000);
      M.addTimer(() => M.doJitterAnimation(10), 8000);
      // So the ghost has time to re-enter
      M.addTimer(() => {
        if (M instanceof Carbon) for (const O of organs(M)) O.setDamage(0);
        M.adjustOxyLoss(-20, false);
        M.adjustToxLoss(-20, false);
        M.updateHealth();
        if (M.revive()) {
          M.emote("gasp");
          log(LogCategory.Attack, `${M.userkey ?? "npc"}/${M.name} was revived by strange reagent`);
        }
      }, 10000);
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }

  override onMobLife(M: Carbon): void {
    M.adjustBruteLoss(0.5 * REM, false);
    M.adjustFireLoss(0.5 * REM, false);
    super.onMobLife(M);
  }
}
registerReagent(StrangeReagentReagent);

/** /datum/reagent/medicine/mannitol */
class MannitolReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/mannitol";

  override onMobLife(C: Carbon): void {
    C.adjustOrganLoss("brain", -2 * REM);
    super.onMobLife(C);
  }
}
registerReagent(MannitolReagent);

/** /datum/reagent/medicine/neurine */
class NeurineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/neurine";

  override onMobLife(C: Carbon): void {
    if (this.holder!.has("/datum/reagent/consumable/ethanol/neurotoxin")) {
      this.holder!.remove("/datum/reagent/consumable/ethanol/neurotoxin", 5);
    }
    if (prob(15)) {
      if (C instanceof Human) cureTraumaType(C, "/datum/brain_trauma", TRAUMA_RESILIENCE_BASIC);
    }
    super.onMobLife(C);
  }
}
registerReagent(NeurineReagent);

/** /datum/reagent/medicine/mutadone */
class MutadoneReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/mutadone";

  override onMobLife(M: Carbon): void {
    M.jitteriness = 0;
    if (hasDNA(M)) getDNA(M).removeAllMutations([MUT_NORMAL, MUT_EXTRA], true);
    // We were a monkey, now a human
    if (!M.destroyed) super.onMobLife(M);
  }
}
registerReagent(MutadoneReagent);

/** /datum/reagent/medicine/antihol */
class AntiholReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/antihol";

  override onMobLife(M: Carbon): void {
    M.dizziness = 0;
    M.drowsyness = 0;
    M.slurring = 0;
    M.confused = 0;
    M.reagents.removeAllType("/datum/reagent/consumable/ethanol", 3 * REM, false, true);
    M.adjustToxLoss(-0.2 * REM, false);
    if (M instanceof Human) M.drunkenness = Math.max(M.drunkenness - 10, 0);
    super.onMobLife(M);
  }
}
registerReagent(AntiholReagent);

/** /datum/reagent/medicine/stimulants */
class StimulantsReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/stimulants";

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.addMovespeedModifier(this.type, -1, ON_FOOT);
  }

  override onMobEndMetabolize(L: Living): void {
    L.removeMovespeedModifier(this.type);
    super.onMobEndMetabolize(L);
  }

  override onMobLife(M: Carbon): void {
    if (M.health < 50 && M.health > 0) {
      M.adjustOxyLoss(-1 * REM, false);
      M.adjustToxLoss(-1 * REM, false);
      M.adjustBruteLoss(-1 * REM, false);
      M.adjustFireLoss(-1 * REM, false);
    }
    M.adjustAllImmobility(-60);
    M.adjustStaminaLoss(-5 * REM, false);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    if (prob(33)) {
      M.adjustStaminaLoss(2.5 * REM, false);
      M.adjustToxLoss(1 * REM, false);
      M.losebreath++;
    }
    super.overdoseProcess(M);
  }
}
registerReagent(StimulantsReagent);

/** /datum/reagent/medicine/insulin */
class InsulinReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/insulin";

  override onMobLife(M: Carbon): void {
    M.adjustSleeping(-20);
    M.reagents.remove("/datum/reagent/consumable/sugar", 3);
    super.onMobLife(M);
  }
}
registerReagent(InsulinReagent);

/** /datum/reagent/medicine/bicaridine */
class BicaridineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/bicaridine";

  override onMobLife(M: Carbon): void {
    M.adjustBruteLoss(-2 * REM, false);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustBruteLoss(4 * REM, false);
    super.overdoseProcess(M);
  }
}
registerReagent(BicaridineReagent);

/** /datum/reagent/medicine/dexalin */
class DexalinReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/dexalin";

  override onMobLife(M: Carbon): void {
    M.adjustOxyLoss(-2 * REM, false);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustOxyLoss(4 * REM, false);
    super.overdoseProcess(M);
  }
}
registerReagent(DexalinReagent);

/** /datum/reagent/medicine/kelotane */
class KelotaneReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/kelotane";

  override onMobLife(M: Carbon): void {
    M.adjustFireLoss(-2 * REM, false);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustFireLoss(4 * REM, false);
    super.overdoseProcess(M);
  }
}
registerReagent(KelotaneReagent);

/** /datum/reagent/medicine/antitoxin */
class AntitoxinReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/antitoxin";

  override onMobLife(M: Carbon): void {
    M.adjustToxLoss(-2 * REM, false);
    for (const R of M.reagents.list.filter((R) => R instanceof ToxinReagent)) {
      M.reagents.remove(R.type, 1);
    }
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustToxLoss(4 * REM, false); // End result is 2 toxin loss taken, because it heals 2 and then removes 4.
    super.overdoseProcess(M);
  }
}
registerReagent(AntitoxinReagent);

/** /datum/reagent/medicine/inaprovaline */
class InaprovalineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/inaprovaline";

  override onMobLife(M: Carbon): void {
    if (M.losebreath >= 5) {
      M.losebreath -= 5;
    }
    super.onMobLife(M);
  }
}
registerReagent(InaprovalineReagent);

/** /datum/reagent/medicine/tricordrazine */
class TricordrazineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/tricordrazine";

  override onMobLife(M: Carbon): void {
    if (prob(80)) {
      M.adjustBruteLoss(-1 * REM, false);
      M.adjustFireLoss(-1 * REM, false);
      M.adjustOxyLoss(-1 * REM, false);
      M.adjustToxLoss(-1 * REM, false);
    }
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustToxLoss(2 * REM, false);
    M.adjustOxyLoss(2 * REM, false);
    M.adjustBruteLoss(2 * REM, false);
    M.adjustFireLoss(2 * REM, false);
    super.overdoseProcess(M);
  }
}
registerReagent(TricordrazineReagent);

/** /datum/reagent/medicine/regen_jelly */
class RegenJellyReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/regen_jelly";

  override onMobLife(M: Carbon): void {
    M.adjustBruteLoss(-1.5 * REM, false);
    M.adjustFireLoss(-1.5 * REM, false);
    M.adjustOxyLoss(-1.5 * REM, false);
    M.adjustToxLoss(-1.5 * REM, false, true); // heals TOXINLOVERs
    super.onMobLife(M);
  }
}
registerReagent(RegenJellyReagent);

/** /datum/reagent/medicine/syndicate_nanites */
class SyndicateNanitesReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/syndicate_nanites";

  override onMobLife(M: Carbon): void {
    M.adjustBruteLoss(-5 * REM, false); // A ton of healing - this is a 50 telecrystal investment.
    M.adjustFireLoss(-5 * REM, false);
    M.adjustOxyLoss(-15, false);
    M.adjustToxLoss(-5 * REM, false);
    M.adjustOrganLoss("brain", -15 * REM);
    M.adjustCloneLoss(-3 * REM, false);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    if (prob(25)) {
      M.reagents.remove(this.type, this.metabolizationRate * 15); // ~5 units at a rate of 0.4 but i wanted a nice number in code
      M.vomit(20); // nanite safety protocols make your body expel them to prevent harmies
    }
    super.overdoseProcess(M);
  }
}
registerReagent(SyndicateNanitesReagent);

/** /datum/reagent/medicine/earthsblood */
class EarthsbloodReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/earthsblood";

  override onMobLife(M: Carbon): void {
    M.adjustBruteLoss(-3 * REM, false);
    M.adjustFireLoss(-3 * REM, false);
    M.adjustOxyLoss(-15 * REM, false);
    M.adjustToxLoss(-3 * REM, false);
    M.adjustOrganLoss("brain", 2 * REM, 150); // This does, after all, come from ambrosia, and the most powerful ambrosia in existence, at that!
    M.adjustCloneLoss(-1 * REM, false);
    M.adjustStaminaLoss(-30 * REM, false);
    M.jitteriness = Math.min(Math.max(0, M.jitteriness + 3), 30);
    M.druggy = Math.min(Math.max(0, M.druggy + 10), 15); // See above
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.hallucination = Math.min(Math.max(0, M.hallucination + 5), 60);
    M.adjustToxLoss(5 * REM, false);
    super.overdoseProcess(M);
  }
}
registerReagent(EarthsbloodReagent);

/** /datum/reagent/medicine/haloperidol */
class HaloperidolReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/haloperidol";

  override onMobLife(M: Carbon): void {
    for (const R of M.reagents.list.filter((R) => R instanceof DrugReagent)) {
      M.reagents.remove(R.type, 5);
    }
    M.drowsyness += 2;
    if (M.jitteriness >= 3) {
      M.jitteriness -= 3;
    }
    if (M.hallucination >= 5) {
      M.hallucination -= 5;
    }
    if (prob(20)) {
      M.adjustOrganLoss("brain", 1 * REM, 50);
    }
    M.adjustStaminaLoss(2.5 * REM, false);
    super.onMobLife(M);
  }
}
registerReagent(HaloperidolReagent);

/** /datum/reagent/medicine/lavaland_extract */
class LavalandExtractReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/lavaland_extract";

  override onMobLife(M: Carbon): void {
    healBodypartDamage(M, 5, 5);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustBruteLoss(3 * REM, false);
    M.adjustFireLoss(3 * REM, false);
    M.adjustToxLoss(3 * REM, false);
    super.overdoseProcess(M);
  }
}
registerReagent(LavalandExtractReagent);

/** /datum/reagent/medicine/changelingadrenaline */
class ChangelingadrenalineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/changelingadrenaline";

  override onMobLife(M: Carbon): void {
    M.adjustAllImmobility(-20);
    M.adjustStaminaLoss(-1, false);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustToxLoss(1, false);
    super.overdoseProcess(M);
  }
}
registerReagent(ChangelingadrenalineReagent);

/** /datum/reagent/medicine/changelinghaste */
class ChangelinghasteReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/changelinghaste";

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.addMovespeedModifier(this.type, -2, ON_FOOT);
  }

  override onMobEndMetabolize(L: Living): void {
    L.removeMovespeedModifier(this.type);
    super.onMobEndMetabolize(L);
  }

  override onMobLife(M: Carbon): void {
    M.adjustToxLoss(2, false);
    super.onMobLife(M);
  }
}
registerReagent(ChangelinghasteReagent);

/** /datum/reagent/medicine/corazone */
class CorazoneReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/corazone";

  override onMobMetabolize(M: Living): void {
    super.onMobMetabolize(M);
    M.traits.add(Trait.StableHeart, this.type);
    M.traits.add(Trait.StableLiver, this.type);
  }

  override onMobEndMetabolize(M: Living): void {
    M.traits.delete(Trait.StableHeart, this.type);
    M.traits.delete(Trait.StableLiver, this.type);
    super.onMobEndMetabolize(M);
  }
}
registerReagent(CorazoneReagent);

/** /datum/reagent/medicine/muscle_stimulant */
class MuscleStimulantReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/muscle_stimulant";

  override onMobMetabolize(M: Living): void {
    super.onMobMetabolize(M);
    M.ignoreSlowdown(this.type);
  }

  override onMobEndMetabolize(M: Living): void {
    super.onMobEndMetabolize(M);
    M.unignoreSlowdown(this.type);
  }
}
registerReagent(MuscleStimulantReagent);

/** /datum/reagent/medicine/modafinil */
class ModafinilReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/modafinil";
  /** to track overdose progress */
  overdoseProgress = 0;

  override onMobMetabolize(M: Living): void {
    M.traits.add(Trait.SleepImmune, this.type);
    super.onMobMetabolize(M);
  }

  override onMobEndMetabolize(M: Living): void {
    M.traits.delete(Trait.SleepImmune, this.type);
    super.onMobEndMetabolize(M);
  }

  override onMobLife(M: Carbon): void {
    if (!this.overdosed) { // We do not want any effects on OD
      this.overdoseThreshold = this.overdoseThreshold + rand(-10, 10) / 10; // for extra fun
      M.adjustAllImmobility(-5);
      M.adjustStaminaLoss(-0.5 * REM, false);
      M.jitter(1);
      this.metabolizationRate = 0.01 * REAGENTS_METABOLISM * rand(5, 20); // randomizes metabolism between 0.02 and 0.08 per tick
    }
    super.onMobLife(M);
  }

  override overdoseStart(M: Carbon): void {
    M.toChat("<span class='userdanger'>You feel awfully out of breath and jittery!</span>");
    this.metabolizationRate = 0.025 * REAGENTS_METABOLISM; // sets metabolism to 0.01 per tick on overdose
  }

  override overdoseProcess(M: Carbon): void {
    this.overdoseProgress++;
    const progress = this.overdoseProgress;
    if (progress >= 1 && progress <= 40) {
      M.jitteriness = Math.min(M.jitteriness + 1, 10);
      M.stuttering = Math.min(M.stuttering + 1, 10);
      M.dizzy(5);
      if (prob(50)) {
        M.losebreath++;
      }
    } else if (progress >= 41 && progress <= 80) {
      M.adjustOxyLoss(0.1 * REM, false);
      M.adjustStaminaLoss(0.1 * REM, false);
      M.jitteriness = Math.min(M.jitteriness + 1, 20);
      M.stuttering = Math.min(M.stuttering + 1, 20);
      M.dizzy(10);
      if (prob(50)) {
        M.losebreath++;
      }
      if (prob(20)) {
        M.toChat("You have a sudden fit!");
        M.emote("moan");
        M.paralyze(2000); // you should be in a bad spot at this point unless epipen has been used
      }
    } else if (progress === 81) {
      M.toChat("You feel too exhausted to continue!"); // at this point you will eventually die unless you get charcoal
      M.adjustOxyLoss(0.1 * REM, false);
      M.adjustStaminaLoss(0.1 * REM, false);
    } else if (progress >= 82) {
      M.sleeping(10000);
      M.adjustOxyLoss(1.5 * REM, false);
      M.adjustStaminaLoss(1.5 * REM, false);
    }
    super.overdoseProcess(M);
  }
}
registerReagent(ModafinilReagent);

/** /datum/reagent/medicine/psicodine */
class PsicodineReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/psicodine";

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.traits.add(Trait.Fearless, this.type);
  }

  override onMobEndMetabolize(L: Living): void {
    L.traits.delete(Trait.Fearless, this.type);
    super.onMobEndMetabolize(L);
  }

  override onMobLife(M: Carbon): void {
    M.jitteriness = Math.max(0, M.jitteriness - 6);
    M.dizziness = Math.max(0, M.dizziness - 6);
    M.confused = Math.max(0, M.confused - 6);
    M.disgust = Math.max(0, M.disgust - 6);
    // Only takes effect at negative sanity, and never spikes it past neutral
    const mood = moodOf(M);
    if (mood && mood.sanity <= SANITY_NEUTRAL) mood.setSanity(Math.min(mood.sanity + 5, SANITY_NEUTRAL));
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.hallucination = Math.min(Math.max(0, M.hallucination + 5), 60);
    M.adjustToxLoss(1, false);
    super.overdoseProcess(M);
  }
}
registerReagent(PsicodineReagent);

/** /datum/reagent/medicine/trophazole */
class TrophazoleReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/trophazole";

  override onMobLife(M: Carbon): void {
    M.adjustBruteLoss(-1.5 * REM, false); // heals 3 brute & 0.5 burn if taken with food. compared to 2.5 brute from bicard + nutriment
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustBruteLoss(3 * REM, false);
    super.overdoseProcess(M);
  }

  override onTransfer(A: Atom | null, method: ReagentMethod, transVolume: number): void {
    if (method !== ReagentMethod.Ingest || !(A instanceof Carbon)) return;
    A.reagents.remove("/datum/reagent/medicine/trophazole", transVolume * 0.05);
    A.reagents.add("/datum/reagent/medicine/metafactor", transVolume * 0.25);
    super.onTransfer(A, method, transVolume);
  }
}
registerReagent(TrophazoleReagent);

/** /datum/reagent/medicine/metafactor */
class MetafactorReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/metafactor";

  override overdoseStart(M: Carbon): void {
    this.metabolizationRate = 2 * REAGENTS_METABOLISM;
  }

  override overdoseProcess(M: Carbon): void {
    if (prob(25)) {
      M.vomit();
    }
    super.overdoseProcess(M);
  }
}
registerReagent(MetafactorReagent);

/** /datum/reagent/medicine/rhigoxane */
class RhigoxaneReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/rhigoxane";

  override onMobLife(M: Carbon): void {
    M.adjustFireLoss(-2 * REM, false);
    M.adjustBodytemperature(-20 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (method !== ReagentMethod.Vapor) {
      return true;
    }
    M.adjustBodytemperature(-reacVolume * TEMPERATURE_DAMAGE_COEFFICIENT * 20, 200);
    M.adjustFireStacks(-reacVolume / 2);
    if (reacVolume >= this.metabolizationRate) {
      M.extinguish();
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustFireLoss(3 * REM, false);
    M.adjustBodytemperature(-35 * TEMPERATURE_DAMAGE_COEFFICIENT, 50);
    super.overdoseProcess(M);
  }
}
registerReagent(RhigoxaneReagent);

/** /datum/reagent/medicine/thializid */
class ThializidReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/thializid";
  conversionAmount = 0;

  override onTransfer(A: Atom | null, method: ReagentMethod, transVolume: number): void {
    if (method !== ReagentMethod.Inject || !(A instanceof Carbon)) return;
    const C = A;
    // Prevents cheesing with ultralow doses; promotes IV pole use for that chemotherapy feel
    if (transVolume >= 0.6) C.adjustToxLoss(-1.5 * Math.min(2, transVolume) * REM, false);
    const L = getOrgan(C, "liver");
    if (!L || L.failing) return;
    // The more damaged the liver, the worse it metabolizes
    this.conversionAmount = transVolume * (Math.min(100 - C.getOrganLoss("liver"), 80) / 100);
    C.reagents.remove("/datum/reagent/medicine/thializid", this.conversionAmount);
    C.reagents.add("/datum/reagent/medicine/oxalizid", this.conversionAmount);
    super.onTransfer(A, method, transVolume);
  }

  override onMobLife(M: Carbon): void {
    M.adjustOrganLoss("liver", 0.8);
    M.adjustToxLoss(-1 * REM, false);
    for (const R of M.reagents.list.filter((R) => R instanceof ToxinReagent)) {
      M.reagents.remove(R.type, 1);
    }
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustOrganLoss("liver", 1.5);
    M.adjustDisgust(3);
    M.reagents.add("/datum/reagent/medicine/oxalizid", 0.225 * REM);
    super.overdoseProcess(M);
  }
}
registerReagent(ThializidReagent);

/** /datum/reagent/medicine/oxalizid */
class OxalizidReagent extends MedicineReagent {
  override type = "/datum/reagent/medicine/oxalizid";
  /** The muscle weakness it gives on overdose */
  U: BrainTrauma | null = null;

  override onMobLife(M: Carbon): void {
    M.adjustOrganLoss("liver", 0.1);
    M.adjustToxLoss(-1 * REM, false);
    for (const R of M.reagents.list.filter((R) => R instanceof ToxinReagent)) {
      M.reagents.remove(R.type, 1);
    }
    super.onMobLife(M);
  }

  override overdoseStart(M: Carbon): void {
    if (M instanceof Human) this.U = gainTrauma(M, "/datum/brain_trauma/mild/muscle_weakness", TRAUMA_RESILIENCE_ABSOLUTE);
    super.overdoseStart(M);
  }

  override onMobDelete(M: Living): void {
    if (this.U) {
      cureTrauma(this.U);
      this.U = null;
    }
    super.onMobDelete(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustOrganLoss("liver", 1.5);
    M.adjustDisgust(3);
    super.overdoseProcess(M);
  }
}
registerReagent(OxalizidReagent);

