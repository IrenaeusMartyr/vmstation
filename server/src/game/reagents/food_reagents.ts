// /datum/reagent/consumable (modules/reagents/chemistry/reagents/food_reagents.dm): food, drink and condiments.
// Everything here feeds whoever metabolizes it, and good food and drink lift the mood of whoever tastes it.
import { world } from "../../engine/world";
import { escapeHtml, ColourPriority } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Obj } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { Reagent, ReagentMethod, ReagentState, REM, REAGENTS_METABOLISM, registerReagent, type ReagentMob } from "./reagent";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Monkey } from "../mobs/monkey";
import { Slime } from "../mobs/slime";
import { healBodypartDamage, type BodypartOwner } from "../mobs/bodyparts";
import { getOrgan } from "../medical/organs";
import { surgeriesOf } from "../medical/surgery";
import { etherealStomach, isEthereal } from "../mobs/ethereal_charge";
import { hasBane, disruptSpells } from "../antag/devil";
import { BODYTEMP_NORMAL, TEMPERATURE_DAMAGE_COEFFICIENT } from "../atmos/breathing";
import { MOLES_CELLSTANDARD } from "../atmos/gas";
import { Hotspot, assumeAir, removeAir } from "../atmos/air";
import { OpenTurf, Space } from "../turfs/turfs";
import { TurfWet } from "../turfs/wet_floor";
import type { DeepFryHolder } from "../kitchen/machines";
import { DrugReagent } from "./drug_reagents";
import { mindOf } from "../mind";
import { Cleanable } from "../effects/effects";
import { prob, rand, pick } from "../util";

/** NUTRITION_LEVEL_FULL: past this a mob is full */
const NUTRITION_LEVEL_FULL = 550;

/** How good a drink or a dish is (__DEFINES/food.dm) */
export enum FoodQuality {
  DrinkNice = 1,
  DrinkGood = 2,
  DrinkVeryGood = 3,
  DrinkFantastic = 4,
  FoodAmazing = 5,
}

/** The mood event and its category for each quality */
const QUALITY_MOODS: Record<FoodQuality, [category: string, event: string]> = {
  [FoodQuality.DrinkNice]: ["quality_drink", "quality_nice"],
  [FoodQuality.DrinkGood]: ["quality_drink", "quality_good"],
  [FoodQuality.DrinkVeryGood]: ["quality_drink", "quality_verygood"],
  [FoodQuality.DrinkFantastic]: ["quality_drink", "quality_fantastic"],
  [FoodQuality.FoodAmazing]: ["quality_food", "amazingtaste"],
};

/** A mob that can get hungry */
interface Eater extends ReagentMob {
  nutrition: number;
}

export class ConsumableReagent extends Reagent {
  override type = "/datum/reagent/consumable";
  override name = "Consumable";
  override tasteDescription = "generic food";
  override tasteMult = 4;
  nutrimentFactor = 1 * REAGENTS_METABOLISM;
  /** Affects mood, typically higher for mixed drinks with more complex recipes */
  quality = 0;

  override onMobLife(M: ReagentMob): void {
    this.currentCycle++;
    if (M.isType("/mob/living/carbon/human") && !M.hasTrait(Trait.NoHunger)) {
      const H = M as Eater;
      H.nutrition = Math.max(0, H.nutrition + this.nutrimentFactor);
    }
    this.holder?.remove(this.type, this.metabolizationRate);
  }

  override reactionMob(M: ReagentMob, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (method === ReagentMethod.Ingest && this.quality && !M.hasTrait(Trait.Ageusia)) {
      const mood = QUALITY_MOODS[this.quality as FoodQuality];
      if (mood) world.events.emit("moodEvent", M, mood[0], mood[1]);
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }
}

registerReagent(ConsumableReagent);

/** counterlist_normalise(): scales the counts so they add up to 1 */
function counterlistNormalise(list: Record<string, number>): Record<string, number> {
  let total = 0;
  for (const v of Object.values(list)) total += Number(v);
  if (total) for (const k of Object.keys(list)) list[k] = Number(list[k]) / total;
  return list;
}

/** counterlist_scale() */
function counterlistScale(list: Record<string, number>, scalar: number): void {
  for (const k of Object.keys(list)) list[k] = Number(list[k]) * scalar;
}

/** Nutriment: its data is what it tastes of, as the share of each flavour */
export class NutrimentReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/nutriment";
  override name = "Nutriment";
  override description = "All the vitamins, minerals, and carbohydrates the body needs in pure form.";
  override reagentState = ReagentState.Solid;
  override nutrimentFactor = 15 * REAGENTS_METABOLISM;
  override color = "#664330";
  bruteHeal = 1;
  burnHeal = 0;

