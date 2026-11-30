// Magnetic generators and their control console, for the firing ranges. Ported from game/machinery/magnet.dm:
// the generators pull loose metal objects and cyborgs toward a point, and the console steers that point along
// a path. The original talked over a radio frequency; here the console finds generators on its frequency and
// code directly.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { dirTo } from "@vmstation/shared";
import { Machinery, NOPOWER, BROKEN, IDLE_POWER_USE, ACTIVE_POWER_USE, NO_POWER_USE } from "./machinery";
import { openUI, type UIHost } from "../ui";
import { AI, Silicon } from "../mobs/silicon";
import { hideUnderfloor } from "../atmos/machines";

const e = escapeHtml;
const link = (act: string, label: string, params: Record<string, unknown> = {}, extra = "") => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'${extra}>${label}</a>`;
const FREQ_MAGNETS = 1449;
const CONDUCT_1 = 32;

export class MagneticModule extends Machinery {
  override type = "/obj/machinery/magnetic_module";
  freq = FREQ_MAGNETS;
  /** How hard it pulls, 1 to 12 */
  electricityLevel = 1;
  /** How far it reaches, 1 to 4 */
  magneticField = 1;
  code = 0;
  on = false;
  magneting = false;
  centerX = 0;
  centerY = 0;
  maxDist = 20;
  override initialize() {
    super.initialize();
    hideUnderfloor(this);
    this.updateIcon();
  }
  override updateIcon() {
    this.iconState = `floor_magnet${this.on ? "" : "0"}${this.invisibility ? "-f" : ""}`;
  }
  cmd(command: string, modifier?: number) {
    switch (command) {
      case "set-electriclevel": if (modifier) this.electricityLevel = modifier; break;
      case "set-magneticfield": if (modifier) this.magneticField = modifier; break;
      case "add-elec": this.electricityLevel = Math.min(12, this.electricityLevel + 1); break;
      case "sub-elec": this.electricityLevel = Math.max(1, this.electricityLevel - 1); break;
      case "add-mag": this.magneticField = Math.min(4, this.magneticField + 1); break;
      case "sub-mag": this.magneticField = Math.max(1, this.magneticField - 1); break;
      case "set-x": if (modifier) this.centerX = modifier; break;
      case "set-y": if (modifier) this.centerY = modifier; break;
      case "N": this.centerY++; break;
      case "S": this.centerY--; break;
      case "E": this.centerX++; break;
      case "W": this.centerX--; break;
      case "C": this.centerX = this.centerY = 0; break;
      case "R":
        this.centerX = Math.floor(Math.random() * (this.maxDist * 2 + 1)) - this.maxDist;
        this.centerY = Math.floor(Math.random() * (this.maxDist * 2 + 1)) - this.maxDist;
        break;
      case "set-code": if (modifier) this.code = modifier; break;
      case "toggle-power":
        this.on = !this.on;
        if (this.on) this.magneticProcess();
        break;
    }
    this.updateIcon();
  }
  override process() {
    if (this.stat & NOPOWER) this.on = false;
    this.electricityLevel = Math.max(1, Math.min(12, this.electricityLevel));
    this.magneticField = Math.max(1, Math.min(4, this.magneticField));
    if (Math.abs(this.centerX) > this.maxDist) this.centerX = this.maxDist;
    if (Math.abs(this.centerY) > this.maxDist) this.centerY = this.maxDist;
    if (this.on) {
      this.usePower = ACTIVE_POWER_USE;
      this.activePowerUsage = this.electricityLevel * 15;
    } else this.usePower = NO_POWER_USE;
    this.updateIcon();
    return super.process(2);
  }
  /** One pull: loose conductive objects and cyborgs in the field take a step toward the center */
  pull() {
    const center = world.turfAt(this.x + this.centerX, this.y + this.centerY, this.z);
    if (!center) return;
    for (const t of world.turfsInRange(center, this.magneticField)) {
      if (t === center) continue;
      for (const m of [...t.contents] as Movable[]) {
        const metal = !(m instanceof Mob) && !m.anchored && (m.flags1 & CONDUCT_1) !== 0;
        const borg = m instanceof Silicon && !(m instanceof AI);
        if (metal || borg) m.step(dirTo(m.x, m.y, center.x, center.y));
      }
    }
    this.usePowerOnce(this.electricityLevel * 5);
  }
  magneticProcess() {
    if (this.magneting) return;
    this.magneting = true;
    const loop = () => {
      if (!this.on || this.destroyed) return void (this.magneting = false);
      this.pull();
      this.addTimer(loop, 13 - this.electricityLevel);
    };
    loop();
  }
}

