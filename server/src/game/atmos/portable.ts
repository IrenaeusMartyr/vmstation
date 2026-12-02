// Portable pumps and scrubbers (and the huge stationary scrubbers). Wheel them around, plug a tank in, or wrench
// them onto a connector port. Ported from atmospherics/machinery/portable/pump.dm + scrubber.dm
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { GasMixture, ONE_ATMOSPHERE, R_IDEAL_GAS_EQUATION, GAS_PATHS } from "./gas";
import { Tank } from "./machines";
import { SSair, airOf } from "./air";
import { OpenTurf } from "../turfs/turfs";
import { openUI, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";

const PUMP_MAX = ONE_ATMOSPHERE * 25;
const PUMP_MIN = ONE_ATMOSPHERE / 10;

/** Move gas from a to b until b hits the target pressure (the original binary pump in a box) */
function pumpGas(from: GasMixture, to: GasMixture, target: number): boolean {
  const delta = target - to.pressure();
  if (delta <= 0.01 || from.totalMoles() <= 0 || from.temperature <= 0) return false;
  const moles = Math.min(from.totalMoles(), (delta * to.volume) / (R_IDEAL_GAS_EQUATION * from.temperature));
  to.merge(from.remove(moles));
  return true;
}

abstract class PortableAtmos extends Machinery implements UIHost {
  air = new GasMixture(1000);
  volume = 1000;
  on = false;
  holding: Tank | null = null;
  uiKind = "portableatmos";
  uiSize: [number, number] = [340, 330];
  uiWorksUnpowered = true;
  abstract base: string;
  override initialize() {
    super.initialize();
    this.air.volume = this.volume;
    this.usePower = 0;
    this.updateIcon();
  }
  override powerChange() {}
  /** Wrenched down onto a connector port? (the port itself does the sharing, see PortablesConnector) */
  connected() {
    return this.anchored && !!this.getTurf()?.contents.some((c) => c.isType("/obj/machinery/atmospherics/components/unary/portables_connector"));
  }
  override updateIconState() {
    this.iconState = `${this.base}:${this.on ? 1 : 0}`;
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Tank) {
      const old = this.holding;
      if (!user.transferItemTo(item, this)) return true;
      this.holding = item;
      if (old) {
        old.forceMove(this.getTurf());
        user.putInHands(old);
      }
      user.toChat(`<span class='notice'>You ${old ? "swap" : "insert"} ${escapeHtml(item.name)} ${old ? "into" : "in"} ${escapeHtml(this.name)}.</span>`);
      this.updateIcon();
      return true;
    }
    if (item.isTool("wrench") && !this.isType("/obj/machinery/portable_atmospherics/scrubber/huge")) {
      this.anchored = !this.anchored;
      item.playSound("sound/items/ratchet.ogg", 50, true);
      user.toChat(`<span class='notice'>You ${this.anchored ? "fasten" : "unfasten"} ${escapeHtml(this.name)}${this.connected() ? " to the port" : ""}.</span>`);
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  eject(user: Mob) {
    if (!this.holding) return;
    const t = this.holding;
    this.holding = null;
    t.forceMove(this.getTurf());
    user.putInHands(t);
    this.updateIcon();
  }
  baseData() {
    return {
      on: this.on,
      connected: this.connected(),
      pressure: Math.round(this.air.pressure() * 10) / 10,
      holding: this.holding ? { name: this.holding.name, pressure: Math.round(this.holding.air.pressure() * 10) / 10 } : null,
    };
  }
  abstract uiData(user: Mob): unknown;
  uiAct(user: Mob, action: string, params: Record<string, unknown>): boolean | void {
    if (action === "power") {
      this.on = !this.on;
      log(LogCategory.Game, `${user.ckey} turned ${this.on ? "on" : "off"} ${this.name} at ${this.x},${this.y},${this.z}`);
      this.updateIcon();
      return true;
    }
    if (action === "eject") return this.eject(user), true;
    return this.act(user, action, params);
  }
  abstract act(user: Mob, action: string, params: Record<string, unknown>): boolean | void;
}

export class PortablePump extends PortableAtmos {
  override type = "/obj/machinery/portable_atmospherics/pump";
  base = "psiphon";
  /** "out" = pump contents into the room/tank, "in" = suck the room/tank into the pump */
  direction: "in" | "out" = "out";
  targetPressure = ONE_ATMOSPHERE;
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.holding) o.push({ icon: this.icon, state: "siphon-open" });
    if (this.connected()) o.push({ icon: this.icon, state: "siphon-connector" });
    return o;
  }
  override process() {
    if (!this.on) return;
    const t = this.getTurf();
    const room = airOf(t);
    // Original wiring: with a tank in, the pump works between itself and the tank instead of the room
    const [from, to] = this.direction === "out" ? [this.holding ? this.holding.air : this.air, this.holding ? this.air : room] : [this.holding ? this.air : room, this.holding ? this.holding.air : this.air];
    if (!from || !to) return;
    if (pumpGas(from, to, this.targetPressure) && t && !this.holding) if (t instanceof OpenTurf) SSair.addToActive(t);
  }
  uiData() {
    return { kind: "pump", ...this.baseData(), direction: this.direction, targetPressure: Math.round(this.targetPressure), min: Math.round(PUMP_MIN), max: Math.round(PUMP_MAX) };
  }
  act(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "direction") {
      this.direction = this.direction === "out" ? "in" : "out";
      return true;
    }
    if (action === "pressure") {
      this.targetPressure = Math.max(PUMP_MIN, Math.min(PUMP_MAX, Number(params.value) || ONE_ATMOSPHERE));
      return true;
    }
    void user;
  }
}

