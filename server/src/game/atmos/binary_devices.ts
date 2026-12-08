// Binary atmos devices, ported from modules/atmospherics/machinery/components/binary_devices: the pressure pump,
// volumetric pump, passive gate, manual and digital valves, and the dual-port vent. Node 1 is the input (behind),
// node 2 the output (in front). Pumps and gates take radio commands on their frequency (atmos control consoles).
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { openUI } from "../ui";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { OpenTurf } from "../turfs/turfs";
import { BinaryComponent, Pipeline, canUseTopicClose, MAX_OUTPUT_PRESSURE, MAX_TRANSFER_RATE, VOLUME_PUMP_LEAK_AMOUNT, PIPING_CARDINAL_AUTONORMALIZE } from "./atmosmachinery";
import { GasMixture, ONE_ATMOSPHERE, R_IDEAL_GAS_EQUATION } from "./gas";
import { assumeAir, airUpdate, removeAir, returnAir } from "./air";
import { SSradio, Signal, RadioFrequency, RADIO_ATMOSIA } from "../radio_frequency";
import { row, btn, page, numericParam, clamp } from "./atmos_ui";


/** Shared by the pumps: radio, ctrl-click power, the tgui window and the turn-it-off-first wrench check */
abstract class RadioBinary extends BinaryComponent {
  override canUnwrench = 1;
  override shiftUnderlayOnly = false;
  frequency = 0;
  radioConnection: RadioFrequency | null = null;
  radioFilter: string | null = RADIO_ATMOSIA;
  uiKind = "tgui_page";
  uiSize: [number, number] = [335, 115];
  abstract deviceCode: string;

