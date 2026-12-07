// /datum/reagent/consumable/ethanol (modules/reagents/chemistry/reagents/alcohol_reagents.dm): booze. Its boozepwr
// decides how drunk it gets you and how hard it is on the liver; splashed on, it burns, sterilises surgery and washes
// the ink off paper.
import { escapeHtml } from "../../engine/atom";
import type { Obj } from "../../engine/obj";
import { Trait } from "../../engine/traits";
import { REAGENTS_METABOLISM, ReagentMethod, registerReagent, type ReagentMob } from "./reagent";
import { ConsumableReagent } from "./food_reagents";
import { Liver } from "../medical/internal_organs/liver";
import { Paper, Book } from "../items/paperwork";
import { surgeriesOf } from "../medical/surgery";
import type { Living } from "../mobs/living";

/** ALCOHOL_THRESHOLD_MODIFIER: how much drunkenness a unit of booze can build up to */
const ALCOHOL_THRESHOLD_MODIFIER = 1;
/** ALCOHOL_RATE: how quickly booze gets you drunk */
const ALCOHOL_RATE = 0.005;
/** ALCOHOL_EXPONENT: how much harder strong booze is on the liver */
const ALCOHOL_EXPONENT = 1.6;

/** A mob that can get drunk */
interface Drinker extends ReagentMob {
  drunkenness: number;
}

export class EthanolReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/ethanol";
  override name = "Ethanol";
  override description = "A well-known alcohol with a variety of applications.";
  override color = "#404030";
  override nutrimentFactor = 0;
  override tasteDescription = "alcohol";
  override metabolizationRate = 0.5 * REAGENTS_METABOLISM;
  /** Higher numbers equal higher hardness, higher hardness equals more intense alcohol poisoning */
  boozepwr = 65;

  override onMobLife(M: ReagentMob): void {
    const C = M as Drinker;
    if (typeof C.drunkenness === "number" && C.drunkenness < this.volume * this.boozepwr * ALCOHOL_THRESHOLD_MODIFIER) {
      let boozePower = this.boozepwr;
      // An accomplished drinker
      if (C.hasTrait(Trait.AlcoholTolerance)) boozePower *= 0.7;
      if (C.hasTrait("light_drinker" as Trait)) boozePower *= 2;
      C.drunkenness = Math.max(C.drunkenness + Math.sqrt(this.volume) * boozePower * ALCOHOL_RATE, 0);
      const L = C.contents.find((o) => o instanceof Liver && o.owner === C) as Liver | undefined;
      if (L) L.applyDamage(Math.max(Math.sqrt(this.volume) * this.boozepwr ** ALCOHOL_EXPONENT * L.alcoholTolerance, 0) / 150);
    }
    super.onMobLife(M);
  }

  override reactionObj(O: Obj, reacVolume: number): void {
    if (O instanceof Paper) O.clearPaper();
    if (O instanceof Book) {
      if (reacVolume >= 5) {
        O.content = "";
        O.visibleMessage(`<span class='notice'>${escapeHtml(O.name)}'s writing is washed away by ${escapeHtml(this.name)}!</span>`);
      } else O.visibleMessage(`<span class='warning'>${escapeHtml(O.name)}'s ink is smeared by ${escapeHtml(this.name)}, but doesn't wash away!</span>`);
    }
  }

  /** Splashing people with ethanol isn't quite as good as fuel */
  override reactionMob(M: ReagentMob, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (!M.isType("/mob/living")) return false;
    if (method === ReagentMethod.Touch || method === ReagentMethod.Vapor || method === ReagentMethod.Patch) {
      (M as unknown as Living).adjustFireStacks(reacVolume / 15);
      if (M.isType("/mob/living/carbon")) {
        // Weak alcohol has less sterilizing power: +10% success probability on each step at most
        const powerMultiplier = this.boozepwr / 65;
        for (const S of surgeriesOf(M as unknown as Living)) S.successMultiplier = Math.max(0.1 * powerMultiplier, S.successMultiplier);
      }
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }
}

registerReagent(EthanolReagent);