export class MagneticController extends Machinery implements UIHost {
  override type = "/obj/machinery/magnetic_controller";
  frequency = FREQ_MAGNETS;
  code = 0;
  magnets: MagneticModule[] = [];
  /** Set on mapped consoles: they link up on their own and can't probe for others */
  autolink = 0;
  pathpos = 0;
  path = "w;e;e;w;s;n;n;s";
  /** 1 to 10 */
  speed = 1;
  rpath: string[] = [];
  moving = false;
  looping = false;
  uiKind = "browse";
  uiSize: [number, number] = [400, 500];
  override initialize() {
    super.initialize();
    this.usePower = IDLE_POWER_USE;
    if (this.path) this.filterPath();
    this.addTimer(() => this.autolinkMagnets(), 1);
  }
  autolinkMagnets() {
    if (this.autolink && !this.magnets.length) this.magnets = this.probe();
  }
  probe() {
    return [...world.atoms.values()].filter((a): a is MagneticModule => a instanceof MagneticModule && a.freq === this.frequency && a.code === this.code);
  }
  override process() {
    this.autolinkMagnets();
    return super.process(2);
  }
  /** The original radio: every generator on our frequency and code hears it */
  broadcast(command: string) {
    for (const m of this.probe()) m.cmd(command);
  }
  override attackHand(user: Mob) {
    if (this.stat & (BROKEN | NOPOWER)) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    let html = "<B>Magnetic Control Console</B><BR><BR>";
    if (!this.autolink) {
      html += `Frequency: ${link("setfreq", String(this.frequency), {}, " data-prompt='Frequency'")}<br>`;
      html += `Code: ${link("setcode", String(this.code), {}, " data-prompt='Code'")}<br>`;
      html += `${link("probe", "Probe Generators")}<br>`;
    }
    if (this.magnets.length) {
      html += "Magnets confirmed: <br>";
      this.magnets.forEach((m, i) => {
        html += `&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&lt; [${i + 1}] (${link("radio", m.on ? "On" : "Off", { op: "toggle-power" })}) | Electricity level: ${link("radio", "-", { op: "sub-elec" })} ${m.electricityLevel} ${link("radio", "+", { op: "add-elec" })}; Magnetic field: ${link("radio", "-", { op: "sub-mag" })} ${m.magneticField} ${link("radio", "+", { op: "add-mag" })}<br>`;
      });
    }
    html += `<br>Speed: ${link("minusspeed", "-")} ${this.speed} ${link("plusspeed", "+")}<br>`;
    html += `Path: {${link("setpath", e(this.path), {}, " data-prompt='Please define a new path!'")}}<br>`;
    html += `Moving: ${link("togglemoving", this.moving ? "Enabled" : "Disabled")}`;
    return { html };
  }
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "radio":
        if (["toggle-power", "sub-elec", "add-elec", "sub-mag", "add-mag"].includes(String(params.op))) this.broadcast(String(params.op));
        return true;
      case "setfreq":
        if (this.autolink) return false;
        this.frequency = Math.round(Number(params.value)) || this.frequency;
        return true;
      case "setcode":
        if (this.autolink) return false;
        this.code = Math.round(Number(params.value)) || 0;
        return true;
      case "probe":
        if (this.autolink) return false;
        this.magnets = this.probe();
        return true;
      case "plusspeed":
        this.speed = Math.min(10, this.speed + 1);
        return true;
      case "minusspeed":
        this.speed = Math.max(1, this.speed - 1);
        return true;
      case "setpath": {
        const p = String(params.value ?? "").replace(/[<>]/g, "").slice(0, 1024).trim();
        if (!p) return false;
        this.moving = false;
        this.path = p;
        this.pathpos = 0;
        this.filterPath();
        return true;
      }
      case "togglemoving":
        this.moving = !this.moving;
        if (this.moving) this.magnetMove();
        return true;
    }
    return false;
  }
  /** Walks the path, one command per step, looping forever */
  magnetMove() {
    if (this.looping) return;
    const step = () => {
      if (!this.moving || !this.rpath.length || this.destroyed || this.stat & (BROKEN | NOPOWER)) return void (this.looping = false);
      this.looping = true;
      if (this.pathpos >= this.rpath.length) this.pathpos = 0;
      const next = this.rpath[this.pathpos].toUpperCase();
      // N, S, E and W move the center, C recenters it and R picks somewhere random. Anything else stops
      if (!["N", "S", "E", "W", "C", "R"].includes(next)) return void (this.looping = false);
      this.pathpos++;
      this.broadcast(next);
      this.addTimer(step, this.speed === 10 ? 1 : 12 - this.speed);
    };
    step();
  }
  /** string2list without the separators, at most 50 characters */
  filterPath() {
    this.rpath = [...this.path.slice(0, 50)].filter((c) => ![";", "&", "*", " "].includes(c));
  }
}

registerType("/obj/machinery/magnetic_module", MagneticModule);
registerType("/obj/machinery/magnetic_controller", MagneticController);