  override destroy() {
    SSradio.removeObject(this, this.frequency);
    this.radioConnection = null;
    super.destroy();
  }
  setFrequency(newFrequency: number) {
    SSradio.removeObject(this, this.frequency);
    this.frequency = newFrequency;
    if (this.frequency) this.radioConnection = SSradio.addObject(this, this.frequency, this.radioFilter);
  }
  override atmosinit(nodeConnects?: number[]) {
    super.atmosinit(nodeConnects);
    if (this.frequency) this.setFrequency(this.frequency);
  }
  statusData(): Record<string, unknown> {
    return { tag: this.mapId, device: this.deviceCode, power: this.on, sigtype: "status" };
  }
  broadcastStatus() {
    this.radioConnection?.postSignal(this, new Signal(this.statusData()), this.radioFilter);
  }
  override ctrlClick(user: Mob) {
    if (canUseTopicClose(user, this)) {
      this.on = !this.on;
      this.updateIcon();
    }
    return false;
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  override canUnwrenchBy(user: Mob) {
    if (!super.canUnwrenchBy(user)) return false;
    if (this.on && this.isOperational()) {
      user.toChat(`<span class='warning'>You cannot unwrench ${e(this.name)}, turn it off first!</span>`);
      return false;
    }
    return true;
  }
  override attackHand(user: Mob) {
    if (!this.uiAllowed(user)) return true;
    openUI(user, this);
    return true;
  }
  uiData(_user: Mob): unknown {
    return page([]);
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>): boolean {
    if (!this.uiAllowed(user)) return false;
    let changed = false;
    if (action === "power") {
      this.on = !this.on;
      investigateLog(this, `was turned ${this.on ? "on" : "off"} by ${keyName(user)}`, InvestigateSubject.Atmos);
      changed = true;
    } else changed = this.deviceAct(user, action, params);
    this.updateIcon();
    return changed;
  }
  deviceAct(_user: Mob, _action: string, _params: Record<string, unknown>) {
    return false;
  }
}

/** binary/pump: pushes gas from node 1 into node 2 until node 2 reaches the target pressure */
export class GasPump extends RadioBinary {
  override type = "/obj/machinery/atmospherics/components/binary/pump";
  targetPressure = ONE_ATMOSPHERE;
  override constructionType: string | null = "/obj/item/pipe/directional";
  override pipeState = "pump";
  deviceCode = "AGP";
  override altClick(user: Mob) {
    if (canUseTopicClose(user, this)) {
      this.targetPressure = MAX_OUTPUT_PRESSURE;
      this.updateIcon();
    }
    return false;
  }
  override updateIconNopipes() {
    this.iconState = this.on && this.isOperational() ? "pump_on" : "pump_off";
  }
  override processAtmos() {
    if (!this.on || !this.isOperational()) return undefined;
    const air1 = this.airs[0];
    const air2 = this.airs[1];
    if (!air1 || !air2) return undefined;
    const outputStartingPressure = air2.pressure();
    if (this.targetPressure - outputStartingPressure < 0.01) return undefined;
    if (air1.totalMoles() > 0 && air1.temperature > 0) {
      const pressureDelta = this.targetPressure - outputStartingPressure;
      const transferMoles = (pressureDelta * air2.volume) / (air1.temperature * R_IDEAL_GAS_EQUATION);
      air2.merge(air1.remove(transferMoles));
      this.updateParents();
    }
    return undefined;
  }
  override statusData() {
    return { ...super.statusData(), target_output: this.targetPressure };
  }
  override uiData() {
    return page([
      row("Power", btn("power", this.on ? "On" : "Off", {}, !!this.on)),
      row("Output Pressure", `${btn("pressure", `${Math.round(this.targetPressure)} kPa`, { pressure: "input" }, false, `New output pressure (0-${MAX_OUTPUT_PRESSURE} kPa):`)} ${btn("pressure", "Max", { pressure: "max" }, this.targetPressure >= MAX_OUTPUT_PRESSURE)}`),
    ]);
  }
  override deviceAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "pressure") return false;
    const v = numericParam(params, "pressure", MAX_OUTPUT_PRESSURE);
    if (v === null) return false;
    this.targetPressure = clamp(v, 0, MAX_OUTPUT_PRESSURE);
    investigateLog(this, `was set to ${this.targetPressure} kPa by ${keyName(user)}`, InvestigateSubject.Atmos);
    return true;
  }
  receiveSignal(signal: Signal) {
    const d = signal.data;
    if (!d.tag || d.tag !== this.mapId || d.sigtype !== "command") return;
    const oldOn = this.on;
    if ("power" in d) this.on = !!Number(d.power);
    if ("power_toggle" in d) this.on = !this.on;
    if ("set_output_pressure" in d) this.targetPressure = clamp(Number(d.set_output_pressure) || 0, 0, ONE_ATMOSPHERE * 50);
    if (this.on !== oldOn) investigateLog(this, `was turned ${this.on ? "on" : "off"} by a remote signal`, InvestigateSubject.Atmos);
    if ("status" in d) return void this.broadcastStatus();
    this.broadcastStatus();
    this.updateIcon();
  }
}