  override onMobLife(M: ReagentMob): void {
    if (prob(50)) healBodypartDamage(M as unknown as BodypartOwner, this.bruteHeal, this.burnHeal, 0);
    super.onMobLife(M);
  }

  /** Taste data can be ("salt" = 3, "chips" = 1), and is kept normalised as ("salt" = 0.75, "chips" = 0.25) */
  override onNew(suppliedData: Record<string, unknown>): void {
    this.data = counterlistNormalise({ ...(suppliedData as Record<string, number>) });
  }

  override onMerge(newData: Record<string, unknown> | null, newVolume: number): void {
    if (!newData || !Object.keys(newData).length) return;
    const tasteAmounts: Record<string, number> = { ...((this.data ?? {}) as Record<string, number>) };
    counterlistScale(tasteAmounts, this.volume);
    const otherTasteAmounts: Record<string, number> = { ...(newData as Record<string, number>) };
    counterlistScale(otherTasteAmounts, newVolume);
    for (const [k, v] of Object.entries(otherTasteAmounts)) tasteAmounts[k] = (tasteAmounts[k] ?? 0) + v;
    this.data = counterlistNormalise(tasteAmounts);
  }
}

registerReagent(NutrimentReagent);

/** /datum/reagent/consumable/nutriment/vitamin */
class VitaminReagent extends NutrimentReagent {
  override type = "/datum/reagent/consumable/nutriment/vitamin";

  override onMobLife(M: Carbon): void {
    if (M instanceof Human && M.satiety < 600) {
      M.satiety += 30;
    }
    super.onMobLife(M);
  }
}
registerReagent(VitaminReagent);

/** /datum/reagent/consumable/cooking_oil */
class CookingOilReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/cooking_oil";
  /** Around ~350 F (117 C) which deep fryers operate around in the real world */
  fryTemperature = 450;

  override reactionObj(O: Obj, reacVolume: number): void {
    if (this.holder && this.holder.chemTemp >= this.fryTemperature) {
      if (O instanceof Item && !O.isType("/obj/item/reagent_containers/food/snacks/deepfryholder")) {
        O.loc?.visibleMessage(`<span class='warning'>${escapeHtml(O.name)} rapidly fries as it's splashed with hot oil! Somehow.</span>`);
        const T = O.getTurf();
        if (!T) {
          return;
        }
        const F = world.spawn<DeepFryHolder>("/obj/item/reagent_containers/food/snacks/deepfryholder", T);
        F.takeFrom(O);
        F.fry(this.volume);
        F.reagents.add("/datum/reagent/consumable/cooking_oil", reacVolume);
      }
    }
  }

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    const boiling = !!this.holder && this.holder.chemTemp >= this.fryTemperature;
    if (method !== ReagentMethod.Vapor && method !== ReagentMethod.Touch) { // Directly coats the mob, and doesn't go into their bloodstream
      return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
    }
    if (!boiling) {
      return true;
    }
    let oilDamage = (this.holder!.chemTemp / this.fryTemperature) * 0.33; // Damage taken per unit
    if (method === ReagentMethod.Touch) {
      oilDamage *= 1 - M.getPermeabilityProtection();
    }
    const fryLoss = Math.floor(Math.min(38, oilDamage * reacVolume));
    if (!M.hasTrait(Trait.OilFried)) {
      M.visibleMessage(`<span class='warning'>The boiling oil sizzles as it covers ${escapeHtml(M.name)}!</span>`, "<span class='userdanger'>You're covered in boiling oil!</span>");
      if (fryLoss) {
        M.emote("scream");
      }
      M.playSound("sound/machines/fryer/deep_fryer_emerge.ogg", 25, true);
      // Tones down the spam from dipping into frying oil again and again
      M.traits.add(Trait.OilFried, "cooking_oil_react");
      M.addTimer(() => M.traits.delete(Trait.OilFried, "cooking_oil_react"), 300);
    }
    if (fryLoss) {
      M.adjustFireLoss(fryLoss);
    }
    return true;
  }

  override reactionTurf(T: Turf, reacVolume: number): void {
    if (!(T instanceof OpenTurf) || T instanceof Space) {
      return;
    }
    if (reacVolume >= 5) {
      T.makeSlippery(TurfWet.Lube, 10000, reacVolume * 1500);
      T.name = `deep-fried ${T.name.replace(/^(deep-fried )+/, "")}`;
      T.addAtomColour(this.color, ColourPriority.Temporary);
    }
  }
}
registerReagent(CookingOilReagent);

