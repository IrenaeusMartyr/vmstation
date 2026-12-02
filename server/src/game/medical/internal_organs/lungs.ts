// The lungs (modules/surgery/organs/lungs.dm). A human's breath goes through check_breath() here: too little of the
// gas the lungs need suffocates, too much of the wrong ones poisons, and nitrous oxide, BZ, tritium, nitryl,
// stimulum and miasma each do their own thing. The breath's temperature can freeze or scald the airway.
import { world } from "../../../engine/world";
import { escapeHtml as e } from "../../../engine/atom";
import { Stat } from "../../../engine/mob";
import { Trait } from "../../../engine/traits";
import { registerType } from "../../../engine/registry";
import { Carbon, Human } from "../../mobs/human";
import type { DamageKind } from "../../mobs/living";
import type { GasMixture } from "../../atmos/gas";
import { R_IDEAL_GAS_EQUATION } from "../../atmos/gas";
import { addMoodEvent, clearMoodEvent } from "../../mood";
import { infect, diseaseDef } from "../../disease/disease";
import { randomVirus } from "../../disease/virology";
import { Organ, ORGAN_SYNTHETIC, STANDARD_ORGAN_THRESHOLD, STANDARD_ORGAN_HEALING, STANDARD_ORGAN_DECAY } from "../organs";
import { prob, pick, clamp } from "../../util";

/** BREATH_VOLUME: liters in a normal breath */
export const BREATH_VOLUME = 0.5;
/** HUMAN_MAX_OXYLOSS */
export const HUMAN_MAX_OXYLOSS = 3;
/** HUMAN_CRIT_MAX_OXYLOSS: SSmobs.wait / 30 */
export const HUMAN_CRIT_MAX_OXYLOSS = 20 / 30;
const MIN_TOXIC_GAS_DAMAGE = 1;
const MAX_TOXIC_GAS_DAMAGE = 10;
/** DISGUST_LEVEL_MAXEDOUT */
const DISGUST_LEVEL_MAXEDOUT = 150;

/** gas_mixture/get_breath_partial_pressure() */
export function breathPartialPressure(breath: GasMixture, moles: number) {
  return (moles * R_IDEAL_GAS_EQUATION * breath.temperature) / BREATH_VOLUME;
}

export class Lungs extends Organ {
  override type = "/obj/item/organ/lungs";
  override slot = "lungs";
  override healingFactor = STANDARD_ORGAN_HEALING;
  override decayFactor = STANDARD_ORGAN_DECAY;
  failed = false;
  // Partial pressures, in kPa
  safeOxygenMin = 16;
  safeOxygenMax = 0;
  safeNitroMin = 0;
  safeNitroMax = 0;
  safeCo2Min = 0;
  safeCo2Max = 10;
  safeToxinsMin = 0;
  safeToxinsMax = 0.05;
  /** Sleeping agent */
  SAParaMin = 1;
  SASleepMin = 5;
  /** BZ gas */
  BZTripBallsMin = 1;
  /** Nitryl and stimulum */
  gasStimulationMin = 0.002;
  oxyBreathDamMin = MIN_TOXIC_GAS_DAMAGE;
  oxyBreathDamMax = MAX_TOXIC_GAS_DAMAGE;
  oxyDamageType: DamageKind = "oxy";
  nitroBreathDamMin = MIN_TOXIC_GAS_DAMAGE;
  nitroBreathDamMax = MAX_TOXIC_GAS_DAMAGE;
  nitroDamageType: DamageKind = "oxy";
  co2BreathDamMin = MIN_TOXIC_GAS_DAMAGE;
  co2BreathDamMax = MAX_TOXIC_GAS_DAMAGE;
  co2DamageType: DamageKind = "oxy";
  toxBreathDamMin = MIN_TOXIC_GAS_DAMAGE;
  toxBreathDamMax = MAX_TOXIC_GAS_DAMAGE;
  toxDamageType: DamageKind = "tox";
  coldMessage = "your face freezing and an icicle forming";
  coldLevel1Threshold = 260;
  coldLevel2Threshold = 200;
  coldLevel3Threshold = 120;
  // Gas damage levels can be negative, to heal instead
  coldLevel1Damage = 0.5;
  coldLevel2Damage = 1.5;
  coldLevel3Damage = 3;
  coldDamageType: DamageKind = "burn";
  hotMessage = "your face burning and a searing heat";
  heatLevel1Threshold = 360;
  heatLevel2Threshold = 400;
  heatLevel3Threshold = 1000;
  heatLevel1Damage = 2;
  heatLevel2Damage = 4;
  heatLevel3Damage = 8;
  heatDamageType: DamageKind = "burn";
  critStabilizingReagent = "/datum/reagent/medicine/epinephrine";

