// atmospherics monitoring: gas sensors in the tanks and the consoles that read them. the tank consoles also
// switch the tank's input injector and output vent. ported from machinery/computer/atmos_control.dm.
// the original passed this all around on radio frequencies; we just look the machines up by tag
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { VentPump } from "./machines";
import { OutletInjector } from "./pipenet";
import { airOf } from "./air";
import { openUI, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";

const ONE_ATMOSPHERE = 101.325;
const MAX_TRANSFER_RATE = 200;

export class AirSensor extends Machinery {
  override type = "/obj/machinery/air_sensor";
  on = true;
  idTag = "";
  override updateIconState() {
    this.iconState = `gsensor${this.on ? 1 : 0}`;
  }
  reading() {
    const air = airOf(this.getTurf());
    if (!this.on || !air) return null;
    const total = air.totalMoles();
    const gases: Record<string, number> = {};
    if (total) for (const [id, moles] of Object.entries(air.gases)) if (moles > 0) gases[id] = Math.round((moles / total) * 1000) / 10;
    return { pressure: Math.round(air.pressure() * 10) / 10, temperature: Math.round(air.temperature * 10) / 10, gases };
  }
}
const sensorsByTag = () => {
  const m = new Map<string, AirSensor>();
  for (const a of world.atoms.values()) if (a instanceof AirSensor && a.idTag) m.set(a.idTag, a);
  return m;
};

export class AtmosControl extends Computer implements UIHost {
  override type = "/obj/machinery/computer/atmos_control";
  sensors: Record<string, string> = {};
  inputTag = "";
  outputTag = "";
  uiKind = "atmoscontrol";
  uiSize: [number, number] = [440, 560];
  get isTank() {
    return this.isType("/obj/machinery/computer/atmos_control/tank");
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }
  input(): OutletInjector | null {
    if (!this.inputTag) return null;
    for (const a of world.atoms.values()) if (a instanceof OutletInjector && String(a.mapId) === this.inputTag) return a;
    return null;
  }
  output(): VentPump | null {
    if (!this.outputTag) return null;
    for (const a of world.atoms.values()) if (a instanceof VentPump && a.idTag === this.outputTag) return a;
    return null;
  }
  uiData() {
    const all = sensorsByTag();
    const sensors = Object.entries(this.sensors).map(([tag, name]) => ({ tag, name, info: all.get(tag)?.reading() ?? null })).filter((s) => s.info);
    if (!this.isTank) return { tank: false, sensors };
    const i = this.input(), o = this.output();
    return { tank: true, sensors, input: i ? { on: i.on, rate: i.volumeRate } : null, output: o ? { on: o.on, pressure: o.internalPressureBound } : null };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.isTank) return false;
    const i = this.input(), o = this.output();
    switch (action) {
      case "input":
        if (!i) return false;
        i.on = !i.on;
        i.updateIcon();
        break;
      case "rate":
        if (!i) return false;
        i.volumeRate = Math.max(0, Math.min(MAX_TRANSFER_RATE, Number(params.value) || 0));
        break;
      case "output":
        if (!o) return false;
        o.on = !o.on;
        o.updateIcon();
        break;
      case "pressure":
        if (!o) return false;
        o.internalPressureBound = Math.max(0, Math.min(50 * ONE_ATMOSPHERE, Number(params.value) || 0));
        break;
      default:
        return false;
    }
    log(LogCategory.Game, `${user.ckey} used ${this.name}: ${action}${params.value !== undefined ? ` ${params.value}` : ""}`);
    return true;
  }
}

registerType("/obj/machinery/air_sensor", AirSensor);
registerType("/obj/machinery/computer/atmos_control", AtmosControl);