/** /datum/reagent/consumable/sugar */
class SugarReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/sugar";

  override overdoseStart(M: Carbon): void {
    M.toChat("<span class='userdanger'>You go into hyperglycaemic shock! Lay off the twinkies!</span>");
    M.adjustSleeping(60000);
    super.overdoseStart(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustSleeping(4000);
    super.overdoseProcess(M);
  }
}
registerReagent(SugarReagent);

/** /datum/reagent/consumable/capsaicin */
class CapsaicinReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/capsaicin";

  override onMobLife(M: Carbon): void {
    let heating = 0;
    if (this.currentCycle >= 1 && this.currentCycle <= 15) {
      heating = 5 * TEMPERATURE_DAMAGE_COEFFICIENT;
      if (this.holder!.has("/datum/reagent/cryostylane")) {
        this.holder!.remove("/datum/reagent/cryostylane", 5);
      }
      if (M instanceof Slime) {
        heating = rand(5, 20);
      }
    } else if (this.currentCycle >= 15 && this.currentCycle <= 25) {
      heating = 10 * TEMPERATURE_DAMAGE_COEFFICIENT;
      if (M instanceof Slime) {
        heating = rand(10, 20);
      }
    } else if (this.currentCycle >= 25 && this.currentCycle <= 35) {
      heating = 15 * TEMPERATURE_DAMAGE_COEFFICIENT;
      if (M instanceof Slime) {
        heating = rand(15, 20);
      }
    } else if (this.currentCycle >= 35) {
      heating = 20 * TEMPERATURE_DAMAGE_COEFFICIENT;
      if (M instanceof Slime) {
        heating = rand(20, 25);
      }
    }
    M.adjustBodytemperature(heating);
    super.onMobLife(M);
  }
}
registerReagent(CapsaicinReagent);

/** /datum/reagent/consumable/frostoil */
class FrostoilReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/frostoil";

  override onMobLife(M: Carbon): void {
    let cooling = 0;
    if (this.currentCycle >= 1 && this.currentCycle <= 15) {
      cooling = -10 * TEMPERATURE_DAMAGE_COEFFICIENT;
      if (this.holder!.has("/datum/reagent/consumable/capsaicin")) {
        this.holder!.remove("/datum/reagent/consumable/capsaicin", 5);
      }
      if (M instanceof Slime) {
        cooling = -rand(5, 20);
      }
    } else if (this.currentCycle >= 15 && this.currentCycle <= 25) {
      cooling = -20 * TEMPERATURE_DAMAGE_COEFFICIENT;
      if (M instanceof Slime) {
        cooling = -rand(10, 20);
      }
    } else if (this.currentCycle >= 25 && this.currentCycle <= 35) {
      cooling = -30 * TEMPERATURE_DAMAGE_COEFFICIENT;
      if (prob(1)) {
        M.emote("shiver");
      }
      if (M instanceof Slime) {
        cooling = -rand(15, 20);
      }
    } else if (this.currentCycle >= 35) {
      cooling = -40 * TEMPERATURE_DAMAGE_COEFFICIENT;
      if (prob(5)) {
        M.emote("shiver");
      }
      if (M instanceof Slime) {
        cooling = -rand(20, 25);
      }
    }
    M.adjustBodytemperature(cooling, 50);
    super.onMobLife(M);
  }

  override reactionTurf(T: Turf, reacVolume: number): void {
    if (reacVolume >= 5) {
      for (const M of T.contents) {
        if (M instanceof Slime) {
          M.adjustToxLoss(rand(15, 30));
        }
      }
    }
    if (reacVolume >= 1) { // Make Freezy Foam and anti-fire grenades!
      if (T instanceof OpenTurf) {
        T.makeSlippery(TurfWet.Ice, 10000, reacVolume * 1000);
        if (T.air) {
          // Is less effective in high pressure/high heat capacity environments. More effective in low pressure.
          T.air.temperature -= MOLES_CELLSTANDARD * 100 * reacVolume / T.air.heatCapacity(); // reduces environment temperature by 5K per unit.
        }
      }
    }
  }
}
registerReagent(FrostoilReagent);

