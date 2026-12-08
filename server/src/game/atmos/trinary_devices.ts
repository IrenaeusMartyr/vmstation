// Trinary atmos devices, ported from modules/atmospherics/machinery/components/trinary_devices: the gas filter
// (node 1 in, node 2 the filtered gas, node 3 the rest) and the gas mixer (nodes 1 and 2 in, node 3 out).
// Flipped versions swap nodes 1 and 3.
import type { Overlay } from "@vmstation/shared";
import { CARDINALS } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { openUI } from "../ui";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { TrinaryComponent, getpipeimage, canUseTopicClose, MAX_OUTPUT_PRESSURE, MAX_TRANSFER_RATE } from "./atmosmachinery";
import { GasMixture, GASES, gasId, ONE_ATMOSPHERE, R_IDEAL_GAS_EQUATION } from "./gas";
import { SSradio, RadioFrequency, RADIO_ATMOSIA } from "../radio_frequency";
import { row, btn, page, numericParam, clamp } from "./atmos_ui";


/** The caps both devices draw on each connected side, coloured to the pipe they connect to */
function capOverlays(D: TrinaryComponent): Overlay[] {
  const out: Overlay[] = [];
  for (const direction of CARDINALS) {
    if (!(direction & D.initializeDirections)) continue;
    const node = D.findConnecting(direction);
    out.push(getpipeimage(D.icon, "cap", direction, node?.pipeColor ?? null, D.pipingLayer));
  }
  return out;
}

abstract class TrinaryDevice extends TrinaryComponent {
  override canUnwrench = 1;
  override density = false;
  uiKind = "tgui_page";
  uiSize: [number, number] = [370, 165];
  override ctrlClick(user: Mob) {
    if (canUseTopicClose(user, this)) {
      this.on = !this.on;
      this.updateIcon();
    }
    return false;
  }
  override buildOverlays() {
    return [...super.buildOverlays(), ...capOverlays(this)];
  }
  override powerChange() {
    const old = this.stat;
    super.powerChange();
    if (this.stat !== old) this.updateIcon();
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
  abstract uiData(user: Mob): unknown;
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
  abstract deviceAct(user: Mob, action: string, params: Record<string, unknown>): boolean;
}

/** trinary/filter: one gas out to the side, everything else straight through */
export class GasFilter extends TrinaryDevice {
  override type = "/obj/machinery/atmospherics/components/trinary/filter";
  transferRate = MAX_TRANSFER_RATE;
  /** A gas id ("n2"); mappers may give either the id or the /datum/gas path */
  filterType: string | null = null;
  frequency = 0;
  radioConnection: RadioFrequency | null = null;
  override constructionType: string | null = "/obj/item/pipe/trinary/flippable";
  override pipeState = "filter";
  override uiSize: [number, number] = [475, 195];
  override altClick(user: Mob) {
    if (canUseTopicClose(user, this)) {
      this.transferRate = MAX_TRANSFER_RATE;
      this.updateIcon();
    }
    return false;
  }
  setFrequency(newFrequency: number) {
    SSradio.removeObject(this, this.frequency);
    this.frequency = newFrequency;
    if (this.frequency) this.radioConnection = SSradio.addObject(this, this.frequency, RADIO_ATMOSIA);
  }
  override destroy() {
    SSradio.removeObject(this, this.frequency);
    super.destroy();
  }
  override updateIconNopipes() {
    const onState = this.on && this.nodes[0] && this.nodes[1] && this.nodes[2] && this.isOperational();
    this.iconState = `filter_${onState ? "on" : "off"}${this.flipped ? "_f" : ""}`;
  }
  override processAtmos() {
    if (!this.on || !(this.nodes[0] && this.nodes[1] && this.nodes[2]) || !this.isOperational()) return undefined;
    const air1 = this.airs[0];
    if (!air1 || air1.temperature <= 0) return undefined;
    const air2 = this.airs[1]!;
    const air3 = this.airs[2]!;
    if (air3.pressure() >= MAX_OUTPUT_PRESSURE) return undefined;
    const transferRatio = this.transferRate / air1.volume;
    if (transferRatio <= 0) return undefined;
    const removed = air1.removeRatio(transferRatio);
    const filterType = this.filterType ? gasId(this.filterType) : null;
    if (filterType && removed.gases[filterType]) {
      const filteredOut = new GasMixture();
      filteredOut.temperature = removed.temperature;
      filteredOut.gases[filterType] = removed.gases[filterType];
      removed.gases[filterType] = 0;
      removed.garbageCollect();
      // No room for the filtered gas: it stays in the input
      (air2.pressure() < MAX_OUTPUT_PRESSURE ? air2 : air1).merge(filteredOut);
    }
    air3.merge(removed);
    this.updateParents();
    return undefined;
  }
  override atmosinit(nodeConnects?: number[]) {
    this.setFrequency(this.frequency);
    super.atmosinit(nodeConnects);
  }
  uiData() {
    const current = this.filterType ? gasId(this.filterType) : null;
    const types = [btn("filter", "Nothing", { mode: "" }, !current), ...Object.values(GASES).map((g) => btn("filter", e(g.name), { mode: g.id }, current === g.id))];
    return page([
      row("Power", btn("power", this.on ? "On" : "Off", {}, !!this.on)),
      row("Transfer Rate", `${btn("rate", `${Math.round(this.transferRate)} L/s`, { rate: "input" }, false, `New transfer rate (0-${MAX_TRANSFER_RATE} L/s):`)} ${btn("rate", "Max", { rate: "max" }, this.transferRate >= MAX_TRANSFER_RATE)}`),
      row("Filter", types.join(" ")),
    ]);
  }
  deviceAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "rate") {
      const v = numericParam(params, "rate", MAX_TRANSFER_RATE);
      if (v === null) return false;
      this.transferRate = clamp(v, 0, MAX_TRANSFER_RATE);
      investigateLog(this, `was set to ${this.transferRate} L/s by ${keyName(user)}`, InvestigateSubject.Atmos);
      return true;
    }
    if (action === "filter") {
      this.filterType = null;
      let filterName = "nothing";
      const gas = gasId(String(params.mode ?? ""));
      if (GASES[gas]) {
        this.filterType = gas;
        filterName = GASES[gas].name;
      }
      investigateLog(this, `was set to filter ${filterName} by ${keyName(user)}`, InvestigateSubject.Atmos);
      return true;
    }
    return false;
  }
}

