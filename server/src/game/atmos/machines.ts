// Atmos stuff you can touch: tanks, canisters, vents, scrubbers, air alarms, fire alarms, analyzers.
//
// NOTE: the original had full pipe networks. We don't (yet). Vents and scrubbers act like the distro loop
// and waste loop are always hooked up and powered by the area. So: no power = no vents. Its close
// enough that a breached room refills once you patch it, which is what players actually notice
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import { Obj } from "../../engine/obj";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { nodesOf } from "./pipenet";
import { world } from "../../engine/world";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Effect } from "../effects/effects";
import { Firedoor } from "../machinery/doors";
import { Living } from "../mobs/living";
import { GasMixture, standardAir, ONE_ATMOSPHERE, R_IDEAL_GAS_EQUATION, T20C, T0C, TCMB, MOLES_CELLSTANDARD, HAZARD_LOW_PRESSURE, GAS_PATHS, GASES } from "./gas";
import { SSair, airOf } from "./air";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import type { UIHost } from "../ui";
import { openUI } from "../ui";
import { log, LogCategory } from "../../log";
import { prob } from "../util";
import { ChatType } from "@vmstation/shared";


function molesFor(pressure: number, volume: number, temp = T20C) {
  return (pressure * volume) / (R_IDEAL_GAS_EQUATION * temp);
}

// ---- tanks ----
export class Tank extends Item {
  override type = "/obj/item/tank";
  air = new GasMixture(70);
  volume = 70;
  distributePressure = ONE_ATMOSPHERE;

  override initialize() {
    super.initialize();
    this.air.volume = this.volume;
    this.fill();
  }

  /** The original did this in each subtype's New(). Hand ported here, same pressures */
  fill() {
    const v = this.volume;
    const t = this.type;
    if (t.includes("emergency_oxygen")) this.air.gases.o2 = molesFor(10 * ONE_ATMOSPHERE, v);
    else if (t.includes("/oxygen")) this.air.gases.o2 = molesFor(6 * ONE_ATMOSPHERE, v);
    else if (t.includes("plasmaman")) this.air.gases.plasma = molesFor(6 * ONE_ATMOSPHERE, v);
    else if (t.includes("/plasma")) this.air.gases.plasma = molesFor(3 * ONE_ATMOSPHERE, v);
    else if (t.includes("/air")) {
      const m = molesFor(6 * ONE_ATMOSPHERE, v);
      this.air.gases = { o2: m * 0.21, n2: m * 0.79 };
    } else if (t.includes("anesthetic")) {
      const m = molesFor(3 * ONE_ATMOSPHERE, v);
      this.air.gases = { o2: m * 0.65, n2o: m * 0.35 };
    } else if (t.includes("nitrogen")) this.air.gases.n2 = molesFor(6 * ONE_ATMOSPHERE, v);
  }

