// The arrivals shuttle, ported from modules/shuttle/arrivals.dm. It sits at the station while anyone awake is
// aboard, then warms up and leaves for hyperspace, where it waits (callTime INFINITY). A latejoiner spawns aboard in
// hyperspace, hears the "Approaching" voice, and the shuttle docks five and a half seconds later
// (ARRIVALS_SHUTTLE_DOCK_WINDOW 55). A hull breach on board grounds it until the air is safe again
import { NORTH } from "@vmstation/shared";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { Stat } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import { Subsystem, Master } from "../../controllers/master";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { airOf } from "../atmos/air";
import { settings } from "../../config";
import { SSshuttle } from "./emergency";
import { docks, hyperspaceSound, type Shuttle } from "./shuttle";

const IGNITION_TIME = 50;
const DOCK_WINDOW = 55;
const HYPERSPACE_END_TIME = 5;
const HAZARD_LOW_PRESSURE = 20;
const HAZARD_HIGH_PRESSURE = 550;

type Mode = "idle" | "igniting" | "call";

class ArrivalsSubsystem extends Subsystem {
  override name = "Arrivals shuttle";
  override wait = 10;
  override priority = 40;
  mode: Mode = "idle";
  /** world.time the current phase ends (Infinity while waiting in hyperspace for someone) */
  timerEnd = 0;
  soundPlayed = false;
  damaged = false;
  forceDepart = false;
  /** perma_docked: admins can keep it at the station */
  permaDocked = false;
  /** Arrival announcements held until it docks (QueueAnnounce) */
  queuedAnnounces: (() => void)[] = [];
  private transitZ = 0;

  shuttle(): Shuttle | null {
    return SSshuttle.shuttles.get("arrivals") ?? null;
  }
  areas() {
    return [...world.areas.values()].filter((a) => a.type.startsWith("/area/shuttle/arrival"));
  }
  console(): (Atom & { say?(m: string): void }) | null {
    for (const a of this.areas()) for (const t of a.turfs) for (const c of t.contents) if (c.isType("/obj/machinery/requests_console")) return c as Atom & { say?(m: string): void };
    return null;
  }
  say(msg: string) {
    this.console()?.say?.(msg);
  }
  timeLeft() {
    return this.timerEnd - world.time;
  }

  /** PersonCheck(): anyone with a client, alive, aboard */
  personCheck() {
    const areas = new Set(this.areas());
    for (const p of world.players) {
      const m = p.mob;
      if (m instanceof Living && m.stat !== Stat.Dead && areas.has(m.getTurf()?.area as never)) return true;
    }
    return false;
  }
  /** NukeDiskCheck() */
  nukeDiskCheck() {
    for (const a of this.areas()) for (const t of a.turfs) for (const c of t.contents) if (c.isType("/obj/item/disk/nuclear") || c.contents.some((x) => x.isType("/obj/item/disk/nuclear"))) return true;
    return false;
  }
  /** CheckTurfsPressure(): unsafe air at any of the seats */
  checkTurfsPressure() {
    for (const t of this.seats()) {
      const air = airOf(t);
      if (!air) continue;
      const p = air.pressure();
      if (p < HAZARD_LOW_PRESSURE || p > HAZARD_HIGH_PRESSURE) return true;
    }
    return false;
  }
  seats(): Turf[] {
    return this.areas().flatMap((a) => a.turfs).filter((t) => t.contents.some((c) => c.isType("/obj/structure/chair")));
  }

  override fire() {
    const sh = this.shuttle();
    if (!sh) return;
    if (this.permaDocked) {
      if (this.mode !== "call") {
        this.soundPlayed = false;
        this.mode = "idle";
      } else this.sendToStation();
      return this.process(sh);
    }
    if (this.damaged) {
      if (!this.checkTurfsPressure()) {
        this.damaged = false;
        this.say("Repairs complete, launching soon.");
      }
      return this.process(sh);
    }
    if (this.checkTurfsPressure()) {
      this.damaged = true;
      this.say("Alert, hull breach detected!");
      world.events.emit("arrivalsBroken");
      if (this.mode !== "call") {
        this.soundPlayed = false;
        this.mode = "idle";
      } else this.sendToStation();
      return this.process(sh);
    }
    const awake = this.personCheck() || this.nukeDiskCheck();
    if (this.mode === "call") {
      if (awake) this.sendToStation();
    } else if (this.mode === "igniting") {
      if (awake && !this.forceDepart) {
        this.mode = "idle";
        this.soundPlayed = false;
      } else if (!this.soundPlayed) {
        hyperspaceSound(sh, "begin");
        this.soundPlayed = true;
      }
    } else if (!awake) this.launch(false);
    this.process(sh);
  }