  /** check_breath(): returns false when there was nothing to breathe */
  checkBreath(breath: GasMixture | null, H: Human): boolean {
    if (H.hasTrait(Trait.Godmode) || H.hasTrait(Trait.NoBreath)) return true;
    if (!breath || breath.totalMoles() === 0) {
      if (H.reagents.has(this.critStabilizingReagent)) return false;
      if (H.health >= H.critThreshold) H.adjustOxyLoss(HUMAN_MAX_OXYLOSS);
      else if (!H.hasTrait(Trait.NoCritDamage)) H.adjustOxyLoss(HUMAN_CRIT_MAX_OXYLOSS);
      H.failedLastBreath = true;
      if (this.safeOxygenMin) H.throwAlert("not_enough_oxy", "/obj/screen/alert/not_enough_oxy");
      else if (this.safeToxinsMin) H.throwAlert("not_enough_tox", "/obj/screen/alert/not_enough_tox");
      else if (this.safeCo2Min) H.throwAlert("not_enough_co2", "/obj/screen/alert/not_enough_co2");
      else if (this.safeNitroMin) H.throwAlert("not_enough_nitro", "/obj/screen/alert/not_enough_nitro");
      return false;
    }
    const g = (id: string) => breath.get(id);
    const pp = (moles: number) => breathPartialPressure(breath, moles);
    let gasBreathed = 0;
    // Partial pressures in our breath (pluoxium counts eight times over as oxygen)
    const O2pp = pp(g("o2")) + 8 * pp(g("pluox"));
    const N2pp = pp(g("n2"));
    const toxinsPp = pp(g("plasma"));
    const CO2pp = pp(g("co2"));

    // ---- oxygen ----
    // Too much oxygen (some species don't like it)
    if (this.safeOxygenMax) {
      if (O2pp > this.safeOxygenMax) {
        const ratio = (g("o2") / this.safeOxygenMax) * 10;
        H.applyDamage(clamp(ratio, this.oxyBreathDamMin, this.oxyBreathDamMax), this.oxyDamageType);
        H.throwAlert("too_much_oxy", "/obj/screen/alert/too_much_oxy");
      } else H.clearAlert("too_much_oxy");
    }
    // Too little oxygen
    if (this.safeOxygenMin) {
      if (O2pp < this.safeOxygenMin) {
        gasBreathed = this.handleTooLittleBreath(H, O2pp, this.safeOxygenMin, g("o2"));
        H.throwAlert("not_enough_oxy", "/obj/screen/alert/not_enough_oxy");
      } else {
        H.failedLastBreath = false;
        if (H.health >= H.critThreshold) H.adjustOxyLoss(-5);
        gasBreathed = g("o2");
        H.clearAlert("not_enough_oxy");
      }
    }
    // Exhale
    breath.add("o2", -gasBreathed);
    breath.add("co2", gasBreathed);
    gasBreathed = 0;

    // ---- nitrogen ----
    if (this.safeNitroMax) {
      if (N2pp > this.safeNitroMax) {
        const ratio = (g("n2") / this.safeNitroMax) * 10;
        H.applyDamage(clamp(ratio, this.nitroBreathDamMin, this.nitroBreathDamMax), this.nitroDamageType);
        H.throwAlert("too_much_nitro", "/obj/screen/alert/too_much_nitro");
      } else H.clearAlert("too_much_nitro");
    }
    if (this.safeNitroMin) {
      if (N2pp < this.safeNitroMin) {
        gasBreathed = this.handleTooLittleBreath(H, N2pp, this.safeNitroMin, g("n2"));
        H.throwAlert("nitro", "/obj/screen/alert/not_enough_nitro");
      } else {
        H.failedLastBreath = false;
        if (H.health >= H.critThreshold) H.adjustOxyLoss(-5);
        gasBreathed = g("n2");
        H.clearAlert("nitro");
      }
    }
    breath.add("n2", -gasBreathed);
    breath.add("co2", gasBreathed);
    gasBreathed = 0;

    // ---- carbon dioxide ----
    // CO2 doesn't affect failed_last_breath, so too much of it hurts once every four ticks rather than every tick
    if (this.safeCo2Max) {
      if (CO2pp > this.safeCo2Max) {
        // The first breath with too much CO2 starts a counter: they pass out after about twelve seconds
        if (!H.co2overloadtime) H.co2overloadtime = world.time;
        else if (world.time - H.co2overloadtime > 120) {
          H.unconscious(60);
          // Hurt them a little, to let them know it means business
          H.applyDamage(3, this.co2DamageType);
          // Thirty seconds in: start killing them, for their own good
          if (world.time - H.co2overloadtime > 300) H.applyDamage(8, this.co2DamageType);
          H.throwAlert("too_much_co2", "/obj/screen/alert/too_much_co2");
        }
        // Some chance for them to notice something is wrong
        if (prob(20)) H.emote("cough");
      } else {
        H.co2overloadtime = 0;
        H.clearAlert("too_much_co2");
      }
    }
    if (this.safeCo2Min) {
      if (CO2pp < this.safeCo2Min) {
        gasBreathed = this.handleTooLittleBreath(H, CO2pp, this.safeCo2Min, g("co2"));
        H.throwAlert("not_enough_co2", "/obj/screen/alert/not_enough_co2");
      } else {
        H.failedLastBreath = false;
        if (H.health >= H.critThreshold) H.adjustOxyLoss(-5);
        gasBreathed = g("co2");
        H.clearAlert("not_enough_co2");
      }
    }
    breath.add("co2", -gasBreathed);
    breath.add("o2", gasBreathed);
    gasBreathed = 0;

    // ---- plasma ----
    if (this.safeToxinsMax) {
      if (toxinsPp > this.safeToxinsMax) {
        const ratio = (g("plasma") / this.safeToxinsMax) * 10;
        H.applyDamage(clamp(ratio, this.toxBreathDamMin, this.toxBreathDamMax), this.toxDamageType);
        H.throwAlert("too_much_tox", "/obj/screen/alert/too_much_tox");
      } else H.clearAlert("too_much_tox");
    }
    if (this.safeToxinsMin) {
      if (toxinsPp < this.safeToxinsMin) {
        gasBreathed = this.handleTooLittleBreath(H, toxinsPp, this.safeToxinsMin, g("plasma"));
        H.throwAlert("not_enough_tox", "/obj/screen/alert/not_enough_tox");
      } else {
        H.failedLastBreath = false;
        if (H.health >= H.critThreshold) H.adjustOxyLoss(-5);
        gasBreathed = g("plasma");
        H.clearAlert("not_enough_tox");
      }
    }
    breath.add("plasma", -gasBreathed);
    breath.add("co2", gasBreathed);
    gasBreathed = 0;

    // ---- traces ----
    // Nitrous oxide
    const SApp = pp(g("n2o"));
    if (SApp > this.SAParaMin) {
      // Sixty gives them a second to wake up and run away a bit
      H.unconscious(60);
      // Enough to make them sleep as well
      if (SApp > this.SASleepMin) H.sleeping(Math.max(H.amountSleeping() + 40, 200));
    } else if (SApp > 0.01) {
      // Only a little sleeping gas: a warning
      if (prob(20)) {
        H.emote(pick(["giggle", "laugh"]));
        addMoodEvent(H, "chemical_euphoria", "/datum/mood_event/chemical_euphoria");
      }
    } else clearMoodEvent(H, "chemical_euphoria");

    // BZ
    const bzPp = pp(g("bz"));
    if (bzPp > this.BZTripBallsMin) {
      H.hallucination += 10;
      H.reagents.add("/datum/reagent/bz_metabolites", 5);
      if (prob(33)) H.adjustBrainLoss(Math.min(3, Math.max(0, 150 - H.brainLoss)));
    } else if (bzPp > 0.01) {
      H.hallucination += 5;
      H.reagents.add("/datum/reagent/bz_metabolites", 1);
    }

    // Tritium: breathing half an atmosphere of radioactive gas is a mistake
    const tritPp = pp(g("tritium"));
    H.radiation += tritPp > 50 ? tritPp / 2 : tritPp / 10;

    // Nitryl
    const nitrylPp = pp(g("no2"));
    if (prob(nitrylPp)) H.toChat("<span class='alert'>Your mouth feels like it's burning!</span>");
    if (nitrylPp > 40) {
      H.emote("gasp");
      H.adjustFireLoss(10);
      if (prob(nitrylPp / 2)) {
        H.toChat("<span class='alert'>Your throat closes up!</span>");
        H.silent = Math.max(H.silent, 3);
      }
    } else H.adjustFireLoss(nitrylPp / 4);
    gasBreathed = g("no2");
    if (gasBreathed > this.gasStimulationMin) H.reagents.add("/datum/reagent/nitryl", 1);
    breath.add("no2", -gasBreathed);

    // Stimulum
    gasBreathed = g("stim");
    if (gasBreathed > this.gasStimulationMin) {
      const existing = H.reagents.amount("/datum/reagent/stimulum");
      H.reagents.add("/datum/reagent/stimulum", Math.max(0, 1 - existing));
    }
    breath.add("stim", -gasBreathed);

    // Miasma
    if (g("miasma")) {
      const miasmaPp = pp(g("miasma"));
      // Miasma sickness: at most six symptoms, of at most level eight
      if (prob(0.5 * miasmaPp)) {
        const id = randomVirus(Math.min(Math.round(Math.max(miasmaPp / 2, 1)), 6), Math.min(Math.round(Math.max(miasmaPp, 1)), 8));
        const def = diseaseDef(id);
        if (def) def.name = "Unknown";
        infect(H, id);
      }
      if (miasmaPp >= 0.25 && miasmaPp < 5) {
        // A little warning at low pressure
        clearMoodEvent(H, "smell");
        if (prob(5)) H.toChat("<span class='notice'>There is an unpleasant smell in the air.</span>");
      } else if (miasmaPp >= 5 && miasmaPp < 15) {
        if (prob(15)) {
          H.toChat("<span class='warning'>You smell something horribly decayed inside this room.</span>");
          addMoodEvent(H, "smell", "/datum/mood_event/disgust/bad_smell");
        }
      } else if (miasmaPp >= 15 && miasmaPp < 30) {
        // A small chance to vomit. By now people have their internals on anyway
        if (prob(5)) {
          H.toChat("<span class='warning'>The stench of rotting carcasses is unbearable!</span>");
          addMoodEvent(H, "smell", "/datum/mood_event/disgust/nauseating_stench");
          H.vomit();
        }
      } else if (miasmaPp >= 30) {
        if (prob(15)) {
          H.toChat("<span class='warning'>The stench of rotting carcasses is unbearable!</span>");
          addMoodEvent(H, "smell", "/datum/mood_event/disgust/nauseating_stench");
          H.vomit();
        }
      } else clearMoodEvent(H, "smell");
      // A full miasma atmosphere is about ten disgust a breath
      H.disgust = clamp(H.disgust + 0.1 * miasmaPp, 0, DISGUST_LEVEL_MAXEDOUT);
      breath.add("miasma", -gasBreathed);
    } else clearMoodEvent(H, "smell");

    this.handleBreathTemperature(breath, H);
    return true;
  }

