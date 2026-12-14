// The chemical synthesizer, from modules/plumbing/plumbers/synthesizer.dm: makes one chemical from the dispenser's
// list, a set amount at a time, for the ducts to carry off.
import type { Overlay } from "@vmstation/shared";
import type { Item } from "../../../engine/item";
import type { Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { NOPOWER } from "../../machinery/machinery";
import { Living } from "../../mobs/living";
import { REAGENTS } from "../../reagents/holder";
import { userkey, name2reagent } from "../../reagents/chemistry_machinery/chem_dispenser";
import { pickListReplacements } from "../../strings";
import { prob } from "../../util";
import type { UIHost } from "../../ui";
import { SimpleSupplyPlumbing } from "../plumbing";
import { PlumbingMachine } from "./plumb_machinery";

/** Every amount it can make per process */
const POSSIBLE_AMOUNTS = [0, 1, 2, 3, 4, 5];

export class PlumbingSynthesizer extends PlumbingMachine implements UIHost {
  override type = "/obj/machinery/plumbing/synthesizer";
  /** Amount we produce for every process. Ideally keep under 5 since thats currently the standard duct capacity */
  amount = 1;
  /** The maximum we can produce for every process */
  override buffer = 5;
  /** The reagent we are producing */
  reagentId: string | null = null;
  /** Straight up copied from chem dispenser */
  dispensableReagents = [
    "/datum/reagent/aluminium",
    "/datum/reagent/bromine",
    "/datum/reagent/carbon",
    "/datum/reagent/chlorine",
    "/datum/reagent/copper",
    "/datum/reagent/consumable/ethanol",
    "/datum/reagent/fluorine",
    "/datum/reagent/hydrogen",
    "/datum/reagent/iodine",
    "/datum/reagent/iron",
    "/datum/reagent/lithium",
    "/datum/reagent/mercury",
    "/datum/reagent/nitrogen",
    "/datum/reagent/oxygen",
    "/datum/reagent/phosphorus",
    "/datum/reagent/potassium",
    "/datum/reagent/uranium/radium",
    "/datum/reagent/silicon",
    "/datum/reagent/silver",
    "/datum/reagent/sodium",
    "/datum/reagent/stable_plasma",
    "/datum/reagent/consumable/sugar",
    "/datum/reagent/sulfur",
    "/datum/reagent/toxin/acid",
    "/datum/reagent/water",
    "/datum/reagent/fuel",
  ];
  uiKind = "synthesizer";
  uiSize: [number, number] = [300, 435];

  override initialize() {
    super.initialize();
    new SimpleSupplyPlumbing(this);
  }

  override wrenchAct(user: Mob, I: Item): boolean {
    super.wrenchAct(user, I);
    void this.defaultUnfastenWrench(user, I);
    return true;
  }

  override process(seconds: number) {
    super.process(seconds);
    if (this.stat & NOPOWER || !this.reagentId || !this.amount) return undefined;
    // otherwise we get leftovers, and we need this to be precise
    if (this.reagents.total >= this.amount) return undefined;
    this.reagents.add(this.reagentId, this.amount);
    return undefined;
  }

  uiData(user: Mob) {
    const isHallucinating = user instanceof Living && !!user.hallucination;
    const chemicals: { title: string; id: string }[] = [];
    for (const A of this.dispensableReagents) {
      const R = REAGENTS.get(A);
      if (!R) continue;
      let chemname = R.name;
      if (isHallucinating && prob(5)) chemname = pickListReplacements("hallucination.json", "chemicals");
      chemicals.push({ title: chemname, id: userkey(R.name) });
    }
    return {
      chemicals,
      amount: this.amount,
      possible_amounts: POSSIBLE_AMOUNTS,
      current_reagent: userkey(this.reagentId ? (REAGENTS.get(this.reagentId)?.name ?? "") : ""),
    };
  }

  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "amount": {
        const newAmount = Number(params.target);
        if (POSSIBLE_AMOUNTS.includes(newAmount)) this.amount = newAmount;
        break;
      }
      case "select": {
        const newReagent = name2reagent(String(params.reagent));
        if (newReagent && this.dispensableReagents.includes(newReagent)) this.reagentId = newReagent;
        break;
      }
    }
    this.updateIcon();
    this.reagents.clear();
    return true;
  }

  /** The coloured pipe overlay in the reagent's colour */
  override buildOverlays(): Overlay[] {
    const color = this.reagentId ? (REAGENTS.get(this.reagentId)?.color ?? "#FFFFFF") : "#FFFFFF";
    return [...super.buildOverlays(), { icon: this.icon, state: `${this.iconState}_overlay`, color }];
  }
}

registerType("/obj/machinery/plumbing/synthesizer", PlumbingSynthesizer);
