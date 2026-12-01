// The air alarm, ported from modules/atmospherics/machinery/airalarm.dm: it watches its area's air against its
// thresholds (TLVs), raises the area's atmos alert, and runs every vent and scrubber in the area (all air alarms in
// an area are connected via magic) through its modes: filtering, contaminated, draught, refill, cycle, siphon,
// panic siphon, off, and flood when emagged. Swipe an ID (or alt-click) to unlock the controls
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Area } from "../../engine/area";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import type { UIHost } from "../ui";
import { openUI } from "../ui";
import { airOf } from "./air";
import { GASES, ONE_ATMOSPHERE, T0C, R_IDEAL_GAS_EQUATION } from "./gas";
import { VentPump, Scrubber, FREQ_ATMOS_CONTROL } from "./machines";
import { log, LogCategory } from "../../log";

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

/** The area's vents and scrubbers on the atmos control frequency */
function ventsOf(area: Area) {
  return area.turfs.flatMap((t) => t.contents.filter((c): c is VentPump => c instanceof VentPump && c.frequency === FREQ_ATMOS_CONTROL));
}
function scrubbersOf(area: Area) {
  return area.turfs.flatMap((t) => t.contents.filter((c): c is Scrubber => c instanceof Scrubber && c.frequency === FREQ_ATMOS_CONTROL));
}

/** area/atmosalert(): returns whether the area's alert changed */
function atmosAlert(area: Area, level: number) {
  const a = area as Area & { atmosAlarmLevel?: number };
  if ((a.atmosAlarmLevel ?? 0) === level) return false;
  a.atmosAlarmLevel = level;
  // The station alert consoles, the AI and the alarm monitor program show the severe ones
  area.atmosAlarm = level >= 2;
  return true;
}