  /** handle_too_little_breath(): suffocate in proportion; returns how much of the gas was used */
  handleTooLittleBreath(H: Human, breathPp: number, safeBreathMin: number, truePp: number): number {
    if (!safeBreathMin) return 0;
    if (prob(20)) H.emote("gasp");
    if (breathPp > 0) {
      const ratio = safeBreathMin / breathPp;
      // Not too fast: space only does HUMAN_MAX_OXYLOSS after all
      H.adjustOxyLoss(Math.min(5 * ratio, HUMAN_MAX_OXYLOSS));
      H.failedLastBreath = true;
      return (truePp * ratio) / 6;
    }
    H.adjustOxyLoss(HUMAN_MAX_OXYLOSS);
    H.failedLastBreath = true;
    return 0;
  }

  /** handle_breath_temperature(): breathing very cold or very hot air hurts */
  handleBreathTemperature(breath: GasMixture, H: Human) {
    const t = breath.temperature;
    if (!H.hasTrait(Trait.ResistCold)) {
      const coldMod = H.species.coldMod ?? 1;
      if (t < this.coldLevel3Threshold) H.applyDamage(this.coldLevel3Damage * coldMod, this.coldDamageType);
      if (t > this.coldLevel3Threshold && t < this.coldLevel2Threshold) H.applyDamage(this.coldLevel2Damage * coldMod, this.coldDamageType);
      if (t > this.coldLevel2Threshold && t < this.coldLevel1Threshold) H.applyDamage(this.coldLevel1Damage * coldMod, this.coldDamageType);
      if (t < this.coldLevel1Threshold && prob(20)) H.toChat(`<span class='warning'>You feel ${this.coldMessage} in your ${e(this.name)}!</span>`);
    }
    if (!H.hasTrait(Trait.ResistHeat)) {
      const heatMod = H.species.heatMod ?? 1;
      if (t > this.heatLevel1Threshold && t < this.heatLevel2Threshold) H.applyDamage(this.heatLevel1Damage * heatMod, this.heatDamageType);
      if (t > this.heatLevel2Threshold && t < this.heatLevel3Threshold) H.applyDamage(this.heatLevel2Damage * heatMod, this.heatDamageType);
      if (t > this.heatLevel3Threshold) H.applyDamage(this.heatLevel3Damage * heatMod, this.heatDamageType);
      if (t > this.heatLevel1Threshold && prob(20)) H.toChat(`<span class='warning'>You feel ${this.hotMessage} in your ${e(this.name)}!</span>`);
    }
  }

