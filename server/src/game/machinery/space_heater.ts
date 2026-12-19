// The space heater: warms or cools the air around it from its own power cell. Ported from game/machinery/spaceheater.dm
import type { Overlay } from "@vmstation/shared";
import { escapeHtml } from "../../engine/atom";
import { distance } from "../../engine/movable";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { airUpdate, returnAir } from "../atmos/air";
import { askNumber, clamp } from "../atmos/atmos_ui";
import { T0C, T20C, TCMB } from "../atmos/gas";
import { addFingerprint } from "../forensics";
import { Cell } from "../power/cell";
import { openUI, type UIHost } from "../ui";
import { partRating } from "./construction";
import { BROKEN, Machinery, NOPOWER } from "./machinery";

const e = escapeHtml;
type Mode = "standby" | "heat" | "cool";
const MODES = ["heat", "cool", "auto"] as const;

export class SpaceHeater extends Machinery implements UIHost {
  override type = "/obj/machinery/space_heater";
  cell: Cell | null = null;
  on = false;
  mode: Mode = "standby";
  setMode: (typeof MODES)[number] = "auto";
  targetTemperature = T20C;
  heatingPower = 40000;
  efficiency = 20000;
  temperatureTolerance = 1;
  settableTemperatureMedian = 30 + T0C;
  settableTemperatureRange = 30;
  uiKind = "space_heater";
  uiSize: [number, number] = [400, 305];

  override getCell() {
    return this.cell;
  }

  override initialize() {
    super.initialize();
    this.cell = world.spawn<Cell>("/obj/item/stock_parts/cell", this);
    this.updateIcon();
  }
  /** on_construction(): built without a cell, its hatch open */
  onConstruction() {
    this.cell?.qdel();
    this.cell = null;
    this.panelOpen = true;
    this.updateIcon();
  }
  onDeconstruction() {
    this.cell?.forceMove(this.getTurf());
    this.cell = null;
  }

