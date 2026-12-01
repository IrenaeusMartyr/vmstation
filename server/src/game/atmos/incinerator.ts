// The incinerator and toxins mixing room airlocks. Ported from
// modules/atmospherics/machinery/components/binary_devices/dp_vent_pump.dm (the dual-port vent that fills or
// drains the chamber), game/machinery/airlock_control.dm (airlock sensors and remotely controlled airlocks) and
// game/machinery/embedded_controller/airlock_controller.dm (the console's cycling program). The original sent
// radio signals between these; here the console reads and commands its tagged devices directly.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Airlock } from "../machinery/doors";
import { openUI, updateUIs, type UIHost } from "../ui";
import { Component } from "./pipenet";
import { airOf, airUpdate } from "./air";
import { ONE_ATMOSPHERE, R_IDEAL_GAS_EQUATION } from "./gas";
import { hideUnderfloor } from "./machines";

const e = escapeHtml;
const link = (act: string, label: string) => `<A href='#' data-act='${act}'>${label}</A>`;
const EXT_BOUND = 1, INPUT_MIN = 2;

// ---- the dual-port air vent ----
export class DPVentPump extends Component {
  override type = "/obj/machinery/atmospherics/components/binary/dp_vent_pump";
  /** The original `id`, which the airlock console addresses it by */
  get tag() {
    return this.mapId === null ? "" : String(this.mapId);
  }
  /** true = releasing (input pipe into the room), false = siphoning (room into the output pipe) */
  pumpDirection = true;
  externalPressureBound = ONE_ATMOSPHERE;
  inputPressureMin = 0;
  outputPressureMax = 0;
  pressureChecks = EXT_BOUND;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/machinery/atmospherics/components/binary/dp_vent_pump/on") || this.isType("/obj/machinery/atmospherics/components/binary/dp_vent_pump/high_volume/on")) this.on = true;
    hideUnderfloor(this);
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = !this.on || !this.isOperational() ? "vent_off" : this.pumpDirection ? "vent_out" : "vent_in";
  }
  get highVolume() {
    return this.isType("/obj/machinery/atmospherics/components/binary/dp_vent_pump/high_volume");
  }
  override process() {
    super.process(1);
    if (!this.on) return undefined;
    const t = this.getTurf();
    const env = airOf(t);
    if (!env || !t) return undefined;
    const [line1, line2] = this.nodes();
    const envPressure = env.pressure();
    if (this.pumpDirection) {
      // Input pipe into the room
      const air1 = line1?.air;
      if (!air1) return undefined;
      let delta = 10000;
      if (this.pressureChecks & EXT_BOUND) delta = Math.min(delta, this.externalPressureBound - envPressure);
      if (this.pressureChecks & INPUT_MIN) delta = Math.min(delta, air1.pressure() - this.inputPressureMin);
      if (delta > 0 && air1.temperature > 0) {
        env.merge(air1.remove((delta * env.volume) / (air1.temperature * R_IDEAL_GAS_EQUATION)));
        airUpdate(t);
      }
    } else {
      // The room into the output pipe
      const air2 = line2?.air;
      if (!air2) return undefined;
      let delta = 10000;
      if (this.pressureChecks & EXT_BOUND) delta = Math.min(delta, envPressure - this.externalPressureBound);
      if (this.pressureChecks & INPUT_MIN) delta = Math.min(delta, this.outputPressureMax - air2.pressure());
      if (delta > 0 && env.temperature > 0) {
        const volume = this.highVolume ? Math.max(air2.volume, 1000) : air2.volume;
        air2.merge(env.remove((delta * volume) / (env.temperature * R_IDEAL_GAS_EQUATION)));
        airUpdate(t);
      }
    }
    return undefined;
  }
  /** The commands the airlock console sends */
  command(c: { power?: boolean; purge?: boolean; stabilize?: boolean }) {
    if (c.power !== undefined) this.on = c.power;
    if (c.purge) {
      this.pressureChecks &= ~EXT_BOUND;
      this.pumpDirection = false;
    }
    if (c.stabilize) {
      this.pressureChecks |= EXT_BOUND;
      this.pumpDirection = true;
    }
    this.updateIcon();
  }
  get status(): "off" | "release" | "siphon" {
    return !this.on ? "off" : this.pumpDirection ? "release" : "siphon";
  }
}

