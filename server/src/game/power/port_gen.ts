// Portable generators: the P.A.C.M.A.N. family. Ported from modules/power/port_gen.dm.
//
// A generator wrenched down over a cable node feeds the grid. It burns sheets of fuel (plasma, uranium or diamond)
// at a rate set by its power output setting and parts, and heats up as it runs. Run it too hard, or emag it past its
// limit, and it overheats and explodes.
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { escapeHtml } from "../../engine/atom";
import { EMAGGED } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { SSmachines } from "../../controllers/subsystems";
import { componentParts, deconstructMachine } from "../machinery/construction";
import { Stack } from "../items/items";
import { PowerMachine, displayPower } from "./power";
import { openUI, updateUIs, type UIHost } from "../ui";
import { explosion } from "../explosion";
import { rand } from "../util";

/** /obj/machinery/power/port_gen: the base generator. Not used on its own, since it needs no fuel */
export class PortGen extends PowerMachine {
  override type = "/obj/machinery/power/port_gen";
  override density = true;
  override anchored = false;
  override usePower = 0;
  active = false;
  powerGen = 5000;
  powerOutput = 1;
  consumption = 0;
  baseIcon = "portgen0";

  override shouldHaveNode() {
    return this.anchored;
  }

  /** connect_to_network(): only while anchored */
  override connectToNetwork() {
    if (!this.anchored) return false;
    return super.connectToNetwork();
  }

  /** HasFuel(): a placeholder for the fuel check */
  hasFuel() {
    return true;
  }
  /** UseFuel(): a placeholder for fuel use */
  useFuel() {}
  dropFuel() {}
  handleInactive() {}

  /** TogglePower() */
  togglePower() {
    if (this.active) {
      this.active = false;
      this.updateIcon();
      this.stopSoundLoop();
    } else if (this.hasFuel()) {
      this.active = true;
      SSmachines.processing.add(this);
      this.updateIcon();
      this.startSoundLoop();
    }
  }

  /** The generator's looping hum (datum/looping_sound/generator) */
  private soundTimer: NodeJS.Timeout | null = null;
  startSoundLoop() {
    if (this.soundTimer) return;
    this.playSound("sound/machines/generator/generator_start.ogg", 40, true);
    const loop = () => {
      if (!this.active || this.destroyed) return void (this.soundTimer = null);
      this.playSound("sound/machines/generator/generator_mid1.ogg", 40, true);
      this.soundTimer = setTimeout(loop, 400);
    };
    this.soundTimer = setTimeout(loop, 400);
  }
  stopSoundLoop() {
    if (this.soundTimer) clearTimeout(this.soundTimer);
    this.soundTimer = null;
    this.playSound("sound/machines/generator/generator_end.ogg", 40, true);
  }

  override destroy() {
    if (this.soundTimer) clearTimeout(this.soundTimer);
    this.soundTimer = null;
    super.destroy();
  }

  override updateIconState() {
    this.iconState = `${this.baseIcon}_${this.active ? 1 : 0}`;
  }

  override process() {
    if (this.active) {
      if (!this.hasFuel() || !this.anchored) {
        this.togglePower();
        return undefined;
      }
      if (this.powernet) this.addAvail(this.powerGen * this.powerOutput);
      this.useFuel();
    } else this.handleInactive();
    return undefined;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`It is${!this.active ? "n't" : ""} running.`);
    return l;
  }
}

/** /obj/machinery/power/port_gen/pacman */
export class Pacman extends PortGen implements UIHost {
  override type = "/obj/machinery/power/port_gen/pacman";
  sheets = 0;
  maxSheets = 100;
  sheetName = "";
  sheetPath = "/obj/item/stack/sheet/mineral/plasma";
  /** How much of the current sheet is left */
  sheetLeft = 0;
  timePerSheet = 260;
  currentHeat = 0;
  uiKind = "tgui_page";
  uiSize: [number, number] = [450, 340];

  override initialize() {
    super.initialize();
    if (this.anchored) this.connectToNetwork();
    this.sheetName = String(initial(this.sheetPath, "name") ?? "");
  }

  override destroy() {
    this.dropFuel();
    super.destroy();
  }

