// The debug chemical synthesizer, from modules/reagents/chemistry/machinery/chem_synthesizer.dm ("formerly SCP-294
// made by mrty, but now only for testing purposes"): any reagent by its id or its name without spaces, into a
// bluespace beaker it makes itself.
import type { Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { world } from "../../../engine/world";
import { escapeHtml as e } from "../../../engine/atom";
import { REAGENTS } from "../holder";
import { Reagents } from "../holder";
import { ReagentContainer } from "../reagent_containers/reagent_container";
import { prompts } from "../../input";
import { ChemDispenser } from "./chem_dispenser";

const SHORTCUTS: Record<string, string> = {
  meth: "/datum/reagent/drug/methamphetamine",
  tricord: "/datum/reagent/medicine/tricordrazine",
};

/** find_reagent(): prefer IDs, then a name lowercased without spaces */
function findReagent(input: string): string | null {
  if (REAGENTS.has(input)) return input;
  for (const [X, R] of REAGENTS) if (input === R.name.toLowerCase().replace(/ /g, "")) return X;
  return null;
}

export class ChemSynthesizer extends ChemDispenser {
  override type = "/obj/machinery/chem_dispenser/chem_synthesizer";
  override amount = 10;
  override uiKind = "chemsynthesizer";
  override uiSize: [number, number] = [390, 330];

  override uiData(user: Mob) {
    return { ...super.uiData(user), name: this.name };
  }

  override async uiAct(user: Mob, action: string, _params: Record<string, unknown>) {
    switch (action) {
      case "ejectBeaker":
        if (this.beaker) {
          this.beaker.forceMove(this.dropLocation());
          if (user.adjacent(this) && !user.isType("/mob/living/silicon")) user.putInHands(this.beaker);
          this.beaker = null;
        }
        break;
      case "input": {
        // 95% of the time, the reagent id is a lowercase/no spaces version of the name
        let inputReagent: string | null = ((await prompts.text(user, "Input", "Enter the name of any reagent", 1024)) ?? "").toLowerCase().replace(/ /g, "");
        inputReagent = SHORTCUTS[inputReagent] ?? findReagent(inputReagent);
        if (!inputReagent) {
          this.say("REAGENT NOT FOUND");
          return false;
        }
        if (!this.beaker) return false;
        if (!this.beaker.reagents && !this.beaker.destroyed) this.beaker.reagents = new Reagents(this.beaker.volume, this.beaker);
        this.beaker.reagents.add(inputReagent, this.amount);
        break;
      }
      case "makecup":
        if (this.beaker) return false;
        this.beaker = world.spawn<ReagentContainer>("/obj/item/reagent_containers/glass/beaker/bluespace", this);
        this.visibleMessage(`<span class='notice'>${e(this.name)} dispenses a bluespace beaker.</span>`);
        break;
      case "amount": {
        const input = await prompts.num(user, "Units", "Units to dispense");
        if (input) this.amount = input;
        break;
      }
    }
    this.updateIcon();
    return true;
  }
}

registerType("/obj/machinery/chem_dispenser/chem_synthesizer", ChemSynthesizer);
