// /datum/reagent/drug (modules/reagents/chemistry/reagents/drug_reagents.dm): recreational drugs. The high they give
// is a mood event that wears off with them.
import { world } from "../../engine/world";
import { Reagent, REAGENTS_METABOLISM, registerReagent, type ReagentMob } from "./reagent";

export class DrugReagent extends Reagent {
  override type = "/datum/reagent/drug";
  override name = "Drug";
  override metabolizationRate = 0.5 * REAGENTS_METABOLISM;
  override tasteDescription = "bitterness";
  /** Does this drug make you trip? */
  trippy = true;

  override onMobEndMetabolize(M: ReagentMob): void {
    if (this.trippy) world.events.emit("clearMoodEvent", M, `${this.type}_high`);
  }
}

registerReagent(DrugReagent);
