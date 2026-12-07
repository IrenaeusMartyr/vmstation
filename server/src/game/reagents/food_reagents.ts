// /datum/reagent/consumable (modules/reagents/chemistry/reagents/food_reagents.dm): food, drink and condiments.
// Everything here feeds whoever metabolizes it, and good food and drink lift the mood of whoever tastes it.
import { world } from "../../engine/world";
import { Trait } from "../../engine/traits";
import { Reagent, ReagentMethod, ReagentState, REAGENTS_METABOLISM, registerReagent, type ReagentMob } from "./reagent";
import { healBodypartDamage, type BodypartOwner } from "../mobs/bodyparts";
import { prob } from "../util";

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
    if (method === ReagentMethod.Ingest && this.quality && !M.hasTrait("ageusia" as Trait)) {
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