  private get minTemperature() {
    return Math.max(this.settableTemperatureMedian - this.settableTemperatureRange, TCMB);
  }
  private get maxTemperature() {
    return this.settableTemperatureMedian + this.settableTemperatureRange;
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`The ${e(this.name)} is ${this.on ? "on" : "off"}, and the hatch is ${this.panelOpen ? "open" : "closed"}.`);
    out.push(this.cell ? `The charge meter reads ${Math.floor(this.cell.percent())}%.` : "There is no power cell installed.");
    if (distance(user, this) <= 1 || user.isType("/mob/dead/observer"))
      out.push(`<span class='notice'>The status display reads: Temperature range at <b>${this.settableTemperatureRange}°C</b>.<br>Heating power at <b>${this.heatingPower * 0.001}kJ</b>.<br>Power consumption at <b>${this.efficiency * -0.0025 + 150}%</b>.</span>`);
    return out;
  }

  override updateIconState() {
    this.iconState = this.on ? `sheater-${this.mode}` : "sheater-off";
  }
  override buildOverlays(): Overlay[] {
    const out = super.buildOverlays();
    if (this.panelOpen) out.push({ icon: this.icon, state: "sheater-open" });
    return out;
  }

  private changeMode(mode: Mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.updateIcon();
  }

  override process(seconds: number): unknown {
    super.process(seconds);
    if (!this.on) return undefined;
    // If it's broken, turn it off too
    if (!this.isOperational()) return (this.on = false), undefined;
    if (!this.cell || this.cell.charge <= 0) {
      this.on = false;
      this.updateIcon();
      this.updateUsrDialog();
      return undefined;
    }
    const L = this.loc?.isTurf() ? this.getTurf() : null;
    const env = L && returnAir(L);
    if (!L || !env) return this.changeMode("standby"), undefined;
    let mode: Mode = "standby";
    if (this.setMode !== "cool" && env.temperature < this.targetTemperature - this.temperatureTolerance) mode = "heat";
    else if (this.setMode !== "heat" && env.temperature > this.targetTemperature + this.temperatureTolerance) mode = "cool";
    this.changeMode(mode);
    this.updateUsrDialog();
    if (mode === "standby") return undefined;
    const heatCapacity = env.heatCapacity();
    const requiredPower = Math.min(Math.abs(env.temperature - this.targetTemperature) * heatCapacity, this.heatingPower);
    if (requiredPower < 1) return undefined;
    env.temperature += (requiredPower / heatCapacity) * (mode === "cool" ? -1 : 1);
    airUpdate(L, false);
    this.cell.use(requiredPower / this.efficiency);
    return undefined;
  }

  refreshParts() {
    const laser = partRating(this, "/obj/item/stock_parts/micro_laser");
    const cap = partRating(this, "/obj/item/stock_parts/capacitor");
    if (!laser && !cap) return;
    this.heatingPower = laser * 40000;
    this.settableTemperatureRange = cap * 30;
    this.efficiency = (cap + 1) * 10000;
    this.targetTemperature = clamp(this.targetTemperature, this.minTemperature, this.maxTemperature);
  }

  override empAct(severity: number) {
    super.empAct(severity);
    if (!(this.stat & (NOPOWER | BROKEN))) this.cell?.empAct(severity);
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    addFingerprint(this, user);
    if (I instanceof Cell) {
      if (!this.panelOpen) return user.toChat("<span class='warning'>The hatch must be open to insert a power cell!</span>"), true;
      if (this.cell) return user.toChat("<span class='warning'>There is already a power cell inside!</span>"), true;
      if (!user.transferItemTo(I, this)) return true;
      this.cell = I;
      addFingerprint(I, user);
      user.visibleMessage(`The ${e(user.name)} inserts a power cell into the ${e(this.name)}.`, `<span class='notice'>You insert the power cell into the ${e(this.name)}.</span>`);
      this.updateUsrDialog();
      return true;
    }
    if (I.toolBehaviour === "screwdriver") {
      this.panelOpen = !this.panelOpen;
      user.visibleMessage(`The ${e(user.name)} ${this.panelOpen ? "opens" : "closes"} the hatch on the ${e(this.name)}.`, `<span class='notice'>You ${this.panelOpen ? "open" : "close"} the hatch on the ${e(this.name)}.</span>`);
      this.updateIcon();
      this.updateUsrDialog();
      return true;
    }
    return this.defaultDeconstructionCrowbar(user, I) || super.attackBy(I, user, params);
  }

  // ---- the window (space_heater.ract) ----
  override attackHand(user: Mob) {
    return openUI(user, this);
  }
  uiData() {
    const celsius = (K: number) => Math.round(K - T0C);
    const here = this.getTurf();
    const env = here && returnAir(here);
    return {
      open: this.panelOpen,
      on: this.on,
      mode: this.setMode,
      hasPowercell: !!this.cell,
      powerLevel: this.cell ? Math.round(this.cell.percent()) : 0,
      targetTemp: celsius(this.targetTemperature),
      // As the original has it: the floor is compared in two units
      minTemp: Math.max(this.settableTemperatureMedian - this.settableTemperatureRange - T0C, TCMB),
      maxTemp: this.settableTemperatureMedian + this.settableTemperatureRange - T0C,
      currentTemp: env ? celsius(env.temperature) : null,
    };
  }
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "power") {
      if (!this.cell && !this.on) return false;
      this.on = !this.on;
      this.mode = "standby";
      user.visibleMessage(`${e(user.name)} switches ${this.on ? "on" : "off"} the ${e(this.name)}.`, `<span class='notice'>You switch ${this.on ? "on" : "off"} the ${e(this.name)}.</span>`);
      this.updateIcon();
      return true;
    }
    if (action === "eject") {
      if (!this.panelOpen || !this.cell) return false;
      this.cell.forceMove(this.getTurf());
      this.cell = null;
      return true;
    }
    // The rest is behind the hatch
    if (!this.panelOpen) return false;
    if (action === "mode") {
      const mode = MODES.find((m) => m === params.mode);
      if (mode) this.setMode = mode;
      return !!mode;
    }
    if (action !== "target") return false;
    const adjust = Number(params.adjust);
    let target: number | null = adjust ? this.targetTemperature + adjust : null;
    if (params.target === "input") {
      const celsius = await askNumber(user, this, "New target temperature:", Math.round(this.targetTemperature - T0C));
      if (celsius === null || !this.panelOpen) return false;
      target = celsius + T0C;
    }
    if (target === null || !Number.isFinite(target)) return false;
    this.targetTemperature = clamp(Math.floor(target), this.minTemperature, this.maxTemperature);
    return true;
  }
}

registerType("/obj/machinery/space_heater", SpaceHeater);