  override attackSelf(user: Mob) {
    (user as any).toggleInternals?.();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this)) l.push(`<span class='notice'>The pressure gauge reads ${this.air.pressure().toFixed(1)} kPa.</span>`);
    return l;
  }

  /** Original TANK_FRAGMENT_PRESSURE: past this the tank goes boom. Returns true if it did */
  checkStatus(): boolean {
    if (this.destroyed) return false;
    let p = this.air.pressure();
    if (p > 40 * ONE_ATMOSPHERE) {
      // Give the gas a chance to build up more pressure through reacting
      this.air.react();
      p = this.air.pressure();
      const range = (p - 40 * ONE_ATMOSPHERE) / (6 * ONE_ATMOSPHERE);
      const t = this.getTurf();
      log(LogCategory.Attack, `tank ruptured explosively at ${t?.x},${t?.y},${t?.z} pressure ${p.toFixed(0)}`);
      const host = this.loc && (this.loc as Atom).isType?.("/obj/item/transfer_valve") ? (this.loc as Atom) : null;
      this.qdel();
      host?.qdel();
      if (t) (world as any).explosion?.(t, Math.round(range * 0.25), Math.round(range * 0.5), Math.round(range), Math.round(range * 1.5));
      return true;
    }
    return false;
  }

  /** Original tank/process(): let the gas react, then see if it pops. Only runs while something is cooking */
  process() {
    if (this.destroyed) return PROCESS_KILL;
    const burned = this.air.react();
    if (this.checkStatus() || !burned) return PROCESS_KILL;
  }

  // ---- single tank bombs (original assembly/bomb.dm) ----
  /** Igniter + something, strapped to the tank */
  bombAssembly: Item | null = null;
  /** welded valve: ignites instead of just spraying gas */
  bombWelded = false;
  /** The igniter went off */
  ignite() {
    if (!this.bombWelded) return this.release();
    const air = this.air;
    const fuel = air.get("plasma") + air.get("o2") / 6;
    const temp = air.temperature;
    const t = this.getTurf();
    if (!t) return;
    const boom = (window: [number, number, number, number]) => (world as any).explosion?.(t, ...window);
    log(LogCategory.Attack, `tank bomb ignited at ${t.x},${t.y},${t.z} (${fuel.toFixed(1)} fuel moles, ${temp.toFixed(0)}K)`);
    const fizzle = () => {
      const g = airOf(t);
      if (g) g.merge(air.copy());
      world.events.emit("heatSource", t, 1000);
    };
    this.bombAssembly?.qdel();
    this.qdel();
    if (temp > T0C + 400) {
      const s = fuel / 15;
      if (s >= 1) boom([Math.round(s), Math.round(s * 2), Math.round(s * 3), Math.round(s * 4)]);
      else if (s >= 0.5) boom([0, 1, 2, 4]);
      else if (s >= 0.2) boom([-1, 0, 1, 2]);
      else fizzle();
    } else if (temp > T0C + 250) {
      const s = fuel / 20;
      if (s >= 1) boom([0, Math.round(s), Math.round(s * 2), Math.round(s * 3)]);
      else if (s >= 0.5) boom([-1, 0, 1, 2]);
      else fizzle();
    } else if (temp > T0C + 100) {
      const s = fuel / 25;
      if (s >= 1) boom([-1, 0, Math.round(s), Math.round(s * 3)]);
      else fizzle();
    } else fizzle();
  }
  /** Not welded: the gas just sprays out */
  release() {
    const t = this.getTurf();
    const g = airOf(t);
    if (g) g.merge(this.air.remove(this.air.totalMoles()));
    this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} hisses as its valve pops open!</span>`);
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/assembly_holder") && !this.bombAssembly) {
      const parts = item.contents.filter((c) => c.isType("/obj/item/assembly"));
      const igniters = parts.filter((c) => c.isType("/obj/item/assembly/igniter")).length;
      if (igniters !== 1) {
        user.toChat("<span class='warning'>The assembly needs exactly one igniter to rig a tank!</span>");
        return true;
      }
      if (!user.transferItemTo(item, this)) return true;
      this.bombAssembly = item;
      this.name = `${this.name} bomb`;
      log(LogCategory.Attack, `${user.ckey} rigged a tank bomb at ${this.x},${this.y},${this.z}`);
      user.toChat(`<span class='notice'>You attach ${escapeHtml(item.name)} to the tank.</span>`);
      return true;
    }
    if (this.bombAssembly && item.isTool("welder") && !this.bombWelded && (item as any).welding) {
      this.bombWelded = true;
      user.toChat(`<span class='notice'>A pressure hole has been bored to ${escapeHtml(this.name)}'s valve. It can now be ignited.</span>`);
      return true;
    }
    if (this.bombAssembly && item.isTool("wrench")) {
      const a = this.bombAssembly;
      this.bombAssembly = null;
      this.bombWelded = false;
      this.name = this.name.replace(/ bomb$/, "");
      a.forceMove(this.getTurf());
      user.toChat(`<span class='notice'>You disassemble the tank bomb.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
}

/** Shows what the air is like. Click a tile/canister/tank, or use in hand for your own tile */
/** atmosanalyzer_scan(): the gas inside something (a tank, a canister, a pipe). False if it holds none */
export function gasScan(user: Mob, target: Atom): boolean {
  const air = (target as { air?: unknown }).air;
  if (!(air instanceof GasMixture)) return false;
  const lines = [`<span class='boldnotice'>Results of analysis of ${escapeHtml(target.name)}.</span>`];
  const total = air.totalMoles();
  if (total > 0) {
    lines.push(`<span class='notice'>Moles: ${total.toFixed(2)} mol</span>`, `<span class='notice'>Volume: ${air.volume} L</span>`, `<span class='notice'>Pressure: ${air.pressure().toFixed(2)} kPa</span>`);
    for (const [id, moles] of Object.entries(air.gases)) if (moles > 0) lines.push(`<span class='notice'>${escapeHtml(GASES[id]?.name ?? id)}: ${((moles / total) * 100).toFixed(2)} % (${moles.toFixed(2)} mol)</span>`);
    lines.push(`<span class='notice'>Temperature: ${(air.temperature - T0C).toFixed(2)} &deg;C (${air.temperature.toFixed(2)} K)</span>`);
  } else lines.push(`<span class='notice'>${escapeHtml(target.name)} is empty!</span>`);
  user.toChat(lines.join("<br>"));
  return true;
}

export class GasAnalyzer extends Item {
  override type = "/obj/item/analyzer";
  override attackSelf(user: Mob) {
    const air = airOf(user.getTurf());
    this.report(user, air, "the area");
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    const air = (target as any).air instanceof GasMixture ? (target as any).air : target.isTurf() ? airOf(target) : null;
    if (air) this.report(user, air, target.name);
  }
  report(user: Mob, air: GasMixture | null, what: string) {
    if (!air) {
      user.toChat(`<span class='notice'>Results of analysis of ${escapeHtml(what)}: it's a vacuum.</span>`);
      return;
    }
    user.toChat(`<span class='notice'><b>Results of analysis of ${escapeHtml(what)}:</b><br>${air.describe().join("<br>")}</span>`);
  }
}

