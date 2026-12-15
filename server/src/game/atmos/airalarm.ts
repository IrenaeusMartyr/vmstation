// The air alarm, ported from modules/atmospherics/machinery/airalarm.dm and datums/wires/airalarm.dm. It watches
// its tile's air against its thresholds (TLVs), raises the area's atmos alert and broadcasts it to the alert
// consoles, and commands every vent and scrubber that reports to the area, over the atmos control frequency,
// through its modes: filtering, contaminated, draught, refill, cycle, siphon, panic siphon, off, and flood when
// emagged. Swipe an ID (or alt-click) to unlock the controls; its wiring can short it out, cut the AI off, force a
// panic siphon or trip the alarm.
import type { Rcd } from "../items/rcd";
import { RCD_UPGRADE_SIMPLE_CIRCUITS, type RcdVals } from "../rcd_defines";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Area } from "../../engine/area";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import type { UIHost } from "../ui";
import { openUI } from "../ui";
import { returnAir } from "./air";
import { GASES, ONE_ATMOSPHERE, T0C, R_IDEAL_GAS_EQUATION } from "./gas";
import { SSradio, Signal, RadioFrequency, FREQ_ATMOS_CONTROL, FREQ_ATMOS_ALARMS, RADIO_TO_AIRALARM, RADIO_FROM_AIRALARM } from "../radio_frequency";
import { Wires, isWireTool, WIRE_POWER, WIRE_IDSCAN, WIRE_AI, WIRE_PANIC, WIRE_ALARM } from "../wires";
import { EMAGGED } from "../../engine/obj";
import { NODECONSTRUCT_1 } from "../machinery/construction";
import { doSparks } from "../effects/effects";
import { electrocuteMob } from "../power/power";
import { prob, own } from "../util";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";

const e = escapeHtml;

/** datum/tlv: min2 min1 max1 max2, -1 for "don't check" */
export class TLV {
  constructor(public min2 = -1, public min1 = -1, public max1 = -1, public max2 = -1) {}
  dangerLevel(v: number) {
    if (this.max2 !== -1 && v >= this.max2) return 2;
    if (this.min2 !== -1 && v <= this.min2) return 2;
    if (this.max1 !== -1 && v >= this.max1) return 1;
    if (this.min1 !== -1 && v <= this.min1) return 1;
    return 0;
  }
}
const noChecks = () => new TLV(-1, -1, -1, -1);
const dangerous = () => new TLV(-1, -1, 0.2, 0.5);

/** Breathable air */
function standardTLVs(): Record<string, TLV> {
  return {
    pressure: new TLV(ONE_ATMOSPHERE * 0.8, ONE_ATMOSPHERE * 0.9, ONE_ATMOSPHERE * 1.1, ONE_ATMOSPHERE * 1.2),
    temperature: new TLV(T0C, T0C + 10, T0C + 40, T0C + 66),
    o2: new TLV(16, 19, 135, 140),
    n2: new TLV(-1, -1, 1000, 1000),
    co2: new TLV(-1, -1, 5, 10),
    miasma: new TLV(-1, -1, 15, 30),
    plasma: dangerous(),
    n2o: dangerous(),
    bz: dangerous(),
    nob: new TLV(-1, -1, 1000, 1000),
    water_vapor: dangerous(),
    tritium: dangerous(),
    stim: new TLV(-1, -1, 1000, 1000),
    no2: dangerous(),
    pluox: new TLV(-1, -1, 1000, 1000),
  };
}
/** The server room: no checks at all */
function serverTLVs(): Record<string, TLV> {
  const t = standardTLVs();
  for (const k of Object.keys(t)) t[k] = noChecks();
  return t;
}
/** The kitchen cold room starts at -80C */
function coldRoomTLVs(): Record<string, TLV> {
  const t = standardTLVs();
  t.temperature = new TLV(T0C - 273.15, T0C - 100, T0C - 60, T0C);
  t.miasma = new TLV(-1, -1, 2, 5);
  return t;
}

