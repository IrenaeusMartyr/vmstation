// Advanced disease symptoms (datums/diseases/advance/symptoms/*.dm). Each acts on its own random delay once its
// disease starts processing, more strongly at later stages, and many change past thresholds of the disease's
// properties (stealth hides the warnings, resistance, stage speed and transmittability strengthen the effects).
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { Stat } from "../../engine/mob";
import { Living } from "../mobs/living";
import { Carbon, Human, BLOOD_VOLUME_NORMAL, randomName as randomHumanName } from "../mobs/human";
import { takeOverallDamage, getDamagedBodyparts, BODYPART_ORGANIC } from "../mobs/bodyparts";
import { getDNA, hasDNA, randmut, domutcheck } from "../genetics/dna";
import { badMutations, notGoodMutations, getInitializedMutation, RACEMUT, type Mutation } from "../genetics/mutation";
import { locationAccessible } from "../medical/surgery";
import { metabolize } from "../reagents/effects";
import { getLumcount } from "../lighting";
import { airOf } from "../atmos/air";
import { MOLES_GAS_VISIBLE } from "../atmos/gas";
import { explosion } from "../explosion";
import { canSpreadAirborneDisease } from "./disease";
import { Symptom, AdvanceDisease, registerSymptom } from "./advance";
import { pick, prob, rand, clamp } from "../util";
import { naniteOf } from "../research/nanites";
import { cureTraumaType, TRAUMA_RESILIENCE_BASIC, TRAUMA_RESILIENCE_LOBOTOMY } from "../medical/traumas";
import { restoreEars } from "../medical/internal_organs/ears";
import { EYE_DAMAGE } from "../medical/internal_organs/eyes";
import { getOrgan } from "../medical/organs";
import { subtypesOf } from "../../engine/typetree";
import { languageByPath } from "../languages";
import type { Reagents } from "../reagents/holder";

/** BODYTEMP_HEAT_DAMAGE_LIMIT and BODYTEMP_COLD_DAMAGE_LIMIT */
const BODYTEMP_NORMAL = 310.15;
const BODYTEMP_HEAT_DAMAGE_LIMIT = BODYTEMP_NORMAL + 50;
const BODYTEMP_COLD_DAMAGE_LIMIT = BODYTEMP_NORMAL - 50;

/** The source of traits given by symptoms */
const DISEASE_TRAIT = "disease";

const warn = (M: Living, options: string[]) => M.toChat(`<span class='warning'>${pick(options)}</span>`);
const danger = (M: Living, options: string[]) => M.toChat(`<span class='userdanger'>${pick(options)}</span>`);
/** take_overall_damage(required_status = BODYPART_ORGANIC) */
function overallDamage(M: Living, brute: number, burn: number) {
  if (M instanceof Carbon) takeOverallDamage(M, brute, burn, 0, true, BODYPART_ORGANIC);
  else {
    M.adjustBruteLoss(brute);
    M.adjustFireLoss(burn);
  }
}
/** adjustOrganLoss(ORGAN_SLOT_BRAIN, amount, maximum) */
function brainDamage(M: Living, amount: number, maximum = 200) {
  M.adjustBrainLoss(Math.min(amount, Math.max(0, maximum - M.brainLoss)));
}
const addReagents = (M: Living, list: Record<string, number>) => {
  const r = (M as Living & { reagents?: { add(p: string, n: number): number } }).reagents;
  if (r) for (const [p, n] of Object.entries(list)) r.add(p, n);
};

// ---- beard.dm ----
class Beard extends Symptom {
  beardOrder = ["Beard (Jensen)", "Beard (Full)", "Beard (Dwarf)", "Beard (Very Long)"];
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const H = A.affectedMob;
    if (H instanceof Human) {
      const index = Math.min(Math.max(this.beardOrder.indexOf(H.facialHairStyle) + 2, A.stage - 1), this.beardOrder.length);
      if (index > 0 && H.facialHairStyle !== this.beardOrder[index - 1]) {
        H.toChat("<span class='warning'>Your chin itches.</span>");
        H.facialHairStyle = this.beardOrder[index - 1];
        H.updateIcon();
      }
    }
    return true;
  }
}

// ---- choking.dm ----
class Choking extends Symptom {
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stage_rate >= 8) {
      this.symptomDelayMin = 7;
      this.symptomDelayMax = 24;
    }
    if (A.properties.stealth >= 4) this.suppressWarning = true;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage <= 2) {
      if (prob(this.baseMessageChance) && !this.suppressWarning) warn(M, ["You're having difficulty breathing.", "Your breathing becomes heavy."]);
    } else if (A.stage <= 4) {
      if (!this.suppressWarning) warn(M, ["Your windpipe feels like a straw.", "Your breathing becomes tremendously difficult."]);
      // Fake blood loss messages
      else M.toChat(`<span class='warning'>You feel very ${pick(["dizzy", "woozy", "faint"])}.</span>`);
      M.adjustOxyLoss(rand(6, 13));
      M.emote("gasp");
    } else {
      danger(M, ["You're choking!", "You can't breathe!"]);
      M.adjustOxyLoss(rand(10, 18));
      M.emote("gasp");
    }
    return true;
  }
}

/** Acute respiratory distress syndrome */
class Asphyxiation extends Symptom {
  paralysis = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stage_rate >= 8) this.paralysis = true;
    if (A.properties.transmittable >= 8) this.power = 2;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage === 3 || A.stage === 4) {
      M.toChat(`<span class='warning'><b>${pick(["Your windpipe feels thin.", "Your lungs feel small."])}</b></span>`);
      M.adjustOxyLoss(rand(10, 15) * this.power);
      M.emote("gasp");
    } else if (A.stage === 5) {
      danger(M, ["Your lungs hurt!", "It hurts to breathe!"]);
      M.adjustOxyLoss(rand(15, 21) * this.power);
      if (this.paralysis) addReagents(M, { "/datum/reagent/toxin/pancuronium": 3, "/datum/reagent/toxin/sodium_thiopental": 3 });
      M.emote("gasp");
      if (M.oxyLoss >= 120) {
        M.visibleMessage(`<span class='warning'>${e(M.name)} stops breathing, as if their lungs have totally collapsed!</span>`);
        const dmg = rand(25, 35) * this.power;
        M.adjustOxyLoss(dmg);
        brainDamage(M, dmg / 2);
      }
    }
    return true;
  }
}

// ---- confusion.dm ----
class Confusion extends Symptom {
  brainDamage = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.resistance >= 6) this.brainDamage = true;
    if (A.properties.transmittable >= 6) this.power = 1.5;
    if (A.properties.stealth >= 4) this.suppressWarning = true;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage <= 4) {
      if (prob(this.baseMessageChance) && !this.suppressWarning) warn(M, ["Your head hurts.", "Your mind blanks for a moment."]);
    } else {
      M.toChat("<span class='userdanger'>You can't think straight!</span>");
      M.confused = Math.min(100 * this.power, M.confused + 8);
      if (this.brainDamage) brainDamage(M, 3 * this.power, 80);
    }
    return true;
  }
}