/** /datum/reagent/consumable/condensedcapsaicin */
class CondensedcapsaicinReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/condensedcapsaicin";

  override reactionMob(M: Living, method = ReagentMethod.Touch, _reacVolume = 0, _showMessage = true, _touchProtection = 0): boolean {
    if (!(M instanceof Human) && !(M instanceof Monkey)) {
      return false;
    }
    if (method === ReagentMethod.Touch || method === ReagentMethod.Vapor) {
      // check for protection
      const mouthCovered = M.isMouthCovered();
      const eyesCovered = M.isEyesCovered();
      // actually handle the pepperspray effects
      if (eyesCovered && mouthCovered) {
        return true;
      } else if (mouthCovered) { // Reduced effects if partially protected
        if (prob(5)) {
          M.emote("scream");
        }
        M.blurEyes(3);
        M.blindEyes(2);
        M.confused = Math.max(M.confused, 3);
        M.damageoverlaytemp = 60;
        M.paralyze(6000);
        return true;
      } else if (eyesCovered) { // Eye cover is better than mouth cover
        M.blurEyes(3);
        M.damageoverlaytemp = 30;
        return true;
      } else { // Oh dear :D
        if (prob(5)) {
          M.emote("scream");
        }
        M.blurEyes(5);
        M.blindEyes(3);
        M.confused = Math.max(M.confused, 6);
        M.damageoverlaytemp = 75;
        M.paralyze(10000);
      }
      M.updateDamageHud();
    }
    return true;
  }

  override onMobLife(M: Carbon): void {
    if (prob(5)) {
      M.visibleMessage(`<span class='warning'>${escapeHtml(M.name)} ${pick(["dry heaves!", "coughs!", "splutters!"])}</span>`);
    }
    super.onMobLife(M);
  }
}
registerReagent(CondensedcapsaicinReagent);

/** /datum/reagent/consumable/sodiumchloride */
class SodiumchlorideReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/sodiumchloride";

  override reactionMob(M: Living, _method = ReagentMethod.Touch, _reacVolume = 0, _showMessage = true, _touchProtection = 0): boolean {
    if (M instanceof Living && hasBane(M, "salt")) {
      disruptSpells(M, -200);
    }
    return true;
  }

  override reactionTurf(T: Turf, reacVolume: number): void {
    if (reacVolume < 1) {
      return;
    }
    world.spawn("/obj/effect/decal/cleanable/food/salt", T);
  }
}
registerReagent(SodiumchlorideReagent);

/** /datum/reagent/consumable/hot_coco */
class HotCocoReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/hot_coco";

  override onMobLife(M: Carbon): void {
    M.adjustBodytemperature(5 * TEMPERATURE_DAMAGE_COEFFICIENT, 0, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(HotCocoReagent);

/** /datum/reagent/drug/mushroomhallucinogen */
class MushroomhallucinogenReagent extends DrugReagent {
  override type = "/datum/reagent/drug/mushroomhallucinogen";

  override onMobLife(M: Carbon): void {
    if (!M.slurring) {
      M.slurring = 1;
    }
    if (this.currentCycle >= 1 && this.currentCycle <= 5) {
      M.dizzy(5);
      M.setDrugginess(30);
      if (prob(10)) {
        M.emote(pick(["twitch", "giggle"]));
      }
    } else if (this.currentCycle >= 5 && this.currentCycle <= 10) {
      M.jitter(10);
      M.dizzy(10);
      M.setDrugginess(35);
      if (prob(20)) {
        M.emote(pick(["twitch", "giggle"]));
      }
    } else if (this.currentCycle >= 10) {
      M.jitter(20);
      M.dizzy(20);
      M.setDrugginess(40);
      if (prob(30)) {
        M.emote(pick(["twitch", "giggle"]));
      }
    }
    super.onMobLife(M);
  }
}
registerReagent(MushroomhallucinogenReagent);

/** /datum/reagent/consumable/garlic */
class GarlicReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/garlic";

  override onMobLife(M: Carbon): void {
    if (M instanceof Human && M.species?.id === "vampire") { // incapacitating but not lethal. Unfortunately, vampires cannot vomit.
      if (prob(Math.min(25, this.currentCycle))) {
        M.toChat("<span class='danger'>You can't get the scent of garlic out of your nose! You can barely think...</span>");
        M.paralyze(1000);
        M.jitter(10);
      }
    } else if (M instanceof Human) {
      const H = M;
      if (H.job === "Cook") {
        if (prob(20)) { // stays in the system much longer than sprinkles/banana juice, so heals slower to partially compensate
          healBodypartDamage(H, 1, 1, 0);
        }
      }
    }
    super.onMobLife(M);
  }
}
registerReagent(GarlicReagent);

/** /datum/reagent/consumable/sprinkles */
class SprinklesReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/sprinkles";

  override onMobLife(M: Carbon): void {
    if (M.mind && mindOf(M).traits.has(Trait.LawEnforcementMetabolism)) {
      healBodypartDamage(M, 1, 1, 0);
    }
    super.onMobLife(M);
  }
}
registerReagent(SprinklesReagent);

