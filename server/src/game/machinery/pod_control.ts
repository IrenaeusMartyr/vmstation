// Mass driver launch control (machinery/computer/pod.dm): opens the blast doors with its id, fires the mass driver
// after two seconds, shuts them five seconds later. It can count down to a launch, set the driver's power, test fire
// it and toggle the doors. The "old" DoorMex consoles do the same with older looks.
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Computer } from "./computer";
import { NOPOWER, BROKEN, type Machinery } from "./machinery";
import { PodDoor } from "./doors";
import { MassDriver } from "./station";
import { openUI, type UIHost } from "../ui";

const POWER_LEVELS = [0.25, 0.5, 1, 2, 4, 8, 16];

export class PodComputer extends Computer implements UIHost {
  override type = "/obj/machinery/computer/pod";
  connected: MassDriver | null = null;
  title = "Mass Driver Controls";
  timing = false;
  time = 30;
  range = 4;
  uiKind = "browse";
  uiSize: [number, number] = [400, 500];
  lastTick = 0;

  get podId() {
    return this.mapId ?? 1;
  }
  override initialize() {
    super.initialize();
    if (this.isType("/obj/machinery/computer/pod/old")) this.title = this.isType("/obj/machinery/computer/pod/old/syndicate") ? "External Airlock Controls" : "Door Controls";
    this.addTimer(() => (this.connected = this.inRange(MassDriver)[0] ?? null), 0);
  }
  inRange<T extends Machinery>(cls: abstract new (...a: never[]) => T): T[] {
    const out: T[] = [];
    for (const a of world.inRange(this, this.range)) if (a instanceof cls && String(a.mapId ?? 1) === String(this.podId)) out.push(a);
    return out;
  }
  /** alarm(): the firing sequence */
  alarm() {
    if (this.stat & (NOPOWER | BROKEN)) return;
    if (!this.connected) return void this.say("Cannot locate mass driver connector. Cancelling firing sequence!");
    for (const d of this.inRange(PodDoor)) d.open(true);
    this.addTimer(() => {
      for (const m of this.inRange(MassDriver)) {
        m.power = this.connected?.power ?? m.power;
        m.drive();
      }
      this.addTimer(() => {
        for (const d of this.inRange(PodDoor)) d.close(true);
      }, 50);
    }, 20);
  }
  override attackHand(user: Mob) {
    if (!this.allowed(user)) {
      user.toChat("<span class='warning'>Access denied.</span>");
      return true;
    }
    openUI(user, this);
    return true;
  }
  uiTitle() {
    return this.title;
  }
  uiData() {
    const a = (p: Record<string, unknown>, label: string) => `<a href='#' data-act='act' data-p='${JSON.stringify(p)}'>${label}</a>`;
    let dat = "";
    if (this.connected) {
      const d2 = this.timing ? a({ time: 0 }, "Stop Time Launch") : a({ time: 1 }, "Initiate Time Launch");
      dat += `<hr>Timer System: ${d2}<br>Time Left: ${this.time} seconds ${a({ tp: -30 }, "-")} ${a({ tp: -1 }, "-")} ${a({ tp: 1 }, "+")} ${a({ tp: 30 }, "+")}`;
      const levels = POWER_LEVELS.map((t) => (t === this.connected!.power ? `${t}` : a({ power: t }, String(t)))).join(" ");
      dat += `<hr>Power Level: ${levels}<br>${a({ alarm: 1 }, "Firing Sequence")}<br>${a({ drive: 1 }, "Test Fire Driver")}<br>${a({ door: 1 }, "Toggle Outer Door")}<br>`;
    } else dat += `<br>${a({ door: 1 }, "Toggle Outer Door")}<br>`;
    return { html: dat };
  }
  uiAct(user: Mob, _action: string, p: Record<string, unknown>) {
    if (!this.allowed(user)) return false;
    if (p.power !== undefined && this.connected) this.connected.power = Math.min(Math.max(0.25, Number(p.power)), 16);
    if (p.alarm) this.alarm();
    if (p.time !== undefined) this.timing = !!Number(p.time);
    if (p.tp !== undefined) this.time = Math.min(Math.max(Math.round(this.time + Number(p.tp)), 0), 120);
    if (p.door) for (const d of this.inRange(PodDoor)) void (d.density ? d.open(true) : d.close(true));
    if (p.drive) for (const m of this.inRange(MassDriver)) {
      m.power = this.connected?.power ?? m.power;
      m.drive();
    }
    return true;
  }
  /** process(): the launch timer counts down a second at a time */
  override process(seconds: number) {
    if (this.stat & (NOPOWER | BROKEN) || !this.timing) return undefined;
    this.lastTick += seconds;
    while (this.lastTick >= 1 && this.timing) {
      this.lastTick -= 1;
      if (this.time > 0) this.time = Math.round(this.time) - 1;
      else {
        this.alarm();
        this.time = 0;
        this.timing = false;
      }
    }
    return undefined;
  }
}

registerType("/obj/machinery/computer/pod", PodComputer);