/** binary/volume_pump: moves a set volume of gas each tick; a multitool disables its pressure limits */
export class VolumePump extends RadioBinary {
  override type = "/obj/machinery/atmospherics/components/binary/volume_pump";
  transferRate = MAX_TRANSFER_RATE;
  overclocked = false;
  override constructionType: string | null = "/obj/item/pipe/directional";
  override pipeState = "volumepump";
  override radioFilter: string | null = null;
  override uiSize: [number, number] = [310, 115];
  deviceCode = "APV";
  override altClick(user: Mob) {
    if (canUseTopicClose(user, this)) {
      this.transferRate = MAX_TRANSFER_RATE;
      this.updateIcon();
    }
    return false;
  }
  override updateIconNopipes() {
    this.iconState = this.on && this.isOperational() ? "volpump_on" : "volpump_off";
  }
  override atmosinit(nodeConnects?: number[]) {
    super.atmosinit(nodeConnects);
    this.setFrequency(this.frequency);
  }
  override processAtmos() {
    if (!this.on || !this.isOperational()) return undefined;
    const air1 = this.airs[0];
    const air2 = this.airs[1];
    if (!air1 || !air2) return undefined;
    const inputStartingPressure = air1.pressure();
    const outputStartingPressure = air2.pressure();
    // The original's precedence: an overclocked pump ignores the 9000 kPa limit but still needs input gas
    if (inputStartingPressure < 0.01 || (outputStartingPressure > 9000 && !this.overclocked)) return undefined;
    if (this.overclocked && outputStartingPressure - inputStartingPressure > 1000) return undefined;
    const removed = air1.removeRatio(this.transferRate / air1.volume);
    if (this.overclocked) {
      const T = this.loc;
      if (T instanceof OpenTurf) {
        assumeAir(T, removed.removeRatio(VOLUME_PUMP_LEAK_AMOUNT));
        airUpdate(T, false);
      }
    }
    air2.merge(removed);
    this.updateParents();
    return undefined;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.overclocked) l.push(`Its warning light is on${this.on ? " and it's spewing gas!" : "."}`);
    return l;
  }
  override statusData() {
    return { ...super.statusData(), transfer_rate: this.transferRate };
  }
  override uiData() {
    return page([
      row("Power", btn("power", this.on ? "On" : "Off", {}, !!this.on)),
      row("Transfer Rate", `${btn("rate", `${Math.round(this.transferRate)} L/s`, { rate: "input" }, false, `New transfer rate (0-${MAX_TRANSFER_RATE} L/s):`)} ${btn("rate", "Max", { rate: "max" }, this.transferRate >= MAX_TRANSFER_RATE)}`),
    ]);
  }
  override deviceAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "rate") return false;
    const v = numericParam(params, "rate", MAX_TRANSFER_RATE);
    if (v === null) return false;
    this.transferRate = clamp(v, 0, MAX_TRANSFER_RATE);
    investigateLog(this, `was set to ${this.transferRate} L/s by ${keyName(user)}`, InvestigateSubject.Atmos);
    return true;
  }
  receiveSignal(signal: Signal) {
    const d = signal.data;
    if (!d.tag || d.tag !== this.mapId || d.sigtype !== "command") return;
    const oldOn = this.on;
    if ("power" in d) this.on = !!Number(d.power);
    if ("power_toggle" in d) this.on = !this.on;
    if ("set_transfer_rate" in d) this.transferRate = clamp(Number(d.set_transfer_rate) || 0, 0, this.airs[0]?.volume ?? 200);
    if (this.on !== oldOn) investigateLog(this, `was turned ${this.on ? "on" : "off"} by a remote signal`, InvestigateSubject.Atmos);
    if ("status" in d) return void this.broadcastStatus();
    this.broadcastStatus();
    this.updateIcon();
  }
  override multitoolAct(user: Mob, _I: Item) {
    this.overclocked = !this.overclocked;
    user.toChat(this.overclocked ? "The pump makes a grinding noise and air starts to hiss out as you disable its pressure limits." : "The pump quiets down as you turn its limiters back on.");
    return true;
  }
}