export class AirAlarm extends Machinery implements UIHost {
  override type = "/obj/machinery/airalarm";
  dangerLevel = 0;
  mode = AALARM_MODE_SCRUBBING;
  locked = true;
  aidisabled = false;
  shorted = false;
  /** 2 complete, 1 no wires, 0 no circuit */
  buildstage = 2;
  /** obj_flags EMAGGED for the alarm: its safeties are off (the flood mode) */
  safetiesOff = false;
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
    const area = this.getTurf()?.area;
    if (area && this.name === "air alarm") this.name = `${area.name} Air Alarm`;
    this.updateIcon();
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
    const areaLevel = (this.getTurf()?.area as (Area & { atmosAlarmLevel?: number }) | undefined)?.atmosAlarmLevel ?? 0;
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
    const air = airOf(this.getTurf());
    if (!air) return undefined;
    const partial = (R_IDEAL_GAS_EQUATION * air.temperature) / air.volume;
    const pressure = air.pressure();
    let level = Math.max(this.tlv.pressure.dangerLevel(pressure), this.tlv.temperature.dangerLevel(air.temperature));
    for (const [gas, moles] of Object.entries(air.gases)) {
      const t = this.tlv[gas];
      if (t && moles > 0) level = Math.max(level, t.dangerLevel(moles * partial));
    }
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
    atmosAlert(area, worst);
    for (const t of area.turfs) for (const c of t.contents) if (c instanceof AirAlarm) c.updateIcon();
  }

  /** apply_mode(): set every vent and scrubber in the area */
  applyMode(user: Mob | null) {
    const area = this.getTurf()?.area;
    if (!area) return;
    const scrub = (d: Record<string, unknown>) => scrubbersOf(area).forEach((s) => s.command(d));
    const vent = (d: Record<string, unknown>) => ventsOf(area).forEach((v) => v.command(d));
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
    log(LogCategory.Game, `${this.name} was turned to ${MODE_NAMES[this.mode]} mode by ${user?.ckey ?? "itself"}`);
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
    const area = this.getTurf()?.area as (Area & { atmosAlarmLevel?: number; fireAlarm?: boolean }) | undefined;
    const air = airOf(this.getTurf());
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
        if (moles <= 0 || !this.tlv[gas]) continue;
        html += row(GASES[gas]?.name ?? gas, `${((moles / total) * 100).toFixed(2)} %`, this.tlv[gas].dangerLevel(moles * partial));
      }
      const local = ["Nominal", "Caution", "DANGER"][this.dangerLevel];
      html += `<div class='line'><span class='statusLabel'>Local Status:</span> <span class='${color(this.dangerLevel)}'>${local}</span></div>`;
      html += `<div class='line'><span class='statusLabel'>Area Status:</span> ${(area?.atmosAlarmLevel ?? 0) ? "Atmosphere Alarm" : area?.fireAlarm ? "Fire Alarm" : "Nominal"}</div>`;
    } else html += "<span class='bad'>Cannot obtain air sample for analysis.</span>";
    html += "</div>";
    if (this.safetiesOff) html += "<div class='bad'>Safety measures offline. Device may exhibit abnormal behavior.</div>";
    if (!this.canControl(user)) return `${html}<div class='dim'>Swipe ID card to unlock interface.</div>`;
    if (user.isType("/mob/living/silicon")) html += `<div>${link("lock", this.locked ? "Unlock interface" : "Lock interface")}</div>`;
    const screen = this.screens.get(user) ?? "home";
    html += `<div class='line'>${["home", "vents", "scrubbers", "modes", "thresholds"].map((s) => link("screen", s === "home" ? "Main" : s[0].toUpperCase() + s.slice(1), { screen: s }, "", s === screen)).join(" ")}</div>`;
    const a = area as Area;
    if (screen === "home") {
      html += `<div class='block'>${(area?.atmosAlarmLevel ?? 0) ? link("reset", "Reset Area Alarm") : link("alarm", "Activate Area Alarm")}</div>`;
      html += `<div class='block'>${link("mode", "Panic Siphon", { mode: this.mode === AALARM_MODE_PANIC ? AALARM_MODE_SCRUBBING : AALARM_MODE_PANIC }, "", this.mode === AALARM_MODE_PANIC)} ${link("mode", "Filtering", { mode: AALARM_MODE_SCRUBBING }, "", this.mode === AALARM_MODE_SCRUBBING)}</div>`;
    } else if (screen === "vents") {
      for (const v of ventsOf(a)) {
        const p = { id_tag: v.idTag };
        html += `<div class='block'><h3>${e(v.name)}</h3>`;
        html += `<div class='line'>${link("power", v.on ? "On" : "Off", { ...p, val: v.on ? 0 : 1 }, "", v.on)} ${link("direction", v.pumpDirection ? "Pressurizing" : "Siphoning", { ...p, val: v.pumpDirection ? 0 : 1 })}</div>`;
        html += `<div class='line'>Pressure checks: ${link("excheck", "External", { ...p, val: v.pressureChecks }, "", !!(v.pressureChecks & 1))} ${link("incheck", "Internal", { ...p, val: v.pressureChecks }, "", !!(v.pressureChecks & 2))}</div>`;
        html += `<div class='line'>External target: ${link("set_external_pressure", `${v.externalPressureBound.toFixed(2)} kPa`, p, " data-prompt='New target pressure:'")} ${link("reset_external_pressure", "Reset", p)}</div>`;
        html += `<div class='line'>Internal target: ${link("set_internal_pressure", `${v.internalPressureBound.toFixed(2)} kPa`, p, " data-prompt='New target pressure:'")} ${link("reset_internal_pressure", "Reset", p)}</div></div>`;
      }
    } else if (screen === "scrubbers") {
      for (const s of scrubbersOf(a)) {
        const p = { id_tag: s.idTag };
        html += `<div class='block'><h3>${e(s.name)}</h3>`;
        html += `<div class='line'>${link("power", s.on ? "On" : "Off", { ...p, val: s.on ? 0 : 1 }, "", s.on)} ${link("scrubbing", s.scrubbing ? "Scrubbing" : "Siphoning", { ...p, val: s.scrubbing ? 0 : 1 })} ${link("widenet", s.widenet ? "Expanded range" : "Normal range", { ...p, val: s.widenet ? 0 : 1 }, "", !!s.widenet)}</div>`;
        if (s.scrubbing) html += `<div class='line'>Filters: ${Object.keys(GASES).map((g) => link("toggle_filter", GASES[g].name, { ...p, val: g }, "", s.filterTypes.includes(g))).join(" ")}</div>`;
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
    if (action === "lock" && user.isType("/mob/living/silicon")) {
      this.locked = !this.locked;
      return true;
    }
    if (!this.canControl(user)) return false;
    const area = this.getTurf()?.area;
    if (!area) return false;
    const id = String(params.id_tag ?? "");
    const device = [...ventsOf(area), ...scrubbersOf(area)].find((d) => d.idTag === id);
    const value = Number(params.value);
    switch (action) {
      case "power":
      case "widenet":
      case "scrubbing":
      case "direction":
        device?.command({ [action]: params.val });
        break;
      case "toggle_filter":
        device?.command({ toggle_filter: params.val });
        break;
      case "excheck":
        device?.command({ checks: Number(params.val) ^ 1 });
        break;
      case "incheck":
        device?.command({ checks: Number(params.val) ^ 2 });
        break;
      case "set_external_pressure":
      case "set_internal_pressure":
        if (Number.isFinite(value)) device?.command({ [action]: value });
        break;
      case "reset_external_pressure":
      case "reset_internal_pressure":
        device?.command({ [action]: 1 });
        break;
      case "threshold": {
        const t = this.tlv[String(params.env)];
        const v = String(params.var) as "min2" | "min1" | "max1" | "max2";
        if (!t || !["min2", "min1", "max1", "max2"].includes(v) || !Number.isFinite(value)) return false;
        t[v] = value < 0 ? -1 : Math.round(value * 100) / 100;
        log(LogCategory.Game, `${user.ckey} set ${this.name}'s ${params.env} ${v} to ${value}`);
        break;
      }
      case "mode":
        this.mode = Number(params.mode) || AALARM_MODE_SCRUBBING;
        if (this.mode === AALARM_MODE_FLOOD && !this.safetiesOff) this.mode = AALARM_MODE_SCRUBBING;
        this.applyMode(user);
        break;
      case "alarm":
        atmosAlert(area, 2);
        break;
      case "reset":
        atmosAlert(area, 0);
        break;
      default:
        return false;
    }
    this.updateIcon();
    return true;
  }

  override attackHand(user: Mob) {
    if (this.buildstage !== 2 || this.panelOpen) return super.attackHand(user);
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
    if (!this.allowed(user)) return user.toChat("<span class='danger'>Access denied.</span>");
    this.locked = !this.locked;
    user.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} the air alarm interface.</span>`);
  }
  altClick(user: Mob) {
    if (!user.adjacent(this) && !user.isType("/mob/living/silicon")) return false;
    this.togglelock(user);
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.safetiesOff || !user) return false;
    this.safetiesOff = true;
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
        if (item.isTool("wirecutter") && this.panelOpen) {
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
            Object.assign(this, { aidisabled: false, locked: false, mode: AALARM_MODE_SCRUBBING, shorted: false, buildstage: 2 });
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
