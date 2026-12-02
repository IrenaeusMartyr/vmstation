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
import { world } from "../../engine/world";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Effect } from "../effects/effects";
import { Living } from "../mobs/living";
import { GasMixture, standardAir, ONE_ATMOSPHERE, R_IDEAL_GAS_EQUATION, T20C, T0C, TCMB, MOLES_CELLSTANDARD, HAZARD_LOW_PRESSURE, GAS_PATHS, GASES, O2STANDARD, N2STANDARD } from "./gas";
import { SSair, airOf, returnAir } from "./air";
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
  /** blob_act(): the tank bursts, letting its air out */
  override blobAct(B: Atom | null): unknown {
    if (!B || B.loc !== this.loc) return undefined;
    const location = this.getTurf();
    if (location) airOf(location)?.merge(this.air);
    this.qdel();
    return undefined;
  }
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

/** atmosanalyzer_scan() (devices/scanners.dm): what a thing's return_analyzable_air() holds, node by node */
export function atmosanalyzerScan(user: Mob, target: Atom, silent = false): boolean {
  const T = target as Atom & { returnAnalyzableAir?(): GasMixture | GasMixture[] | null; air?: unknown };
  let mixture: GasMixture | GasMixture[] | null = T.returnAnalyzableAir?.() ?? null;
  // Tanks and other items not yet on return_analyzable_air() keep their gas in `air`
  if (!mixture && T.air instanceof GasMixture) mixture = T.air;
  if (!mixture && target.isTurf()) mixture = airOf(target);
  if (!mixture) return false;
  const name = escapeHtml(target.name);
  if (!silent && user instanceof Living) user.visibleMessage(`${escapeHtml(user.name)} has used the analyzer on ${name}.`, `<span class='notice'>You use the analyzer on ${name}.</span>`);
  user.toChat(`<span class='boldnotice'>Results of analysis of ${name}.</span>`);
  const airs = Array.isArray(mixture) ? mixture : [mixture];
  airs.forEach((air, i) => {
    if (airs.length > 1) user.toChat(`<span class='boldnotice'>Node ${i + 1}</span>`);
    const total = air.totalMoles();
    const r2 = (n: number) => Math.round(n * 100) / 100;
    if (total > 0) {
      const lines = [`<span class='notice'>Moles: ${r2(total)} mol</span>`, `<span class='notice'>Volume: ${air.volume} L</span>`, `<span class='notice'>Pressure: ${r2(air.pressure())} kPa</span>`];
      for (const [id, moles] of Object.entries(air.gases)) lines.push(`<span class='notice'>${escapeHtml(GASES[id]?.name ?? id)}: ${r2((moles / total) * 100)} % (${r2(moles)} mol)</span>`);
      lines.push(`<span class='notice'>Temperature: ${r2(air.temperature - T0C)} &deg;C (${r2(air.temperature)} K)</span>`);
      user.toChat(lines.join("<br>"));
    } else user.toChat(airs.length > 1 ? "<span class='notice'>This node is empty!</span>" : `<span class='notice'>${name} is empty!</span>`);
    const fusion = air.analyzerResults?.fusion;
    if (fusion) {
      user.toChat("<span class='boldnotice'>Large amounts of free neutrons detected in the air indicate that a fusion reaction took place.</span>");
      user.toChat(`<span class='notice'>Instability of the last fusion reaction: ${Math.round(fusion * 100) / 100}.</span>`);
    }
  });
  return true;
}
/** The ghost gas scan uses the same report */
export const gasScan = (user: Mob, target: Atom) => atmosanalyzerScan(user, target);

const HARDCODED_GASES = ["o2", "n2", "co2", "plasma"];