  /** The docking port's own timer: launch when ignition's done, dock when the approach is over */
  private process(sh: Shuttle) {
    if (this.mode === "call" && !this.soundPlayed && this.timeLeft() <= HYPERSPACE_END_TIME) {
      this.soundPlayed = true;
      hyperspaceSound(sh, "end");
    }
    if (this.timeLeft() > 0) return;
    if (this.mode === "igniting") {
      // initiate_docking() into transit: a last check that nobody got on
      if (!this.forceDepart) {
        const reason = this.personCheck() ? "lifeform dectected on board" : this.nukeDiskCheck() ? "critical station device detected on board" : "";
        if (reason) {
          this.mode = "idle";
          this.say(`Launch cancelled, ${reason}.`);
          return;
        }
      }
      this.forceDepart = false;
      this.soundPlayed = false;
      this.enterTransit(sh);
      this.mode = "call";
      this.timerEnd = Infinity;
    } else if (this.mode === "call") {
      const home = docks.get("arrivals_stationary");
      if (!home) return;
      SSshuttle.moveToDock(sh, "arrivals_stationary");
      this.mode = "idle";
      this.soundPlayed = false;
      if (!this.damaged) {
        this.say("Welcome to your new life, employees!");
        for (const f of this.queuedAnnounces.splice(0)) f();
      }
    }
  }

  /** Launch(): leave the station (or, picking someone up, leave right away) */
  launch(pickingUp: boolean) {
    if (pickingUp) this.forceDepart = true;
    if (this.mode !== "idle") return;
    this.say(pickingUp ? "Departing immediately for new employee pickup." : "Shuttle departing.");
    this.mode = "igniting";
    this.timerEnd = world.time + IGNITION_TIME;
  }

  /** SendToStation(): someone's aboard in hyperspace, head in */
  sendToStation() {
    const sh = this.shuttle();
    if (!sh || this.mode !== "call" || this.timeLeft() <= DOCK_WINDOW) return;
    this.say(this.damaged ? "Initiating emergency docking for repairs!" : `Now approaching: ${settings.server.name}.`);
    hyperspaceSound(sh, "progress");
    this.timerEnd = world.time + DOCK_WINDOW;
  }

  /** Its own spot in hyperspace, away from the emergency shuttle's */
  private enterTransit(sh: Shuttle) {
    if (!this.transitZ) {
      const lvl = world.addLevel("Arrivals transit", "transit", 40, 40);
      this.transitZ = lvl.z;
      for (let y = 1; y <= 40; y++) for (let x = 1; x <= 40; x++) world.spawnTurfRaw("/turf/open/space/transit", x, y, lvl.z, "/area/space");
    }
    // Keep the heading it docks with, so it comes back the same way round
    sh.moveTo(20, 20, this.transitZ, docks.get("arrivals_stationary")?.dir ?? NORTH, null);
  }

  /** QueueAnnounce(): the arrival announcement waits until the shuttle docks */
  queueAnnounce(f: () => void) {
    if (this.mode !== "call") f();
    else this.queuedAnnounces.push(f);
  }

  /** Is it out in hyperspace (arrivals_docked = mode != SHUTTLE_CALL) */
  inTransit() {
    return this.mode === "call";
  }
}

export const SSarrivals = Master.add(new ArrivalsSubsystem());

world.events.on("queueArrivalAnnounce", (h: Human, title: string, isHead: boolean) => {
  SSarrivals.queueAnnounce(() => world.events.emit("announceArrival", h, title, isHead));
});

/** AttemptLateSpawn(): a latejoiner aboard a shuttle in hyperspace gets the splash and the "Approaching" voice */
world.events.on("latejoin", (h: Human) => {
  if (!(h instanceof Human)) return;
  // JoinPlayerHere(): seats buckle you in
  const t = h.getTurf();
  const chair = t?.contents.find((c) => c.isType("/obj/structure/chair") && Array.isArray((c as Atom & { buckledMobs?: unknown[] }).buckledMobs)) as (Movable & { buckledMobs: Living[] }) | undefined;
  if (chair && !chair.buckledMobs.length && !h.buckledTo) {
    h.buckledTo = chair;
    chair.buckledMobs.push(h);
    h.dir = chair.dir;
  }
  if (!SSarrivals.inTransit()) return;
  h.client?.sendFx({ kind: "splash", duration: 3000 });
  h.client?.sendSound({ file: "sound/voice/ApproachingTG", volume: 25 });
});