// ---- cough.dm ----
class Cough extends Symptom {
  infective = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stealth >= 4) this.suppressWarning = true;
    // Infects bystanders
    if (A.spreadFlags & 32) this.infective = true;
    // Strong enough to drop items, then to stun (rarely)
    if (A.properties.resistance >= 3) this.power = 1.5;
    if (A.properties.resistance >= 10) this.power = 2;
    // Coughs more often
    if (A.properties.stage_rate >= 6) this.symptomDelayMax = 10;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage <= 3) {
      if (prob(this.baseMessageChance) && !this.suppressWarning) warn(M, ["You swallow excess mucus.", "You lightly cough."]);
      return true;
    }
    M.emote("cough");
    if (this.power >= 1.5) {
      const I = M.getActiveHeld();
      if (I && I.wClass === 1) M.dropItem(I);
    }
    if (this.power >= 2 && prob(10)) {
      danger(M, ["You have a coughing fit!", "You can't stop coughing!"]);
      M.immobilize(20);
      M.emote("cough");
      for (const ds of [6, 12, 18]) M.addTimer(() => M.emote("cough"), ds);
    }
    if (this.infective && canSpreadAirborneDisease(M)) A.spread(1);
    return true;
  }
}

// ---- deafness.dm ----
class Deafness extends Symptom {
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stealth >= 4) this.suppressWarning = true;
    // Permanent deafness
    if (A.properties.resistance >= 9) this.power = 2;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage === 3 || A.stage === 4) {
      if (prob(this.baseMessageChance) && !this.suppressWarning) warn(M, ["You hear a ringing in your ear.", "Your ears pop."]);
    } else if (A.stage === 5) {
      if (this.power >= 2) {
        const ears = M.contents.find((o) => o.isType("/obj/item/organ/ears") && (o as Item & { owner?: unknown }).owner === M) as (Item & { damage: number; maxHealth: number }) | undefined;
        if (ears && ears.damage < ears.maxHealth) {
          M.toChat("<span class='userdanger'>Your ears pop painfully and start bleeding!</span>");
          ears.damage = Math.max(ears.damage, ears.maxHealth);
          M.emote("scream");
        }
      } else {
        M.toChat("<span class='userdanger'>Your ears pop and begin ringing loudly!</span>");
        M.earDeaf = Math.max(M.earDeaf, 20);
      }
    }
    return true;
  }
}

// ---- disfiguration.dm ----
class Disfiguration extends Symptom {
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (M.hasTrait("disfigured" as Trait)) return true;
    if (A.stage === 5) {
      M.traits.add("disfigured" as Trait, DISEASE_TRAIT);
      M.visibleMessage(`<span class='warning'>${e(M.name)}'s face appears to cave in!</span>`, "<span class='notice'>You feel your face crumple and cave in!</span>");
      M.updateIcon();
    } else M.visibleMessage(`<span class='warning'>${e(M.name)}'s face begins to contort...</span>`, "<span class='notice'>Your face feels wet and malleable...</span>");
    return true;
  }
  override end(A: AdvanceDisease) {
    if (!super.end(A)) return false;
    A.affectedMob?.traits.delete("disfigured" as Trait, DISEASE_TRAIT);
    return true;
  }
}

// ---- dizzy.dm ----
class Dizzy extends Symptom {
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stealth >= 4) this.suppressWarning = true;
    // Druggy
    if (A.properties.transmittable >= 6) this.power = 2;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage <= 4) {
      if (prob(this.baseMessageChance) && !this.suppressWarning) warn(M, ["You feel dizzy.", "Your head spins."]);
    } else {
      M.toChat("<span class='userdanger'>A wave of dizziness washes over you!</span>");
      M.dizziness = Math.max(M.dizziness, 5);
      if (this.power >= 2) (M as Living & { druggy?: number }).druggy = 5;
    }
    return true;
  }
}

// ---- fever.dm ----
class Fever extends Symptom {
  /** Over the heat threshold */
  unsafe = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    // A dangerous fever
    if (A.properties.resistance >= 5) {
      this.power = 1.5;
      this.unsafe = true;
    }
    if (A.properties.resistance >= 10) this.power = 2.5;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (!this.unsafe || A.stage < 4) warn(M, ["You feel hot.", "You feel like you're burning."]);
    else danger(M, ["You feel too hot.", "You feel like your blood is boiling."]);
    if (M.bodytemperature < BODYTEMP_HEAT_DAMAGE_LIMIT || this.unsafe) {
      const getHeat = 6 * this.power * A.stage;
      if (!this.unsafe) M.bodytemperature = Math.min(M.bodytemperature + getHeat, BODYTEMP_HEAT_DAMAGE_LIMIT - 1);
      else M.bodytemperature += getHeat;
    }
    return true;
  }
}

// ---- fire.dm ----
class SpontaneousCombustion extends Symptom {
  infective = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stage_rate >= 4) this.power = 1.5;
    if (A.properties.stage_rate >= 8) this.power = 2;
    if (A.properties.stealth >= 4) this.suppressWarning = true;
    // Burning skin spreads the virus through smoke
    if (A.properties.transmittable >= 8) this.infective = true;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage === 3) {
      if (prob(this.baseMessageChance) && !this.suppressWarning) warn(M, ["You feel hot.", "You hear a crackling noise.", "You smell smoke."]);
    } else if (A.stage === 4) {
      M.adjustFireStacks(1 * this.power);
      overallDamage(M, 0, 3 * this.power);
      if (this.infective) A.spread(2);
      M.igniteMob();
      M.toChat("<span class='userdanger'>Your skin bursts into flames!</span>");
      M.emote("scream");
    } else if (A.stage === 5) {
      M.adjustFireStacks(3 * this.power);
      overallDamage(M, 0, 5 * this.power);
      if (this.infective) A.spread(4);
      M.igniteMob();
      M.toChat("<span class='userdanger'>Your skin erupts into an inferno!</span>");
      M.emote("scream");
    }
    return true;
  }
}

/** Alkali perspiration: sweat that burns, and explodes on contact with water */
class Alkali extends Symptom {
  chems = false;
  explosionPower = 1;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    // Intense but sporadic
    if (A.properties.resistance >= 9) {
      this.power = 2;
      this.symptomDelayMin = 50;
      this.symptomDelayMax = 140;
    }
    // A serious boom when wet
    if (A.properties.stage_rate >= 8) this.explosionPower = 2;
    if (A.properties.transmittable >= 8) this.chems = true;
    return true;
  }
  stage4(M: Living) {
    const stacks = 6 * this.power;
    M.adjustFireStacks(stacks);
    overallDamage(M, 0, stacks / 2);
    if (this.chems) addReagents(M, { "/datum/reagent/clf3": 2 * this.power });
  }
  stage5(M: Living) {
    const stacks = 8 * this.power;
    M.adjustFireStacks(stacks);
    overallDamage(M, 0, stacks);
    if (this.chems) addReagents(M, { "/datum/reagent/napalm": 4 * this.power, "/datum/reagent/clf3": 4 * this.power });
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage === 3) {
      if (prob(this.baseMessageChance)) warn(M, ["Your veins boil.", "You feel hot.", "You smell meat cooking."]);
    } else if (A.stage === 4) {
      this.stage4(M);
      M.igniteMob();
      M.toChat("<span class='userdanger'>Your sweat bursts into flames!</span>");
      M.emote("scream");
    } else if (A.stage === 5) {
      this.stage5(M);
      M.igniteMob();
      M.toChat("<span class='userdanger'>Your skin erupts into an inferno!</span>");
      M.emote("scream");
      if (M.fireStacks < 0) {
        M.visibleMessage(`<span class='warning'>${e(M.name)}'s sweat sizzles and pops on contact with water!</span>`);
        explosion(M.getTurf(), 0, 0, 2 * this.explosionPower);
        this.stage5(M);
      }
    }
    return true;
  }
}

