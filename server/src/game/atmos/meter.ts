// Gas flow meters, ported from modules/atmospherics/machinery/other/meter.dm. A meter attaches to the pipe on its
// layer (or, as a turf meter, to the floor) and shows its pressure on the dial; examining it gives the exact
// reading, and the atmos loop meters broadcast their pressure to the monitoring consoles.
import { STAGE_FIVE } from "../../engine/singularity_stage";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Atom } from "../../engine/atom";
import { escapeHtml as e } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Machinery, BROKEN, NOPOWER, IDLE_POWER_USE } from "../machinery/machinery";
import { NODECONSTRUCT_1 } from "../machinery/construction";
import { ONE_ATMOSPHERE, T0C } from "./gas";
import { SSair, returnAir } from "./air";
import { Pipe, PIPING_LAYER_DEFAULT, PIPING_LAYER_P_X, PIPING_LAYER_P_Y } from "./atmosmachinery";
import { SSradio, Signal } from "../radio_frequency";

/** /obj/machinery/meter */
export class Meter extends Machinery {
  override type = "/obj/machinery/meter";
  override powerChannel = 3;
  override usePower = IDLE_POWER_USE;
  override idlePowerUsage = 2;
  override activePowerUsage = 4;
  override maxIntegrity = 150;
  frequency = 0;
  target: Atom | null = null;
  idTag = "";
  targetLayer = PIPING_LAYER_DEFAULT;

  override initialize() {
    super.initialize();
    this.armor = { melee: 0, bullet: 0, laser: 0, energy: 100, bomb: 0, bio: 100, rad: 100, fire: 40, acid: 0 };
    SSair.atmosMachinery.add(this);
    if (!this.target) this.reattachToLayer();
  }
  override destroy() {
    SSair.atmosMachinery.delete(this);
    this.target = null;
    super.destroy();
  }
  /** reattach_to_layer(): the pipe on our layer, preferring a visible one */
  reattachToLayer() {
    let candidate: Pipe | null = null;
    for (const pipe of this.getTurf()?.contents ?? []) {
      if (!(pipe instanceof Pipe) || pipe.pipingLayer !== this.targetLayer) continue;
      candidate = pipe;
      if (pipe.level === 2) break;
    }
    if (candidate) {
      this.target = candidate;
      this.setAttachLayer(candidate.pipingLayer);
    }
  }
  setAttachLayer(newLayer: number) {
    this.targetLayer = newLayer;
    this.pixelX = (this.targetLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_P_X;
    this.pixelY = (this.targetLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_P_Y;
  }
  targetAir() {
    const T = this.target as (Atom & { returnAir?(): ReturnType<typeof returnAir> | null }) | null;
    if (!T || T.destroyed) return null;
    if (T.isTurf()) return returnAir(T);
    return T.returnAir?.() ?? null;
  }
  processAtmos() {
    if (!this.target || this.target.destroyed) {
      this.iconState = "meterX";
      return 0;
    }
    if (this.stat & (BROKEN | NOPOWER)) {
      this.iconState = "meter0";
      return 0;
    }
    this.usePowerOnce(5);
    const environment = this.targetAir();
    if (!environment) {
      this.iconState = "meterX";
      return 0;
    }
    const p = environment.pressure();
    const A = ONE_ATMOSPHERE;
    if (p <= 0.15 * A) this.iconState = "meter0";
    else if (p <= 1.8 * A) this.iconState = `meter1_${Math.round(p / (A * 0.3) + 0.5)}`;
    else if (p <= 30 * A) this.iconState = `meter2_${Math.round(p / (A * 5) - 0.35) + 1}`;
    else if (p <= 59 * A) this.iconState = `meter3_${Math.round(p / (A * 5) - 6) + 1}`;
    else this.iconState = "meter4";
    if (this.frequency) SSradio.returnFrequency(this.frequency).postSignal(this, new Signal({ id_tag: this.idTag, device: "AM", pressure: Math.round(p), sigtype: "status" }));
    return undefined;
  }
  status() {
    if (!this.target) return "The connect error light is blinking.";
    const environment = this.targetAir();
    if (!environment) return "The sensor error light is blinking.";
    const r2 = (n: number) => Math.round(n * 100) / 100;
    return `The pressure gauge reads ${r2(environment.pressure())} kPa; ${r2(environment.temperature)} K (${r2(environment.temperature - T0C)}&deg;C).`;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.status());
    return l;
  }
  override async wrenchAct(user: Mob, I: Item) {
    user.toChat(`<span class='notice'>You begin to unfasten ${e(this.name)}...</span>`);
    if (await I.useTool(this, user, 4000, 50)) {
      user.visibleMessage(`${e(user.name)} unfastens ${e(this.name)}.`, `<span class='notice'>You unfasten ${e(this.name)}.</span>`, "<span class='italics'>You hear ratchet.</span>");
      this.deconstruct();
    }
    return true;
  }
  override deconstruct() {
    if (!(this.flags1 & NODECONSTRUCT_1)) world.spawn("/obj/item/pipe_meter", this.getTurf());
    this.qdel();
  }
  /** interact(): read the gauge */
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return true;
    user.toChat(this.status());
    return true;
  }
  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (currentSize >= STAGE_FIVE) this.deconstruct();
  }
}

/** meter/turf: reports the air of the tile it's on */
export class TurfMeter extends Meter {
  override type = "/obj/machinery/meter/turf";
  override reattachToLayer() {
    this.target = this.getTurf();
  }
}

registerType("/obj/machinery/meter", Meter);
registerType("/obj/machinery/meter/turf", TurfMeter);