/** /obj/item/analyzer */
export class GasAnalyzer extends Item {
  override type = "/obj/item/analyzer";
  override toolBehaviour = "analyzer";
  cooldown = false;
  cooldownTime = 250;
  accuracy = 0;
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>Alt-click ${escapeHtml(this.name)} to activate the barometer function.</span>`);
    return l;
  }
  /** attack_self(): a quick read of the air around you */
  override attackSelf(user: Mob) {
    if (user.stat || (user as Mob & { eyeBlind?: number }).eyeBlind) return;
    const location = user.loc;
    if (!location?.isTurf()) return;
    const environment = returnAir(location);
    const pressure = environment.pressure();
    const total = environment.totalMoles();
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const lines = ["<span class='info'><B>Results:</B></span>"];
    lines.push(`<span class='${Math.abs(pressure - ONE_ATMOSPHERE) < 10 ? "info" : "alert"}'>Pressure: ${r2(pressure)} kPa</span>`);
    if (total) {
      const g = (id: string) => environment.gases[id] ?? 0;
      const conc = (id: string) => g(id) / total;
      lines.push(`<span class='${Math.abs(conc("n2") - N2STANDARD) < 20 ? "info" : "alert"}'>Nitrogen: ${r2(conc("n2") * 100)} % (${r2(g("n2"))} mol)</span>`);
      lines.push(`<span class='${Math.abs(conc("o2") - O2STANDARD) < 2 ? "info" : "alert"}'>Oxygen: ${r2(conc("o2") * 100)} % (${r2(g("o2"))} mol)</span>`);
      lines.push(`<span class='${conc("co2") > 0.01 ? "alert" : "info"}'>CO2: ${r2(conc("co2") * 100)} % (${r2(g("co2"))} mol)</span>`);
      lines.push(`<span class='${conc("plasma") > 0.005 ? "alert" : "info"}'>Plasma: ${r2(conc("plasma") * 100)} % (${r2(g("plasma"))} mol)</span>`);
      for (const id of Object.keys(environment.gases)) {
        if (HARDCODED_GASES.includes(id)) continue;
        lines.push(`<span class='alert'>${escapeHtml(GASES[id]?.name ?? id)}: ${r2(conc(id) * 100)} % (${r2(g(id))} mol)</span>`);
      }
      lines.push(`<span class='info'>Temperature: ${r2(environment.temperature - T0C)} &deg;C (${r2(environment.temperature)} K)</span>`);
    }
    user.toChat(lines.join("<br>"));
  }
  /** analyzer_act on objects (objs.dm): scan what's inside them */
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !target.isType("/obj")) return;
    atmosanalyzerScan(user, target);
  }
  /** AltClick(): the barometer predicts the next storm, outdoors */
  altClick(user: Mob) {
    if (!user.adjacent(this) || user.incapacitated()) return false;
    void this.barometer(user);
    return true;
  }
  private async barometer(user: Mob) {
    // Loaded here: the weather module pulls in the mobs, which load the atmos machinery
    const { SSweather } = await import("../weather");
    if (this.cooldown) return void user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s barometer function is preparing itself.</span>`);
    const T = user.getTurf();
    if (!T) return;
    this.playSound("sound/effects/pop.ogg", 100, false);
    if (!T.area.outdoors) return void user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s barometer function won't work indoors!</span>`);
    const ongoing = [...SSweather.active].find((w) => w.levels.includes(T.z) && w.areas.has(T.area) && w.stage !== 4);
    if (ongoing) {
      if (ongoing.stage === 2 || ongoing.stage === 3) return void user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s barometer function can't trace anything while the storm is ${ongoing.stage === 2 ? "already here!" : "winding down."}</span>`);
      user.toChat(`<span class='notice'>The next ${escapeHtml(ongoing.t.name)} will hit in ${this.butchertime(Math.max(0, (ongoing.nextHitTime ?? Date.now()) - Date.now()) / 100)}.</span>`);
      if (ongoing.t.aesthetic) user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s barometer function says that the next storm will breeze on by.</span>`);
    } else {
      const next = SSweather.nextRandom.get(T.z);
      const fixed = next ? (next - Date.now()) / 100 : -1;
      if (fixed < 0) user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s barometer function was unable to trace any weather patterns.</span>`);
      else user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s barometer function says a storm will land in approximately ${this.butchertime(fixed)}.</span>`);
    }
    this.cooldown = true;
    this.addTimer(() => {
      if (this.loc instanceof Living) this.loc.toChat(`<span class='notice'>${escapeHtml(this.name)}'s barometer function is ready!</span>`);
      this.playSound("sound/machines/click.ogg", 100, false);
      this.cooldown = false;
    }, this.cooldownTime);
  }
  /** butchertime(): an inaccurate analyzer rounds the time off */
  butchertime(amount: number) {
    if (!amount) return "";
    if (this.accuracy) {
      const inaccurate = Math.round(this.accuracy / 3);
      if (prob(50)) amount -= inaccurate;
      if (prob(50)) amount += inaccurate;
    }
    return displayTimeText(Math.max(1, amount));
  }
}
/** DisplayTimeText(): deciseconds as "1 minute and 5 seconds" */
function displayTimeText(ds: number) {
  const s = Math.round(ds / 10);
  const m = Math.floor(s / 60);
  const r = s % 60;
  const part = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (!m) return part(r, "second");
  return r ? `${part(m, "minute")} and ${part(r, "second")}` : part(m, "minute");
}

// ---- vents & scrubbers ----
/** level 1 = under the floor. Hidden until someone pulls up the tile, like the original hide() */
export function hideUnderfloor(o: Obj) {
  const t = o.getTurf() as Turf & { intact?: boolean };
  o.invisibility = t && t.intact && t.isType("/turf/open/floor") && !t.isType("/turf/open/floor/plating") ? 101 : 0;
}

// ---- alarms (the air alarm is in atmos/airalarm.ts) ----
// Using a welder/lighter on a tile with plasma starts a fire
world.events.on("heatSource", (t: Turf, temp: number) => SSair.hotspotExpose(t, temp));

registerType("/obj/item/tank", Tank);
registerType("/obj/item/analyzer", GasAnalyzer);
void SSobj;
void prob;
