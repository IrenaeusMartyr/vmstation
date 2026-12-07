// SSshuttle: loads the roundstart shuttles and runs the emergency shuttle timeline.
// IDLE (at centcom) -> CALLED (10 min) -> DOCKED at the station (3 min) -> ESCAPE (2 min in hyperspace) -> round over
import { Subsystem, Master } from "../../controllers/master";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { Shuttle, DockingPort, docks, hyperspaceSound } from "./shuttle";
import { priorityAnnounce, security } from "../announce";
import { info, log, LogCategory } from "../../log";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { timeText } from "../util";
import fs from "node:fs";
import path from "node:path";
import { DATA } from "../../config";
import { SSticker } from "../ticker";
import { Stat } from "../../engine/mob";
import { readJson } from "../../util/json";
import { HijackStance } from "../antag/antag";

export type EmergencyMode = "idle" | "called" | "recalled" | "docked" | "escape" | "endgame";

const CALL_TIME = 6000; // deciseconds. 10 minutes like the original
const DOCK_TIME = 1800; // 3 minutes at the station
const ESCAPE_TIME = 1200; // 2 minutes in hyperspace

class ShuttleSubsystem extends Subsystem {
  override name = "shuttle";
  override wait = 10;
  override priority = 15;
  shuttles = new Map<string, Shuttle>();
  emergency: Shuttle | null = null;
  mode: EmergencyMode = "idle";
  /** The emergency console was emagged: a launch that throws everyone around */
  violentLaunch = false;
  /** world.time (deciseconds) when the current phase ends */
  timerEnd = 0;
  callReason = "";
  canRecall = true;
  /** SSshuttle.lockdown: nobody can call the shuttle (an extinction-class event is underway) */
  lockdown = false;
  /** registerHostileEnvironment(): while any of these exist, a docked shuttle won't leave */
  hostileEnvironments = new Set<{ destroyed: boolean }>();
  emergencyNoEscape = false;
  /** The station map's json says which shuttle templates to use (cargo_box etc) */
  mapShuttles: Record<string, string> = {};
  transitZ = 0;
  /** sound_played: the engines have spun up for this launch */
  soundPlayed = false;
  autoCallAfterDs = 2.5 * 60 * 60 * 10;

  override init() {
    const station = world.levelsWithTrait("station")[0];
    this.mapShuttles = this.readMapJson(station?.name ?? "");
    // The hyperspace level. One empty z of transit turfs
    const lvl = world.addLevel("Transit", "transit", 64, 64);
    this.transitZ = lvl.z;
    for (let y = 1; y <= 64; y++) for (let x = 1; x <= 64; x++) world.spawnTurfRaw("/turf/open/space/transit", x, y, lvl.z, "/area/space");
    // Roundstart templates
    const emergencyTemplate = this.mapShuttles.emergency ?? "emergency_box";
    const away = docks.get("emergency_away");
    if (away) {
      this.emergency = this.load("emergency", emergencyTemplate, away);
      if (this.emergency) this.shuttles.set("emergency", this.emergency);
    }
    const cargo = docks.get("supply_away");
    if (cargo) this.load("supply", this.mapShuttles.cargo ?? "cargo_box", cargo);
    for (const dock of [...docks.values()]) {
      if (!dock.roundstartTemplate) continue;
      const tpl = templateFile(dock.roundstartTemplate);
      if (tpl) this.load(String(dock.mapId ?? tpl), tpl, dock);
    }
    info(`shuttles: ${[...this.shuttles.keys()].join(", ")}`);
  }

  readMapJson(name: string): Record<string, string> {
    // _maps/<map>.json from the original (boxstation.json -> shuttles: { emergency: "emergency_box" ... })
    const files: Record<string, string> = { BoxStation: "boxstation", MetaStation: "metastation", DeltaStation2: "deltastation", PubbyStation: "pubbystation", ministation: "ministation", Donutstation: "donutstation" };
    const f = path.join(DATA, "maps", `${files[name] ?? name.toLowerCase()}.json`);
    try {
      return readJson(f).shuttles ?? {};
    } catch {
      return {};
    }
  }

  load(id: string, template: string, dock: DockingPort) {
    const sh = Shuttle.fromTemplate(id, template, dock);
    if (sh) this.shuttles.set(sh.id, sh);
    return sh;
  }