// ---- airlock sensors ----
export class AirlockSensor extends Machinery {
  override type = "/obj/machinery/airlock_sensor";
  idTag = "";
  masterTag = "";
  on = true;
  alert = false;
  pressure = 0;
  override process() {
    if (this.on) {
      this.pressure = Math.round((airOf(this.getTurf())?.pressure() ?? 0) * 10) / 10;
      this.alert = this.pressure < ONE_ATMOSPHERE * 0.8;
    }
    this.updateIcon();
    return super.process(2);
  }
  override updateIconState() {
    this.iconState = !this.on ? "airlock_sensor_off" : this.alert ? "airlock_sensor_alert" : "airlock_sensor_standby";
  }
  /** Pressing it asks its console to cycle */
  override attackHand(user: Mob) {
    const master = findTagged(AirlockController, (c) => c.idTag === this.masterTag && !!this.masterTag);
    master?.receiveCycle();
    world.fx({ kind: "flick", id: this.id, state: "airlock_sensor_cycle", duration: 500 }, this);
    void user;
    return true;
  }
}

function findTagged<T extends import("../../engine/atom").Atom>(cls: abstract new (...a: never[]) => T, pred: (t: T) => boolean): T | null {
  for (const a of world.instancesOf(cls)) if (pred(a)) return a;
  return null;
}

// ---- the airlock console ----
const INOPEN = -2, PRESSURIZE = -1, CLOSED = 0, DEPRESSURIZE = 1, OUTOPEN = 2;