// ---- flesh_eating.dm ----
class FleshEating extends Symptom {
  bleed = false;
  pain = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.resistance >= 7) this.bleed = true;
    if (A.properties.transmittable >= 8) this.pain = true;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage === 2 || A.stage === 3) {
      if (prob(this.baseMessageChance)) warn(M, ["You feel a sudden pain across your body.", "Drops of blood appear suddenly on your skin."]);
    } else if (A.stage >= 4) {
      danger(M, ["You cringe as a violent pain takes over your body.", "It feels like your body is eating itself inside out.", "IT HURTS."]);
      const dmg = rand(15, 25) * this.power;
      overallDamage(M, dmg, 0);
      if (this.pain) M.adjustStaminaLoss(dmg * 2);
      if (this.bleed && M instanceof Human) M.bleedRate += 5 * this.power;
    }
    return true;
  }
}

/** Autophagocytosis Necrosis: programmed mass cell death */
class FleshDeath extends Symptom {
  chems = false;
  zombie = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stealth >= 5) this.suppressWarning = true;
    // Bleeding and hunger
    if (A.properties.stage_rate >= 7) this.chems = true;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage === 2 || A.stage === 3) {
      if (prob(this.baseMessageChance) && !this.suppressWarning) warn(M, ["You feel your body break apart.", "Your skin rubs off like dust."]);
    } else if (A.stage >= 4) {
      // Less spam
      if (prob(this.baseMessageChance / 2)) danger(M, ["You feel your muscles weakening.", "Some of your skin detaches itself.", "You feel sandy."]);
      overallDamage(M, rand(6, 10), 0);
      if (this.chems) addReagents(M, { "/datum/reagent/toxin/heparin": 2, "/datum/reagent/toxin/lipolicide": 2 });
      if (this.zombie) addReagents(M, { "/datum/reagent/romerol": 1 });
    }
    return true;
  }
}

registerSymptom("/datum/symptom/beard", Beard);
registerSymptom("/datum/symptom/choking", Choking);
registerSymptom("/datum/symptom/asphyxiation", Asphyxiation);
registerSymptom("/datum/symptom/confusion", Confusion);
registerSymptom("/datum/symptom/cough", Cough);
registerSymptom("/datum/symptom/deafness", Deafness);
registerSymptom("/datum/symptom/disfiguration", Disfiguration);
registerSymptom("/datum/symptom/dizzy", Dizzy);
registerSymptom("/datum/symptom/fever", Fever);
registerSymptom("/datum/symptom/fire", SpontaneousCombustion);
registerSymptom("/datum/symptom/alkali", Alkali);
registerSymptom("/datum/symptom/flesh_eating", FleshEating);
registerSymptom("/datum/symptom/flesh_death", FleshDeath);

// ---- genetics.dm ----
/** Deoxyribonucleic Acid Saboteur: random bad mutations, undone when cured */
class GeneticMutation extends Symptom {
  possibleMutations: Mutation[] = [];
  /** The DNA's mutation index itself, as the original keeps the list rather than a copy */
  archivedDna: Map<string, string> | null = null;
  noReset = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    // Don't restore the DNA after curing
    if (A.properties.stealth >= 5) this.noReset = true;
    // Mutate more often, and twice
    if (A.properties.stage_rate >= 10) {
      this.symptomDelayMin = 20;
      this.symptomDelayMax = 60;
    }
    if (A.properties.resistance >= 8) this.power = 2;
    const race = getInitializedMutation(RACEMUT);
    this.possibleMutations = [...new Set([...badMutations, ...notGoodMutations])].filter((m) => m !== race);
    const M = A.affectedMob;
    if (M instanceof Carbon && hasDNA(M)) this.archivedDna = getDNA(M).mutationIndex;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const C = A.affectedMob;
    if (!(C instanceof Carbon) || !hasDNA(C)) return true;
    if (A.stage >= 4) {
      warn(C, ["Your skin feels itchy.", "You feel light headed."]);
      const d = getDNA(C);
      // The group holds the global instances, so nothing in it is ever removed, as in the original
      d.removeMutationGroup(this.possibleMutations);
      for (let i = 0; i < this.power; i++) if (this.possibleMutations.length) randmut(C, this.possibleMutations.map((m) => m.type));
    }
    return true;
  }
  override end(A: AdvanceDisease) {
    if (!super.end(A)) return false;
    const M = A.affectedMob;
    if (!this.noReset && M instanceof Carbon && this.archivedDna && hasDNA(M)) {
      const d = getDNA(M);
      d.mutationIndex = this.archivedDna;
      domutcheck(M);
    }
    return true;
  }
}

// ---- hallucigen.dm ----
class Hallucigen extends Symptom {
  fakeHealthy = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    // Fake messages of good health
    if (A.properties.stealth >= 4) {
      this.fakeHealthy = true;
      this.baseMessageChance = 50;
    }
    // Stronger hallucinations
    if (A.properties.stage_rate >= 7) this.power = 2;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    const healthy = ["Your lungs feel great.", "You realize you haven't been breathing.", "You don't feel the need to breathe.", "Your eyes feel great.", "You are now blinking manually.", "You don't feel the need to blink."];
    if (A.stage <= 2) {
      if (prob(this.baseMessageChance)) M.toChat(`<span class='notice'>${pick(this.fakeHealthy ? healthy : ["Something appears in your peripheral vision, then winks out.", "You hear a faint whisper with no source.", "Your head aches."])}</span>`);
    } else if (A.stage <= 4) {
      if (prob(this.baseMessageChance)) {
        if (!this.fakeHealthy) M.toChat(`<span class='danger'>${pick(["Something is following you.", "You are being watched.", "You hear a whisper in your ear.", "Thumping footsteps slam toward you from nowhere."])}</span>`);
        else M.toChat(`<span class='notice'>${pick(healthy)}</span>`);
      }
    } else {
      if (prob(this.baseMessageChance)) danger(M, ["Oh, your head...", "Your head pounds.", "They're everywhere! Run!", "Something in the shadows..."]);
      M.hallucination += 45 * this.power;
    }
    return true;
  }
}

