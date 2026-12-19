// The chemical heater, from modules/reagents/chemistry/machinery/chem_heater.dm: while on, the loaded container's
// reagents are brought toward the target temperature by the micro-lasers' coefficient, and react as they go.
import type { Atom } from "../../../engine/atom";
import { escapeHtml as e } from "../../../engine/atom";
import { ABSTRACT, type Item } from "../../../engine/item";
import type { Mob } from "../../../engine/mob";
import { initial } from "../../../engine/typetree";
import { registerType } from "../../../engine/registry";
import { Machinery, NOPOWER } from "../../machinery/machinery";
import { componentParts } from "../../machinery/construction";
import { Living } from "../../mobs/living";
import { SPECIFIC_HEAT_DEFAULT } from "../reagent";
import { ReagentContainer } from "../reagent_containers/reagent_container";
import { prompts } from "../../input";
import { clamp } from "../../util";
import type { UIHost } from "../../ui";

const ratingOf = (I: Item) => Number((I as Item & { rating?: number }).rating ?? initial(I.type, "rating")) || 1;

export class ChemHeater extends Machinery implements UIHost {
  override type = "/obj/machinery/chem_heater";
  beaker: ReagentContainer | null = null;
  targetTemperature = 300;
  heaterCoefficient = 0.1;
  on = false;
  uiKind = "chemheater";
  uiSize: [number, number] = [275, 400];

  override destroy() {
    this.beaker?.qdel();
    this.beaker = null;
    super.destroy();
  }

  override handleAtomDel(A: Atom) {
    super.handleAtomDel(A);
    if (A === this.beaker) {
      this.beaker = null;
      this.updateIcon();
    }
  }

  override updateIconState() {
    this.iconState = this.beaker ? "mixer1b" : "mixer0b";
  }

  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true, false, true)) return;
    this.replaceBeaker(user);
  }

  /** replace_beaker() */
  replaceBeaker(user: Mob | null = null, newBeaker: ReagentContainer | null = null): boolean {
    if (this.beaker) {
      this.beaker.forceMove(this.dropLocation());
      const siliconOrAdminGhost = !!user && (user.isType("/mob/living/silicon") || (user.isType("/mob/dead/observer") && user.hasUnlimitedAccess()));
      if (user && user.adjacent(this) && !siliconOrAdminGhost) user.putInHands(this.beaker);
    }
    this.beaker = newBeaker;
    this.updateIcon();
    return true;
  }

  refreshParts() {
    this.heaterCoefficient = 0.1;
    for (const M of componentParts(this)) if (M.isType("/obj/item/stock_parts/micro_laser")) this.heaterCoefficient *= ratingOf(M);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) l.push(`<span class='notice'>The status display reads: Heating reagents at <b>${this.heaterCoefficient * 1000}%</b> speed.</span>`);
    return l;
  }

  override process(seconds: number) {
    super.process(seconds);
    if (this.stat & NOPOWER) return undefined;
    if (this.on && this.beaker && this.beaker.reagents.total) {
      const R = this.beaker.reagents;
      // keep constant with the chemical acclimator please
      R.adjustThermalEnergy((this.targetTemperature - R.chemTemp) * this.heaterCoefficient * SPECIFIC_HEAT_DEFAULT * R.total);
      R.handleReactions();
    }
    return undefined;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.defaultDeconstructionScrewdriver(user, "mixer0b", "mixer0b", I)) return true;
    if (this.defaultDeconstructionCrowbar(user, I)) return true;
    if (I instanceof ReagentContainer && !(I.itemFlags & ABSTRACT) && I.isOpenContainer()) {
      // no afterattack
      if (!user.transferItemTo(I, this)) return true;
      this.replaceBeaker(user, I);
      user.toChat(`<span class='notice'>You add ${e(I.name)} to ${e(this.name)}.</span>`);
      this.updateUsrDialog();
      this.updateIcon();
      return true;
    }
    return super.attackBy(I, user, params);
  }

  onDeconstruction() {
    this.replaceBeaker();
  }

  uiData() {
    return {
      targetTemp: this.targetTemperature,
      isActive: this.on,
      isBeakerLoaded: this.beaker ? 1 : 0,
      currentTemp: this.beaker ? this.beaker.reagents.chemTemp : null,
      beakerCurrentVolume: this.beaker ? this.beaker.reagents.total : null,
      beakerMaxVolume: this.beaker ? this.beaker.volume : null,
      beakerContents: this.beaker ? this.beaker.reagents.list.map((R) => ({ name: R.name, volume: R.volume })) : [],
    };
  }

  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "power":
        this.on = !this.on;
        return true;
      case "temperature": {
        const target = params.target;
        const adjust = Number(params.adjust);
        let to: number | null = null;
        if (target === "input") to = await prompts.num(user, this.name, "New target temperature:", this.targetTemperature);
        else if (adjust) to = this.targetTemperature + adjust;
        else if (target !== undefined && target !== null && Number.isFinite(Number(target))) to = Number(target);
        if (to === null) return false;
        this.targetTemperature = clamp(to, 0, 1000);
        return true;
      }
      case "eject":
        this.on = false;
        this.replaceBeaker(user);
        return true;
    }
    return false;
  }
}

registerType("/obj/machinery/chem_heater", ChemHeater);
