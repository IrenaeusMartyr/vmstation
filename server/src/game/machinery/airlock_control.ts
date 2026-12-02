// Radio-controlled airlock cycling, ported from game/machinery/airlock_control.dm (airlock sensors; the airlock
// side is in doors.ts) and game/machinery/embedded_controller (the embedded controller base and the airlock
// controller program). The incinerator and toxins mixing chambers use these: the console's program commands the
// interior and exterior doors and the dual-port vent over the airlock control frequency, and listens to their
// status reports and the chamber sensor's pressure readings.
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Machinery } from "./machinery";
import { openUI, updateUIs, type UIHost } from "../ui";
import { returnAir } from "../atmos/air";
import { ONE_ATMOSPHERE } from "../atmos/gas";
import { SSradio, Signal, RadioFrequency, FREQ_AIRLOCK_CONTROL, RADIO_AIRLOCK, TRANSMISSION_RADIO } from "../radio_frequency";

const AIRLOCK_CONTROL_RANGE = 5;

/** /obj/machinery/airlock_sensor: reports the chamber's pressure; pressing it asks the console to cycle */
export class AirlockSensor extends Machinery {
  override type = "/obj/machinery/airlock_sensor";
  override powerChannel = 3;
  idTag = "";
  masterTag = "";
  frequency = FREQ_AIRLOCK_CONTROL;
  radioConnection: RadioFrequency | null = null;
  on = true;
  alert = false;
  override initialize() {
    super.initialize();
    this.setFrequency(this.frequency);
  }
  override destroy() {
    SSradio.removeObject(this, this.frequency);
    super.destroy();
  }
  setFrequency(newFrequency: number) {
    SSradio.removeObject(this, this.frequency);
    this.frequency = newFrequency;
    this.radioConnection = SSradio.addObject(this, this.frequency, RADIO_AIRLOCK);
  }
  override updateIconState() {
    this.iconState = this.on ? (this.alert ? "airlock_sensor_alert" : "airlock_sensor_standby") : "airlock_sensor_off";
  }
  override attackHand(user: Mob) {
    void user;
    this.radioConnection?.postSignal(this, new Signal({ tag: this.masterTag, command: "cycle" }), RADIO_AIRLOCK, AIRLOCK_CONTROL_RANGE);
    this.flick("airlock_sensor_cycle");
    return true;
  }
  override process(seconds: number) {
    if (this.on) {
      const T = this.getTurf();
      const pressure = T ? Math.round(returnAir(T).pressure() * 10) / 10 : 0;
      this.alert = pressure < ONE_ATMOSPHERE * 0.8;
      this.radioConnection?.postSignal(this, new Signal({ tag: this.idTag, timestamp: world.time, pressure: String(pressure) }), RADIO_AIRLOCK, AIRLOCK_CONTROL_RANGE);
    }
    this.updateIcon();
    return super.process(seconds);
  }
}

/** /datum/computer/file/embedded_program */
export abstract class EmbeddedProgram {
  memory: Record<string, unknown> = {};
  state = 0;
  master: EmbeddedController | null = null;
  postSignal(signal: Signal, commLine?: unknown) {
    this.master?.postSignal(signal, commLine);
  }
  receiveUserCommand(_command: string) {}
  receiveSignal(_signal: Signal): void {}
  process(): unknown {
    return 0;
  }
}

/** /obj/machinery/embedded_controller: a wall console running a program, with a browser window */
export abstract class EmbeddedController extends Machinery implements UIHost {
  override type = "/obj/machinery/embedded_controller";
  override density = false;
  program: EmbeddedProgram | null = null;
  on = true;
  uiKind = "browse";
  uiSize: [number, number] = [420, 330];
  abstract returnText(): string;
  postSignal(_signal: Signal, _commLine?: unknown): unknown {
    return 0;
  }
  receiveSignal(signal: Signal) {
    this.program?.receiveSignal(signal);
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  uiData() {
    return { html: this.returnText() };
  }
  /** Topic(): a command for the program, which processes half a second later */
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    const command = String(params.command ?? action);
    if (this.program) {
      this.program.receiveUserCommand(command);
      this.addTimer(() => this.program?.process(), 5);
    }
    this.addTimer(() => updateUIs(this), 5);
    return true;
  }
  override process(seconds: number) {
    this.program?.process();
    this.updateIcon();
    updateUIs(this);
    return super.process(seconds);
  }
}

/** /obj/machinery/embedded_controller/radio */
export abstract class RadioEmbeddedController extends EmbeddedController {
  frequency = 0;
  radioConnection: RadioFrequency | null = null;
  override initialize() {
    super.initialize();
    this.setFrequency(this.frequency);
  }
  override destroy() {
    SSradio.removeObject(this, this.frequency);
    super.destroy();
  }
  override postSignal(signal: Signal) {
    signal.transmissionMethod = TRANSMISSION_RADIO;
    return this.radioConnection ? this.radioConnection.postSignal(this, signal) : false;
  }
  setFrequency(newFrequency: number) {
    SSradio.removeObject(this, this.frequency);
    this.frequency = newFrequency;
    this.radioConnection = SSradio.addObject(this, this.frequency);
  }
}

