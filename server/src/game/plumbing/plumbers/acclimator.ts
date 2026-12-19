// The chemical acclimator, from modules/plumbing/plumbers/acclimator.dm: the plumbing version of a heater/freezer,
// which only gives its reagents on once they are within the allowed difference of the target.
import type { Item } from "../../../engine/item";
import type { Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { NOPOWER } from "../../machinery/machinery";
import { SPECIFIC_HEAT_DEFAULT } from "../../reagents/reagent";
import { prompts } from "../../input";
import { clamp } from "../../util";
import type { UIHost } from "../../ui";
import { Plumbing } from "../plumbing";
import { PlumbingMachine } from "./plumb_machinery";
import { WEST, EAST } from "@vmstation/shared";

/** We can't use defines in tgui, so use a string instead of magic numbers */
export const enum AcclimateState {
  Cooling = "Cooling",
  Heating = "Heating",
  Neutral = "Neutral",
}

/** /datum/component/plumbing/acclimator */
export class AcclimatorPlumbing extends Plumbing {
  static override readonly DEMAND_CONNECTS = WEST;
  static override readonly SUPPLY_CONNECTS = EAST;

  override canGive(amount: number, reagent: string | null): boolean {
    if (super.canGive(amount, reagent)) {
      const AC = this.parent as Acclimator;
      const temp = AC.reagents.chemTemp;
      // cooling here
      if (temp >= AC.targetTemperature && AC.targetTemperature + AC.allowedTemperatureDifference >= temp) return true;
      // heating here
      if (temp <= AC.targetTemperature && AC.targetTemperature - AC.allowedTemperatureDifference <= temp) return true;
    }
    return false;
  }
}

export class Acclimator extends PlumbingMachine implements UIHost {
  override type = "/obj/machinery/plumbing/acclimator";
  override buffer = 200;
  /** Towards which temperature do we build? */
  targetTemperature = 300;
  /** If target is 300, and this is 10, it will still target 300 but will start emptying itself at 290 and 310 */
  allowedTemperatureDifference = 0;
  /** Cool/heat power */
  heaterCoefficient = 0.1;
  /** Are we turned on or off? This is from the on and off button */
  enabled = true;
  /** COOLING, HEATING or NEUTRAL. We track this for change, so we dont needlessly update our icon */
  acclimateState: AcclimateState | null = null;
  uiKind = "acclimator";
  uiSize: [number, number] = [300, 260];

  override initialize() {
    super.initialize();
    new AcclimatorPlumbing(this);
  }

  override wrenchAct(user: Mob, I: Item): boolean {
    super.wrenchAct(user, I);
    void this.defaultUnfastenWrench(user, I);
    return true;
  }

  override process(seconds: number) {
    super.process(seconds);
    const R = this.reagents;
    if (this.stat & NOPOWER || !this.enabled || !R.total || R.chemTemp === this.targetTemperature) {
      if (this.acclimateState !== AcclimateState.Neutral) {
        this.acclimateState = AcclimateState.Neutral;
        this.updateIcon();
      }
      return undefined;
    }
    // note that we check if the temperature is the same at the start
    if (R.chemTemp < this.targetTemperature && this.acclimateState !== AcclimateState.Heating) {
      this.acclimateState = AcclimateState.Heating;
      this.updateIcon();
    } else if (R.chemTemp > this.targetTemperature && this.acclimateState !== AcclimateState.Cooling) {
      this.acclimateState = AcclimateState.Cooling;
      this.updateIcon();
    }
    // keep constant with chem heater
    R.adjustThermalEnergy((this.targetTemperature - R.chemTemp) * this.heaterCoefficient * SPECIFIC_HEAT_DEFAULT * R.total);
    R.handleReactions();
    return undefined;
  }

  override updateIconState() {
    this.iconState = "acclimator";
    if (this.acclimateState === AcclimateState.Cooling) this.iconState += "_cold";
    else if (this.acclimateState === AcclimateState.Heating) this.iconState += "_hot";
  }

  uiData() {
    return {
      enabled: this.enabled,
      chem_temp: this.reagents.chemTemp,
      target_temperature: this.targetTemperature,
      allowed_temperature_difference: this.allowedTemperatureDifference,
      acclimate_state: this.acclimateState,
    };
  }

  async uiAct(user: Mob, action: string) {
    switch (action) {
      case "set_target_temperature": {
        const target = await prompts.num(user, this.name, "New target temperature:", this.targetTemperature);
        this.targetTemperature = clamp(target ?? 0, 0, 1000);
        break;
      }
      case "set_allowed_temperature_difference": {
        const target = await prompts.num(user, this.name, "New acceptable difference:", this.allowedTemperatureDifference);
        this.allowedTemperatureDifference = clamp(target ?? 0, 0, 1000);
        break;
      }
      case "turn_on":
        this.enabled = true;
        break;
      case "turn_off":
        this.enabled = false;
        break;
    }
    return true;
  }
}

registerType("/obj/machinery/plumbing/acclimator", Acclimator);
