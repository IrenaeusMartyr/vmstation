// The arrivals shuttle (modules/shuttle/arrivals.dm): a mobile port that sits at the station while anyone awake is
// aboard (or the nuke disk is), then warms up and leaves for hyperspace, where it waits (callTime INFINITY). A late
// joiner spawns aboard in hyperspace, hears the "Approaching" voice, and the shuttle docks within the dock window.
// A hull breach at the seats grounds it until the air is safe again; admins can keep it docked, or send it elsewhere.
import { world } from "../../engine/world";
import type { Area } from "../../engine/area";
import type { Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { airOf } from "../atmos/air";
import { settings } from "../../config";
import { prompts } from "../input";
import { SSshuttle } from "./emergency";
import { NukeDisk } from "../antag/nukeops";
import { DockStatus, ShuttleMode, Shuttle, docks, hyperspaceSound, shuttleClasses } from "./shuttle";

const HYPERSPACE_END_TIME = 5;
const HAZARD_LOW_PRESSURE = 20;
const HAZARD_HIGH_PRESSURE = 550;

export class ArrivalsShuttle extends Shuttle {
  soundPlayed = false;
  /** too damaged to undock? */
  damaged = false;
  forceDepart = false;
  /** highlander with RESPAWN??? OH GOD!!! */
  permaDocked = false;
  /** for badminry */
  targetDock: string | null = null;
  /** areas in our shuttle */
  areas: Area[] = [];
  /** people coming in that we have to announce */
  private queuedAnnounces: (() => void)[] = [];
  private console: (Atom & { say?(m: string): void }) | null = null;
  /** SSjob.latejoin_trackers: the seats late joiners spawn in */
  latejoinTrackers: Movable[] = [];

  /** Initialize() and LateInitialize(): its areas, its requests console, and its seats as the late join spawns */
  override lateInitialize() {
    this.preferredDirection = this.templateDir;
    this.areas = [...world.areas.values()].filter((A) => A.isType("/area/shuttle/arrival"));
    for (const A of this.areas) {
      for (const T of A.turfs) {
        for (const C of T.contents) {
          if (C.isType("/obj/structure/chair")) this.latejoinTrackers.push(C as Movable);
          if (!this.console && C.isType("/obj/machinery/requests_console")) this.console = C as Atom & { say?(m: string): void };
        }
      }
    }
  }

  private say(msg: string) {
    this.console?.say?.(msg);
  }

  override check() {
    super.check();
    if (this.permaDocked) {
      if (this.mode !== ShuttleMode.Call) {
        this.soundPlayed = false;
        this.mode = ShuttleMode.Idle;
      } else this.sendToStation();
      return;
    }
    if (this.damaged) {
      if (!this.checkTurfsPressure()) {
        this.damaged = false;
        this.say("Repairs complete, launching soon.");
      }
      return;
    }
    if (this.checkTurfsPressure()) {
      this.damaged = true;
      this.say("Alert, hull breach detected!");
      world.events.emit("arrivalsBroken");
      if (this.mode !== ShuttleMode.Call) {
        this.soundPlayed = false;
        this.mode = ShuttleMode.Idle;
      } else this.sendToStation();
      return;
    }
    const foundAwake = this.personCheck() || this.nukeDiskCheck();
    if (this.mode === ShuttleMode.Call) {
      if (foundAwake) this.sendToStation();
    } else if (this.mode === ShuttleMode.Igniting) {
      if (foundAwake && !this.forceDepart) {
        this.mode = ShuttleMode.Idle;
        this.soundPlayed = false;
      } else if (!this.soundPlayed) {
        hyperspaceSound(this, "begin");
        this.soundPlayed = true;
      }
    } else if (!foundAwake) this.launch(false);
  }

  /** CheckTurfsPressure(): unsafe air at any of the seats */
  checkTurfsPressure(): boolean {
    for (const I of this.latejoinTrackers) {
      const air = I.getTurf() ? airOf(I.getTurf() as Turf) : null;
      if (!air) continue;
      const pressure = air.pressure();
      if (pressure < HAZARD_LOW_PRESSURE || pressure > HAZARD_HIGH_PRESSURE) return true;
    }
    return false;
  }

  /** PersonCheck(): any player alive aboard (a camera only if it rides shuttles) */
  personCheck(): boolean {
    for (const p of world.players) {
      const M = p.mob;
      if (!M || M.stat === Stat.Dead || !this.areas.includes(M.getTurf()?.area as Area)) continue;
      if (!M.isType("/mob/camera") || (M as Mob & { moveOnShuttle?: boolean }).moveOnShuttle) return true;
    }
    return false;
  }

  /** NukeDiskCheck(): the disk aboard, however deep it's packed */
  nukeDiskCheck(): boolean {
    for (const N of world.instancesOf(NukeDisk)) if (this.areas.includes(N.getTurf()?.area as Area)) return true;
    return false;
  }

  /** SendToStation(): someone's aboard in hyperspace, head in */
  sendToStation() {
    const dockTime = settings.game.arrivalsShuttleDockWindow;
    if (this.mode !== ShuttleMode.Call || this.timeLeft(1) <= dockTime) return;
    this.say(this.damaged ? "Initiating emergency docking for repairs!" : `Now approaching: ${settings.server.name}.`);
    // for the new guy
    hyperspaceSound(this, "progress");
    this.setTimer(dockTime);
  }

  /** initiate_docking() into transit: a last check that nobody got on */
  override enterTransit() {
    this.soundPlayed = false;
    if (!this.forceDepart) {
      const cancelReason = this.personCheck() ? "lifeform dectected on board" : this.nukeDiskCheck() ? "critical station device detected on board" : "";
      if (cancelReason) {
        this.mode = ShuttleMode.Idle;
        this.say(`Launch cancelled, ${cancelReason}.`);
        return;
      }
    }
    this.forceDepart = false;
    super.enterTransit();
  }

  /** initiate_docking() at the station: the welcome, and the arrivals held back announced */
  override initiateDocking(dockId: string | null, movementDirection = 0, force = false): boolean {
    this.soundPlayed = false;
    const docked = super.initiateDocking(dockId, movementDirection, force);
    if (docked && !this.damaged) {
      this.say("Welcome to your new life, employees!");
      for (const announce of this.queuedAnnounces.splice(0)) announce();
    }
    return docked;
  }

  protected override checkEffects() {
    super.checkEffects();
    if (this.mode === ShuttleMode.Call && !this.soundPlayed && this.timeLeft(1) <= HYPERSPACE_END_TIME) {
      this.soundPlayed = true;
      hyperspaceSound(this, "end");
    }
  }

  /** canDock(): its own dock counts as somewhere it can go */
  override canDock(dockId: string | null): DockStatus {
    const status = super.canDock(dockId);
    return status === DockStatus.AlreadyDocked ? DockStatus.CanDock : status;
  }

  /** Launch(): leave the station (or, picking someone up, leave right away) for the admins' dock or its own */
  launch(pickingUp: boolean) {
    if (pickingUp) this.forceDepart = true;
    if (this.mode !== ShuttleMode.Idle) return;
    this.say(pickingUp ? "Departing immediately for new employee pickup." : "Shuttle departing.");
    const target = this.targetDock && docks.has(this.targetDock) ? this.targetDock : "arrivals_stationary";
    // we will intentionally never return SHUTTLE_ALREADY_DOCKED
    this.request(target);
  }

  /** RequireUndocked(): a late joiner waits for it to be out in hyperspace */
  async requireUndocked(user: Mob) {
    if (this.mode === ShuttleMode.Call || this.damaged) return;
    this.launch(true);
    user.toChat("<span class='notice'>Calling your shuttle. One moment...</span>");
    // stoplag() until it's away
    while ((this.mode as ShuttleMode) !== ShuttleMode.Call && !this.damaged) await new Promise((r) => setTimeout(r, 100));
  }

  /** QueueAnnounce(): the arrival announcement waits until the shuttle docks */
  queueAnnounce(announce: () => void) {
    if (this.mode !== ShuttleMode.Call) announce();
    else this.queuedAnnounces.push(announce);
  }

  /** admin_fly_shuttle(): fly it once, or change where it goes each time */
  override async adminFlyShuttle(user: Mob) {
    const choice = await prompts.alert(user, "Would you like to fly the arrivals shuttle once or change its destination?", "Fly Shuttle", ["Fly", "Retarget", "Cancel"]);
    if (choice === "Cancel" || !choice) return;
    if (choice === "Fly") return super.adminFlyShuttle(user);
    const options = this.adminDestinations();
    const selection = await prompts.choose(user, "Select the new arrivals destination:", [...options.keys()]);
    if (!selection) return;
    this.targetDock = options.get(selection) ?? null;
    if (this.targetDock && docks.has(this.targetDock)) this.destination = this.targetDock;
  }
}
shuttleClasses.set("/obj/docking_port/mobile/arrivals", ArrivalsShuttle);

world.events.on("queueArrivalAnnounce", (h: Human, title: string) => {
  const A = SSshuttle.arrivals;
  if (A) A.queueAnnounce(() => world.events.emit("announceArrival", h, title));
  else world.events.emit("announceArrival", h, title);
});

/** AttemptLateSpawn(): a latejoiner aboard a shuttle in hyperspace gets the splash and the "Approaching" voice */
world.events.on("latejoin", (h: Human, _job: unknown, arrivalsDocked: boolean) => {
  if (!(h instanceof Human)) return;
  // JoinPlayerHere(): seats buckle you in
  const t = h.getTurf();
  const chair = t?.contents.find((c) => c.isType("/obj/structure/chair") && Array.isArray((c as Atom & { buckledMobs?: unknown[] }).buckledMobs)) as (Movable & { buckledMobs: Living[] }) | undefined;
  if (chair && !chair.buckledMobs.length && !h.buckledTo) {
    h.buckledTo = chair;
    chair.buckledMobs.push(h);
    h.dir = chair.dir;
  }
  if (arrivalsDocked) return;
  h.client?.sendFx({ kind: "splash", duration: 3000 });
  h.client?.sendSound({ file: "sound/voice/ApproachingTG", volume: 25 });
});