export const AIRLOCK_STATE_INOPEN = -2;
export const AIRLOCK_STATE_PRESSURIZE = -1;
export const AIRLOCK_STATE_CLOSED = 0;
export const AIRLOCK_STATE_DEPRESSURIZE = 1;
export const AIRLOCK_STATE_OUTOPEN = 2;

/** /datum/computer/file/embedded_program/airlock_controller */
export class AirlockControllerProgram extends EmbeddedProgram {
  idTag = "";
  exteriorDoorTag = "";
  interiorDoorTag = "";
  airpumpTag = "";
  sensorTag = "";
  /** Drain the chamber completely before the interior door opens */
  sanitizeExternal = false;
  override state = AIRLOCK_STATE_CLOSED;
  targetState = AIRLOCK_STATE_CLOSED;
  sensorPressure: number | null = null;

  override receiveSignal(signal: Signal) {
    const d = signal.data;
    const receiveTag = d.tag;
    if (!receiveTag) return;
    if (receiveTag === this.sensorTag) {
      if (d.pressure) this.sensorPressure = Number(d.pressure);
    } else if (receiveTag === this.exteriorDoorTag) this.memory.exterior_status = d.door_status;
    else if (receiveTag === this.interiorDoorTag) this.memory.interior_status = d.door_status;
    else if (receiveTag === this.airpumpTag) this.memory.pump_status = d.power ? d.direction : "off";
    else if (receiveTag === this.idTag && d.command === "cycle") this.targetState = this.state < AIRLOCK_STATE_CLOSED ? AIRLOCK_STATE_OUTOPEN : AIRLOCK_STATE_INOPEN;
  }
  override receiveUserCommand(command: string) {
    switch (command) {
      case "cycle_closed":
      case "abort":
        this.targetState = AIRLOCK_STATE_CLOSED;
        break;
      case "cycle_exterior":
        this.targetState = AIRLOCK_STATE_OUTOPEN;
        break;
      case "cycle_interior":
        this.targetState = AIRLOCK_STATE_INOPEN;
        break;
    }
  }
  override process() {
    const pressure = this.sensorPressure ?? 0;
    const m = this.memory;
    const send = (data: Record<string, unknown>) => this.postSignal(new Signal(data));
    let processAgain = true;
    while (processAgain) {
      processAgain = false;
      switch (this.state) {
        case AIRLOCK_STATE_INOPEN:
          if (this.targetState > this.state) {
            if (m.interior_status === "closed") {
              this.state = AIRLOCK_STATE_CLOSED;
              processAgain = true;
            } else send({ tag: this.interiorDoorTag, command: "secure_close" });
          } else if (m.pump_status !== "off") send({ tag: this.airpumpTag, power: 0, sigtype: "command" });
          break;
        case AIRLOCK_STATE_PRESSURIZE:
          if (this.targetState < this.state) {
            if (pressure >= ONE_ATMOSPHERE * 0.95) {
              if (m.interior_status === "open") {
                this.state = AIRLOCK_STATE_INOPEN;
                processAgain = true;
              } else send({ tag: this.interiorDoorTag, command: "secure_open" });
            } else {
              const data: Record<string, unknown> = { tag: this.airpumpTag, sigtype: "command" };
              if (m.pump_status === "siphon") data.stabilize = 1;
              else if (m.pump_status !== "release") data.power = 1;
              send(data);
            }
          } else if (this.targetState > this.state) {
            this.state = AIRLOCK_STATE_CLOSED;
            processAgain = true;
          }
          break;
        case AIRLOCK_STATE_CLOSED:
          if (this.targetState > this.state) {
            if (m.interior_status === "closed") {
              this.state = AIRLOCK_STATE_DEPRESSURIZE;
              processAgain = true;
            } else send({ tag: this.interiorDoorTag, command: "secure_close" });
          } else if (this.targetState < this.state) {
            if (m.exterior_status === "closed") {
              this.state = AIRLOCK_STATE_PRESSURIZE;
              processAgain = true;
            } else send({ tag: this.exteriorDoorTag, command: "secure_close" });
          } else if (m.pump_status !== "off") send({ tag: this.airpumpTag, power: 0, sigtype: "command" });
          break;
        case AIRLOCK_STATE_DEPRESSURIZE: {
          const targetPressure = ONE_ATMOSPHERE * (this.sanitizeExternal ? 0.01 : 0.05);
          if (pressure <= targetPressure) {
            if (this.targetState > this.state) {
              if (m.exterior_status === "open") this.state = AIRLOCK_STATE_OUTOPEN;
              else send({ tag: this.exteriorDoorTag, command: "secure_open" });
            } else if (this.targetState < this.state) {
              this.state = AIRLOCK_STATE_CLOSED;
              processAgain = true;
            }
          } else if (this.targetState < this.state && !this.sanitizeExternal) {
            this.state = AIRLOCK_STATE_CLOSED;
            processAgain = true;
          } else {
            const data: Record<string, unknown> = { tag: this.airpumpTag, sigtype: "command" };
            if (m.pump_status === "release") data.purge = 1;
            else if (m.pump_status !== "siphon") data.power = 1;
            send(data);
          }
          break;
        }
        case AIRLOCK_STATE_OUTOPEN:
          if (this.targetState < this.state) {
            if (m.exterior_status === "closed") {
              this.state = this.sanitizeExternal ? AIRLOCK_STATE_DEPRESSURIZE : AIRLOCK_STATE_CLOSED;
              processAgain = true;
            } else send({ tag: this.exteriorDoorTag, command: "secure_close" });
          } else if (m.pump_status !== "off") send({ tag: this.airpumpTag, power: 0, sigtype: "command" });
          break;
      }
    }
    m.sensor_pressure = this.sensorPressure;
    m.processing = this.state !== this.targetState;
    return 1;
  }
}