/** binary/passive_gate: an unpowered one-way valve that lets gas through down to a target pressure */
export class PassiveGate extends RadioBinary {
  override type = "/obj/machinery/atmospherics/components/binary/passive_gate";
  targetPressure = ONE_ATMOSPHERE;
  override constructionType: string | null = "/obj/item/pipe/directional";
  override pipeState = "passivegate";
  deviceCode = "AGP";
  override updateIconNopipes() {
    this.iconState = "passgate_off";
    this.deviceOverlays = this.on ? [{ icon: this.icon, state: "passgate_on" }] : [];
  }
  override processAtmos() {
    if (!this.on) return undefined;
    const air1 = this.airs[0];
    const air2 = this.airs[1];
    if (!air1 || !air2) return undefined;
    const outputStartingPressure = air2.pressure();
    const inputStartingPressure = air1.pressure();
    // At least 10 kPa of difference is needed to overcome friction in the mechanism
    if (outputStartingPressure >= Math.min(this.targetPressure, inputStartingPressure - 10)) return undefined;
    if (air1.totalMoles() > 0 && air1.temperature > 0) {
      const pressureDelta = Math.min(this.targetPressure - outputStartingPressure, (inputStartingPressure - outputStartingPressure) / 2);
      const transferMoles = (pressureDelta * air2.volume) / (air1.temperature * R_IDEAL_GAS_EQUATION);
      air2.merge(air1.remove(transferMoles));
      this.updateParents();
    }
    return undefined;
  }
  override canUnwrenchBy(user: Mob) {
    if (!this.canUnwrench) return false;
    if (this.on) {
      user.toChat(`<span class='warning'>You cannot unwrench ${e(this.name)}, turn it off first!</span>`);
      return false;
    }
    return true;
  }
  override statusData() {
    return { ...super.statusData(), target_output: this.targetPressure };
  }
  override uiData() {
    return page([
      row("Power", btn("power", this.on ? "On" : "Off", {}, !!this.on)),
      row("Output Pressure", `${btn("pressure", `${Math.round(this.targetPressure)} kPa`, { pressure: "input" }, false, `New output pressure (0-${MAX_OUTPUT_PRESSURE} kPa):`)} ${btn("pressure", "Max", { pressure: "max" }, this.targetPressure >= MAX_OUTPUT_PRESSURE)}`),
    ]);
  }
  override deviceAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "pressure") return false;
    const v = numericParam(params, "pressure", MAX_OUTPUT_PRESSURE);
    if (v === null) return false;
    this.targetPressure = clamp(v, 0, MAX_OUTPUT_PRESSURE);
    investigateLog(this, `was set to ${this.targetPressure} kPa by ${keyName(user)}`, InvestigateSubject.Atmos);
    return true;
  }
  receiveSignal(signal: Signal) {
    const d = signal.data;
    if (!d.tag || d.tag !== this.mapId || d.sigtype !== "command") return;
    const oldOn = this.on;
    if ("power" in d) this.on = !!Number(d.power);
    if ("power_toggle" in d) this.on = !this.on;
    if ("set_output_pressure" in d) this.targetPressure = clamp(Number(d.set_output_pressure) || 0, 0, ONE_ATMOSPHERE * 50);
    if (this.on !== oldOn) investigateLog(this, `was turned ${this.on ? "on" : "off"} by a remote signal`, InvestigateSubject.Atmos);
    if ("status" in d) return void this.broadcastStatus();
    this.broadcastStatus();
    this.updateIcon();
  }
}

/** binary/valve: a pipe you can open and shut. Open, both sides become one network */
export class Valve extends BinaryComponent {
  override type = "/obj/machinery/atmospherics/components/binary/valve";
  override canUnwrench = 1;
  override shiftUnderlayOnly = false;
  override pipeFlags = PIPING_CARDINAL_AUTONORMALIZE;
  frequency = 0;
  valveType = "m";
  override constructionType: string | null = "/obj/item/pipe/binary";
  override pipeState = "mvalve";
  switching = false;
  /** Silicons can't work manual valves (no INTERACT_MACHINE_ALLOW_SILICON) */
  allowSilicon = false;

