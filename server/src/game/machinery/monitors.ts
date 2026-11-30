// The engineering consoles: station alert (fire/atmos/power alarms everywhere), atmos alert (air alarms), and
// the power monitor (every apc on the grid). Ported from machinery/computer/station_alert.dm, atmos_alert.dm
// and power/monitor.dm
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import type { Area } from "../../engine/area";
import { registerType } from "../../engine/registry";
import { Computer } from "./computer";
import { openUI, type UIHost } from "../ui";
import { Apc, Cable, type Powernet } from "../power/power";
import { AirAlarm } from "../atmos/machines";

/** areas on our z with an apc that's dead or nearly flat: the original "Power" alarm */
export function powerAlarms(z: number): Area[] {
  const out = new Set<Area>();
  for (const a of world.atoms.values()) {
    if (!(a instanceof Apc) || a.z !== z || !a.area) continue;
    const pct = a.hasCell ? (a.cellCharge / Math.max(1, a.cellMax)) * 100 : 0;
    if (!a.operating || pct < 10) out.add(a.area);
  }
  return [...out];
}
export const stationAreas = (z: number) => [...world.areas.values()].filter((a) => a.turfs.some((t) => t.z === z));

/** Every console asks every couple of seconds, so remember the answer for a bit instead of scanning the world each time */
const cache = new Map<string, { at: number; v: unknown }>();
function cached<T>(key: string, fn: () => T): T {
  const c = cache.get(key);
  if (c && Date.now() - c.at < 2000) return c.v as T;
  const v = fn();
  cache.set(key, { at: Date.now(), v });
  return v;
}

abstract class AlertConsole extends Computer implements UIHost {
  uiKind = "alerts";
  uiSize: [number, number] = [360, 420];
  override attackHand(user: Mob) {
    if (this.stat) return false;
    openUI(user, this);
    return true;
  }
  abstract groups(): { name: string; areas: string[] }[];
  override process(seconds: number) {
    super.process(seconds);
    const alerting = this.groups().some((g) => g.areas.length);
    const screen = alerting ? "alert:2" : "alert:0";
    if (this.iconScreen !== screen) {
      this.iconScreen = screen;
      this.updateIcon();
    }
    return undefined;
  }
  uiData() {
    return { groups: this.groups() };
  }
  uiAct(_u: Mob, _a: string, _p: Record<string, unknown>): boolean | void {
    return false;
  }
}

export class StationAlertConsole extends AlertConsole {
  override type = "/obj/machinery/computer/station_alert";
  groups() {
    return cached(`station${this.z}`, () => this.compute());
  }
  compute() {
    const areas = stationAreas(this.z);
    return [
      { name: "Fire", areas: areas.filter((a) => a.fireAlarm).map((a) => a.name) },
      { name: "Atmosphere", areas: areas.filter((a) => a.atmosAlarm).map((a) => a.name) },
      { name: "Power", areas: powerAlarms(this.z).map((a) => a.name) },
    ];
  }
}

export class AtmosAlertConsole extends AlertConsole {
  override type = "/obj/machinery/computer/atmos_alert";
  groups() {
    return cached(`atmos${this.z}`, () => this.compute());
  }
  compute() {
    const major = new Set<string>(), minor = new Set<string>();
    for (const a of world.atoms.values()) {
      if (!(a instanceof AirAlarm) || a.z !== this.z) continue;
      const name = a.getTurf()?.area?.name;
      if (!name) continue;
      if (a.dangerLevel >= 2) major.add(name);
      else if (a.dangerLevel === 1) minor.add(name);
    }
    return [
      { name: "Priority Alerts", areas: [...major] },
      { name: "Minor Alerts", areas: [...minor].filter((n) => !major.has(n)) },
    ];
  }
}

export class PowerMonitor extends Computer implements UIHost {
  override type = "/obj/machinery/computer/monitor";
  uiKind = "powermonitor";
  uiSize: [number, number] = [560, 520];
  /** Original search(): the cable under the console, or failing that the grid our own area's apc hangs off */
  net(): Powernet | null {
    const here = this.getTurf()?.contents.find((c): c is Cable => c instanceof Cable);
    if (here?.powernet) return here.powernet;
    const area = this.getTurf()?.area;
    const apc = [...world.atoms.values()].find((a): a is Apc => a instanceof Apc && a.area === area);
    return apc?.terminal?.powernet ?? null;
  }
  override attackHand(user: Mob) {
    if (this.stat) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    const net = this.net();
    if (!net) return { connected: false };
    const apcs = [...world.atoms.values()].filter((a): a is Apc => a instanceof Apc && a.terminal?.powernet === net);
    const chan = (v: number) => ["Off", "Off (Auto)", "On", "On (Auto)"][v] ?? "?";
    return {
      connected: true,
      supply: Math.round(net.viewavail),
      demand: Math.round(net.viewload),
      apcs: apcs.map((a) => ({
        name: a.area?.name ?? "Unknown",
        charge: a.hasCell ? Math.round((a.cellCharge / Math.max(1, a.cellMax)) * 100) : null,
        load: Math.round(a.lastused.total),
        equip: chan(a.equipment),
        light: chan(a.lighting),
        environ: chan(a.environ),
      })).sort((x, y) => x.name.localeCompare(y.name)),
    };
  }
  uiAct() {
    return false;
  }
}

registerType("/obj/machinery/computer/station_alert", StationAlertConsole);
registerType("/obj/machinery/computer/atmos_alert", AtmosAlertConsole);
registerType("/obj/machinery/computer/monitor", PowerMonitor);