  /** on_life(): failing lungs leave their owner gasping */
  override onLife() {
    super.onLife();
    const owner = this.owner;
    if (!owner) return;
    if (!this.failed && this.failing) {
      if (owner.stat === Stat.Conscious) owner.visibleMessage(`<span class='danger'>${e(owner.name)} grabs their throat, struggling for breath!</span>`, "<span class='userdanger'>You suddenly feel like you can't breathe!</span>");
      this.failed = true;
    } else if (!this.failing) this.failed = false;
  }

  override prepareEat() {
    const S = super.prepareEat() as (ReturnType<Organ["prepareEat"]> & { reagents?: { add(p: string, n: number): number } }) | null;
    S?.reagents?.add("/datum/reagent/medicine/salbutamol", 5);
    return S;
  }
}

/** Slime people's vacuole: breathing plasma feeds their blood */
export class SlimeLungs extends Lungs {
  override type = "/obj/item/organ/lungs/slime";
  override checkBreath(breath: GasMixture | null, H: Human) {
    const r = super.checkBreath(breath, H);
    if (breath && breath.get("plasma")) {
      const plasmaPp = breathPartialPressure(breath, breath.get("plasma"));
      // Ten a second when breathing nothing but plasma, which would suffocate them
      H.bloodVolume += 0.2 * plasmaPp;
    }
    return r;
  }
}

/** Cybernetic lungs: an EMP knocks the breath out of their owner */
export class CyberneticLungs extends Lungs {
  override type = "/obj/item/organ/lungs/cybernetic";
  override organFlags = ORGAN_SYNTHETIC;
  override maxHealth = 1.1 * STANDARD_ORGAN_THRESHOLD;
  override safeOxygenMin = 13;
  override empAct(severity: number) {
    super.empAct(severity);
    if (this.owner) (this.owner as Carbon & { losebreath: number }).losebreath = 20;
  }
}

registerType("/obj/item/organ/lungs", Lungs);
registerType("/obj/item/organ/lungs/slime", SlimeLungs);
registerType("/obj/item/organ/lungs/cybernetic", CyberneticLungs);