  updateIconNopipesAnimated(animation = false) {
    this.normalizeCardinalDirections();
    if (animation) this.flick(`${this.valveType}valve_${this.on ? 1 : 0}${this.on ? 0 : 1}`);
    this.iconState = `${this.valveType}valve_${this.on ? "on" : "off"}`;
  }
  override updateIconNopipes() {
    this.updateIconNopipesAnimated(false);
  }
  toggle(user: Mob | null = null) {
    if (this.on) {
      this.on = false;
      this.updateIcon();
      investigateLog(this, `was closed by ${user ? keyName(user) : "a remote signal"}`, InvestigateSubject.Atmos);
    } else {
      this.on = true;
      this.updateIcon();
      this.updateParents();
      this.parents[0]?.reconcileAir();
      investigateLog(this, `was opened by ${user ? keyName(user) : "a remote signal"}`, InvestigateSubject.Atmos);
    }
  }
  /** interact(): a second to turn the wheel */
  override attackHand(user: Mob) {
    if (user.isType("/mob/living/silicon") && !this.allowSilicon) return false;
    this.interact(user);
    return true;
  }
  override attackAI(user: Mob) {
    if (!this.allowSilicon) return false;
    this.interact(user);
    return true;
  }
  interact(user: Mob) {
    if (this.switching) return;
    this.updateIconNopipesAnimated(true);
    this.switching = true;
    this.addTimer(() => {
      this.toggle(user);
      this.switching = false;
    }, 10);
  }
  /** reconcile_air(): an open valve joins the pipelines on both sides */
  override reconcileLinks(PL: Pipeline[]) {
    if (!this.on) return;
    for (const P of [this.parents[0], this.parents[1]]) if (P && !PL.includes(P)) PL.push(P);
  }
}

/** valve/digital: the AI can work it, and it shows no power */
export class DigitalValve extends Valve {
  override type = "/obj/machinery/atmospherics/components/binary/valve/digital";
  override valveType = "d";
  override pipeState = "dvalve";
  override allowSilicon = true;
  override updateIconNopipesAnimated(animation = false) {
    if (!this.isOperational()) {
      this.normalizeCardinalDirections();
      this.iconState = "dvalve_nopower";
      return;
    }
    super.updateIconNopipesAnimated(animation);
  }
}

const DP_EXT_BOUND = 1;
const DP_INPUT_MIN = 2;
const DP_OUTPUT_MAX = 4;
/** binary/dp_vent_pump: a vent with an input (node 1) and an output (node 2) */
export class DualPortVent extends BinaryComponent {
  override type = "/obj/machinery/atmospherics/components/binary/dp_vent_pump";
  override level = 1;
  frequency = 0;
  radioConnection: RadioFrequency | null = null;
  /** 0 siphoning, 1 releasing */
  pumpDirection = 1;
  externalPressureBound = ONE_ATMOSPHERE;
  inputPressureMin = 0;
  outputPressureMax = 0;
  pressureChecks = DP_EXT_BOUND;