  moveToDock(sh: Shuttle, dockId: string) {
    const d = docks.get(dockId);
    if (!d) return false;
    sh.moveTo(d.x, d.y, d.z, d.dir, dockId);
    return true;
  }

  moveToTransit(sh: Shuttle) {
    // Park it in the middle of hyperspace, pointing the way it was going
    sh.moveTo(32, 32, this.transitZ, sh.templateDir === NORTH || sh.templateDir === SOUTH ? sh.templateDir : sh.templateDir, null);
  }

  timeLeft() {
    return Math.max(0, Math.round((this.timerEnd - world.time) / 10));
  }

  /** initial(SSshuttle.emergencyCallTime), in deciseconds */
  callTime(): number {
    return CALL_TIME;
  }

  /**
   * is_hijacked(): only antagonists aboard the emergency shuttle (crew in the brig don't count), and at least one
   * of them is out to hijack it
   */
  isHijacked(): boolean {
    const shuttle = this.emergency;
    if (!shuttle) return false;
    const aboard = new Set(shuttle.turfs());
    let hasPeople = false;
    let hijackerPresent = false;
    for (const p of world.players) {
      const player = p.mob;
      if (!(player instanceof Living) || !player.mind || player.stat === Stat.Dead) continue;
      // Borgs are technically dead anyway, animals don't count, and neither do brains
      if (player.isType("/mob/living/silicon") || player.isType("/mob/living/simple_animal") || player.isType("/mob/living/brain")) continue;
      const location = player.getTurf();
      if (!location || !aboard.has(location)) continue;
      hasPeople = true;
      const inBrig = location.isType("/turf/open/floor/plasteel/shuttle/red") || location.isType("/turf/open/floor/mineral/plastitanium/red/brig");
      if (!player.mind.antagDatums.length && !inBrig) return false;
      let prevent = false;
      for (const A of player.mind.antagDatums) {
        if (A.canHijack === HijackStance.Hijacker) {
          // Both kinds aboard: assume they want to hijack
          hijackerPresent = true;
          prevent = false;
          break;
        }
        if (A.canHijack === HijackStance.Prevent) prevent = true;
      }
      if (prevent) return false;
    }
    return hasPeople && hijackerPresent;
  }

  // ---- the emergency shuttle ----
  call(reason: string, by: string) {
    if (!this.emergency || (this.mode !== "idle" && this.mode !== "recalled")) return false;
    if (this.lockdown) return false;
    const red = security.level === "red" || security.level === "delta";
    const time = red ? CALL_TIME / 2 : CALL_TIME;
    this.mode = "called";
    this.timerEnd = world.time + time;
    this.callReason = reason;
    log(LogCategory.Game, `${by} called the emergency shuttle: ${reason}`);
    priorityAnnounce(`The emergency shuttle has been called. ${red ? "Red Alert state confirmed: Dispatching priority shuttle. " : ""}It will arrive in ${timeText(time * 100)}.${reason ? `\n\nNature of emergency:\n\n${reason}` : ""}`, "Priority Announcement", "sound/ai/shuttlecalled");
    return true;
  }

  recall(by: string) {
    if (this.mode !== "called" || !this.canRecall) return false;
    this.mode = "recalled";
    // It comes back home taking however long it had already flown
    const flown = CALL_TIME - (this.timerEnd - world.time);
    this.timerEnd = world.time + flown;
    log(LogCategory.Game, `${by} recalled the emergency shuttle`);
    priorityAnnounce("The emergency shuttle has been recalled.", "Priority Announcement", "sound/ai/shuttlerecalled");
    return true;
  }

