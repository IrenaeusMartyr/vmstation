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
import { prob, displayTimeText } from "../util";
import { addFingerprint } from "../forensics";
import { ChatType } from "@vmstation/shared";


function molesFor(pressure: number, volume: number, temp = T20C) {
  return (pressure * volume) / (R_IDEAL_GAS_EQUATION * temp);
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
    addFingerprint(this, user);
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
        // garbage_collect() has dropped the empty ones
        if (HARDCODED_GASES.includes(id) || g(id) <= 0) continue;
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
  override altClick(user: Mob) {
    if (!user.adjacent(this) || user.incapacitated()) return false;
    void this.barometer(user);
    return true;
  }
  private async barometer(user: Mob) {
    // Loaded here: the weather module pulls in the mobs, which load the atmos machinery
    const { SSweather, WeatherStage } = await import("../weather");
    if (this.cooldown) return void user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s barometer function is preparing itself.</span>`);
    const T = user.getTurf();
    if (!T) return;
    this.playSound("sound/effects/pop.ogg", 100, false);
    if (!T.area.outdoors) return void user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s barometer function won't work indoors!</span>`);
    const ongoing = [...SSweather.processing].find((W) => W.barometerPredictable && W.impactedZLevels.includes(T.z) && W.areaType === T.area.type && W.stage !== WeatherStage.End);
    if (ongoing) {
      if (ongoing.stage === WeatherStage.Main || ongoing.stage === WeatherStage.WindDown) return void user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s barometer function can't trace anything while the storm is ${ongoing.stage === WeatherStage.Main ? "already here!" : "winding down."}</span>`);
      user.toChat(`<span class='notice'>The next ${escapeHtml(ongoing.name)} will hit in ${this.butchertime(ongoing.nextHitTime - world.time)}.</span>`);
      if (ongoing.aesthetic) user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s barometer function says that the next storm will breeze on by.</span>`);
    } else {
      const next = SSweather.nextHitByZlevel.get(T.z);
      const fixed = next ? next - world.time : -1;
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
// ---- vents & scrubbers ----
/** level 1 = under the floor. Hidden until someone pulls up the tile, like the original hide() */
export function hideUnderfloor(o: Obj) {
  const t = o.getTurf() as Turf & { intact?: boolean };
  o.invisibility = t && t.intact && t.isType("/turf/open/floor") && !t.isType("/turf/open/floor/plating") ? 101 : 0;
}

// ---- alarms (the air alarm is in atmos/airalarm.ts) ----
// Using a welder/lighter on a tile with plasma starts a fire
world.events.on("heatSource", (t: Turf, temp: number) => SSair.hotspotExpose(t, temp));

registerType("/obj/item/analyzer", GasAnalyzer);
void SSobj;
void prob;