export const AALARM_MODE_SCRUBBING = 1, AALARM_MODE_VENTING = 2, AALARM_MODE_PANIC = 3, AALARM_MODE_REPLACEMENT = 4, AALARM_MODE_OFF = 5, AALARM_MODE_FLOOD = 6, AALARM_MODE_SIPHON = 7, AALARM_MODE_CONTAMINATED = 8, AALARM_MODE_REFILL = 9;
const MODES: [number, string, number][] = [
  [AALARM_MODE_SCRUBBING, "Filtering - Scrubs out contaminants", 0],
  [AALARM_MODE_CONTAMINATED, "Contaminated - Scrubs out ALL contaminants quickly", 0],
  [AALARM_MODE_VENTING, "Draught - Siphons out air while replacing", 0],
  [AALARM_MODE_REFILL, "Refill - Triple vent output", 1],
  [AALARM_MODE_REPLACEMENT, "Cycle - Siphons air before replacing", 1],
  [AALARM_MODE_SIPHON, "Siphon - Siphons air out of the room", 1],
  [AALARM_MODE_PANIC, "Panic Siphon - Siphons air out of the room quickly", 1],
  [AALARM_MODE_OFF, "Off - Shuts off vents and scrubbers", 0],
];
const MODE_NAMES: Record<number, string> = { 1: "Filtering", 8: "Contaminated", 2: "Draught", 9: "Refill", 3: "Panic Siphon", 4: "Cycle", 7: "Siphon", 5: "Off", 6: "Flood" };
const CONTAMINANTS = ["co2", "miasma", "plasma", "water_vapor", "nob", "n2o", "no2", "tritium", "bz", "stim", "pluox"];

type AlarmArea = Area & { atmosalert(level: number, source: unknown): boolean };

/** /datum/wires/airalarm */
class AirAlarmWires extends Wires {
  override holderType = "/obj/machinery/airalarm";
  override properName = "Air Alarm";
  constructor(public A: AirAlarm) {
    super(A, [WIRE_POWER, WIRE_IDSCAN, WIRE_AI, WIRE_PANIC, WIRE_ALARM]);
    this.addDuds(3);
    this.setup();
  }
  override interactable() {
    return this.A.panelOpen && this.A.buildstage === 2;
  }
  override getStatus() {
    return [`The interface light is ${this.A.locked ? "red" : "green"}.`, `The short indicator is ${this.A.shorted ? "lit" : "off"}.`, `The AI connection light is ${!this.A.aidisabled ? "on" : "off"}.`];
  }
  override onPulse(wire: string, user: Mob | null) {
    const A = this.A;
    switch (wire) {
      case WIRE_POWER:
        if (!A.shorted) {
          A.shorted = true;
          A.updateIcon();
        }
        A.addTimer(() => A.reset(wire), 1200);
        break;
      case WIRE_IDSCAN:
        A.locked = !A.locked;
        break;
      case WIRE_AI:
        A.aidisabled = true;
        A.addTimer(() => A.reset(wire), 100);
        break;
      case WIRE_PANIC:
        if (!A.shorted) {
          A.mode = A.mode === AALARM_MODE_SCRUBBING ? AALARM_MODE_PANIC : AALARM_MODE_SCRUBBING;
          A.applyMode(user);
        }
        break;
      case WIRE_ALARM: {
        const AA = A.getTurf()?.area as AlarmArea | undefined;
        if (AA?.atmosalert(0, A)) A.postAlert(0);
        A.updateIcon();
        break;
      }
    }
  }
  override onCut(wire: string, mend: boolean, user: Mob | null) {
    const A = this.A;
    switch (wire) {
      case WIRE_POWER:
        if (user) A.shock(user, 50);
        A.shorted = !mend;
        A.updateIcon();
        break;
      case WIRE_IDSCAN:
        if (!mend) A.locked = true;
        break;
      case WIRE_AI:
        A.aidisabled = mend;
        break;
      case WIRE_PANIC:
        if (!mend && !A.shorted) {
          A.mode = AALARM_MODE_PANIC;
          A.applyMode(user);
        }
        break;
      case WIRE_ALARM: {
        const AA = A.getTurf()?.area as AlarmArea | undefined;
        if (AA?.atmosalert(2, A)) A.postAlert(2);
        A.updateIcon();
        break;
      }
    }
  }
}