  override initialize() {
    super.initialize();
    // dp_vent_pump/high_volume: bigger ports
    if (this.isType("/obj/machinery/atmospherics/components/binary/dp_vent_pump/high_volume")) for (const a of this.airs) if (a) a.volume = 1000;
  }
  override destroy() {
    SSradio.removeObject(this, this.frequency);
    super.destroy();
  }
  override updateIconNopipes() {
    this.deviceOverlays = this.showpipe ? [{ ...this.capImage() }] : [];
    if (!this.on || !this.isOperational()) this.iconState = "vent_off";
    else this.iconState = this.pumpDirection ? "vent_out" : "vent_in";
  }
  private capImage() {
    const o = { icon: this.icon, state: "dpvent_cap", dir: this.dir } as import("@vmstation/shared").Overlay;
    if (this.dir & 3) o.px = (this.pipingLayer - 2) * 5;
    if (this.dir & 12) o.py = (this.pipingLayer - 2) * 5;
    return o;
  }
  override processAtmos() {
    if (!this.on) return undefined;
    const air1 = this.airs[0];
    const air2 = this.airs[1];
    const T = this.getTurf();
    if (!air1 || !air2 || !T) return undefined;
    const environment = returnAir(T);
    const environmentPressure = environment.pressure();
    if (this.pumpDirection) {
      let pressureDelta = 10000;
      if (this.pressureChecks & DP_EXT_BOUND) pressureDelta = Math.min(pressureDelta, this.externalPressureBound - environmentPressure);
      if (this.pressureChecks & DP_INPUT_MIN) pressureDelta = Math.min(pressureDelta, air1.pressure() - this.inputPressureMin);
      if (pressureDelta > 0 && air1.temperature > 0) {
        const transferMoles = (pressureDelta * environment.volume) / (air1.temperature * R_IDEAL_GAS_EQUATION);
        assumeAir(T, air1.remove(transferMoles));
        airUpdate(this, false);
        if (this.parents[0]) this.parents[0].update = true;
      }
    } else {
      let pressureDelta = 10000;
      if (this.pressureChecks & DP_EXT_BOUND) pressureDelta = Math.min(pressureDelta, environmentPressure - this.externalPressureBound);
      // The original checks INPUT_MIN here for the output limit
      if (this.pressureChecks & DP_INPUT_MIN) pressureDelta = Math.min(pressureDelta, this.outputPressureMax - air2.pressure());
      if (pressureDelta > 0 && environment.temperature > 0) {
        const transferMoles = (pressureDelta * air2.volume) / (environment.temperature * R_IDEAL_GAS_EQUATION);
        air2.merge(removeAir(T, transferMoles));
        airUpdate(this, false);
        if (this.parents[1]) this.parents[1].update = true;
      }
    }
    return undefined;
  }
  setFrequency(newFrequency: number) {
    SSradio.removeObject(this, this.frequency);
    this.frequency = newFrequency;
    if (this.frequency) this.radioConnection = SSradio.addObject(this, this.frequency, RADIO_ATMOSIA);
  }
  broadcastStatus() {
    this.radioConnection?.postSignal(
      this,
      new Signal({ tag: this.mapId, device: "ADVP", power: this.on, direction: this.pumpDirection ? "release" : "siphon", checks: this.pressureChecks, input: this.inputPressureMin, output: this.outputPressureMax, external: this.externalPressureBound, sigtype: "status" }),
      RADIO_ATMOSIA,
    );
  }
  override atmosinit(nodeConnects?: number[]) {
    super.atmosinit(nodeConnects);
    if (this.frequency) this.setFrequency(this.frequency);
    this.broadcastStatus();
  }
  receiveSignal(signal: Signal) {
    const d = signal.data;
    if (!d.tag || d.tag !== this.mapId || d.sigtype !== "command") return;
    const n = (v: unknown) => Number(v) || 0;
    if ("power" in d) this.on = !!n(d.power);
    if ("power_toggle" in d) this.on = !this.on;
    if ("set_direction" in d) this.pumpDirection = n(d.set_direction);
    if ("checks" in d) this.pressureChecks = n(d.checks);
    if ("purge" in d) {
      this.pressureChecks &= ~1;
      this.pumpDirection = 0;
    }
    if ("stabilize" in d) {
      this.pressureChecks |= 1;
      this.pumpDirection = 1;
    }
    if ("set_input_pressure" in d) this.inputPressureMin = clamp(n(d.set_input_pressure), 0, ONE_ATMOSPHERE * 50);
    if ("set_output_pressure" in d) this.outputPressureMax = clamp(n(d.set_output_pressure), 0, ONE_ATMOSPHERE * 50);
    if ("set_external_pressure" in d) this.externalPressureBound = clamp(n(d.set_external_pressure), 0, ONE_ATMOSPHERE * 50);
    this.addTimer(() => this.broadcastStatus(), 2);
    if (!("status" in d)) this.updateIcon();
  }
}
void DP_OUTPUT_MAX;
void initial;
void GasMixture;

registerType("/obj/machinery/atmospherics/components/binary/pump", GasPump);
registerType("/obj/machinery/atmospherics/components/binary/volume_pump", VolumePump);
registerType("/obj/machinery/atmospherics/components/binary/passive_gate", PassiveGate);
registerType("/obj/machinery/atmospherics/components/binary/valve", Valve);
registerType("/obj/machinery/atmospherics/components/binary/valve/digital", DigitalValve);
registerType("/obj/machinery/atmospherics/components/binary/dp_vent_pump", DualPortVent);