/** /obj/machinery/embedded_controller/radio/airlock_controller: the incinerator access console */
export class AirlockController extends RadioEmbeddedController {
  override type = "/obj/machinery/embedded_controller/radio/airlock_controller";
  override frequency = FREQ_AIRLOCK_CONTROL;
  override powerChannel = 3;
  idTag = "";
  exteriorDoorTag = "";
  interiorDoorTag = "";
  airpumpTag = "";
  sensorTag = "";
  sanitizeExternal = false;
  override initialize() {
    super.initialize();
    // Only mapped consoles get a program
    if (!world.mapload) return;
    const prog = new AirlockControllerProgram();
    prog.idTag = this.idTag;
    prog.exteriorDoorTag = this.exteriorDoorTag;
    prog.interiorDoorTag = this.interiorDoorTag;
    prog.airpumpTag = this.airpumpTag;
    prog.sensorTag = this.sensorTag;
    prog.sanitizeExternal = !!this.sanitizeExternal;
    prog.master = this;
    this.program = prog;
  }
  override updateIconState() {
    if (this.on && this.program) this.iconState = this.program.memory.processing ? "airlock_control_process" : "airlock_control_standby";
    else this.iconState = "airlock_control_off";
  }
  returnText() {
    const P = this.program;
    const state = P?.state ?? 0;
    const memo = (k: string) => (P?.memory[k] ? String(P.memory[k]) : "----");
    const link = (command: string, label: string) => `<A href='#' data-act='command' data-p='${e(JSON.stringify({ command }))}'>${label}</A>`;
    let options = "";
    let current = "Inactive<BR>&nbsp;";
    switch (state) {
      case AIRLOCK_STATE_INOPEN:
        options = `${link("cycle_closed", "Close Interior Airlock")}<BR>\n${link("cycle_exterior", "Cycle to Exterior Airlock")}<BR>`;
        current = "Interior Airlock Open<BR><span class='good'>Chamber Pressurized</span>";
        break;
      case AIRLOCK_STATE_PRESSURIZE:
        options = `${link("abort", "Abort Cycling")}<BR>`;
        current = "Cycling to Interior Airlock<BR><span class='average'>Chamber Pressurizing</span>";
        break;
      case AIRLOCK_STATE_CLOSED:
        options = `${link("cycle_interior", "Open Interior Airlock")}<BR>\n${link("cycle_exterior", "Open Exterior Airlock")}<BR>`;
        break;
      case AIRLOCK_STATE_DEPRESSURIZE:
        options = `${link("abort", "Abort Cycling")}<BR>`;
        current = "Cycling to Exterior Airlock<BR><span class='average'>Chamber Depressurizing</span>";
        break;
      case AIRLOCK_STATE_OUTOPEN:
        options = `${link("cycle_interior", "Cycle to Interior Airlock")}<BR>\n${link("cycle_closed", "Close Exterior Airlock")}<BR>`;
        current = "Exterior Airlock Open<BR><span class='bad'>Chamber Depressurized</span>";
        break;
    }
    const line = (label: string, value: string) => `<div class='line'><div class='statusLabel'>${label}</div><div class='statusValue'>${value}</div></div>`;
    return `<h3>Airlock Status</h3><div class='statusDisplay'>${line("Current Status:", current)}<div class='line'>&nbsp;</div>${line("&gt; Chamber Pressure:", `${e(memo("sensor_pressure"))} kPa`)}${line("&gt; Control Pump:", e(memo("pump_status")))}${line("&gt; Interior Door:", e(memo("interior_status")))}${line("&gt; Exterior Door:", e(memo("exterior_status")))}<div class='clearBoth'></div></div>${options}`;
  }
}

registerType("/obj/machinery/airlock_sensor", AirlockSensor);
registerType("/obj/machinery/embedded_controller/radio/airlock_controller", AirlockController);