export class AirAlarm extends Machinery implements UIHost {
  override type = "/obj/machinery/airalarm";
  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    if (this.buildstage === 0 && rcd.upgrade & RCD_UPGRADE_SIMPLE_CIRCUITS) return { mode: RCD_UPGRADE_SIMPLE_CIRCUITS, delay: 20, cost: 1 };
    return false;
  }
  override rcdAct(user: Mob, _rcd: Rcd, passedMode: number) {
    if (passedMode !== RCD_UPGRADE_SIMPLE_CIRCUITS) return false;
    user.visibleMessage(`<span class='notice'>${e(user.name)} fabricates a circuit and places it into ${e(this.name)}.</span>`, "<span class='notice'>You adapt an air alarm circuit and slot it into the assembly.</span>");
    this.buildstage = 1;
    this.updateIcon();
    return true;
  }
  dangerLevel = 0;
  mode = AALARM_MODE_SCRUBBING;
  locked = true;
  aidisabled = false;
  shorted = false;
  /** 2 complete, 1 no wires, 0 no circuit */
  buildstage = 2;
  frequency = FREQ_ATMOS_CONTROL;
  alarmFrequency = FREQ_ATMOS_ALARMS;
  radioConnection: RadioFrequency | null = null;
  wires: AirAlarmWires | null = null;
  /** New(loc, ndir, nbuild): built from a wall frame */
  building = false;
  tlv: Record<string, TLV> = standardTLVs();
  uiKind = "tgui_page";
  uiSize: [number, number] = [440, 650];
  /** Which page each user is looking at */
  private screens = new WeakMap<Mob, string>();

  override initialize() {
    super.initialize();
    if (this.isType("/obj/machinery/airalarm/server")) this.tlv = serverTLVs();
    else if (this.isType("/obj/machinery/airalarm/kitchen_cold_room")) this.tlv = coldRoomTLVs();
    if (this.isType("/obj/machinery/airalarm/unlocked") || this.isType("/obj/machinery/airalarm/engine") || this.isType("/obj/machinery/airalarm/mixingchamber") || this.isType("/obj/machinery/airalarm/all_access")) this.locked = false;
    this.wires = new AirAlarmWires(this);
    // Built from a frame: an empty casing with its panel open, set into the wall
    if (this.building) {
      this.buildstage = 0;
      this.panelOpen = true;
      this.pixelX = this.dir & 3 ? 0 : this.dir === 4 ? -24 : 24;
      this.pixelY = this.dir & 3 ? (this.dir === 1 ? -24 : 24) : 0;
    }
    const area = this.getTurf()?.area;
    if (area && this.name === "air alarm") this.name = `${area.name} Air Alarm`;
    this.updateIcon();
    this.setFrequency(this.frequency);
  }
  override destroy() {
    SSradio.removeObject(this, this.frequency);
    this.wires?.destroy();
    this.wires = null;
    super.destroy();
  }
  get safetiesOff() {
    return !!(this.objFlags & EMAGGED);
  }
  setFrequency(newFrequency: number) {
    SSradio.removeObject(this, this.frequency);
    this.frequency = newFrequency;
    this.radioConnection = SSradio.addObject(this, this.frequency, RADIO_TO_AIRALARM);
  }
  /** send_signal(): a command to one vent or scrubber by id tag */
  sendSignal(target: string, command: Record<string, unknown>, user: unknown) {
    if (!this.radioConnection) return false;
    const signal = new Signal({ ...command, tag: target, sigtype: "command", user });
    this.radioConnection.postSignal(this, signal, RADIO_FROM_AIRALARM);
    return true;
  }
  /** post_alert(): tell the alert consoles on the z-level */
  postAlert(alertLevel: number) {
    const frequency = SSradio.returnFrequency(this.alarmFrequency);
    const data: Record<string, unknown> = { zone: this.getTurf()?.area.name ?? "", type: "Atmospheric" };
    if (alertLevel === 2) data.alert = "severe";
    else if (alertLevel === 1) data.alert = "minor";
    else if (alertLevel === 0) data.alert = "clear";
    frequency.postSignal(this, new Signal(data), null, -1);
  }
  /** reset(): a pulsed wire's effect wears off */
  reset(wire: string) {
    if (wire === WIRE_POWER && !this.wires?.isCut(WIRE_POWER)) {
      this.shorted = false;
      this.updateIcon();
    } else if (wire === WIRE_AI && !this.wires?.isCut(WIRE_AI)) this.aidisabled = false;
  }
  /** shock(): touching the live wiring */
  shock(user: Mob, prb: number) {
    if (this.stat & NOPOWER) return false;
    if (!prob(prb)) return false;
    // Sparks always
    doSparks(5, true, this);
    return !!electrocuteMob(user, this.getTurf()?.area ?? null, this, 1, true);
  }

  override updateIconState() {
    if (this.panelOpen) {
      this.iconState = this.buildstage === 2 ? "alarmx" : this.buildstage === 1 ? "alarm_b2" : "alarm_b1";
      return;
    }
    if (this.stat & (NOPOWER | BROKEN) || this.shorted) {
      this.iconState = "alarmp";
      return;
    }
    const areaLevel = this.getTurf()?.area.atmosalm ?? 0;
    // Yes, alarm2 is the yellow one
    this.iconState = ["alarm0", "alarm2", "alarm1"][Math.max(this.dangerLevel, areaLevel)];
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  /** process(): check the air against the thresholds */
  override process() {
    super.process(2);
    if (this.stat & (NOPOWER | BROKEN) || this.shorted || this.buildstage !== 2) return undefined;
    const location = this.getTurf();
    if (!location) return undefined;
    const air = returnAir(location);
    const partial = (R_IDEAL_GAS_EQUATION * air.temperature) / air.volume;
    const pressure = air.pressure();
    let level = Math.max(this.tlv.pressure.dangerLevel(pressure), this.tlv.temperature.dangerLevel(air.temperature));
    for (const [gas, moles] of Object.entries(air.gases)) {
      const t = this.tlv[gas];
      if (t) level = Math.max(level, t.dangerLevel(moles * partial));
    }
    air.garbageCollect();
    if (level !== this.dangerLevel) {
      this.dangerLevel = level;
      this.applyDangerLevel();
    }
    if (this.mode === AALARM_MODE_REPLACEMENT && pressure < ONE_ATMOSPHERE * 0.05) {
      this.mode = AALARM_MODE_SCRUBBING;
      this.applyMode(null);
    }
    return undefined;
  }

  /** apply_danger_level(): the area takes the worst of its alarms */
  applyDangerLevel() {
    const area = this.getTurf()?.area;
    if (!area) return;
    let worst = 0;
    for (const t of area.turfs) for (const c of t.contents) if (c instanceof AirAlarm && !(c.stat & (NOPOWER | BROKEN)) && !c.shorted) worst = Math.max(worst, c.dangerLevel);
    if ((area as AlarmArea).atmosalert(worst, this)) this.postAlert(worst);
    this.updateIcon();
  }

  /** apply_mode(): set every vent and scrubber in the area */
  applyMode(user: Mob | null) {
    const area = this.getTurf()?.area;
    if (!area) return;
    const scrub = (d: Record<string, unknown>) => [...area.airScrubNames.keys()].forEach((id) => this.sendSignal(id, d, user));
    const vent = (d: Record<string, unknown>) => [...area.airVentNames.keys()].forEach((id) => this.sendSignal(id, d, user));
    switch (this.mode) {
      case AALARM_MODE_SCRUBBING:
        scrub({ power: 1, set_filters: ["co2"], scrubbing: 1, widenet: 0 });
        vent({ power: 1, checks: 1, set_external_pressure: ONE_ATMOSPHERE });
        break;
      case AALARM_MODE_CONTAMINATED:
        scrub({ power: 1, set_filters: CONTAMINANTS, scrubbing: 1, widenet: 1 });
        vent({ power: 1, checks: 1, set_external_pressure: ONE_ATMOSPHERE });
        break;
      case AALARM_MODE_VENTING:
        scrub({ power: 1, widenet: 0, scrubbing: 0 });
        vent({ power: 1, checks: 1, set_external_pressure: ONE_ATMOSPHERE * 2 });
        break;
      case AALARM_MODE_REFILL:
        scrub({ power: 1, set_filters: ["co2"], scrubbing: 1, widenet: 0 });
        vent({ power: 1, checks: 1, set_external_pressure: ONE_ATMOSPHERE * 3 });
        break;
      case AALARM_MODE_PANIC:
      case AALARM_MODE_REPLACEMENT:
        scrub({ power: 1, widenet: 1, scrubbing: 0 });
        vent({ power: 0 });
        break;
      case AALARM_MODE_SIPHON:
        scrub({ power: 1, widenet: 0, scrubbing: 0 });
        vent({ power: 0 });
        break;
      case AALARM_MODE_OFF:
        scrub({ power: 0 });
        vent({ power: 0 });
        break;
      case AALARM_MODE_FLOOD:
        scrub({ power: 0 });
        vent({ power: 1, checks: 2, set_internal_pressure: 0 });
        break;
    }
  }

  // ---- the interface ----
  canControl(user: Mob) {
    if (user.isType("/mob/living/silicon") || user.hasUnlimitedAccess()) return !this.aidisabled;
    return !this.locked;
  }
  uiData(user: Mob) {
    return { html: this.page(user) };
  }
  page(user: Mob): string {
    const area = this.getTurf()?.area;
    const T = this.getTurf();
    const air = T ? returnAir(T) : null;
    const link = (act: string, label: string, p: Record<string, unknown> = {}, extra = "", on = false) => `<a data-act='${act}' data-p='${e(JSON.stringify(p))}'${extra}${on ? " class='selected'" : ""}>${label}</a>`;
    const color = (lvl: number) => ["good", "average", "bad"][lvl];
    let html = `<div class='statusDisplay'>`;
    if (air) {
      const partial = (R_IDEAL_GAS_EQUATION * air.temperature) / air.volume;
      const total = air.totalMoles();
      const row = (name: string, value: string, lvl: number) => `<div class='line'><span class='statusLabel'>${name}:</span> <span class='${color(lvl)}'>${value}</span></div>`;
      html += row("Pressure", `${air.pressure().toFixed(2)} kPa`, this.tlv.pressure.dangerLevel(air.pressure()));
      html += row("Temperature", `${air.temperature.toFixed(2)} K (${(air.temperature - T0C).toFixed(1)}C)`, this.tlv.temperature.dangerLevel(air.temperature));
      for (const [gas, moles] of Object.entries(air.gases)) {
        if (!this.tlv[gas]) continue;
        html += row(GASES[gas]?.name ?? gas, `${((moles / total) * 100).toFixed(2)} %`, this.tlv[gas].dangerLevel(moles * partial));
      }
      const local = ["Nominal", "Caution", "DANGER"][this.dangerLevel];
      html += `<div class='line'><span class='statusLabel'>Local Status:</span> <span class='${color(this.dangerLevel)}'>${local}</span></div>`;
      html += `<div class='line'><span class='statusLabel'>Area Status:</span> ${(area?.atmosalm ?? 0) ? "Atmosphere Alarm" : area?.fireAlarm ? "Fire Alarm" : "Nominal"}</div>`;
    } else html += "<span class='bad'>Cannot obtain air sample for analysis.</span>";
    html += "</div>";
    if (this.safetiesOff) html += "<div class='bad'>Safety measures offline. Device may exhibit abnormal behavior.</div>";
    if (!this.canControl(user)) return `${html}<div class='dim'>Swipe ID card to unlock interface.</div>`;
    if (user.isType("/mob/living/silicon")) html += `<div>${link("lock", this.locked ? "Unlock interface" : "Lock interface")}</div>`;
    const screen = this.screens.get(user) ?? "home";
    html += `<div class='line'>${["home", "vents", "scrubbers", "modes", "thresholds"].map((s) => link("screen", s === "home" ? "Main" : s[0].toUpperCase() + s.slice(1), { screen: s }, "", s === screen)).join(" ")}</div>`;
    const a = area as Area;
    if (screen === "home") {
      html += `<div class='block'>${(area?.atmosalm ?? 0) ? link("reset", "Reset Area Alarm") : link("alarm", "Activate Area Alarm")}</div>`;
      html += `<div class='block'>${link("mode", "Panic Siphon", { mode: this.mode === AALARM_MODE_PANIC ? AALARM_MODE_SCRUBBING : AALARM_MODE_PANIC }, "", this.mode === AALARM_MODE_PANIC)} ${link("mode", "Filtering", { mode: AALARM_MODE_SCRUBBING }, "", this.mode === AALARM_MODE_SCRUBBING)}</div>`;
    } else if (screen === "vents") {
      for (const [idTag, longName] of a.airVentNames) {
        const v = a.airVentInfo.get(idTag);
        if (!v || v.frequency !== this.frequency) continue;
        const p = { id_tag: idTag };
        const checks = Number(v.checks);
        html += `<div class='block'><h3>${e(longName)}</h3>`;
        html += `<div class='line'>${link("power", v.power ? "On" : "Off", { ...p, val: v.power ? 0 : 1 }, "", !!v.power)} ${link("direction", v.direction === "release" ? "Pressurizing" : "Siphoning", { ...p, val: v.direction === "release" ? 0 : 1 })}</div>`;
        html += `<div class='line'>Pressure checks: ${link("excheck", "External", { ...p, val: checks }, "", !!(checks & 1))} ${link("incheck", "Internal", { ...p, val: checks }, "", !!(checks & 2))}</div>`;
        html += `<div class='line'>External target: ${link("set_external_pressure", `${Number(v.external).toFixed(2)} kPa`, p, " data-prompt='New target pressure:'")} ${link("reset_external_pressure", "Reset", p, "", false)}</div>`;
        html += `<div class='line'>Internal target: ${link("set_internal_pressure", `${Number(v.internal).toFixed(2)} kPa`, p, " data-prompt='New target pressure:'")} ${link("reset_internal_pressure", "Reset", p)}</div></div>`;
      }
    } else if (screen === "scrubbers") {
      for (const [idTag, longName] of a.airScrubNames) {
        const sc = a.airScrubInfo.get(idTag);
        if (!sc || sc.frequency !== this.frequency) continue;
        const p = { id_tag: idTag };
        html += `<div class='block'><h3>${e(longName)}</h3>`;
        html += `<div class='line'>${link("power", sc.power ? "On" : "Off", { ...p, val: sc.power ? 0 : 1 }, "", !!sc.power)} ${link("scrubbing", sc.scrubbing ? "Scrubbing" : "Siphoning", { ...p, val: sc.scrubbing ? 0 : 1 })} ${link("widenet", sc.widenet ? "Expanded range" : "Normal range", { ...p, val: sc.widenet ? 0 : 1 }, "", !!sc.widenet)}</div>`;
        const filters = (sc.filter_types as { gas_id: string; gas_name: string; enabled: boolean }[]) ?? [];
        if (sc.scrubbing) html += `<div class='line'>Filters: ${filters.map((f) => link("toggle_filter", e(f.gas_name), { ...p, val: f.gas_id }, "", f.enabled)).join(" ")}</div>`;
        html += "</div>";
      }
    } else if (screen === "modes") {
      const modes = [...MODES, ...(this.safetiesOff ? [[AALARM_MODE_FLOOD, "Flood - Shuts off scrubbers and opens vents", 1] as [number, string, number]] : [])];
      html += modes.map(([m, name, danger]) => `<div class='line'>${link("mode", e(name), { mode: m }, "", this.mode === m)}${danger ? " <span class='bad'>!</span>" : ""}</div>`).join("");
    } else if (screen === "thresholds") {
      html += "<table><tr><th></th><th>min2</th><th>min1</th><th>max1</th><th>max2</th></tr>";
      const rows: [string, string][] = [["pressure", "Pressure"], ["temperature", "Temperature"], ...Object.keys(GASES).filter((g) => this.tlv[g]).map((g) => [g, GASES[g].name] as [string, string])];
      for (const [env, name] of rows) {
        const t = this.tlv[env];
        html += `<tr><td>${e(name)}</td>${(["min2", "min1", "max1", "max2"] as const).map((v) => `<td>${link("threshold", t[v] === -1 ? "-" : String(t[v]), { env, var: v }, ` data-prompt='New ${v} for ${e(name)}:'`)}</td>`).join("")}</tr>`;
      }
      html += "</table>";
    }
    return html;
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.buildstage !== 2) return false;
    if (action === "screen") {
      this.screens.set(user, String(params.screen));
      return true;
    }
    if (action === "lock" && user.isType("/mob/living/silicon") && !this.wires?.isCut(WIRE_IDSCAN)) {
      this.locked = !this.locked;
      return true;
    }
    if (!this.canControl(user)) return false;
    const area = this.getTurf()?.area;
    if (!area) return false;
    const id = String(params.id_tag ?? "");
    const value = Number(params.value);
    switch (action) {
      case "power":
      case "toggle_filter":
      case "widenet":
      case "scrubbing":
      case "direction":
        this.sendSignal(id, { [action]: params.val }, user);
        break;
      case "excheck":
        this.sendSignal(id, { checks: Number(params.val) ^ 1 }, user);
        break;
      case "incheck":
        this.sendSignal(id, { checks: Number(params.val) ^ 2 }, user);
        break;
      case "set_external_pressure":
      case "set_internal_pressure":
        if (!Number.isFinite(value)) return false;
        this.sendSignal(id, { [action]: value }, user);
        break;
      case "reset_external_pressure":
      case "reset_internal_pressure":
        this.sendSignal(id, { [action]: 1 }, user);
        break;
      case "threshold": {
        const t = own(this.tlv, params.env);
        const v = String(params.var) as "min2" | "min1" | "max1" | "max2";
        if (!t || !["min2", "min1", "max1", "max2"].includes(v) || !Number.isFinite(value)) return false;
        t[v] = value < 0 ? -1 : Math.round(value * 100) / 100;
        investigateLog(this, ` treshold value for ${params.env}:${v} was set to ${value} by ${keyName(user)}`, InvestigateSubject.Atmos);
        break;
      }
      case "mode":
        this.mode = Number(params.mode) || AALARM_MODE_SCRUBBING;
        if (this.mode === AALARM_MODE_FLOOD && !this.safetiesOff) this.mode = AALARM_MODE_SCRUBBING;
        investigateLog(this, `was turned to ${MODE_NAMES[this.mode]} mode by ${keyName(user)}`, InvestigateSubject.Atmos);
        this.applyMode(user);
        break;
      case "alarm":
        if ((area as AlarmArea).atmosalert(2, this)) this.postAlert(2);
        break;
      case "reset":
        if ((area as AlarmArea).atmosalert(0, this)) this.postAlert(0);
        break;
      default:
        return false;
    }
    this.updateIcon();
    return true;
  }

  override objBreak() {
    super.objBreak();
    this.updateIcon();
  }
  override deconstruct(disassembled = true) {
    const T = this.getTurf();
    if (!(this.flags1 & NODECONSTRUCT_1) && T) {
      const metal = world.spawn<Item & { amount: number }>("/obj/item/stack/sheet/metal", T);
      metal.amount = 2;
      const I = world.spawn<Item & { objIntegrity: number; maxIntegrity: number }>("/obj/item/electronics/airalarm", T);
      if (!disassembled) I.objIntegrity = I.maxIntegrity * 0.5;
      const coil = world.spawn<Item & { amount: number }>("/obj/item/stack/cable_coil", T);
      coil.amount = 3;
    }
    this.qdel();
  }
  override attackHand(user: Mob) {
    if (this.buildstage !== 2 || this.panelOpen) return super.attackHand(user);
    // ui_status(): a disabled AI link, or a short, keeps the window shut
    if (user.isType("/mob/living/silicon") && this.aidisabled) return user.toChat("AI control has been disabled."), true;
    if (this.stat & (NOPOWER | BROKEN) || this.shorted) return true;
    openUI(user, this);
    return true;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.buildstage === 0) out.push("<span class='notice'>It is missing air alarm electronics.</span>");
    else if (this.buildstage === 1) out.push("<span class='notice'>It is missing wiring.</span>");
    else out.push(`<span class='notice'>Alt-click to ${this.locked ? "unlock" : "lock"} the interface.</span>`);
    return out;
  }
  togglelock(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return user.toChat("<span class='warning'>It does nothing!</span>");
    if (!this.allowed(user) || this.wires?.isCut(WIRE_IDSCAN)) return user.toChat("<span class='danger'>Access denied.</span>");
    this.locked = !this.locked;
    user.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} the air alarm interface.</span>`);
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this) && !user.isType("/mob/living/silicon")) return false;
    this.togglelock(user);
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.safetiesOff || !user) return false;
    this.objFlags |= EMAGGED;
    this.visibleMessage("<span class='warning'>Sparks fly out of the air alarm!</span>");
    user.toChat("<span class='notice'>You emag the air alarm, disabling its safeties.</span>");
    this.playSound("sparks", 50, true);
    return true;
  }
  override async attackBy(item: Item, user: Mob) {
    switch (this.buildstage) {
      case 2:
        if (item.isTool("screwdriver")) {
          item.playSound("sound/items/screwdriver.ogg", 50, true);
          this.panelOpen = !this.panelOpen;
          user.toChat(`<span class='notice'>The wires have been ${this.panelOpen ? "exposed" : "unexposed"}.</span>`);
          this.updateIcon();
          return true;
        }
        if (item.isTool("wirecutter") && this.panelOpen && this.wires?.isAllCut()) {
          item.playSound("sound/items/wirecutter.ogg", 50, true);
          user.toChat("<span class='notice'>You cut the final wires.</span>");
          const coil = world.spawn<Item & { amount: number }>("/obj/item/stack/cable_coil", this.getTurf());
          coil.amount = 5;
          this.buildstage = 1;
          this.updateIcon();
          return true;
        }
        if (item.isType("/obj/item/card/id") || item.isType("/obj/item/pda")) {
          this.togglelock(user);
          return true;
        }
        if (this.panelOpen && isWireTool(item)) {
          this.wires?.interact(user);
          return true;
        }
        break;
      case 1:
        if (item.isTool("crowbar")) {
          user.visibleMessage(`${e(user.name)} removes the electronics from ${e(this.name)}.`, "<span class='notice'>You start prying out the circuit...</span>");
          if (await item.useTool(this, user, 20) && this.buildstage === 1) {
            user.toChat("<span class='notice'>You remove the air alarm electronics.</span>");
            world.spawn("/obj/item/electronics/airalarm", this.getTurf());
            this.buildstage = 0;
            this.updateIcon();
          }
          return true;
        }
        if (item.isType("/obj/item/stack/cable_coil")) {
          const coil = item as Item & { amount: number; use(n: number): boolean };
          if (coil.amount < 5) return user.toChat("<span class='warning'>You need five lengths of cable to wire the air alarm!</span>"), true;
          user.visibleMessage(`${e(user.name)} wires the air alarm.`, "<span class='notice'>You start wiring the air alarm...</span>");
          if (await user.doAfter(20, this) && coil.amount >= 5 && this.buildstage === 1) {
            coil.use(5);
            user.toChat("<span class='notice'>You wire the air alarm.</span>");
            this.wires?.repair();
            Object.assign(this, { aidisabled: false, locked: false, mode: AALARM_MODE_SCRUBBING, shorted: false });
            this.postAlert(0);
            this.buildstage = 2;
            this.updateIcon();
          }
          return true;
        }
        break;
      case 0:
        if (item.isType("/obj/item/electronics/airalarm")) {
          if (!user.unequip(item)) return true;
          user.toChat("<span class='notice'>You insert the circuit.</span>");
          item.qdel();
          this.buildstage = 1;
          this.updateIcon();
          return true;
        }
        if (item.isType("/obj/item/electroadaptive_pseudocircuit")) {
          const P = item as Item & { adaptCircuit?(u: Mob, cost: number): boolean };
          if (!P.adaptCircuit?.(user, 25)) return true;
          user.visibleMessage(`<span class='notice'>${e(user.name)} fabricates a circuit and places it into ${e(this.name)}.</span>`, "<span class='notice'>You adapt an air alarm circuit and slot it into the assembly.</span>");
          this.buildstage = 1;
          this.updateIcon();
          return true;
        }
        if (item.isTool("wrench")) {
          user.toChat("<span class='notice'>You detach the air alarm from the wall.</span>");
          item.playSound("sound/items/ratchet.ogg", 50, true);
          world.spawn("/obj/item/wallframe/airalarm", user.getTurf());
          this.qdel();
          return true;
        }
        break;
    }
    return super.attackBy(item, user);
  }
}

registerType("/obj/machinery/airalarm", AirAlarm);