/** /datum/reagent/consumable/cornoil */
class CornoilReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/cornoil";

  override reactionTurf(T: Turf, reacVolume: number): void {
    if (!(T instanceof OpenTurf)) {
      return;
    }
    T.makeSlippery(TurfWet.Lube, 10000, reacVolume * 2000);
    const hotspot = T.contents.find((c) => c instanceof Hotspot);
    if (hotspot && T.air) {
      const lowertemp = removeAir(T, T.air.totalMoles());
      lowertemp.temperature = Math.max(Math.min(lowertemp.temperature - 2000, lowertemp.temperature / 2), 0);
      lowertemp.react(this);
      assumeAir(T, lowertemp);
      hotspot.qdel();
    }
  }
}
registerReagent(CornoilReagent);

/** /datum/reagent/consumable/hot_ramen */
class HotRamenReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/hot_ramen";

  override onMobLife(M: Carbon): void {
    M.adjustBodytemperature(10 * TEMPERATURE_DAMAGE_COEFFICIENT, 0, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(HotRamenReagent);

/** /datum/reagent/consumable/hell_ramen */
class HellRamenReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/hell_ramen";

  override onMobLife(M: Carbon): void {
    M.adjustBodytemperature(10 * TEMPERATURE_DAMAGE_COEFFICIENT);
    super.onMobLife(M);
  }
}
registerReagent(HellRamenReagent);

/** /datum/reagent/consumable/flour */
class FlourReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/flour";

  override reactionTurf(T: Turf, reacVolume: number): void {
    if (!(T instanceof Space)) {
      world.spawn("/obj/effect/decal/cleanable/food/flour", T);
      // Might have merged with flour already there.
      const reagentdecal = T.contents.find((c) => c.isType("/obj/effect/decal/cleanable/food/flour") && !c.destroyed);
      if (reagentdecal instanceof Cleanable) {
        reagentdecal.reagents.add("/datum/reagent/consumable/flour", reacVolume);
      }
    }
  }
}
registerReagent(FlourReagent);

/** /datum/reagent/consumable/corn_syrup */
class CornSyrupReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/corn_syrup";

  override onMobLife(M: Carbon): void {
    this.holder!.add("/datum/reagent/consumable/sugar", 3);
    super.onMobLife(M);
  }
}
registerReagent(CornSyrupReagent);

/** /datum/reagent/consumable/honey */
class HoneyReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/honey";

  override onMobLife(M: Carbon): void {
    M.reagents.add("/datum/reagent/consumable/sugar", 3);
    if (prob(55)) {
      M.adjustBruteLoss(-1 * REM, false);
      M.adjustFireLoss(-1 * REM, false);
      M.adjustOxyLoss(-1 * REM, false);
      M.adjustToxLoss(-1 * REM, false);
    }
    super.onMobLife(M);
  }

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (M instanceof Carbon && [ReagentMethod.Touch, ReagentMethod.Vapor, ReagentMethod.Patch].includes(method)) {
      for (const S of surgeriesOf(M)) {
        S.successMultiplier = Math.max(0.6, S.successMultiplier); // +60% success probability on each step, compared to bacchus' blessing's ~46%
      }
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }
}
registerReagent(HoneyReagent);

