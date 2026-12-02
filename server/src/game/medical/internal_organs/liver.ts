// The liver (modules/surgery/organs/liver.dm). It filters small amounts of toxins out of the blood and is hurt by
// larger ones, and it is what metabolizes reagents at all: without a working liver only self-consuming reagents do
// anything, and a failed one poisons its owner.
import { prob } from "../../util";
import { world } from "../../../engine/world";
import { registerType } from "../../../engine/registry";
import { metabolize } from "../../reagents/effects";
import { resolvedVars } from "../../../engine/typetree";
import { Organ, ORGAN_SYNTHETIC, STANDARD_ORGAN_THRESHOLD, STANDARD_ORGAN_HEALING, STANDARD_ORGAN_DECAY } from "../organs";
import type { Carbon } from "../../mobs/human";

/** LIVER_DEFAULT_TOX_TOLERANCE: how much toxin the liver can filter out */
const LIVER_DEFAULT_TOX_TOLERANCE = 3;
/** LIVER_DEFAULT_TOX_LETHALITY: lower values make toxins less harmful to the liver */
const LIVER_DEFAULT_TOX_LETHALITY = 0.01;
/** ALCOHOL_RATE */
const ALCOHOL_RATE = 0.005;
// Whether to give a pain message: none with only silent toxins present
const HAS_SILENT_TOXIN = 0;
const HAS_NO_TOXIN = 1;
const HAS_PAINFUL_TOXIN = 2;

export class Liver extends Organ {
  override type = "/obj/item/organ/liver";
  override slot = "liver";
  override maxHealth = STANDARD_ORGAN_THRESHOLD;
  override healingFactor = STANDARD_ORGAN_HEALING;
  override decayFactor = STANDARD_ORGAN_DECAY;
  /** How much damage alcohol does to the liver */
  alcoholTolerance = ALCOHOL_RATE;
  /** The most toxin the liver can just shrug off */
  toxTolerance = LIVER_DEFAULT_TOX_TOLERANCE;
  /** How much damage toxins do to the liver */
  toxLethality = LIVER_DEFAULT_TOX_LETHALITY;
  filterToxins = true;

  override onLife() {
    const C = this.owner;
    if (!C || C.hasTrait("no_metabolism" as never)) return;
    super.onLife();
    if (!this.failing) {
      let providePainMessage = HAS_NO_TOXIN;
      if (this.filterToxins && !C.hasTrait("toxinlover" as never)) {
        // Filter out small amounts of toxins; larger amounts hurt the liver
        for (const T of [...C.reagents.list]) {
          if (!T.path.startsWith("/datum/reagent/toxin")) continue;
          const thisamount = C.reagents.amount(T.path);
          if (thisamount && thisamount <= this.toxTolerance) C.reagents.remove(T.path, 1);
          else {
            this.damage += thisamount * this.toxLethality;
            if (providePainMessage !== HAS_PAINFUL_TOXIN) providePainMessage = resolvedVars(T.path).silentToxin ? HAS_SILENT_TOXIN : HAS_PAINFUL_TOXIN;
          }
        }
      }
      metabolize(C, 2, true, false);
      if (providePainMessage && this.damage > 10 && prob(this.damage / 3)) C.toChat("<span class='warning'>You feel a dull pain in your abdomen.</span>");
    } else {
      // A failing liver: only self-consuming reagents work, and it poisons its owner
      metabolize(C, 2, false, true);
      if (!C.hasTrait("stable_liver" as never)) {
        C.adjustToxLoss(4, true, true);
        if (prob(30)) C.toChat("<span class='warning'>You feel a stabbing pain in your abdomen!</span>");
      }
    }
    if (this.damage > this.maxHealth) this.damage = this.maxHealth;
  }

  override prepareEat() {
    const S = super.prepareEat() as (ReturnType<Organ["prepareEat"]> & { reagents?: { add(p: string, n: number): number } }) | null;
    S?.reagents?.add("/datum/reagent/iron", 5);
    return S;
  }
}

/** Cybernetic livers: EMPs damage them */
export class CyberneticLiver extends Liver {
  override type = "/obj/item/organ/liver/cybernetic";
  override organFlags = ORGAN_SYNTHETIC;
  override empAct(severity: number) {
    super.empAct(severity);
    if (severity === 1) this.damage += 100;
    else if (severity === 2) this.damage += 50;
  }
}

// ethanol on_mob_life(): drinking hurts the liver by its alcohol tolerance
world.events.on("liverAlcohol", (m: Carbon, power: number) => {
  const liver = m.contents.find((o) => o instanceof Liver && o.owner === m) as Liver | undefined;
  if (liver) liver.applyDamage(Math.max(power * liver.alcoholTolerance, 0) / 150);
});

/** undergoing_liver_failure() */
export function undergoingLiverFailure(C: Carbon): boolean {
  const liver = C.contents.find((o) => o instanceof Liver && o.owner === C) as Liver | undefined;
  return !!liver?.failing;
}

registerType("/obj/item/organ/liver", Liver);
registerType("/obj/item/organ/liver/cybernetic", CyberneticLiver);