  /** RefreshParts(): matter bins set the fuel capacity, capacitors the output, the rest the efficiency */
  refreshParts() {
    let tempRating = 0;
    let consumptionCoeff = 0;
    for (const SP of componentParts(this)) {
      const rating = Number(initial(SP.type, "rating")) || 1;
      if (SP.isType("/obj/item/stock_parts/matter_bin")) this.maxSheets = rating * rating * 50;
      else if (SP.isType("/obj/item/stock_parts/capacitor")) tempRating += rating;
      else if (SP.isType("/obj/item/stock_parts")) consumptionCoeff += rating;
    }
    this.powerGen = Math.round(Number(initial(this.type, "powerGen") ?? 5000) * tempRating * 2);
    this.consumption = consumptionCoeff;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>The generator has ${this.sheets} units of ${escapeHtml(this.sheetName)} fuel left, producing ${displayPower(this.powerGen)} per cycle.</span>`);
    if (this.anchored) l.push("<span class='notice'>It is anchored to the ground.</span>");
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) l.push(`<span class='notice'>The status display reads: Fuel efficiency increased by <b>${this.consumption * 100 - 100}%</b>.</span>`);
    return l;
  }

  override hasFuel() {
    return this.sheets >= 1 / (this.timePerSheet / this.powerOutput) - this.sheetLeft;
  }

  override dropFuel() {
    if (this.sheets) {
      const S = world.spawn<Stack>(this.sheetPath, this.getTurf());
      S.amount = this.sheets;
      S.updateIcon();
      this.sheets = 0;
    }
  }

  override useFuel() {
    let neededSheets = 1 / ((this.timePerSheet * this.consumption) / this.powerOutput);
    const temp = Math.min(neededSheets, this.sheetLeft);
    neededSheets -= temp;
    this.sheetLeft -= temp;
    this.sheets -= Math.round(neededSheets);
    neededSheets -= Math.round(neededSheets);
    if (this.sheetLeft <= 0 && this.sheets > 0) {
      this.sheetLeft = 1 - neededSheets;
      this.sheets--;
    }
    const lowerLimit = 56 + this.powerOutput * 10;
    let upperLimit = 76 + this.powerOutput * 10;
    let bias = 0;
    if (this.powerOutput > 4) {
      upperLimit = 400;
      bias = this.powerOutput - this.consumption * (4 - this.consumption);
    }
    if (this.currentHeat < lowerLimit) this.currentHeat += 4 - this.consumption;
    else {
      this.currentHeat += rand(-7 + bias, 7 + bias);
      if (this.currentHeat < lowerLimit) this.currentHeat = lowerLimit;
      if (this.currentHeat > upperLimit) this.currentHeat = upperLimit;
    }
    if (this.currentHeat > 300) {
      this.overheat();
      this.qdel();
    }
  }

  override handleInactive() {
    this.currentHeat = Math.max(this.currentHeat - 2, 0);
    if (this.currentHeat === 0) SSmachines.processing.delete(this);
  }

  /** overheat(): the bigger models make bigger booms */
  overheat() {
    const T = this.getTurf();
    if (this.isType("/obj/machinery/power/port_gen/pacman/mrs")) explosion(T, 4, 4, 4, -1);
    else if (this.isType("/obj/machinery/power/port_gen/pacman/super")) explosion(T, 3, 3, 3, -1);
    else explosion(T, 2, 5, 2, -1);
  }

  override attackBy(O: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (O.isType(this.sheetPath)) {
      const addstack = O as Stack;
      const amount = Math.min(this.maxSheets - this.sheets, addstack.amount);
      if (amount < 1) {
        user.toChat(`<span class='notice'>The ${escapeHtml(this.name)} is full!</span>`);
        return true;
      }
      user.toChat(`<span class='notice'>You add ${amount} sheets to the ${escapeHtml(this.name)}.</span>`);
      this.sheets += amount;
      addstack.use(amount);
      return true;
    }
    if (!this.active) {
      if (O.isTool("wrench")) {
        const T = this.getTurf();
        if (!this.anchored && T && !T.isType("/turf/open/space")) {
          this.anchored = true;
          this.connectToNetwork();
          user.toChat("<span class='notice'>You secure the generator to the floor.</span>");
        } else if (this.anchored) {
          this.anchored = false;
          this.disconnectFromNetwork();
          user.toChat("<span class='notice'>You unsecure the generator from the floor.</span>");
        }
        this.playSound("sound/items/deconstruct.ogg", 50, true);
        return true;
      }
      if (O.isTool("screwdriver")) {
        this.panelOpen = !this.panelOpen;
        O.playToolSound(this);
        user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the access panel.</span>`);
        return true;
      }
      if (O.isTool("crowbar") && this.panelOpen) {
        // default_deconstruction_crowbar()
        O.playToolSound(this);
        deconstructMachine(this, user);
        return true;
      }
    }
    return super.attackBy(O, user, params);
  }

  /** Screwdrivers and crowbars go through attackby() here, not the tool acts */
  override screwdriverAct(): boolean {
    return false;
  }

  override emagAct(_user: Mob | null) {
    if (this.objFlags & EMAGGED) return false;
    this.objFlags |= EMAGGED;
    this.empAct(1);
    return true;
  }

  override attackHand(user: Mob) {
    // INTERACT_ATOM_REQUIRES_ANCHORED
    if (!this.anchored) return false;
    openUI(user, this);
    return true;
  }
  override attackAI(user: Mob) {
    openUI(user, this);
    return true;
  }
  override attackPaw(user: Mob) {
    return this.attackHand(user);
  }

  uiData() {
    return {
      active: this.active,
      sheet_name: this.sheetName.charAt(0).toUpperCase() + this.sheetName.slice(1),
      sheets: this.sheets,
      stack_percent: Math.round(this.sheetLeft * 1000) / 10,
      anchored: this.anchored,
      connected: this.powernet === null ? 0 : 1,
      ready_to_boot: this.anchored && this.hasFuel(),
      power_generated: displayPower(this.powerGen),
      power_output: displayPower(this.powerGen * this.powerOutput),
      power_available: this.powernet === null ? 0 : displayPower(this.avail()),
      current_heat: this.currentHeat,
      // The page the generic window draws
      html: this.pageHtml(),
    };
  }

  /** The portable_generator interface, drawn as a page */
  pageHtml() {
    const l: string[] = [];
    const btn = (label: string, action: string, disabled = false) => (disabled ? `<span class='linkOff'>${label}</span>` : `<a data-act='${action}' data-p='{}'>${label}</a>`);
    if (!this.anchored) l.push("<div class='bad'>Generator not anchored.</div>");
    l.push("<div class='statusDisplay'><h3>Status</h3>");
    l.push(`<div>Power switch: ${btn(this.active ? "On" : "Off", "toggle_power", !this.active && !(this.anchored && this.hasFuel()))}</div>`);
    l.push(`<div>${escapeHtml(this.sheetName.charAt(0).toUpperCase() + this.sheetName.slice(1))} sheets: ${this.sheets} ${btn("Eject", "eject", this.active || !this.sheets)}</div>`);
    l.push(`<div>Current sheet level: ${Math.round(this.sheetLeft * 1000) / 10}%</div>`);
    l.push(`<div>Heat level: ${this.currentHeat < 100 ? "<span class='good'>Nominal</span>" : this.currentHeat < 200 ? "<span class='average'>Caution</span>" : "<span class='bad'>DANGER</span>"}</div>`);
    l.push("</div><div class='statusDisplay'><h3>Output</h3>");
    l.push(`<div>Current output: ${displayPower(this.powerGen * this.powerOutput)}</div>`);
    l.push(`<div>Adjust output: ${btn("-", "lower_power")} ${displayPower(this.powerGen)} ${btn("+", "higher_power")}</div>`);
    l.push(`<div>Power available: ${this.powernet ? displayPower(this.avail()) : "<span class='bad'>Unconnected</span>"}</div>`);
    l.push("</div>");
    return l.join("");
  }

  uiAct(_user: Mob, action: string) {
    switch (action) {
      case "toggle_power":
        this.togglePower();
        break;
      case "eject":
        if (!this.active) this.dropFuel();
        break;
      case "lower_power":
        if (this.powerOutput > 1) this.powerOutput--;
        break;
      case "higher_power":
        if (this.powerOutput < 4 || this.objFlags & EMAGGED) this.powerOutput++;
        break;
      default:
        return false;
    }
    updateUIs(this);
    return true;
  }
}

registerType("/obj/machinery/power/port_gen", PortGen);
registerType("/obj/machinery/power/port_gen/pacman", Pacman);