/** /datum/reagent/consumable/tearjuice */
class TearjuiceReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/tearjuice";

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    let unprotected = false;
    if (method === ReagentMethod.Ingest) {
      unprotected = true;
    } else if (method === ReagentMethod.Inject) {
      unprotected = false;
    } else { // Touch or vapor
      if (!(M instanceof Human) || (!M.isMouthCovered() && !M.isEyesCovered())) {
        unprotected = true;
      }
    }
    if (unprotected) {
      if (M instanceof Carbon && !getOrgan(M, "eye_sight")) { // can't blind somebody with no eyes
        M.toChat("<span class='notice'>Your eye sockets feel wet.</span>");
      } else {
        if (!M.eyeBlurry) {
          M.toChat("<span class='warning'>Tears well up in your eyes!</span>");
        }
        M.blindEyes(2);
        M.blurEyes(5);
      }
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }

  override onMobLife(M: Carbon): void {
    super.onMobLife(M);
    if (M.eyeBlurry) { // Don't worsen vision if it was otherwise fine
      M.blurEyes(4);
      if (prob(10)) {
        M.toChat("<span class='warning'>Your eyes sting!</span>");
        M.blindEyes(2);
      }
    }
  }
}
registerReagent(TearjuiceReagent);

/** /datum/reagent/consumable/nutriment/stabilized */
class StabilizedReagent extends NutrimentReagent {
  override type = "/datum/reagent/consumable/nutriment/stabilized";

  override onMobLife(M: Carbon): void {
    if (M instanceof Human && M.nutrition > NUTRITION_LEVEL_FULL - 25) {
      M.adjustNutrition(-3 * this.nutrimentFactor);
    }
    super.onMobLife(M);
  }
}
registerReagent(StabilizedReagent);

/** /datum/reagent/consumable/entpoly */
class EntpolyReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/entpoly";

  override onMobLife(M: Carbon): void {
    if (this.currentCycle >= 10) {
      M.unconscious(4000);
    }
    if (prob(20)) {
      M.losebreath += 4;
      M.adjustOrganLoss("brain", 2 * REM, 150);
      M.adjustToxLoss(3 * REM, false);
      M.adjustStaminaLoss(10 * REM, false);
      M.blurEyes(5);
    }
    super.onMobLife(M);
  }
}
registerReagent(EntpolyReagent);

/** /datum/reagent/consumable/tinlux */
class TinluxReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/tinlux";

  override reactionMob(M: Living, _method = ReagentMethod.Touch, _reacVolume = 0, _showMessage = true, _touchProtection = 0): boolean {
    M.lightRange = 2;
    return true;
  }

  override onMobEndMetabolize(M: Living): void {
    M.lightRange = -2;
  }
}
registerReagent(TinluxReagent);

/** /datum/reagent/consumable/vitfro */
class VitfroReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/vitfro";

  override onMobLife(M: Carbon): void {
    if (prob(80)) {
      M.adjustBruteLoss(-1 * REM, false);
      M.adjustFireLoss(-1 * REM, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(VitfroReagent);

/** /datum/reagent/consumable/liquidelectricity */
class LiquidelectricityReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/liquidelectricity";

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (method === ReagentMethod.Ingest || method === ReagentMethod.Inject || method === ReagentMethod.Patch) {
      etherealStomach(M)?.adjustCharge(reacVolume * REM);
    }
    return true;
  }

  override onMobLife(M: Carbon): void {
    if (prob(25) && !isEthereal(M)) {
      M.electrocuteAct(rand(10, 15), "Liquid Electricity in their body", 1); // lmao at the newbs who eat energy bars
      M.playSound("sparks", 50, true);
    }
    super.onMobLife(M);
  }
}
registerReagent(LiquidelectricityReagent);

/** /datum/reagent/consumable/astrotame */
class AstrotameReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/astrotame";

  override overdoseProcess(M: Carbon): void {
    if (M.disgust < 80) {
      M.adjustDisgust(10);
    }
    super.overdoseProcess(M);
  }
}
registerReagent(AstrotameReagent);

