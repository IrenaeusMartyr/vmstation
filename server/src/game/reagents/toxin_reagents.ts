// /datum/reagent/toxin (modules/reagents/chemistry/reagents/toxin_reagents.dm): poisons and acids. Every toxin does
// its toxpwr in toxin damage each tick, on top of whatever else it does.
import { Reagent, REM, registerReagent, type ReagentMob } from "./reagent";
import type { Living } from "../mobs/living";

export class ToxinReagent extends Reagent {
  override type = "/datum/reagent/toxin";
  override name = "Toxin";
  override description = "A toxic chemical.";
  override color = "#CF3600";
  override tasteDescription = "bitterness";
  override tasteMult = 1.2;
  toxpwr = 1.5;
  /** Won't produce a pain message when processed by the liver if there isn't another non-silent toxin present */
  silentToxin = false;

  override onMobLife(M: ReagentMob): void {
    if (this.toxpwr) (M as unknown as Living).adjustToxLoss(this.toxpwr * REM, false);
    super.onMobLife(M);
  }
}

registerReagent(ToxinReagent);