export class AirlockController extends Machinery implements UIHost {
  override type = "/obj/machinery/embedded_controller/radio/airlock_controller";
  idTag = "";
  exteriorDoorTag = "";
  interiorDoorTag = "";
  airpumpTag = "";
  sensorTag = "";
  /** Drain the chamber completely before the interior door opens */
  sanitizeExternal = false;
  state = CLOSED;
  targetState = CLOSED;
  on = true;
  uiKind = "browse";
  uiSize: [number, number] = [420, 330];
  door(tag: string) {
    return tag ? findTagged(Airlock, (a) => a.idTag === tag) : null;
  }
  pump() {
    return this.airpumpTag ? findTagged(DPVentPump, (p) => p.tag === this.airpumpTag) : null;
  }
  sensorPressure(): number | null {
    const s = this.sensorTag ? findTagged(AirlockSensor, (x) => x.idTag === this.sensorTag) : null;
    if (!s) return null;
    return Math.round((airOf(s.getTurf())?.pressure() ?? 0) * 10) / 10;
  }
  doorStatus(tag: string) {
    const d = this.door(tag);
    return d ? (d.density ? "closed" : "open") : null;
  }
  /** secure_open and secure_close: unbolt, move, bolt again */
  secure(tag: string, open: boolean) {
    const d = this.door(tag);
    if (!d || d.operating) return;
    d.locked = false;
    if (open) d.open(true);
    else d.close(true);
    this.addTimer(() => {
      d.locked = true;
      d.updateIcon();
    }, open ? 2 : 12);
  }
  receiveCycle() {
    this.targetState = this.state < CLOSED ? OUTOPEN : INOPEN;
  }
  override process() {
    if (this.stat & (NOPOWER | BROKEN)) return super.process(2);
    this.runProgram();
    this.updateIcon();
    updateUIs(this);
    return super.process(2);
  }
  /** The embedded program: one pass of the state machine, repeating while a state changes on its own */
  runProgram() {
    const pump = this.pump();
    const pumpStatus = pump?.status ?? "off";
    const pressure = this.sensorPressure() ?? 0;
    let again = true;
    for (let guard = 0; again && guard < 8; guard++) {
      again = false;
      switch (this.state) {
        case INOPEN:
          if (this.targetState > this.state) {
            if (this.doorStatus(this.interiorDoorTag) === "closed") {
              this.state = CLOSED;
              again = true;
            } else this.secure(this.interiorDoorTag, false);
          } else if (pumpStatus !== "off") pump?.command({ power: false });
          break;
        case PRESSURIZE:
          if (this.targetState < this.state) {
            if (pressure >= ONE_ATMOSPHERE * 0.95) {
              if (this.doorStatus(this.interiorDoorTag) === "open") {
                this.state = INOPEN;
                again = true;
              } else this.secure(this.interiorDoorTag, true);
            } else if (pumpStatus === "siphon") pump?.command({ stabilize: true });
            else if (pumpStatus !== "release") pump?.command({ power: true });
          } else if (this.targetState > this.state) {
            this.state = CLOSED;
            again = true;
          }
          break;
        case CLOSED:
          if (this.targetState > this.state) {
            if (this.doorStatus(this.interiorDoorTag) === "closed") {
              this.state = DEPRESSURIZE;
              again = true;
            } else this.secure(this.interiorDoorTag, false);
          } else if (this.targetState < this.state) {
            if (this.doorStatus(this.exteriorDoorTag) === "closed") {
              this.state = PRESSURIZE;
              again = true;
            } else this.secure(this.exteriorDoorTag, false);
          } else if (pumpStatus !== "off") pump?.command({ power: false });
          break;
        case DEPRESSURIZE: {
          const target = ONE_ATMOSPHERE * (this.sanitizeExternal ? 0.01 : 0.05);
          if (pressure <= target) {
            if (this.targetState > this.state) {
              if (this.doorStatus(this.exteriorDoorTag) === "open") this.state = OUTOPEN;
              else this.secure(this.exteriorDoorTag, true);
            } else if (this.targetState < this.state) {
              this.state = CLOSED;
              again = true;
            }
          } else if (this.targetState < this.state && !this.sanitizeExternal) {
            this.state = CLOSED;
            again = true;
          } else if (pumpStatus === "release") pump?.command({ purge: true });
          else if (pumpStatus !== "siphon") pump?.command({ power: true });
          break;
        }
        case OUTOPEN:
          if (this.targetState < this.state) {
            if (this.doorStatus(this.exteriorDoorTag) === "closed") {
              this.state = this.sanitizeExternal ? DEPRESSURIZE : CLOSED;
              again = true;
            } else this.secure(this.exteriorDoorTag, false);
          } else if (pumpStatus !== "off") pump?.command({ power: false });
          break;
      }
    }
  }
  override updateIconState() {
    this.iconState = !this.on || this.stat & NOPOWER ? "airlock_control_off" : this.state !== this.targetState ? "airlock_control_process" : "airlock_control_standby";
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  uiData() {
    const pressure = this.sensorPressure();
    const ext = this.doorStatus(this.exteriorDoorTag) ?? "----";
    const int = this.doorStatus(this.interiorDoorTag) ?? "----";
    const pump = this.pump()?.status ?? "----";
    let options = "";
    let status = "Inactive<BR>&nbsp;";
    switch (this.state) {
      case INOPEN:
        options = `${link("cycle_closed", "Close Interior Airlock")}<BR>${link("cycle_exterior", "Cycle to Exterior Airlock")}<BR>`;
        status = "Interior Airlock Open<BR><span class='good'>Chamber Pressurized</span>";
        break;
      case PRESSURIZE:
        options = `${link("abort", "Abort Cycling")}<BR>`;
        status = "Cycling to Interior Airlock<BR><span class='average'>Chamber Pressurizing</span>";
        break;
      case CLOSED:
        options = `${link("cycle_interior", "Open Interior Airlock")}<BR>${link("cycle_exterior", "Open Exterior Airlock")}<BR>`;
        break;
      case DEPRESSURIZE:
        options = `${link("abort", "Abort Cycling")}<BR>`;
        status = "Cycling to Exterior Airlock<BR><span class='average'>Chamber Depressurizing</span>";
        break;
      case OUTOPEN:
        options = `${link("cycle_interior", "Cycle to Interior Airlock")}<BR>${link("cycle_closed", "Close Exterior Airlock")}<BR>`;
        status = "Exterior Airlock Open<BR><span class='bad'>Chamber Depressurized</span>";
        break;
    }
    const line = (label: string, value: string) => `<div class='line'><div class='statusLabel'>${label}</div><div class='statusValue'>${value}</div></div>`;
    const html = `<h3>Airlock Status</h3><div class='statusDisplay'>${line("Current Status:", status)}<div class='line'>&nbsp;</div>${line("&gt; Chamber Pressure:", `${pressure ?? "----"} kPa`)}${line("&gt; Control Pump:", e(pump))}${line("&gt; Interior Door:", int)}${line("&gt; Exterior Door:", ext)}<div class='clearBoth'></div></div>${options}`;
    return { html };
  }
  uiAct(_user: Mob, action: string) {
    switch (action) {
      case "cycle_closed":
      case "abort":
        this.targetState = CLOSED;
        break;
      case "cycle_exterior":
        this.targetState = OUTOPEN;
        break;
      case "cycle_interior":
        this.targetState = INOPEN;
        break;
      default:
        return false;
    }
    this.runProgram();
    this.updateIcon();
    return true;
  }
}

registerType("/obj/machinery/atmospherics/components/binary/dp_vent_pump", DPVentPump);
registerType("/obj/machinery/airlock_sensor", AirlockSensor);
registerType("/obj/machinery/embedded_controller/radio/airlock_controller", AirlockController);