// ---- headache.dm ----
class Headache extends Symptom {
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stealth >= 4) this.baseMessageChance = 50;
    // Severe pain, then cluster headaches
    if (A.properties.stage_rate >= 6) this.power = 2;
    if (A.properties.stage_rate >= 9) {
      this.symptomDelayMin = 30;
      this.symptomDelayMax = 60;
      this.power = 3;
    }
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (this.power < 2 && (prob(this.baseMessageChance) || A.stage >= 4)) warn(M, ["Your head hurts.", "Your head pounds."]);
    if (this.power >= 2 && A.stage >= 4) {
      warn(M, ["Your head hurts a lot.", "Your head pounds incessantly."]);
      M.adjustStaminaLoss(25);
    }
    if (this.power >= 3 && A.stage >= 5) {
      danger(M, ["Your head hurts!", "You feel a burning knife inside your brain!", "A wave of pain fills your head!"]);
      M.stun(35);
    }
    return true;
  }
}

// ---- itching.dm ----
class Itching extends Symptom {
  scratch = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    // Itch more often, and scratch
    if (A.properties.transmittable >= 6) {
      this.symptomDelayMin = 1;
      this.symptomDelayMax = 4;
    }
    if (A.properties.stage_rate >= 7) this.scratch = true;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob;
    if (!(M instanceof Carbon)) return true;
    const zone = pick(["head", "chest", "r_arm", "l_arm", "r_leg", "l_leg"]);
    const part = M.getBodypart(zone);
    // Robotic limbs mean less scratching
    if (part && part.status === BODYPART_ORGANIC) {
      const canScratch = this.scratch && !M.incapacitated() && locationAccessible(M, zone);
      M.visibleMessage(canScratch ? `<span class='warning'>${e(M.name)} scratches their ${e(part.name)}.</span>` : "", `<span class='warning'>Your ${e(part.name)} itches.${canScratch ? " You scratch it." : ""}</span>`);
      if (canScratch) part.receiveDamage(0.5, 0);
    }
    return true;
  }
}

// ---- heal.dm ----
/** The healing symptoms: at stages four and five they heal when their condition is met */
class Heal extends Symptom {
  passiveMessage = "";
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    // Stronger healing
    if (A.properties.stage_rate >= 6) this.power = 2;
    // The original proc falls off its end and returns null, so the threshold checks in every subtype's Start()
    // (which begin with "if(!..()) return") never run. That behaviour is kept here.
    return false;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage < 4) return true;
    const effectiveness = this.canHeal(A);
    if (!effectiveness) {
      if (this.passiveMessage && prob(2) && this.passiveMessageCondition(M)) M.toChat(this.passiveMessage);
      return true;
    }
    this.heal(M, A, effectiveness);
    return true;
  }
  canHeal(_A: AdvanceDisease): number {
    return this.power;
  }
  heal(_M: Living, _A: AdvanceDisease, _actualPower: number) {}
  passiveMessageCondition(_M: Living) {
    return true;
  }
  /** get_damaged_bodyparts() healed evenly */
  healParts(M: Living, brute: number, burn: number, organicOnly = true) {
    if (!(M instanceof Carbon)) {
      M.adjustBruteLoss(-brute);
      M.adjustFireLoss(-burn);
      return true;
    }
    const parts = getDamagedBodyparts(M, true, true, false, organicOnly ? BODYPART_ORGANIC : null);
    if (!parts.length) return false;
    for (const L of parts) L.healDamage(brute / parts.length, burn / parts.length, 0, BODYPART_ORGANIC);
    return true;
  }
}

/** Starlight Condensation: heals in (or near) space */
class Starlight extends Heal {
  nearspacePenalty = 0.3;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.transmittable >= 6) this.nearspacePenalty = 1;
    if (A.properties.stage_rate >= 6) this.power = 2;
    return true;
  }
  override canHeal(A: AdvanceDisease) {
    const M = A.affectedMob!;
    if (M.getTurf()?.isType("/turf/open/space")) return this.power;
    for (const T of world.turfsInRange(M, 2)) if (T.isType("/turf/open/space") && world.inView(M, T, 2)) return this.power * this.nearspacePenalty;
    return 0;
  }
  override heal(M: Living, _A: AdvanceDisease, healAmt: number) {
    if (M.toxLoss && prob(5)) M.toChat("<span class='notice'>Your skin tingles as the starlight seems to heal you.</span>");
    // Most effective on toxins
    M.adjustToxLoss(-(4 * healAmt));
    this.healParts(M, healAmt, healAmt);
  }
  override passiveMessageCondition(M: Living) {
    return !!(M.getBruteLoss() || M.getFireLoss() || M.toxLoss);
  }
}

/** Toxolysis: purges every reagent from the blood */
class Toxolysis extends Heal {
  foodConversion = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stage_rate >= 6) this.foodConversion = true;
    if (A.properties.resistance >= 7) this.power = 2;
    return true;
  }
  override heal(M: Living, _A: AdvanceDisease, actualPower: number) {
    const reagents = (M as Living & { reagents?: { list: { path: string }[]; remove(p: string, n: number): number } }).reagents;
    if (!reagents) return;
    // Not just toxins
    for (const R of [...reagents.list]) {
      reagents.remove(R.path, actualPower);
      if (this.foodConversion && M instanceof Human) M.nutrition += 0.3;
      if (prob(2)) M.toChat("<span class='notice'>You feel a mild warmth as your blood purifies itself.</span>");
    }
  }
}

/** Metabolic Boost: metabolizes reagents faster, at the cost of hunger */
class MetabolicBoost extends Heal {
  tripleMetabolism = false;
  reducedHunger = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stage_rate >= 10) this.tripleMetabolism = true;
    if (A.properties.stealth >= 3) this.reducedHunger = true;
    return true;
  }
  override heal(C: Living, _A: AdvanceDisease) {
    if (!(C instanceof Carbon)) return;
    // This works without a liver: the virus is metabolizing by itself
    metabolize(C, 2, true);
    if (this.tripleMetabolism) metabolize(C, 2, true);
    if (C instanceof Human) {
      C.overeatduration = Math.max(C.overeatduration - 2, 0);
      // Hunger depletes ten times as fast
      C.nutrition = Math.max(0, C.nutrition - (9 - (this.reducedHunger ? 5 : 0)) * 0.1);
    }
    if (prob(2)) C.toChat("<span class='notice'>You feel an odd gurgle in your stomach, as if it was working much faster than normal.</span>");
  }
}

/** Nocturnal Regeneration: heals in the dark */
class NocturnalRegeneration extends Heal {
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stage_rate >= 8) this.power = 2;
    return true;
  }
  override canHeal(A: AdvanceDisease) {
    const M = A.affectedMob!;
    const T = M.loc;
    // Inside something counts as no light
    if (!T?.isTurf()) return 0;
    const lightAmount = Math.min(1, getLumcount(T as import("../../engine/turf").Turf)) - 0.5;
    return lightAmount < 0.2 ? this.power : 0;
  }
  override heal(M: Living, _A: AdvanceDisease, actualPower: number) {
    const healAmt = 2 * actualPower;
    if (prob(5)) M.toChat("<span class='notice'>The darkness soothes and mends your wounds.</span>");
    // More effective on brute
    this.healParts(M, healAmt, healAmt * 0.5);
  }
  override passiveMessageCondition(M: Living) {
    return !!(M.getBruteLoss() || M.getFireLoss());
  }
}

