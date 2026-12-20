// The engineering consoles. Ported from game/machinery/computer/station_alert.dm, atmos_alert.dm and
// modules/power/monitor.dm.
//
// The station alert console keeps the Fire, Atmosphere and Power alarms raised on its z-level until their sources
// clear them. The atmospheric alert console listens to the air alarms on the atmos alarm frequency. The power
// monitor reads the powernet of the cable under it (or of its area's APC) and lists every APC on that network.
import type { Mob } from "../../engine/mob";
import type { Area } from "../../engine/area";
import type { Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Computer } from "./computer";
import { BROKEN, NOPOWER, IDLE_POWER_USE, ACTIVE_POWER_USE } from "./machinery";
import { openUI, updateUIs, type UIHost } from "../ui";
import { Cable, Terminal, displayPower, getApc, type Powernet } from "../power/power";
import type { Apc } from "../power/apc";
import { SSradio, FREQ_ATMOS_ALARMS, RADIO_ATMOSIA, type RadioFrequency, type Signal } from "../radio_frequency";

/** One raised alarm: the area, its cameras and every source still reporting it */
export interface AlarmEntry {
  area: Area;
  cameras: unknown;
  sources: Set<unknown>;
}
export type AlarmClass = "Fire" | "Atmosphere" | "Power" | "Burglar" | "Motion" | "Camera";

/** GLOB.alert_consoles */
export const alertConsoles = new Set<StationAlertConsole>();

/** /obj/machinery/computer/station_alert */
export class StationAlertConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/station_alert";
  /** alarms: class -> area name -> entry (named apart from the typetree's alarms list, which would overwrite it) */
  alarmLists: Record<string, Map<string, AlarmEntry>> = { Fire: new Map(), Atmosphere: new Map(), Power: new Map() };
  uiKind = "alerts";
  uiSize: [number, number] = [300, 500];

  override initialize() {
    super.initialize();
    alertConsoles.add(this);
  }
  override destroy() {
    alertConsoles.delete(this);
    super.destroy();
  }

  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }

  uiData() {
    const alarms: Record<string, string[]> = {};
    for (const [cls, L] of Object.entries(this.alarmLists)) alarms[cls] = [...L.keys()];
    return { alarms, groups: Object.entries(alarms).map(([name, areas]) => ({ name, areas })) };
  }
  uiAct() {
    return false;
  }

  /** triggerAlarm(): a source on our z-level raised an alarm in an area */
  triggerAlarm(cls: string, A: Area, O: unknown, source: Atom) {
    if (source.z !== this.z) return false;
    if (this.stat & BROKEN) return false;
    const L = this.alarmLists[cls];
    if (!L) return false;
    const existing = L.get(A.name);
    if (existing) {
      existing.sources.add(source);
      return true;
    }
    L.set(A.name, { area: A, cameras: O, sources: new Set([source]) });
    this.updateIcon();
    updateUIs(this);
    return true;
  }

  /** cancelAlarm(): the alarm clears once its last source does */
  cancelAlarm(cls: string, A: Area, origin: unknown) {
    if (this.stat & BROKEN) return false;
    const L = this.alarmLists[cls];
    if (!L) return false;
    let cleared = false;
    const alarm = L.get(A.name);
    if (alarm) {
      alarm.sources.delete(origin);
      if (!alarm.sources.size) {
        cleared = true;
        L.delete(A.name);
      }
    }
    this.updateIcon();
    updateUIs(this);
    return !cleared;
  }

  override updateIcon() {
    let active = false;
    for (const L of Object.values(this.alarmLists)) if (L.size) active = true;
    this.iconScreen = active ? "alert:2" : "alert:0";
    super.updateIcon();
  }
}

// Alarms raised and cleared anywhere reach every alert console
world.events.on("alarmTriggered", (cls: string, A: Area, source: Atom, cameras?: unknown) => {
  for (const a of alertConsoles) a.triggerAlarm(cls, A, cameras ?? null, source);
});
world.events.on("alarmCancelled", (cls: string, A: Area, source: Atom) => {
  for (const a of alertConsoles) a.cancelAlarm(cls, A, source);
});