/** trinary/mixer: mixes the two inputs at set percentages into the output, up to a target pressure */
export class GasMixer extends TrinaryDevice {
  override type = "/obj/machinery/atmospherics/components/trinary/mixer";
  targetPressure = ONE_ATMOSPHERE;
  node1Concentration = 0.5;
  node2Concentration = 0.5;
  override constructionType: string | null = "/obj/item/pipe/trinary/flippable";
  override pipeState = "mixer";
  override initialize() {
    super.initialize();
    if (this.airs[2]) this.airs[2].volume = 300;
  }
  override altClick(user: Mob) {
    if (canUseTopicClose(user, this)) {
      this.targetPressure = MAX_OUTPUT_PRESSURE;
      this.updateIcon();
    }
    return false;
  }
  override updateIconNopipes() {
    const onState = this.on && this.nodes[0] && this.nodes[1] && this.nodes[2] && this.isOperational();
    this.iconState = `mixer_${onState ? "on" : "off"}${this.flipped ? "_f" : ""}`;
  }
  override processAtmos() {
    // The original's precedence: a mixer missing a node still mixes while it has power
    if (!this.on || (!(this.nodes[0] && this.nodes[1] && this.nodes[2]) && !this.isOperational())) return undefined;
    const air1 = this.airs[0];
    const air2 = this.airs[1];
    const air3 = this.airs[2];
    if (!air1 || !air2 || !air3) return undefined;
    const outputStartingPressure = air3.pressure();
    if (outputStartingPressure >= this.targetPressure) return undefined;
    const generalTransfer = ((this.targetPressure - outputStartingPressure) * air3.volume) / R_IDEAL_GAS_EQUATION;
    let transferMoles1 = air1.temperature ? (this.node1Concentration * generalTransfer) / air1.temperature : 0;
    let transferMoles2 = air2.temperature ? (this.node2Concentration * generalTransfer) / air2.temperature : 0;
    const air1Moles = air1.totalMoles();
    const air2Moles = air2.totalMoles();
    if (!this.node2Concentration) {
      if (air1.temperature <= 0) return undefined;
      transferMoles1 = Math.min(transferMoles1, air1Moles);
      transferMoles2 = 0;
    } else if (!this.node1Concentration) {
      if (air2.temperature <= 0) return undefined;
      transferMoles2 = Math.min(transferMoles2, air2Moles);
      transferMoles1 = 0;
    } else {
      if (air1.temperature <= 0 || air2.temperature <= 0) return undefined;
      if (transferMoles2 <= 0 || transferMoles1 <= 0) return undefined;
      if (air1Moles < transferMoles1 || air2Moles < transferMoles2) {
        const ratio = Math.min(air1Moles / transferMoles1, air2Moles / transferMoles2);
        transferMoles1 *= ratio;
        transferMoles2 *= ratio;
      }
    }
    if (transferMoles1) {
      air3.merge(air1.remove(transferMoles1));
      if (this.parents[0]) this.parents[0].update = true;
    }
    if (transferMoles2) {
      air3.merge(air2.remove(transferMoles2));
      if (this.parents[1]) this.parents[1].update = true;
    }
    if (this.parents[2]) this.parents[2].update = true;
    return undefined;
  }
  uiData() {
    return page([
      row("Power", btn("power", this.on ? "On" : "Off", {}, !!this.on)),
      row("Output Pressure", `${btn("pressure", `${Math.round(this.targetPressure)} kPa`, { pressure: "input" }, false, `New output pressure (0-${MAX_OUTPUT_PRESSURE} kPa):`)} ${btn("pressure", "Max", { pressure: "max" }, this.targetPressure >= MAX_OUTPUT_PRESSURE)}`),
      row("Node 1", `${btn("node1", "-", { concentration: -0.1 })} ${btn("node1", "-", { concentration: -0.01 })} ${Math.round(this.node1Concentration * 100)}% ${btn("node1", "+", { concentration: 0.01 })} ${btn("node1", "+", { concentration: 0.1 })}`),
      row("Node 2", `${btn("node2", "-", { concentration: -0.1 })} ${btn("node2", "-", { concentration: -0.01 })} ${Math.round(this.node2Concentration * 100)}% ${btn("node2", "+", { concentration: 0.01 })} ${btn("node2", "+", { concentration: 0.1 })}`),
    ]);
  }
  deviceAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "pressure") {
      const v = numericParam(params, "pressure", MAX_OUTPUT_PRESSURE);
      if (v === null) return false;
      this.targetPressure = clamp(v, 0, MAX_OUTPUT_PRESSURE);
      investigateLog(this, `was set to ${this.targetPressure} kPa by ${keyName(user)}`, InvestigateSubject.Atmos);
      return true;
    }
    if (action === "node1" || action === "node2") {
      const value = Number(params.concentration) || 0;
      this.adjustNode1Value(action === "node1" ? value : -value);
      investigateLog(this, `was set to ${action === "node1" ? this.node1Concentration : this.node2Concentration} % on ${action === "node1" ? "node 1" : "node 2"} by ${keyName(user)}`, InvestigateSubject.Atmos);
      return true;
    }
    return false;
  }
  adjustNode1Value(delta: number) {
    this.node1Concentration = Math.round(Math.max(0, Math.min(1, this.node1Concentration + delta)) * 100) / 100;
    this.node2Concentration = 1 - this.node1Concentration;
  }
}

registerType("/obj/machinery/atmospherics/components/trinary/filter", GasFilter);
registerType("/obj/machinery/atmospherics/components/trinary/mixer", GasMixer);
