// The smoke machine, from modules/reagents/chemistry/machinery/smoke_machine.dm: a tank (bigger with better matter bins)
// that puffs its reagents out as see-through smoke whenever the last cloud has cleared from its turf.
import { escapeHtml as e } from "../../../engine/atom";
import type { Item } from "../../../engine/item";
import type { Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { Machinery } from "../../machinery/machinery";
import { partRating } from "../../machinery/construction";
import type { UIHost } from "../../ui";
import { Reagents } from "../holder";
import { ReagentMethod } from "../reagent";
import { ReagentContainer } from "../reagent_containers/reagent_container";
import { SmokeMachineSpread } from "../../effects/smoke";
import { messageAdmins } from "../../announce";
import { areaCoord, keyName } from "../../investigate";
import { englishList } from "../../util";
import { log, LogCategory, logCombat } from "../../../log";
import { addFingerprint } from "../../forensics";

/** Actual volume is REAGENTS_BASE_VOLUME plus REAGENTS_BASE_VOLUME * rating for each matter bin */
const REAGENTS_BASE_VOLUME = 100;

export class SmokeMachine extends Machinery implements UIHost {
  override type = "/obj/machinery/smoke_machine";
  reagents!: Reagents;
  efficiency = 10;
  on = false;
  screen = "home";
  /** Last used amount */
  useramount = 30;
  /** Displayed range is 3 * setting */
  setting = 1;
  /** Displayed max range is 3 * max range */
  maxRange = 3;
  uiKind = "smoke_machine";
  uiSize: [number, number] = [450, 350];

  override initialize() {
    this.reagents = new Reagents(REAGENTS_BASE_VOLUME, this);
    super.initialize();
  }

  override updateIconState() {
    if (!this.isOperational() || !this.on || !this.reagents?.total) this.iconState = this.panelOpen ? "smoke0-o" : "smoke0";
    else this.iconState = "smoke1";
  }

  refreshParts() {
    const newVolume = REAGENTS_BASE_VOLUME + REAGENTS_BASE_VOLUME * partRating(this, "/obj/item/stock_parts/matter_bin");
    this.reagents.maxVolume = newVolume;
    if (newVolume < this.reagents.total) {
      // if someone manages to downgrade it without deconstructing
      const T = this.loc;
      if (T) this.reagents.reaction(T, ReagentMethod.Touch);
      this.reagents.clear();
    }
    this.efficiency = 9 + partRating(this, "/obj/item/stock_parts/capacitor");
    this.maxRange = Math.max(3, 1 + partRating(this, "/obj/item/stock_parts/manipulator"));
  }

  override process(seconds: number) {
    super.process(seconds);
    if (!this.isOperational()) return undefined;
    if (!this.reagents.total) {
      this.on = false;
      this.updateIcon();
      return undefined;
    }
    const T = this.getTurf();
    const smokeTest = T?.contents.some((c) => c.isType("/obj/effect/particle_effect/smoke"));
    if (this.on && !smokeTest && T) {
      this.updateIcon();
      new SmokeMachineSpread().setUpMachine(this.reagents, this.setting * 3, this.efficiency, T).start();
    }
    return undefined;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    addFingerprint(this, user);
    if (I instanceof ReagentContainer && I.isOpenContainer()) {
      const units = I.reagents.transferTo(this.reagents, I.amountPerTransferFromThis, 1, true, false, null, true, false, user);
      if (units) {
        user.toChat(`<span class='notice'>You transfer ${units} units of the solution to ${e(this.name)}.</span>`);
        return true;
      }
    }
    if (I.isTool("wrench")) {
      return this.defaultUnfastenWrench(user, I, 4000).then((r) => {
        this.on = false;
        return r ? true : super.attackBy(I, user, params);
      });
    }
    if (this.defaultDeconstructionScrewdriver(user, "smoke0-o", "smoke0", I)) return true;
    if (this.defaultDeconstructionCrowbar(user, I)) return true;
    return super.attackBy(I, user, params);
  }

  private spill() {
    const T = this.loc;
    if (T) this.reagents.reaction(T, ReagentMethod.Touch);
    this.reagents.clear();
  }
  onDeconstruction() {
    this.spill();
  }
  override deconstruct(disassembled = true) {
    this.spill();
    super.deconstruct(disassembled);
  }

  uiData() {
    const TankContents = this.reagents.list.map((R) => ({ name: R.name, volume: R.volume }));
    return {
      TankContents,
      isTankLoaded: !!this.reagents.total,
      TankCurrentVolume: this.reagents.total ? this.reagents.total : null,
      TankMaxVolume: this.reagents.maxVolume,
      active: this.on,
      setting: this.setting,
      screen: this.screen,
      maxSetting: this.maxRange,
    };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.anchored) return false;
    switch (action) {
      case "purge":
        this.reagents.clear();
        this.updateIcon();
        return true;
      case "setting": {
        const amount = Number(params.amount);
        if (amount >= 1 && amount <= this.maxRange) {
          this.setting = amount;
          return true;
        }
        return false;
      }
      case "power": {
        this.on = !this.on;
        this.updateIcon();
        if (this.on) {
          const what = englishList(this.reagents.list.map((R) => R.name));
          messageAdmins(`${keyName(user)} activated a smoke machine that contains ${what} at ${areaCoord(this)}.`);
          log(LogCategory.Game, `${keyName(user)} activated a smoke machine that contains ${what} at ${areaCoord(this)}.`);
          logCombat(user, this, `has activated ${this.name} which contains ${what} at ${areaCoord(this)}.`);
        }
        return false;
      }
      case "goScreen":
        this.screen = String(params.screen);
        return true;
    }
    return false;
  }
}

registerType("/obj/machinery/smoke_machine", SmokeMachine);
