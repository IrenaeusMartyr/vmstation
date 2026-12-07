// Station goals, from code/modules/station_goals/station_goal.dm and shield.dm. Each round Central Command hands
// the station one big project: build the Bluespace Artillery, fill a DNA Vault, or ring the station with meteor
// shield satellites. The goal's parts become orderable at cargo, and the round end report says how it went.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { Machinery } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { openUI } from "../ui";
import { priorityAnnounce } from "../announce";
import { printCommandReport } from "../machinery/comms";
import { specialEnabled } from "../cargo/cargo";
import { meteors } from "../gamemodes/meteor";
import { eventWeightMods } from "../events/events";
import { beam } from "../effects/beam";
import { log, LogCategory } from "../../log";
import { pick, rand } from "../util";

const PHONETIC = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliet", "Kilo", "Lima", "Mike", "November", "Oscar", "Papa", "Quebec", "Romeo", "Sierra", "Tango", "Uniform", "Victor", "Whiskey", "X-ray", "Yankee", "Zulu"];
const ROMAN: [number, string][] = [[50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
function roman(n: number) {
  let s = "";
  for (const [v, r] of ROMAN) while (n >= v) (s += r), (n -= v);
  return s;
}

/** getline(): the turfs on a straight line between two turfs, both ends included */
export function getLine(a: Turf, b: Turf): Turf[] {
  const out: Turf[] = [];
  let x0 = a.x, y0 = a.y;
  const dx = Math.abs(b.x - x0), dy = Math.abs(b.y - y0);
  const sx = x0 < b.x ? 1 : -1, sy = y0 < b.y ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    const t = world.turfAt(x0, y0, a.z);
    if (t) out.push(t);
    if (x0 === b.x && y0 === b.y) break;
    const e2 = err * 2;
    if (e2 > -dy) (err -= dy), (x0 += sx);
    if (e2 < dx) (err += dx), (y0 += sy);
  }
  return out;
}

/** /datum/station_goal */
export abstract class StationGoal {
  abstract name: string;
  weight = 1;
  /** Config tags of the modes this goal never comes up in */
  gamemodeBlacklist: string[] = [];
  completed = false;
  /** The cargo packs the goal unlocks */
  packs: string[] = [];
  abstract getReport(): string;
  /** on_report(): unlock the goal's crates */
  onReport() {
    for (const p of this.packs) specialEnabled.add(p);
  }
  sendReport() {
    priorityAnnounce(`Priority Nanotrasen directive received. Project "${this.name}" details inbound.`, "Incoming Priority Message", "sound/ai/commandreport");
    printCommandReport(this.getReport(), `Nanotrasen Directive ${pick(PHONETIC)} ${roman(rand(1, 50))}`, false);
    this.onReport();
  }
  checkCompletion(): boolean {
    return this.completed;
  }
  getResult() {
    return this.checkCompletion() ? `<li>${e(this.name)} :  <span class='greentext'>Completed!</span></li>` : `<li>${e(this.name)} : <span class='redtext'>Failed!</span></li>`;
  }
}

/** Every kind of goal, registered by the files that define them */
export const GOAL_TYPES: (new () => StationGoal)[] = [];
/** SSticker.mode.station_goals */
export const stationGoals: StationGoal[] = [];
export function goalOf<T extends StationGoal>(cls: new () => T): T | null {
  return (stationGoals.find((g) => g instanceof cls) as T | undefined) ?? null;
}

/** STATION_GOAL_BUDGET */
const STATION_GOAL_BUDGET = 1;

/** generate_station_goals(): pick until the budget is spent */
export function generateStationGoals() {
  stationGoals.length = 0;
  const possible = [...GOAL_TYPES];
  let weights = 0;
  while (possible.length && weights < STATION_GOAL_BUDGET) {
    const picked = possible.splice(Math.floor(Math.random() * possible.length), 1)[0];
    const g = new picked();
    weights += g.weight;
    stationGoals.push(g);
  }
}

world.events.on("roundStart", async () => {
  specialEnabled.clear();
  const mode = (await import("../ticker")).SSticker.mode?.name;
  // extended/announced: every goal at once, and Central Command says there's nothing to worry about
  if (mode === "extended") {
    stationGoals.length = 0;
    for (const G of GOAL_TYPES) {
      const g = new G();
      stationGoals.push(g);
      g.onReport();
    }
    setTimeout(() => priorityAnnounce("Thanks to the tireless efforts of our security and intelligence divisions, there are currently no credible threats to the station. All station construction projects have been authorized. Have a secure shift!", "Security Report", "sound/ai/commandreport"), rand(600, 1800) * 100);
    return;
  }
  generateStationGoals();
  // send_intercept(): the goals arrive with Central Command's status summary a little into the round
  setTimeout(() => {
    if (!stationGoals.length) return;
    let text = "<b>Special Orders for the station:</b>";
    for (const g of stationGoals) {
      g.onReport();
      text += `<hr>${g.getReport().replace(/\n/g, "<br>")}`;
    }
    printCommandReport(text, "Central Command Status Summary", false);
    priorityAnnounce("A summary has been copied and printed to all communications consoles.", "Enemy communication intercepted. Security level elevated.", "sound/ai/intercept");
  }, rand(600, 1800) * 100);
});

world.events.on("roundEndReport", (out: string[]) => {
  if (!stationGoals.length) return;
  out.push(`<b>The station goals were:</b><ul>${stationGoals.map((g) => g.getResult()).join("")}</ul>`);
});

// ---- the meteor shield (shield.dm) ----
export class StationShieldGoal extends StationGoal {
  name = "Station Shield";
  coverageGoal = 500;
  override packs = ["/datum/supply_pack/engineering/shield_sat", "/datum/supply_pack/engineering/shield_sat_control"];
  getReport() {
    return `The station is located in a zone full of space debris.
We have a prototype shielding system you must deploy to reduce collision-related accidents.

You can order the satellites and control systems at cargo.`;
  }
  override checkCompletion() {
    return super.checkCompletion() || shieldCoverage() >= this.coverageGoal;
  }
}
GOAL_TYPES.push(StationShieldGoal);

/** get_coverage(): every turf within range of an active satellite on the station level */
export function shieldCoverage() {
  const covered = new Set<unknown>();
  for (const s of world.instancesOf(MeteorShieldSatellite)) {
    if (!s.active || s.z !== world.stationZ) continue;
    const t = s.getTurf();
    if (t) for (const x of world.turfsInRange(t, s.killRange)) covered.add(x);
  }
  return covered.size;
}

let satId = 0;
export class Satellite extends Machinery {
  override type = "/obj/machinery/satellite";
  override anchored = false;
  override density = true;
  mode = "NTPROBEV0.8";
  active = false;
  satId = satId++;
  override attackHand(user: Mob) {
    this.toggle(user);
    return true;
  }
  toggle(user: Mob | null) {
    const t = this.getTurf();
    if (!this.active && !t?.isType("/turf/open/space")) {
      user?.toChat(`<span class='warning'>You can only activate ${e(this.name)} in space.</span>`);
      return false;
    }
    user?.toChat(`<span class='notice'>You ${this.active ? "deactivate" : "activate"} ${e(this.name)}.</span>`);
    this.active = !this.active;
    this.anchored = this.active;
    this.pixelY = this.active ? 2 : 0;
    this.updateIcon();
    return true;
  }
  override updateIconState() {
    this.iconState = this.active ? "sat_active" : "sat_inactive";
  }
  override attackBy(item: Item, user: Mob) {
    if (item.toolBehaviour === "multitool") {
      user.toChat(`<span class='notice'>// NTSAT-${this.satId} // Mode : ${this.active ? "PRIMARY" : "STANDBY"} //${this.emagged ? "DEBUG_MODE //" : ""}</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
}

const METEOR_WAVE = "/datum/round_event_control/meteor_wave";
function changeMeteorChance(mod: number) {
  eventWeightMods.set(METEOR_WAVE, (eventWeightMods.get(METEOR_WAVE) ?? 1) * mod);
}

export class MeteorShieldSatellite extends Satellite {
  override type = "/obj/machinery/satellite/meteor_shield";
  override mode = "M-SHIELD";
  killRange = 14;
  override initialize() {
    super.initialize();
    this.addTimer(() => this.tick(), 2);
  }
  /** process() at speed_process: shoot down meteors in sight */
  tick() {
    if (this.destroyed) return;
    this.addTimer(() => this.tick(), 2);
    if (!this.active) return;
    for (const m of [...meteors]) {
      if (m.destroyed || m.z !== this.z || Math.max(Math.abs(m.x - this.x), Math.abs(m.y - this.y)) > this.killRange) continue;
      if (!this.emagged && this.spaceLos(m)) {
        const mt = m.getTurf();
        if (mt) beam(this, mt, "sat_beam", "icons/effects/beam.dmi", 5, this.killRange);
        m.qdel();
      }
    }
  }
  /** space_los(): nothing but space between us and the meteor */
  spaceLos(m: { x: number; y: number }) {
    const a = this.getTurf();
    const b = world.turfAt(m.x, m.y, this.z);
    if (!a || !b) return false;
    for (const t of getLine(a, b)) if (!t.isType("/turf/open/space")) return false;
    return true;
  }
  override toggle(user: Mob | null) {
    if (!super.toggle(user)) return false;
    if (this.emagged) changeMeteorChance(this.active ? 2 : 0.5);
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    user?.toChat("<span class='notice'>You access the satellite's debug mode, increasing the chance of meteor strikes.</span>");
    if (this.active) changeMeteorChance(2);
    log(LogCategory.Game, `${user?.ckey} emagged a meteor shield satellite`);
    return true;
  }
  override destroy() {
    if (this.active && this.emagged) changeMeteorChance(0.5);
    super.destroy();
  }
}

/** The satellite control console */
export class SatControl extends Computer {
  override type = "/obj/machinery/computer/sat_control";
  uiKind = "browse";
  uiSize: [number, number] = [400, 305];
  notice = "";
  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    const link = (label: string, id: number) => `<a href='#' data-act='toggle' data-p='${e(JSON.stringify({ id }))}'>${label}</a>`;
    let html = "<h3>Satellite Network Control</h3>";
    for (const s of world.instancesOf(Satellite)) html += `#${s.satId} ${e(s.mode)} - ${s.active ? "<span style='color:#5f5'>Active</span>" : "<span style='color:#f55'>Inactive</span>"} ${link(s.active ? "Deactivate" : "Activate", s.satId)}<br>`;
    if (this.notice) html += `<hr>${e(this.notice)}`;
    const g = goalOf(StationShieldGoal);
    if (g) html += `<hr>Meteor shield coverage: ${shieldCoverage()} / ${g.coverageGoal}`;
    return { html };
  }
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "toggle") return false;
    for (const s of world.instancesOf(Satellite)) if (s.satId === Number(params.id) && s.z === this.z) s.toggle(null);
    return true;
  }
}

registerType("/obj/machinery/satellite", Satellite);
registerType("/obj/machinery/satellite/meteor_shield", MeteorShieldSatellite);
registerType("/obj/machinery/computer/sat_control", SatControl);