/** Regenerative Coma: badly hurt, the host falls into a healing coma that looks like death */
class RegenerativeComa extends Heal {
  deathgasp = false;
  activeComa = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stage_rate >= 7) this.power = 1.5;
    if (A.properties.stealth >= 2) this.deathgasp = true;
    return true;
  }
  override canHeal(A: AdvanceDisease) {
    const M = A.affectedMob!;
    if (M.hasTrait(Trait.DeathComa)) return this.power;
    if (M.unconsciousUntil > Date.now() || M.stat === Stat.Unconscious) return this.power * 0.9;
    if (M.stat === Stat.SoftCrit) return this.power * 0.5;
    if (M.isSleeping()) return this.power * 0.25;
    if (M.getBruteLoss() + M.getFireLoss() >= 70 && !this.activeComa) {
      M.toChat("<span class='warning'>You feel yourself slip into a regenerative coma...</span>");
      this.activeComa = true;
      M.addTimer(() => this.coma(M), 60);
    }
    return 0;
  }
  coma(M: Living) {
    if (this.deathgasp) M.emote("deathgasp");
    M.fakedeath("regenerative_coma");
    M.updateStat();
    M.updateMobility();
    M.addTimer(() => this.uncoma(M), 300);
  }
  uncoma(M: Living) {
    if (!this.activeComa) return;
    this.activeComa = false;
    M.cureFakedeath("regenerative_coma");
    M.updateStat();
    M.updateMobility();
  }
  override heal(M: Living, _A: AdvanceDisease, actualPower: number) {
    const healAmt = 4 * actualPower;
    if (!this.healParts(M, healAmt, healAmt, false)) return;
    if (this.activeComa && M.getBruteLoss() + M.getFireLoss() === 0) this.uncoma(M);
  }
  override passiveMessageCondition(M: Living) {
    return M.getBruteLoss() + M.getFireLoss() > 30;
  }
}

/** Tissue Hydration: heals with water, on the skin or in the blood */
class TissueHydration extends Heal {
  absorptionCoeff = 1;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stage_rate >= 7) this.power = 2;
    if (A.properties.resistance >= 5) this.absorptionCoeff = 0.25;
    return true;
  }
  override canHeal(A: AdvanceDisease) {
    const M = A.affectedMob!;
    let out = 0;
    if (M.fireStacks < 0) {
      M.fireStacks = Math.min(M.fireStacks + 1 * this.absorptionCoeff, 0);
      out += this.power;
    }
    const reagents = (M as Living & { reagents?: { has(p: string): boolean; remove(p: string, n: number): number } }).reagents;
    if (reagents?.has("/datum/reagent/water/holywater")) {
      reagents.remove("/datum/reagent/water/holywater", 0.5 * this.absorptionCoeff);
      out += this.power * 0.75;
    } else if (reagents?.has("/datum/reagent/water")) {
      reagents.remove("/datum/reagent/water", 0.5 * this.absorptionCoeff);
      out += this.power * 0.5;
    }
    return out;
  }
  override heal(M: Living, _A: AdvanceDisease, actualPower: number) {
    const healAmt = 2 * actualPower;
    if (prob(5)) M.toChat("<span class='notice'>You feel yourself absorbing the water around you to soothe your damaged skin.</span>");
    // More effective on burns
    this.healParts(M, healAmt * 0.5, healAmt);
  }
  override passiveMessageCondition(M: Living) {
    return !!(M.getBruteLoss() || M.getFireLoss());
  }
}

/** Plasma Fixation: heals with plasma in the air or the blood, and steadies body temperature */
class PlasmaFixation extends Heal {
  tempRate = 1;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stage_rate >= 7) this.power = 2;
    if (A.properties.transmittable >= 6) this.tempRate = 4;
    return true;
  }
  override canHeal(A: AdvanceDisease) {
    const M = A.affectedMob!;
    let out = 0;
    const env = airOf(M.getTurf());
    // Enough plasma in the air to see
    if (env && env.get("plasma") > MOLES_GAS_VISIBLE) out += this.power * 0.5;
    if ((M as Living & { reagents?: { has(p: string): boolean } }).reagents?.has("/datum/reagent/toxin/plasma")) out += this.power * 0.75;
    return out;
  }
  override heal(M: Living, _A: AdvanceDisease, actualPower: number) {
    const healAmt = 4 * actualPower;
    if (prob(5)) M.toChat("<span class='notice'>You feel yourself absorbing plasma inside and around you...</span>");
    // TEMPERATURE_DAMAGE_COEFFICIENT
    const step = 20 * this.tempRate * 1.5;
    if (M.bodytemperature > BODYTEMP_NORMAL) {
      M.bodytemperature = Math.max(M.bodytemperature - step, BODYTEMP_NORMAL);
      if (prob(5)) M.toChat("<span class='notice'>You feel less hot.</span>");
    } else if (M.bodytemperature < BODYTEMP_NORMAL + 1) {
      M.bodytemperature = Math.min(M.bodytemperature + step, BODYTEMP_NORMAL);
      if (prob(5)) M.toChat("<span class='notice'>You feel warmer.</span>");
    }
    M.adjustToxLoss(-healAmt);
    if (!(M instanceof Carbon) || getDamagedBodyparts(M, true, true, false, BODYPART_ORGANIC).length) {
      if (prob(5)) M.toChat("<span class='notice'>The pain from your wounds fades rapidly.</span>");
      this.healParts(M, healAmt, healAmt);
    }
  }
}

/** Radioactive Resonance: heals by radiation */
class RadioactiveResonance extends Heal {
  cellularDamage = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.resistance >= 7) this.power = 2;
    if (A.properties.transmittable >= 6) this.cellularDamage = true;
    return true;
  }
  override canHeal(A: AdvanceDisease) {
    const r = A.affectedMob!.radiation;
    // RAD_MOB_SAFE, RAD_BURN_THRESHOLD, RAD_MOB_MUTATE, RAD_MOB_KNOCKDOWN
    if (r <= 0) return 0;
    if (r <= 500) return 0.25;
    if (r <= 1000) return 0.5;
    if (r <= 1250) return 0.75;
    if (r <= 2000) return 1;
    return 1.5;
  }
  override heal(M: Living, _A: AdvanceDisease, healAmt: number) {
    if (this.cellularDamage) M.adjustCloneLoss(-healAmt * 0.5);
    M.adjustToxLoss(-(2 * healAmt));
    if (!(M instanceof Carbon) || getDamagedBodyparts(M, true, true, false, BODYPART_ORGANIC).length) {
      if (prob(4)) M.toChat("<span class='notice'>Your skin glows faintly, and you feel your wounds mending themselves.</span>");
      this.healParts(M, healAmt, healAmt);
    }
  }
}