/** /obj/machinery/computer/atmos_alert: listens to the air alarms */
export class AtmosAlertConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/atmos_alert";
  priorityAlarms: string[] = [];
  minorAlarms: string[] = [];
  receiveFrequency = FREQ_ATMOS_ALARMS;
  radioConnection: RadioFrequency | null = null;
  uiKind = "alerts";
  uiSize: [number, number] = [350, 300];

  override initialize() {
    super.initialize();
    this.setFrequency(this.receiveFrequency);
  }
  override destroy() {
    SSradio.removeObject(this, this.receiveFrequency);
    super.destroy();
  }

  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }

  uiData() {
    return {
      priority: [...this.priorityAlarms],
      minor: [...this.minorAlarms],
      groups: [
        { name: "Priority Alerts", areas: [...this.priorityAlarms], clearable: true },
        { name: "Minor Alerts", areas: [...this.minorAlarms], clearable: true },
      ],
    };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "clear") return false;
    const zone = String(params.zone ?? "");
    let done = false;
    if (this.priorityAlarms.includes(zone)) {
      user.toChat(`Priority alarm for ${zone} cleared.`);
      this.priorityAlarms = this.priorityAlarms.filter((z) => z !== zone);
      done = true;
    }
    if (this.minorAlarms.includes(zone)) {
      user.toChat(`Minor alarm for ${zone} cleared.`);
      this.minorAlarms = this.minorAlarms.filter((z) => z !== zone);
      done = true;
    }
    this.updateIcon();
    return done;
  }

  /** set_frequency() */
  setFrequency(newFrequency: number) {
    SSradio.removeObject(this, this.receiveFrequency);
    this.receiveFrequency = newFrequency;
    this.radioConnection = SSradio.addObject(this, this.receiveFrequency, RADIO_ATMOSIA);
  }

  /** receive_signal() */
  receiveSignal(signal: Signal) {
    if (!signal) return;
    const zone = signal.data.zone as string | undefined;
    const severity = signal.data.alert as string | undefined;
    if (!zone || !severity) return;
    this.minorAlarms = this.minorAlarms.filter((z) => z !== zone);
    this.priorityAlarms = this.priorityAlarms.filter((z) => z !== zone);
    if (severity === "severe") this.priorityAlarms.push(zone);
    else if (severity === "minor") this.minorAlarms.push(zone);
    this.updateIcon();
    updateUIs(this);
  }

  override updateIcon() {
    this.iconScreen = this.priorityAlarms.length ? "alert:2" : this.minorAlarms.length ? "alert:1" : "alert:0";
    super.updateIcon();
  }
}

/** /obj/machinery/computer/monitor */
export class PowerMonitor extends Computer implements UIHost {
  override type = "/obj/machinery/computer/monitor";
  override usePower = ACTIVE_POWER_USE;
  override idlePowerUsage = 20;
  override activePowerUsage = 100;
  attachedWire: Cable | null = null;
  localApc: Apc | null = null;
  history: { supply: number[]; demand: number[] } = { supply: [], demand: [] };
  recordSize = 60;
  recordInterval = 5000;
  nextRecord = 0;
  /** Hides the monitor (on ruins and CentCom) from PDAs */
  isSecretMonitor = false;
  uiKind = "powermonitor";
  uiSize: [number, number] = [1200, 1000];

  override initialize() {
    super.initialize();
    this.search();
    this.history = { supply: [], demand: [] };
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.isSecretMonitor) l.push("<span class='notice'>It's operating system seems quite outdated... It doesn't seem like it'd be compatible with the latest remote NTOS monitoring systems.</span>");
    return l;
  }

  override process() {
    if (!this.getPowernet()) {
      this.usePower = IDLE_POWER_USE;
      this.search();
    } else {
      this.usePower = ACTIVE_POWER_USE;
      this.record();
    }
    updateUIs(this);
    return undefined;
  }

  /** search(): the cable under the console, or else the APC powering its area */
  search() {
    const T = this.getTurf();
    this.attachedWire = (T?.contents.find((c) => c instanceof Cable) as Cable | undefined) ?? null;
    if (this.attachedWire) return;
    const A = T?.area;
    if (!A) return;
    this.localApc = getApc(A) as unknown as Apc | null;
    if (!this.localApc) return;
    if (!this.localApc.terminal) this.localApc = null;
  }

  /** get_powernet() */
  getPowernet(): Powernet | null {
    if (this.attachedWire || this.localApc?.terminal) return this.attachedWire ? this.attachedWire.powernet : this.localApc!.terminal!.powernet;
    return null;
  }

  /** record(): keep a minute of supply and demand */
  record() {
    if (world.time < this.nextRecord) return;
    this.nextRecord = world.time + this.recordInterval;
    const net = this.getPowernet();
    const { supply, demand } = this.history;
    if (net) supply.push(net.viewavail);
    if (supply.length > this.recordSize) supply.splice(0, 1);
    if (net) demand.push(net.viewload);
    if (demand.length > this.recordSize) demand.splice(0, 1);
  }

  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }

  uiData() {
    return powerMonitorData(this.getPowernet(), this.history, this.recordSize, this.recordInterval);
  }
  uiAct() {
    return false;
  }
}

/** The power_monitor interface's data, shared with the NTOS power monitor program */
export function powerMonitorData(net: Powernet | null, history: { supply: number[]; demand: number[] }, recordSize: number, recordInterval: number) {
  const data: Record<string, unknown> = {
    stored: recordSize,
    interval: recordInterval / 1000,
    attached: !!net,
    history: { supply: [...history.supply], demand: [...history.demand] },
    areas: [] as unknown[],
  };
  if (net) {
    data.supply = displayPower(net.viewavail);
    data.demand = displayPower(net.viewload);
    const areas = data.areas as unknown[];
    for (const term of net.nodes) {
      if (!(term instanceof Terminal)) continue;
      const A = term.master as Apc | null;
      if (!A?.isType("/obj/machinery/power/apc")) continue;
      areas.push({
        name: A.area?.name ?? "Unknown",
        charge: A.cell ? A.cell.percent() : 0,
        load: displayPower(A.lastusedTotal),
        charging: A.charging,
        eqp: A.equipment,
        lgt: A.lighting,
        env: A.environ,
      });
    }
  }
  return data;
}

registerType("/obj/machinery/computer/station_alert", StationAlertConsole);
registerType("/obj/machinery/computer/atmos_alert", AtmosAlertConsole);
registerType("/obj/machinery/computer/monitor", PowerMonitor);
