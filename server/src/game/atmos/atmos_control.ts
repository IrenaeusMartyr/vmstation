// Atmospherics monitoring, ported from game/machinery/computer/atmos_control.dm: gas sensors in the tanks and
// loops broadcast their readings on the atmos storage frequency; the monitoring consoles collect them, and the
// tank control consoles also switch the tank's input injector and output vent by radio and track their status.
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { SSair, returnAir } from "./air";
import { GASES, ONE_ATMOSPHERE } from "./gas";
import { VentPump, OutletInjector } from "./unary_devices";
import { openUI, type UIHost } from "../ui";
import { SSradio, Signal, RadioFrequency, FREQ_ATMOS_STORAGE, RADIO_ATMOSIA } from "../radio_frequency";
import { MAX_TRANSFER_RATE } from "./atmosmachinery";
import { log, LogCategory } from "../../log";
import { prompts } from "../input";

/** /obj/machinery/air_sensor: reports pressure, temperature and gas percentages every air tick */
export class AirSensor extends Machinery {
  override type = "/obj/machinery/air_sensor";
  on = true;
  idTag = "";
  frequency = FREQ_ATMOS_STORAGE;
  radioConnection: RadioFrequency | null = null;
  override initialize() {
    super.initialize();
    SSair.atmosMachinery.add(this);
    this.setFrequency(this.frequency);
  }
  override destroy() {
    SSair.atmosMachinery.delete(this);
    SSradio.removeObject(this, this.frequency);
    super.destroy();
  }
  override updateIconState() {
    this.iconState = `gsensor${this.on ? 1 : 0}`;
  }
  processAtmos() {
    if (!this.on) return undefined;
    const T = this.getTurf();
    if (!T) return undefined;
    const sample = returnAir(T);
    const gases: Record<string, number> = {};
    const total = sample.totalMoles();
    if (total) for (const id in sample.gases) gases[GASES[id]?.name ?? id] = (sample.gases[id] / total) * 100;
    this.radioConnection?.postSignal(this, new Signal({ sigtype: "status", id_tag: this.idTag, timestamp: world.time, pressure: sample.pressure(), temperature: sample.temperature, gases }), RADIO_ATMOSIA);
    return undefined;
  }
  setFrequency(newFrequency: number) {
    SSradio.removeObject(this, this.frequency);
    this.frequency = newFrequency;
    this.radioConnection = SSradio.addObject(this, this.frequency, RADIO_ATMOSIA);
  }
}

const DEFAULT_SENSORS: Record<string, string> = {
  n2_sensor: "Nitrogen Tank",
  o2_sensor: "Oxygen Tank",
  co2_sensor: "Carbon Dioxide Tank",
  tox_sensor: "Plasma Tank",
  n2o_sensor: "Nitrous Oxide Tank",
  air_sensor: "Mixed Air Tank",
  mix_sensor: "Mix Tank",
  distro_meter: "Distribution Loop",
  atmos_waste_meter: "Atmos Waste Loop",
  incinerator_sensor: "Incinerator Chamber",
  toxinslab_sensor: "Toxins Mixing Chamber",
};

/** /obj/machinery/computer/atmos_control: shows the sensors it hears */
export class AtmosControl extends Computer implements UIHost {
  override type = "/obj/machinery/computer/atmos_control";
  frequency = FREQ_ATMOS_STORAGE;
  sensors: Record<string, string> = {};
  sensorInformation = new Map<string, Record<string, unknown>>();
  radioConnection: RadioFrequency | null = null;
  uiKind = "atmoscontrol";
  uiSize: [number, number] = [400, 925];
  override initialize() {
    super.initialize();
    if (!this.sensors || !Object.keys(this.sensors).length) this.sensors = { ...DEFAULT_SENSORS };
    this.setFrequency(this.frequency);
  }
  override destroy() {
    SSradio.removeObject(this, this.frequency);
    super.destroy();
  }
  setFrequency(newFrequency: number) {
    SSradio.removeObject(this, this.frequency);
    this.frequency = newFrequency;
    this.radioConnection = SSradio.addObject(this, this.frequency, RADIO_ATMOSIA);
  }
  receiveSignal(signal: Signal) {
    const idTag = signal.data.id_tag as string | undefined;
    if (!idTag || !(idTag in this.sensors)) return;
    this.sensorInformation.set(idTag, signal.data);
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }
  uiData(_user?: Mob): Record<string, unknown> {
    const sensors: unknown[] = [];
    for (const [idTag, longName] of Object.entries(this.sensors)) {
      const info = this.sensorInformation.get(idTag);
      if (!info) continue;
      const round = (v: unknown) => Math.round(Number(v) * 100) / 100;
      const gases: Record<string, number> = {};
      for (const [g, pct] of Object.entries((info.gases as Record<string, number>) ?? {})) gases[g] = round(pct);
      sensors.push({ tag: idTag, name: longName, info: { pressure: round(info.pressure), temperature: round(info.temperature), gases } });
    }
    return { tank: false, sensors };
  }
  uiAct(_user: Mob, _action: string, _params: Record<string, unknown>): boolean {
    return false;
  }
}