// ---- canisters ----
export class Canister extends Machinery implements UIHost {
  override type = "/obj/machinery/portable_atmospherics/canister";
  air = new GasMixture(1000);
  volume = 1000;
  filled = 0.5;
  maximumPressure = 9119.25;
  gasType: string | null = null;
  valveOpen = false;
  releasePressure = ONE_ATMOSPHERE;
  holding: Tank | null = null;
  uiKind = "canister";
  uiSize: [number, number] = [340, 300];
  uiWorksUnpowered = true;

  override initialize() {
    super.initialize();
    this.air.volume = this.volume;
    const g = this.gasType ? GAS_PATHS[this.gasType] : null;
    if (this.type.endsWith("/air")) {
      const m = molesFor(this.maximumPressure * this.filled, this.volume);
      this.air.gases = { o2: m * 0.21, n2: m * 0.79 };
    } else if (g) this.air.gases[g] = molesFor(this.maximumPressure * this.filled, this.volume);
    this.usePower = 0;
    this.updateIcon();
  }

  override powerChange() {}

  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.valveOpen) o.push({ icon: this.icon, state: "can-open", layer: 0.1 });
    const p = this.air.pressure();
    o.push({ icon: this.icon, state: p < 10 ? "can-o0" : p < 5 * ONE_ATMOSPHERE ? "can-o1" : p < 10 * ONE_ATMOSPHERE ? "can-o2" : "can-o3", layer: 0.2 });
    if (this.holding) o.push({ icon: this.icon, state: "can-open", layer: 0.3 });
    return o;
  }

  override process() {
    if (!this.valveOpen) return undefined;
    const target = this.holding ? this.holding.air : airOf(this.getTurf());
    const t = this.getTurf();
    if (!target && t) {
      // Venting into space. Bye bye gas
      this.air.removeRatio(0.25);
      this.updateIcon();
      return undefined;
    }
    if (!target) return undefined;
    const delta = this.releasePressure - target.pressure();
    if (delta > 0 && this.air.pressure() > 0) {
      const moles = Math.min(this.air.totalMoles(), (delta * target.volume) / (R_IDEAL_GAS_EQUATION * Math.max(this.air.temperature, 1)));
      target.merge(this.air.remove(moles));
      if (t && !this.holding) SSair.active.add(t as any);
      this.updateIcon();
    }
    return undefined;
  }

  override attackBy(item: Item, user: Mob) {
    if (item instanceof Tank && !this.holding) {
      if (!user.transferItemTo(item, this)) return true;
      this.holding = item;
      this.updateIcon();
      return true;
    }
    if (item.isTool("wrench")) {
      this.anchored = !this.anchored;
      item.playSound("sound/items/ratchet.ogg", 50, true);
      user.toChat(`<span class='notice'>You ${this.anchored ? "wrench" : "unwrench"} ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }

  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }

  uiData() {
    return {
      pressure: Math.round(this.air.pressure() * 10) / 10,
      releasePressure: Math.round(this.releasePressure),
      min: 10,
      max: 1013,
      valveOpen: this.valveOpen,
      holding: this.holding ? { name: this.holding.name, pressure: Math.round(this.holding.air.pressure()) } : null,
      contents: this.air.describe(),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "valve":
        this.valveOpen = !this.valveOpen;
        log(LogCategory.Game, `${user.ckey} ${this.valveOpen ? "opened" : "closed"} ${this.name} valve at ${this.x},${this.y} (${Object.keys(this.air.gases).join(",")})`);
        if (this.valveOpen && !this.holding && this.air.get("plasma") > 1) for (const a of world.players) if (a.isAdmin()) a.toChat(`<span class='adminnotice'>${escapeHtml(user.ckey ?? "?")} opened a plasma canister at ${escapeHtml(this.getTurf()?.area.name ?? "?")}</span>`, ChatType.Admin);
        this.updateIcon();
        return true;
      case "pressure":
        this.releasePressure = Math.max(10, Math.min(1013, Number(params.value) || ONE_ATMOSPHERE));
        return true;
      case "eject":
        if (this.holding) {
          const tank = this.holding;
          this.holding = null;
          tank.forceMove(this.getTurf());
          user.putInHands(tank);
          this.updateIcon();
        }
        return true;
    }
    return false;
  }
}

// ---- vents & scrubbers ----
/** level 1 = under the floor. Hidden until someone pulls up the tile, like the original hide() */
export function hideUnderfloor(o: Obj) {
  const t = o.getTurf() as Turf & { intact?: boolean };
  o.invisibility = t && t.intact && t.isType("/turf/open/floor") && !t.isType("/turf/open/floor/plating") ? 101 : 0;
}

// ---- vents and scrubbers (unary_devices/vent_pump.dm, vent_scrubber.dm) ----
export const EXT_BOUND = 1, INT_BOUND = 2;
export const FREQ_ATMOS_CONTROL = 1439;
/** The area's numbering of its vents and scrubbers: "Bar vent pump #2" (area/air_vent_names) */
function areaDeviceName(dev: Machinery & { idTag: string }, kind: "vent pump" | "air scrubber", existing: Set<string>) {
  const area = dev.getTurf()?.area;
  if (!area) return;
  if (!dev.idTag) dev.idTag = `${kind.replace(" ", "_")}_${dev.id}`;
  const list = (area as unknown as Record<string, string[]>)[kind === "vent pump" ? "airVentNames" : "airScrubNames"] ??= [];
  if (!list.includes(dev.idTag)) {
    list.push(dev.idTag);
    if (!existing.has(dev.name) || dev.name === "air vent" || dev.name === "air scrubber") dev.name = `${area.name} ${kind} #${list.length}`;
  }
}

export class VentPump extends Machinery {
  override type = "/obj/machinery/atmospherics/components/unary/vent_pump";
  welded = false;
  on = true;
  /** 1 = releasing (pipe to room), 0 = siphoning (room to pipe) */
  pumpDirection = 1;
  /** EXT_BOUND: don't fill the room past externalPressureBound. INT_BOUND: don't take the pipe below (or above) internalPressureBound */
  pressureChecks = EXT_BOUND;
  externalPressureBound = ONE_ATMOSPHERE;
  internalPressureBound = 0;
  /** Original id_tag, for the atmos tank consoles and the air alarm */
  idTag = "";
  frequency = FREQ_ATMOS_CONTROL;
  override initialize() {
    super.initialize();
    this.icon = "icons/obj/atmospherics/components/unary_devices";
    this.updateIcon();
    this.addTimer(() => this.frequency === FREQ_ATMOS_CONTROL && areaDeviceName(this, "vent pump", new Set()), 1);
  }
  override updateIconState() {
    if (this.welded) this.iconState = "vent_welded";
    else if (!this.on || this.stat & (NOPOWER | BROKEN)) this.iconState = "vent_off";
    else this.iconState = this.pumpDirection ? "vent_out" : "vent_in";
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  /** process_atmos() */
  override process() {
    super.process(2);
    if (this.stat & (NOPOWER | BROKEN)) return undefined;
    const line = nodesOf(this)[0];
    // No pipe, no vent
    if (!line) this.on = false;
    if (!this.on || this.welded || !line) return undefined;
    const t = this.getTurf();
    const env = airOf(t);
    if (!t || !env) return undefined;
    const envP = env.pressure();
    const pipe = line.air;
    if (this.pumpDirection) {
      let delta = 10000;
      if (this.pressureChecks & EXT_BOUND) delta = Math.min(delta, this.externalPressureBound - envP);
      if (this.pressureChecks & INT_BOUND) delta = Math.min(delta, pipe.pressure() - this.internalPressureBound);
      if (delta > 0 && pipe.temperature > 0) {
        const moles = (delta * env.volume) / (pipe.temperature * R_IDEAL_GAS_EQUATION);
        env.merge(pipe.remove(moles));
        SSair.active.add(t as never);
      }
    } else {
      let delta = 10000;
      if (this.pressureChecks & EXT_BOUND) delta = Math.min(delta, envP - this.externalPressureBound);
      if (this.pressureChecks & INT_BOUND) delta = Math.min(delta, this.internalPressureBound - pipe.pressure());
      if (delta > 0 && env.temperature > 0) {
        const moles = (delta * pipe.volume) / (env.temperature * R_IDEAL_GAS_EQUATION);
        pipe.merge(env.remove(moles));
        SSair.active.add(t as never);
      }
    }
    return undefined;
  }
  /** receive_signal(): what an air alarm (or anything on the frequency) tells it */
  command(data: Record<string, unknown>) {
    if (this.stat & (NOPOWER | BROKEN)) return;
    const num = (v: unknown) => Number(v) || 0;
    const clampP = (v: number) => Math.max(0, Math.min(ONE_ATMOSPHERE * 50, v));
    if ("purge" in data) {
      this.pressureChecks &= ~EXT_BOUND;
      this.pumpDirection = 0;
    }
    if ("stabilize" in data) {
      this.pressureChecks |= EXT_BOUND;
      this.pumpDirection = 1;
    }
    if ("power" in data) this.on = !!num(data.power);
    if ("power_toggle" in data) this.on = !this.on;
    if ("checks" in data) this.pressureChecks = num(data.checks);
    if ("checks_toggle" in data) this.pressureChecks = this.pressureChecks ? 0 : 3;
    if ("direction" in data) this.pumpDirection = num(data.direction);
    if ("set_internal_pressure" in data) this.internalPressureBound = clampP(num(data.set_internal_pressure));
    if ("set_external_pressure" in data) this.externalPressureBound = clampP(num(data.set_external_pressure));
    if ("reset_external_pressure" in data) this.externalPressureBound = ONE_ATMOSPHERE;
    if ("reset_internal_pressure" in data) this.internalPressureBound = 0;
    if ("adjust_internal_pressure" in data) this.internalPressureBound = clampP(this.internalPressureBound + num(data.adjust_internal_pressure));
    if ("adjust_external_pressure" in data) this.externalPressureBound = clampP(this.externalPressureBound + num(data.adjust_external_pressure));
    this.updateIcon();
  }
  async welderAct(user: Mob, tool: Item) {
    if (!(tool as any).isOn?.()) return false;
    user.toChat("<span class='notice'>You begin welding the vent...</span>");
    if (!(await tool.useTool(this, user, 20, 50))) return true;
    this.welded = !this.welded;
    user.visibleMessage(this.welded ? `${escapeHtml(user.name)} welds the vent shut.` : `${escapeHtml(user.name)} unwelded the vent.`, this.welded ? "<span class='notice'>You weld the vent shut.</span>" : "<span class='notice'>You unweld the vent.</span>");
    this.updateIcon();
    return true;
  }
}

/** gas_id2path: the scrubber's filter list holds gas ids ("co2") */
const toGasId = (g: string) => GAS_PATHS[g] ?? g;

export class Scrubber extends Machinery {
  override type = "/obj/machinery/atmospherics/components/unary/vent_scrubber";
  welded = false;
  on = true;
  /** SCRUBBING 1, or 0 to siphon everything */
  scrubbing = 1;
  filterTypes: string[] = ["co2"];
  volumeRate = 200;
  /** Acts on the tiles around it too */
  widenet = 0;
  idTag = "";
  frequency = FREQ_ATMOS_CONTROL;
  override initialize() {
    super.initialize();
    this.filterTypes = (this.filterTypes ?? []).map((g) => toGasId(String((g as unknown as { $type?: string })?.$type ?? g)));
    this.icon = "icons/obj/atmospherics/components/unary_devices";
    this.updateIcon();
    this.addTimer(() => this.frequency === FREQ_ATMOS_CONTROL && areaDeviceName(this, "air scrubber", new Set()), 1);
  }
  override updateIconState() {
    if (this.welded) this.iconState = "scrub_welded";
    else if (!this.on || this.stat & (NOPOWER | BROKEN)) this.iconState = "scrub_off";
    else this.iconState = this.scrubbing ? (this.widenet ? "scrub_wide" : "scrub_on") : "scrub_purge";
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  /** process_atmos(): scrub its own tile, and the tiles around it with widenet */
  override process() {
    super.process(2);
    if (this.welded || !this.on || this.stat & (NOPOWER | BROKEN)) return undefined;
    const t = this.getTurf();
    const line = nodesOf(this)[0];
    if (!t || !line) return undefined;
    this.scrub(t, line.air);
    if (this.widenet) for (const n of world.neighbours(t, true)) if (!n.density) this.scrub(n, line.air);
    return undefined;
  }
  scrub(tile: Turf, pipe: GasMixture) {
    const env = airOf(tile);
    if (!env || pipe.pressure() >= 50 * ONE_ATMOSPHERE) return;
    if (this.scrubbing) {
      if (!this.filterTypes.some((g) => env.get(g) > 0)) return;
      const removed = env.remove(Math.min(1, this.volumeRate / env.volume) * env.totalMoles());
      const out = new GasMixture(removed.volume);
      out.temperature = removed.temperature;
      for (const g of this.filterTypes) {
        const n = removed.get(g);
        if (n <= 0) continue;
        out.set(g, n);
        removed.set(g, 0);
      }
      pipe.merge(out);
      env.merge(removed);
    } else pipe.merge(env.remove(env.totalMoles() * (this.volumeRate / env.volume)));
    SSair.active.add(tile as never);
  }
  command(data: Record<string, unknown>) {
    if (this.stat & (NOPOWER | BROKEN)) return;
    const num = (v: unknown) => Number(v) || 0;
    if ("power" in data) this.on = !!num(data.power);
    if ("power_toggle" in data) this.on = !this.on;
    if ("widenet" in data) this.widenet = num(data.widenet);
    if ("toggle_widenet" in data) this.widenet = this.widenet ? 0 : 1;
    if ("scrubbing" in data) this.scrubbing = num(data.scrubbing);
    if ("toggle_scrubbing" in data) this.scrubbing = this.scrubbing ? 0 : 1;
    if ("toggle_filter" in data) {
      const g = toGasId(String(data.toggle_filter));
      this.filterTypes = this.filterTypes.includes(g) ? this.filterTypes.filter((x) => x !== g) : [...this.filterTypes, g];
    }
    if (Array.isArray(data.set_filters)) this.filterTypes = data.set_filters.map((g) => toGasId(String(g)));
    this.updateIcon();
  }
  async welderAct(user: Mob, tool: Item) {
    if (!(tool as any).isOn?.()) return false;
    user.toChat("<span class='notice'>Now welding the scrubber.</span>");
    if (!(await tool.useTool(this, user, 20, 50))) return true;
    this.welded = !this.welded;
    user.visibleMessage(`${escapeHtml(user.name)} ${this.welded ? "welds the scrubber shut" : "unwelds the scrubber"}.`);
    this.updateIcon();
    return true;
  }
}

/** Pipes and the rest of the atmos machinery (the ones without their own class) */
export class AtmosMachinery extends Machinery {
  override type = "/obj/machinery/atmospherics";
  level = 2;
  override initialize() {
    super.initialize();
    this.usePower = 0;
    // Only pipes hide under floor tiles, vents and scrubbers stay visible. Same as the original hide()
    if (this.level === 1 && this.type.includes("/pipe")) hideUnderfloor(this);
  }
  override powerChange() {}
}

// ---- alarms (the air alarm is in atmos/airalarm.ts) ----
export class FireAlarm extends Machinery {
  override type = "/obj/machinery/firealarm";
  detecting = true;
  override updateIconState() {
    const area = this.getTurf()?.area;
    this.iconState = this.stat & NOPOWER ? "firep" : area?.fireAlarm ? "fire1" : "fire0";
    this.lightRange = area?.fireAlarm && !(this.stat & NOPOWER) ? 3 : 0;
  }
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  override attackHand(user: Mob) {
    const area = this.getTurf()?.area;
    if (!area || this.stat & NOPOWER) return false;
    this.setAlarm(!area.fireAlarm, user);
    return true;
  }
  setAlarm(on: boolean, user: Mob | null) {
    const area = this.getTurf()?.area;
    if (!area) return;
    area.fireAlarm = on;
    log(LogCategory.Game, `${user?.ckey ?? "auto"} ${on ? "triggered" : "reset"} fire alarm in ${area.name}`);
    for (const t of area.turfs) for (const c of t.contents) {
      if (c instanceof Firedoor && on) c.emergencyClose();
      if (c instanceof FireAlarm) c.updateIcon();
    }
    if (on) this.playSound("sound/machines/alarm.ogg", 30, false);
  }
  override fireAct(temp: number) {
    if (this.detecting && temp > T0C + 200) {
      const area = this.getTurf()?.area;
      if (area && !area.fireAlarm) this.setAlarm(true, null);
    }
  }
}

/** The fire. a little effect that sits on hot tiles */
export class Hotspot extends Effect {
  override type = "/obj/effect/hotspot";
  override initialize() {
    super.initialize();
    this.icon = "icons/effects/fire";
    this.iconState = "1";
    this.lightRange = 3;
    this.lightColor = "#ff9030";
    this.layer = 5;
    this.mouseOpacity = 0;
  }
  override crossed(thing: import("../../engine/movable").Movable) {
    if (thing instanceof Living) {
      thing.adjustFireStacks(1);
      thing.igniteMob();
    }
  }
}

// Using a welder/lighter on a tile with plasma starts a fire
world.events.on("heatSource", (t: Turf, temp: number) => SSair.hotspotExpose(t, temp));

registerType("/obj/item/tank", Tank);
registerType("/obj/item/analyzer", GasAnalyzer);
registerType("/obj/machinery/portable_atmospherics/canister", Canister);
registerType("/obj/machinery/atmospherics", AtmosMachinery);
registerType("/obj/machinery/atmospherics/components/unary/vent_pump", VentPump);
registerType("/obj/machinery/atmospherics/components/unary/vent_scrubber", Scrubber);
registerType("/obj/machinery/firealarm", FireAlarm);
registerType("/obj/effect/hotspot", Hotspot);
void SSobj;
void prob;