  override fire() {
    if (!this.emergency) return;
    const ticker = SSticker;
    switch (this.mode) {
      case "idle": {
        // Nobody alive on the station? Send it anyway. And auto call after a long round
        const roundTime = ticker.phase === "playing" ? (Date.now() - ticker.roundStartedAt) / 100 : 0;
        if (ticker.phase === "playing" && roundTime > this.autoCallAfterDs) this.call("Automatic shuttle call: the shift has gone on long enough.", "AUTO");
        else if (ticker.phase === "playing" && roundTime > 3000 && this.livingCrew() === 0 && this.anyoneEverJoined()) this.call("Automatic shuttle call: no signs of life aboard the station.", "AUTO");
        break;
      }
      case "recalled":
        if (world.time >= this.timerEnd) this.mode = "idle";
        break;
      case "called":
        if (world.time >= this.timerEnd) {
          if (!this.moveToDock(this.emergency, "emergency_home")) return;
          this.mode = "docked";
          this.timerEnd = world.time + DOCK_TIME;
          priorityAnnounce(`The emergency shuttle has docked with the station. You have ${timeText(DOCK_TIME * 100)} to board the emergency shuttle.`, "Priority Announcement", "sound/ai/shuttledock");
        }
        break;
      case "docked":
        for (const h of [...this.hostileEnvironments]) if (h.destroyed) this.hostileEnvironments.delete(h);
        // Something hostile on the station: the shuttle stays put
        if (this.hostileEnvironments.size && world.time >= this.timerEnd) this.timerEnd = world.time + 100;
        // REV UP THOSE ENGINES: the warm-up with four seconds left, synced to the launch
        if (this.timerEnd - world.time <= 50 && !this.soundPlayed) {
          this.soundPlayed = true;
          hyperspaceSound(this.emergency, "begin");
        }
        if (world.time >= this.timerEnd) {
          hyperspaceSound(this.emergency, "progress");
          this.moveToTransit(this.emergency);
          // an emagged console's launch: movement_force KNOCKDOWN 60, THROW 20, seatbelts or not
          if (this.violentLaunch) for (const m of this.emergency.mobsOnBoard()) {
            (m as { knockdown?(ds: number): void }).knockdown?.(60);
            m.toChat("<span class='userdanger'>The shuttle lurches violently!</span>");
          }
          this.mode = "escape";
          this.timerEnd = world.time + ESCAPE_TIME;
          priorityAnnounce(`The emergency shuttle has left the station. Estimate ${timeText(ESCAPE_TIME * 100)} until the shuttle docks at Central Command.`, "Priority Announcement", null);
          world.events.emit("shuttleDeparted");
        }
        break;
      case "escape":
        if (this.soundPlayed && this.timerEnd - world.time <= 5) {
          this.soundPlayed = false;
          hyperspaceSound(this.emergency, "end");
        }
        if (world.time >= this.timerEnd) {
          this.moveToDock(this.emergency, "emergency_away");
          this.mode = "endgame";
          world.events.emit("shuttleArrived", this.emergency);
          ticker.endRound("The emergency shuttle has docked at Central Command.");
        }
        break;
    }
  }

  livingCrew() {
    let n = 0;
    for (const m of world.mobs) if (m instanceof Human && m.ckey && m.stat !== Stat.Dead && m.z === world.stationZ) n++;
    return n;
  }
  private everJoined = false;
  anyoneEverJoined() {
    if (!this.everJoined) for (const m of world.mobs) if (m instanceof Living && m.ckey) this.everJoined = true;
    return this.everJoined;
  }

  /** Did this mob make it out on the shuttle (for objectives and the round end report) */
  escaped(m: Living): boolean {
    if (this.mode !== "endgame" || !this.emergency) return false;
    return this.emergency.turfs().includes(m.getTurf()!) && m.stat !== Stat.Dead;
  }

  statLines(): [string, string][] {
    const out: [string, string][] = [];
    if (this.mode === "called") out.push(["ETA", `${Math.floor(this.timeLeft() / 60)}:${String(this.timeLeft() % 60).padStart(2, "0")}`]);
    if (this.mode === "recalled") out.push(["RCL", `${Math.floor(this.timeLeft() / 60)}:${String(this.timeLeft() % 60).padStart(2, "0")}`]);
    if (this.mode === "docked") out.push(["ETD", `${Math.floor(this.timeLeft() / 60)}:${String(this.timeLeft() % 60).padStart(2, "0")}`]);
    if (this.mode === "escape") out.push(["ESC", `${Math.floor(this.timeLeft() / 60)}:${String(this.timeLeft() % 60).padStart(2, "0")}`]);
    return out;
  }
}

/** "/datum/map_template/shuttle/arrival/box" -> "arrival_box" */
function templateFile(t: string) {
  const m = t.match(/\/datum\/map_template\/shuttle\/(\w+)\/(\w+)$/);
  return m ? `${m[1]}_${m[2]}` : null;
}

export const SSshuttle = Master.add(new ShuttleSubsystem());
void [EAST, WEST, escapeHtml];