export class PortableScrubber extends PortableAtmos {
  override type = "/obj/machinery/portable_atmospherics/scrubber";
  base = "pscrubber";
  volumeRate = 1000;
  /** Original scrubbing list */
  scrubbing = new Set(["plasma", "co2", "n2o", "bz", "no2", "tritium", "nob", "water_vapor"]);
  override initialize() {
    super.initialize();
    // The typetree hands us the original list of gas paths. We talk in gas ids
    this.scrubbing = new Set([...this.scrubbing].map((g) => GAS_PATHS[g] ?? g));
    if (this.isType("/obj/machinery/portable_atmospherics/scrubber/huge")) {
      this.base = "scrubber";
      this.volumeRate = 1500;
      this.volume = this.air.volume = 50000;
      this.updateIcon();
    }
  }
  override updateIconState() {
    this.iconState = `${this.base}:${this.on ? 1 : 0}`;
  }
  override buildOverlays(): Overlay[] {
    if (this.base === "scrubber") return [];
    const o: Overlay[] = [];
    if (this.holding) o.push({ icon: this.icon, state: "scrubber-open" });
    if (this.connected()) o.push({ icon: this.icon, state: "scrubber-connector" });
    return o;
  }
  /** Pull a slice of the mixture and keep the gases we filter for */
  scrub(mixture: GasMixture | null) {
    if (!mixture || this.air.pressure() >= 9119) return;
    const n = Math.min(1, this.volumeRate / mixture.volume) * mixture.totalMoles();
    if (n <= 0) return;
    const slice = mixture.remove(n);
    const keep = new GasMixture(slice.volume);
    keep.temperature = slice.temperature;
    for (const [g, m] of Object.entries(slice.gases)) if (this.scrubbing.has(g)) {
      keep.gases[g] = m;
      delete slice.gases[g];
    }
    (this.holding ? this.holding.air : this.air).merge(keep);
    mixture.merge(slice);
  }
  override process() {
    const huge = this.base === "scrubber";
    if (huge && (!this.anchored && !this.isType("/obj/machinery/portable_atmospherics/scrubber/huge/movable") || this.stat & (NOPOWER | BROKEN))) {
      if (this.on) {
        this.on = false;
        this.updateIcon();
      }
    }
    if (!this.on) return;
    const t = this.getTurf();
    if (this.holding) this.scrub(this.holding.air);
    else {
      this.scrub(airOf(t));
      if (huge && t) for (const n of world.neighbours(t, true)) if (!n.density) this.scrub(airOf(n));
    }
    if (t) if (t instanceof OpenTurf) SSair.addToActive(t);
  }
  uiData() {
    return { kind: "scrubber", ...this.baseData(), filters: Object.values(GAS_PATHS).filter((v, i, a) => a.indexOf(v) === i && v !== "o2" && v !== "n2").map((g) => ({ id: g, on: this.scrubbing.has(g) })) };
  }
  act(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "toggle_filter") {
      const g = String(params.gas);
      if (this.scrubbing.has(g)) this.scrubbing.delete(g);
      else this.scrubbing.add(g);
      return true;
    }
    void user;
  }
}

registerType("/obj/machinery/portable_atmospherics/pump", PortablePump);
registerType("/obj/machinery/portable_atmospherics/scrubber", PortableScrubber);