/** /obj/machinery/computer/atmos_control/tank: also runs one tank's input injector and output vent */
export class TankControl extends AtmosControl {
  override type = "/obj/machinery/computer/atmos_control/tank";
  inputTag = "";
  outputTag = "";
  inputInfo: Record<string, unknown> | null = null;
  outputInfo: Record<string, unknown> | null = null;
  override uiSize: [number, number] = [500, 305];
  override initialize() {
    super.initialize();
    if (this.type === "/obj/machinery/computer/atmos_control/tank") this.sensors = {};
  }
  override receiveSignal(signal: Signal) {
    const idTag = signal.data.tag;
    if (this.inputTag && this.inputTag === idTag) this.inputInfo = signal.data;
    else if (this.outputTag && this.outputTag === idTag) this.outputInfo = signal.data;
    else super.receiveSignal(signal);
  }
  /** reconnect(): pick up a tank's devices by the prefix of their tags */
  async reconnect(user: Mob) {
    const freq = SSradio.returnFrequency(this.frequency);
    const devices = [...(freq.devices.get("_default") ?? [])];
    const IO: string[] = [];
    for (const U of devices) {
      const tag = U instanceof VentPump ? U.idTag : U instanceof OutletInjector ? String(U.mapId ?? "") : null;
      if (tag === null) continue;
      const prefix = String(tag).split("_")[0];
      if (!IO.includes(prefix)) IO.push(prefix);
    }
    if (!IO.length) return void user.toChat("<span class='alert'>No machinery detected.</span>");
    const S = await prompts.choose(user, "Select the device set: ", IO);
    if (!S || this.destroyed) return;
    this.inputTag = `${S}_in`;
    this.outputTag = `${S}_out`;
    this.name = `${S.toUpperCase()} Supply Control`;
    this.sensors = {};
    for (const U of freq.devices.get(RADIO_ATMOSIA) ?? []) {
      if (U instanceof AirSensor && U.idTag.split("_")[0] === S) {
        this.sensors = { [`${S}_sensor`]: `${S} Tank` };
        break;
      }
    }
    for (const U of devices) if (U instanceof OutletInjector || U instanceof VentPump) U.broadcastStatus();
  }
  override uiData(user?: Mob) {
    const data = super.uiData(user);
    data.tank = true;
    data.input = { on: !!this.inputInfo?.power, rate: Number(this.inputInfo?.volume_rate ?? 0) };
    data.output = { on: !!this.outputInfo?.power, pressure: Number(this.outputInfo?.internal ?? 0) };
    return data;
  }
  override uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.radioConnection) return false;
    const data: Record<string, unknown> = { sigtype: "command", user };
    let changed = false;
    switch (action) {
      case "reconnect":
        void this.reconnect(user);
        return true;
      case "input":
        Object.assign(data, { tag: this.inputTag, power_toggle: true });
        changed = true;
        break;
      case "rate": {
        const target = Number(params.value);
        if (!Number.isFinite(target)) return false;
        Object.assign(data, { tag: this.inputTag, set_volume_rate: Math.max(0, Math.min(MAX_TRANSFER_RATE, target)) });
        changed = true;
        break;
      }
      case "output":
        Object.assign(data, { tag: this.outputTag, power_toggle: true });
        changed = true;
        break;
      case "pressure": {
        const target = Number(params.value);
        if (!Number.isFinite(target)) return false;
        Object.assign(data, { tag: this.outputTag, set_internal_pressure: Math.max(0, Math.min(50 * ONE_ATMOSPHERE, target)) });
        changed = true;
        break;
      }
    }
    this.radioConnection.postSignal(this, new Signal(data), RADIO_ATMOSIA);
    if (changed) log(LogCategory.Game, `${user.userkey} used ${this.name}: ${action}${params.value !== undefined ? ` ${params.value}` : ""}`);
    return changed;
  }
}

registerType("/obj/machinery/air_sensor", AirSensor);
registerType("/obj/machinery/computer/atmos_control", AtmosControl);
registerType("/obj/machinery/computer/atmos_control/tank", TankControl);