registerSymptom("/datum/symptom/genetic_mutation", GeneticMutation);
registerSymptom("/datum/symptom/hallucigen", Hallucigen);
registerSymptom("/datum/symptom/headache", Headache);
registerSymptom("/datum/symptom/itching", Itching);
registerSymptom("/datum/symptom/heal", Heal);
registerSymptom("/datum/symptom/heal/starlight", Starlight);
registerSymptom("/datum/symptom/heal/chem", Toxolysis);
registerSymptom("/datum/symptom/heal/metabolism", MetabolicBoost);
registerSymptom("/datum/symptom/heal/darkness", NocturnalRegeneration);
registerSymptom("/datum/symptom/heal/coma", RegenerativeComa);
registerSymptom("/datum/symptom/heal/water", TissueHydration);
registerSymptom("/datum/symptom/heal/plasma", PlasmaFixation);
registerSymptom("/datum/symptom/heal/radiation", RadioactiveResonance);

const reagentsOf = (M: Living) => (M as Living & { reagents?: Reagents }).reagents ?? null;

// ---- nanites.dm ----
/** Nano-symbiosis: feeds the host's nanites, and grows faster alongside them */
class NanoBoost extends Symptom {
  reverseBoost = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.transmittable >= 5) this.reverseBoost = true;
    if (A.properties.stage_rate >= 7) this.power = 2;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    // COMSIG_NANITE_ADJUST_VOLUME, then COMSIG_HAS_NANITES
    naniteOf(M)?.adjust(0.5 * this.power);
    if (this.reverseBoost && naniteOf(M) && prob(A.stageProb)) A.stage = Math.min(A.stage + 1, A.maxStages);
    return true;
  }
}
/** Silicolysis: eats the host's nanites, and grows faster on them */
class NanoDestroy extends Symptom {
  reverseBoost = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stage_rate >= 5) this.reverseBoost = true;
    if (A.properties.resistance >= 7) this.power = 3;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    naniteOf(M)?.adjust(-0.4 * this.power);
    if (this.reverseBoost && naniteOf(M) && prob(A.stageProb)) A.stage = Math.min(A.stage + 1, A.maxStages);
    return true;
  }
}

// ---- narcolepsy.dm ----
/** Narcolepsy: drowsiness that builds into sleep, like morphine */
class Narcolepsy extends Symptom {
  sleepLevel = 0;
  sleepyTicks = 0;
  stamina = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.transmittable >= 7) this.stamina = true;
    // Acts more often
    if (A.properties.resistance >= 10) {
      this.symptomDelayMin = 10;
      this.symptomDelayMax = 60;
    }
    return true;
  }
  override activate(A: AdvanceDisease) {
    const M = A.affectedMob!;
    // This part runs every tick, before the delay check
    if (this.sleepLevel >= 10 && this.sleepLevel < 20) M.drowsyness += 1;
    else if (this.sleepLevel >= 20) {
      M.sleeping(30);
      this.sleepLevel = 0;
      this.sleepyTicks = 0;
    }
    if (this.sleepyTicks && A.stage >= 5) {
      this.sleepLevel++;
      this.sleepyTicks--;
    } else this.sleepLevel = 0;
    if (!super.activate(A)) return false;
    const tired = (chance: number, message: string, stamina: number) => {
      if (!prob(chance)) return;
      M.toChat(`<span class='warning'>${message}</span>`);
      this.sleepyTicks += rand(10, 14);
      if (this.stamina) M.adjustStaminaLoss(stamina);
    };
    switch (A.stage) {
      case 1:
        if (prob(10)) M.toChat("<span class='warning'>You feel tired.</span>");
        break;
      case 2:
        tired(10, "You feel very tired.", 10);
        break;
      case 3:
        tired(15, "You try to focus on staying awake.", 15);
        break;
      case 4:
        tired(20, "You nod off for a moment.", 20);
        break;
      case 5:
        if (prob(25)) {
          warn(M, ["So tired...", "You feel very sleepy.", "You have a hard time keeping your eyes open.", "You try to stay awake."]);
          M.drowsyness = Math.max(M.drowsyness, 2);
          this.sleepyTicks += rand(10, 14);
          if (this.stamina) M.adjustStaminaLoss(30);
        }
        break;
    }
    return true;
  }
}

// ---- oxygen.dm ----
/** Self-Respiration: no need to breathe from stage four */
class SelfRespiration extends Symptom {
  regenerateBlood = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.resistance >= 8) this.regenerateBlood = true;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage >= 4) {
      M.adjustOxyLoss(-7);
      if (M instanceof Carbon) M.losebreath = Math.max(0, M.losebreath - 4);
      if (this.regenerateBlood && M instanceof Human && M.bloodVolume < BLOOD_VOLUME_NORMAL) M.bloodVolume += 1;
    } else if (prob(this.baseMessageChance)) M.toChat(`<span class='notice'>${pick(["Your lungs feel great.", "You realize you haven't been breathing.", "You don't feel the need to breathe."])}</span>`);
    return true;
  }
  override onStageChange(newStage: number, A: AdvanceDisease) {
    if (!super.onStageChange(newStage, A)) return false;
    const M = A.affectedMob!;
    // Checks the stage the disease is leaving, as the original does
    if (A.stage === 3) M.traits.delete(Trait.NoBreath, DISEASE_TRAIT);
    else if (A.stage === 4) M.traits.add(Trait.NoBreath, DISEASE_TRAIT);
    return true;
  }
  override end(A: AdvanceDisease) {
    if (!super.end(A)) return false;
    if (A.stage >= 4) A.affectedMob?.traits.delete(Trait.NoBreath, DISEASE_TRAIT);
    return true;
  }
}

// ---- sensory.dm ----
/** Mind Restoration: clears the mind's ailments, and at higher thresholds brain traumas and alcohol */
class MindRestoration extends Symptom {
  purgeAlcohol = false;
  traumaHealMild = false;
  traumaHealSevere = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.resistance >= 6) this.traumaHealMild = true;
    if (A.properties.resistance >= 9) this.traumaHealSevere = true;
    if (A.properties.transmittable >= 8) this.purgeAlcohol = true;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    const R = reagentsOf(M);
    if (A.stage >= 3) {
      M.dizziness = Math.max(0, M.dizziness - 2);
      M.drowsyness = Math.max(0, M.drowsyness - 2);
      M.slurring = Math.max(0, M.slurring - 2);
      M.confused = Math.max(0, M.confused - 2);
      if (this.purgeAlcohol) {
        // remove_all_type(/datum/reagent/consumable/ethanol, 3)
        if (R) for (const r of [...R.list]) if (r.path.startsWith("/datum/reagent/consumable/ethanol")) R.remove(r.path, 3);
        if (M instanceof Human) M.drunkenness = Math.max(M.drunkenness - 5, 0);
      }
    }
    if (A.stage >= 4) {
      M.drowsyness = Math.max(0, M.drowsyness - 2);
      if (R?.has("/datum/reagent/toxin/mindbreaker")) R.remove("/datum/reagent/toxin/mindbreaker", 5);
      if (R?.has("/datum/reagent/toxin/histamine")) R.remove("/datum/reagent/toxin/histamine", 5);
      M.hallucination = Math.max(0, M.hallucination - 10);
    }
    if (A.stage >= 5) {
      M.adjustBrainLoss(-3);
      if (this.traumaHealMild && M instanceof Human && prob(10)) cureTraumaType(M, "/datum/brain_trauma", this.traumaHealSevere ? TRAUMA_RESILIENCE_LOBOTOMY : TRAUMA_RESILIENCE_BASIC);
    }
    return true;
  }
}
/** Sensory Restoration: regrows damaged ears, and eyes blinded by damage */
class SensoryRestoration extends Symptom {
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    const eyes = M instanceof Carbon ? getOrgan(M, "eye_sight") : null;
    if (!eyes) return true;
    if (A.stage >= 4) {
      if (M instanceof Carbon) restoreEars(M);
      if (M.blindSources.has(EYE_DAMAGE)) {
        if (prob(20)) {
          M.toChat("<span class='notice'>Your vision slowly returns...</span>");
          M.cureBlind(EYE_DAMAGE);
          M.cureNearsighted(EYE_DAMAGE);
          M.blurEyes(35);
        } else if (M.nearsightSources.has(EYE_DAMAGE)) {
          M.toChat("<span class='notice'>You can finally focus your eyes on distant objects.</span>");
          M.cureNearsighted(EYE_DAMAGE);
          M.blurEyes(10);
        } else if (M.eyeBlind || M.eyeBlurry) {
          M.eyeBlind = 0;
          M.eyeBlurry = 0;
        } else if (eyes.damage > 0) eyes.applyDamage(-1);
      }
    } else if (prob(this.baseMessageChance)) M.toChat(`<span class='notice'>${pick(["Your eyes feel great.", "You feel like your eyes can focus more clearly.", "You don't feel the need to blink.", "Your ears feel great.", "Your healing feels more acute."])}</span>`);
    return true;
  }
}

