// Basic plumbing machinery, from modules/plumbing/plumbers/_plumb_machinery.dm: a reagent buffer, and the manual
// input and output gates. The plumbing component is toggled on and off through default_unfasten_wrench's hook.
import type { Item } from "../../../engine/item";
import type { Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { Machinery } from "../../machinery/machinery";
import { Reagents } from "../../reagents/holder";
import { ReagentFlag } from "../../reagents/reagent_flags";
import { SimpleDemandPlumbing, SimpleSupplyPlumbing, plumbingOf } from "../plumbing";

export class PlumbingMachine extends Machinery {
  override type = "/obj/machinery/plumbing";
  /** Plumbing machinery is always gonna need reagents, so we might as well put it here */
  buffer = 50;
  /** Flags for the reagent holder */
  reagentFlags: number = ReagentFlag.Transparent;
  reagents!: Reagents;

  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.buffer, this, this.reagentFlags);
  }

  override destroy() {
    plumbingOf(this)?.remove();
    super.destroy();
  }
}

/** We can empty beakers in here and everything */
export class PlumbingInput extends PlumbingMachine {
  override type = "/obj/machinery/plumbing/input";
  override reagentFlags = ReagentFlag.Transparent | ReagentFlag.Refillable;

  override initialize() {
    super.initialize();
    new SimpleSupplyPlumbing(this);
  }

  override wrenchAct(user: Mob, I: Item): boolean {
    super.wrenchAct(user, I);
    void this.defaultUnfastenWrench(user, I);
    return true;
  }
}

/** We can fill beakers in here and everything. We dont inherit from input because it has nothing that we need */
export class PlumbingOutput extends PlumbingMachine {
  override type = "/obj/machinery/plumbing/output";
  override reagentFlags = ReagentFlag.Transparent | ReagentFlag.Drainable;

  override initialize() {
    super.initialize();
    new SimpleDemandPlumbing(this);
  }

  override wrenchAct(user: Mob, I: Item): boolean {
    super.wrenchAct(user, I);
    void this.defaultUnfastenWrench(user, I);
    return true;
  }
}

registerType("/obj/machinery/plumbing", PlumbingMachine);
registerType("/obj/machinery/plumbing/input", PlumbingInput);
registerType("/obj/machinery/plumbing/output", PlumbingOutput);