// ---- shedding.dm ----
/** Alopecia: hair falls out in clumps */
class Shedding extends Symptom {
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (prob(this.baseMessageChance)) warn(M, ["Your scalp itches.", "Your skin feels flaky."]);
    if (M instanceof Human) {
      const H = M;
      if (A.stage === 3 || A.stage === 4) {
        if (H.hairStyle !== "Bald" && H.hairStyle !== "Balding Hair") {
          H.toChat("<span class='warning'>Your hair starts to fall out in clumps...</span>");
          H.addTimer(() => this.shed(H, false), 50);
        }
      } else if (A.stage === 5) {
        if (H.facialHairStyle !== "Shaved" || H.hairStyle !== "Bald") {
          H.toChat("<span class='warning'>Your hair starts to fall out in clumps...</span>");
          H.addTimer(() => this.shed(H, true), 50);
        }
      }
    }
    return true;
  }
  shed(H: Human, fullbald: boolean) {
    if (fullbald) {
      H.facialHairStyle = "Shaved";
      H.hairStyle = "Bald";
    } else H.hairStyle = "Balding Hair";
    H.updateIcon();
  }
}

// ---- shivering.dm ----
/**
 * Shivering: cools the body. The original's thresholds are written as a second /datum/symptom/fever/Start(), which
 * returns at once because fever's own Start() returns nothing; so shivering never gets them, and is always mild.
 */
class Shivering extends Symptom {
  /** Below the cold threshold */
  unsafe = false;
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (!this.unsafe || A.stage < 4) warn(M, ["You feel cold.", "You shiver."]);
    else danger(M, ["You feel your blood run cold.", "You feel ice in your veins.", "You feel like you can't heat up.", "You shiver violently."]);
    if (M.bodytemperature > BODYTEMP_COLD_DAMAGE_LIMIT || this.unsafe) this.chill(M, A);
    return true;
  }
  chill(M: Living, A: AdvanceDisease) {
    const getCold = 6 * this.power;
    const limit = this.unsafe ? 0 : BODYTEMP_COLD_DAMAGE_LIMIT + 1;
    // adjust_bodytemperature(-amount, min)
    M.bodytemperature = Math.max(limit, M.bodytemperature - getCold * A.stage);
    return true;
  }
}

// ---- skin.dm ----
/** Polyvitiligo: colourful pigment in the blood */
class Polyvitiligo extends Symptom {
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage === 5) {
      const banned = ["/datum/reagent/colorful_reagent/crayonpowder/invisible", "/datum/reagent/colorful_reagent/crayonpowder/white"];
      const color = pick(subtypesOf("/datum/reagent/colorful_reagent/crayonpowder").filter((p) => p !== "/datum/reagent/colorful_reagent/crayonpowder" && !banned.includes(p)));
      const R = reagentsOf(M);
      // No flooding humans with 1000 units of colorful reagent
      if (R && color && R.total <= R.maxVolume / 10) R.add(color, 5);
    } else if (prob(50)) M.visibleMessage(`<span class='warning'>${e(M.name)} looks rather vibrant...</span>`, "<span class='notice'>The colors, man, the colors...</span>");
    return true;
  }
}

// ---- sneeze.dm ----
/** Sneezing: spreads the virus through the air, further at high transmission */
class Sneeze extends Symptom {
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.transmittable >= 9) this.power = 2;
    if (A.properties.stealth >= 4) this.suppressWarning = true;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage <= 3) {
      if (!this.suppressWarning) M.emote("sniff");
    } else {
      M.emote("sneeze");
      // Don't spread germs if they covered their mouth
      if (canSpreadAirborneDisease(M)) A.spread(4 + this.power);
    }
    return true;
  }
}

// ---- species.dm ----
/** Necrotic Metabolism: thrives in dead and undead hosts */
class UndeadAdaptation extends Symptom {
  override onAdd(A: AdvanceDisease) {
    A.processDead = true;
    if (!A.infectableBiotypes.includes("undead")) A.infectableBiotypes.push("undead");
  }
  override onRemove(A: AdvanceDisease) {
    A.processDead = false;
    A.infectableBiotypes = A.infectableBiotypes.filter((b) => b !== "undead");
  }
}
/** Inorganic Biology: infects inorganic hosts */
class InorganicAdaptation extends Symptom {
  override onAdd(A: AdvanceDisease) {
    if (!A.infectableBiotypes.includes("inorganic")) A.infectableBiotypes.push("inorganic");
  }
  override onRemove(A: AdvanceDisease) {
    A.infectableBiotypes = A.infectableBiotypes.filter((b) => b !== "inorganic");
  }
}

// ---- vision.dm ----
/** Hyphema: eye damage, nearsightedness, then blindness (or the eyes falling out) */
class VisionLoss extends Symptom {
  removeEyes = false;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stealth >= 4) this.suppressWarning = true;
    if (A.properties.resistance >= 12) this.removeEyes = true;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob;
    if (!(M instanceof Carbon)) return true;
    const eyes = getOrgan(M, "eye_sight");
    if (!eyes) return true;
    if (A.stage <= 2) {
      if (prob(this.baseMessageChance) && !this.suppressWarning) M.toChat("<span class='warning'>Your eyes itch.</span>");
    } else if (A.stage <= 4) {
      M.toChat("<span class='warning'><b>Your eyes burn!</b></span>");
      M.blurEyes(10);
      eyes.applyDamage(1);
    } else {
      M.blurEyes(20);
      eyes.applyDamage(5);
      if (eyes.damage >= 10) M.becomeNearsighted(EYE_DAMAGE);
      if (prob(eyes.damage - 10 + 1)) {
        if (!this.removeEyes) {
          if (!M.isBlind()) {
            M.toChat("<span class='userdanger'>You go blind!</span>");
            eyes.applyDamage(eyes.maxHealth);
          }
        } else {
          M.visibleMessage(`<span class='warning'>${e(M.name)}'s eyes fall out of their sockets!</span>`, "<span class='userdanger'>Your eyes fall out of their sockets!</span>");
          eyes.remove(M);
          eyes.forceMove(M.getTurf());
        }
      } else M.toChat("<span class='userdanger'>Your eyes burn horrifically!</span>");
    }
    return true;
  }
}

// ---- voice_change.dm ----
interface LanguageSnapshot {
  languages: string[];
  shadowLanguages: string[];
  onlySpeaksLanguage: string | null;
  selectedLanguage: string | null;
}
/** Voice Change: a random voice from stage five, and at very high transmission a random language */
class VoiceChange extends Symptom {
  scrambleLanguage = false;
  currentLanguage: string | null = null;
  originalLanguage: LanguageSnapshot | null = null;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stealth >= 3) this.suppressWarning = true;
    // Faster change of voice
    if (A.properties.stage_rate >= 7) {
      this.baseMessageChance = 25;
      this.symptomDelayMin = 25;
      this.symptomDelayMax = 85;
    }
    if (A.properties.transmittable >= 14) {
      this.scrambleLanguage = true;
      const M = A.affectedMob!;
      this.originalLanguage = { languages: [...M.languages], shadowLanguages: [...M.shadowLanguages], onlySpeaksLanguage: M.onlySpeaksLanguage, selectedLanguage: M.selectedLanguage };
    }
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage <= 4) {
      if (prob(this.baseMessageChance) && !this.suppressWarning) warn(M, ["Your throat hurts.", "You clear your throat."]);
    } else if (M instanceof Human) {
      M.setSpecialVoice(M.species.randomName?.(M.gender) ?? randomHumanName(M.gender));
      if (this.scrambleLanguage) {
        if (this.currentLanguage) M.removeLanguage(this.currentLanguage);
        const options = subtypesOf("/datum/language")
          .filter((p) => p !== "/datum/language/common")
          .map((p) => languageByPath(p))
          .filter((id): id is string => !!id);
        this.currentLanguage = options.length ? pick(options) : null;
        if (this.currentLanguage) {
          M.grantLanguage(this.currentLanguage);
          M.onlySpeaksLanguage = this.currentLanguage;
        }
      }
    }
    return true;
  }
  override end(A: AdvanceDisease) {
    super.end(A);
    const M = A.affectedMob;
    if (M instanceof Human) M.unsetSpecialVoice();
    if (this.scrambleLanguage && M && this.originalLanguage) {
      const O = this.originalLanguage;
      M.languages = [...O.languages];
      M.shadowLanguages = [...O.shadowLanguages];
      M.onlySpeaksLanguage = null;
      // The original assigns the language holder itself here, which leaves no valid default language
      M.selectedLanguage = null;
      this.currentLanguage = null;
      this.originalLanguage = null;
    }
    return true;
  }
}

// ---- vomit.dm ----
/** Vomiting: spreads the virus through the vomit; blood at high resistance, projectile at high transmission */
class Vomit extends Symptom {
  vomitBlood = false;
  projVomit = 0;
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    if (A.properties.stealth >= 4) this.suppressWarning = true;
    if (A.properties.resistance >= 7) this.vomitBlood = true;
    if (A.properties.transmittable >= 7) this.projVomit = 5;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage <= 4) {
      if (prob(this.baseMessageChance) && !this.suppressWarning) warn(M, ["You feel nauseated.", "You feel like you're going to throw up!"]);
    } else this.vomit(M);
    return true;
  }
  vomit(M: Living) {
    if (M instanceof Carbon) M.vomit(20, this.vomitBlood, true, this.projVomit);
  }
}

// ---- weight.dm ----
/** Weight Loss: starving no matter what is eaten */
class WeightLoss extends Symptom {
  override start(A: AdvanceDisease) {
    if (!super.start(A)) return false;
    // Warns less often
    if (A.properties.stealth >= 4) this.baseMessageChance = 25;
    return true;
  }
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const M = A.affectedMob!;
    if (A.stage <= 4) {
      if (prob(this.baseMessageChance)) warn(M, ["You feel hungry.", "You crave for food."]);
    } else {
      M.toChat(`<span class='warning'><i>${pick(["So hungry...", "You'd kill someone for a bite of food...", "Hunger cramps seize you..."])}</i></span>`);
      if (M instanceof Human) {
        M.overeatduration = Math.max(M.overeatduration - 100, 0);
        M.nutrition = Math.max(0, M.nutrition - 100);
      }
    }
    return true;
  }
}

// ---- youth.dm ----
/** Eternal Youth: the host grows younger with each stage */
class Youth extends Symptom {
  override activate(A: AdvanceDisease) {
    if (!super.activate(A)) return false;
    const H = A.affectedMob;
    if (!(H instanceof Human)) return true;
    const steps: [number, string][] = [
      [41, "You haven't had this much energy in years!"],
      [36, "You're suddenly in a good mood."],
      [31, "You begin to feel more lithe."],
      [26, "You feel reinvigorated."],
      [21, "You feel like you can take on the world!"],
    ];
    const step = steps[A.stage - 1];
    if (step && H.age > step[0]) {
      H.age = step[0];
      H.toChat(`<span class='notice'>${step[1]}</span>`);
    }
    return true;
  }
}

/** Viral self-adaptation and evolutionary acceleration only change the disease's properties */
class PropertyOnly extends Symptom {}

registerSymptom("/datum/symptom/nano_boost", NanoBoost);
registerSymptom("/datum/symptom/nano_destroy", NanoDestroy);
registerSymptom("/datum/symptom/narcolepsy", Narcolepsy);
registerSymptom("/datum/symptom/oxygen", SelfRespiration);
registerSymptom("/datum/symptom/mind_restoration", MindRestoration);
registerSymptom("/datum/symptom/sensory_restoration", SensoryRestoration);
registerSymptom("/datum/symptom/shedding", Shedding);
registerSymptom("/datum/symptom/shivering", Shivering);
registerSymptom("/datum/symptom/polyvitiligo", Polyvitiligo);
registerSymptom("/datum/symptom/sneeze", Sneeze);
registerSymptom("/datum/symptom/undead_adaptation", UndeadAdaptation);
registerSymptom("/datum/symptom/inorganic_adaptation", InorganicAdaptation);
registerSymptom("/datum/symptom/viraladaptation", PropertyOnly);
registerSymptom("/datum/symptom/viralevolution", PropertyOnly);
registerSymptom("/datum/symptom/visionloss", VisionLoss);
registerSymptom("/datum/symptom/voice_change", VoiceChange);
registerSymptom("/datum/symptom/vomit", Vomit);
registerSymptom("/datum/symptom/weight_loss", WeightLoss);
registerSymptom("/datum/symptom/youth", Youth);
