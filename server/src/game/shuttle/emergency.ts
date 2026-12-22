// SSshuttle (controllers/subsystem/shuttle.dm) and the emergency shuttle's docking port (modules/shuttle/emergency.dm):
// the roundstart shuttles, and the emergency shuttle's timeline. Called from CentCom, it docks at the station, waits,
// fires its engines (held there while anything hostile is about), flies to CentCom, and lands at the Syndicate's dock
// instead if it was hijacked. A recall flies it home taking as long as it had flown. With too few of the crew left
// alive, or nothing left that can call it, it comes by itself.
import { isFrontier } from "../frontier/mode";
import { SSmapping } from "../map_config";
import { Subsystem, Master } from "../../controllers/master";
import { world, type MapJson } from "../../engine/world";
import type { Area } from "../../engine/area";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { shuttleTemplates, templateShuttleId, type ShuttleTemplate } from "./templates";
import type { ArrivalsShuttle } from "./arrivals";
import { Shuttle, DockingPort, RandomDock, docks, hyperspaceSound, ShuttleMode, transit, shuttleHooks, SHUTTLE_RIPPLE_TIME, PARALLAX_LOOP_TIME, LaunchStatus, DockStatus, reserveTransit } from "./shuttle";
import { priorityAnnounce, minorAnnounce, messageAdmins, AnnounceType, security, SEC_LEVELS, type SecLevel } from "../announce";
import { info, warn, log, LogCategory } from "../../log";
import { Living } from "../mobs/living";
import { HijackStance } from "../antag/antag";
import { settings } from "../../config";
import { db } from "../../database/db";
import { SSblackbox, FeedbackType } from "../blackbox";
import { deadchatBroadcast } from "../speech";
import { displayTimeText, pick, prob } from "../util";
import { escapeHtml, type Atom } from "../../engine/atom";
import { ChatType } from "@vmstation/shared";
import { isStationLevel, isCentcomLevel } from "../levels";
import { SSticker } from "../ticker";
import { ALL_JOBS, NONHUMAN_POSITIONS } from "../jobs";
import { stationName } from "../station_name";

export { ShuttleMode } from "./shuttle";

/** SHUTTLE_UNLOCK_*: what in-game events have unlocked shuttles for purchase */
export enum ShuttleUnlock {
  Bubblegum = "bubblegum",
  AlienTech = "abductor",
}

/** ENGINES_START_TIME: the engines fire this long before launch */
export const ENGINES_START_TIME = 100;
/** CALL_SHUTTLE_REASON_LENGTH: the shortest reason accepted above green alert. A departure: the original wants 12
 *  characters, here any reason will do */
export const CALL_SHUTTLE_REASON_LENGTH = 1;
/** HYPERSPACE_END_TIME */
const HYPERSPACE_END_TIME = 5;
/** /obj/docking_port/mobile callTime, which a timer that isn't running reads as */
const PORT_CALL_TIME = 100;
const HOUR = 36000;
/** The hyperspace level's size */
const TRANSIT_SIZE = isFrontier() ? 265 : 200;
/** initial(SSshuttle.emergencyCallTime) */
export const EMERGENCY_CALL_TIME = 6000;

/** GLOB.admiral_messages; on the report they are in italics, as in the original */
const ADMIRAL_MESSAGES = [
  "Do you know how expensive these stations are?", "Stop wasting my time.", "I was sleeping, thanks a lot.", "Stand and fight you cowards!", "You knew the risks coming in.",
  "Stop being paranoid.", "Whatever's broken just build a new one.", "No.", "null", "Error: No comment given.", "It's a good day to die!",
];

/** A communications console, which can call the shuttle unless broken */
export interface ShuttleCaller {
  getTurf(): { z: number } | null;
  canCallShuttle(): boolean;
}
/** GLOB.shuttle_caller_list's communications consoles; its AIs are the living ones in the world */
export const shuttleCallerList = new Set<ShuttleCaller>();

/** Something blocking the shuttle's departure while it exists */
export type HostileEnvironment = { destroyed: boolean };

/** How long the station has to be without a living player before the shuttle calls itself (deciseconds) */
const EMPTY_SERVER_GRACE = 600;

class ShuttleSubsystem extends Subsystem {
  override name = "Shuttle";
  override wait = 10;
  override priority = 15;
  shuttles = new Map<string, Shuttle>();
  emergency: Shuttle | null = null;
  /** The emergency shuttle's mode */
  mode = ShuttleMode.Idle;
  /** The world.time its current timer runs out, or 0 with none running */
  timer = 0;
  private lastTimerLength = 0;
  /** engine_coeff */
  get engineCoeff(): number {
    return this.emergency?.engineCoeff ?? 1;
  }
  /** Time taken for the emergency shuttle to reach the station when called */
  emergencyCallTime = EMERGENCY_CALL_TIME;
  /** Time taken for the emergency shuttle to leave again once it has docked */
  emergencyDockTime = 1800;
  /** Time taken for the emergency shuttle to reach a safe distance after leaving the station */
  emergencyEscapeTime = 1200;
  /** Where the last call or recall was traced to, if it was */
  emergencyLastCallLoc: Area | null = null;
  /** How many times the shuttle has been called */
  emergencyCallAmount = 0;
  /** Something hostile is holding the shuttle at the station */
  emergencyNoEscape = false;
  emergencyNoRecall = false;
  /** Things blocking the emergency shuttle from leaving */
  hostileEnvironments = new Set<HostileEnvironment>();
  /** A replacement escape shuttle has been bought this round */
  shuttlePurchased = false;
  /** shuttle_purchase_requirements_met */
  readonly shuttlePurchaseRequirementsMet = new Set<ShuttleUnlock>();
  /** No transit off the station after the nuke goes off */
  lockdown = false;
  /** The launch sound has been played to those aboard */
  soundPlayed = false;
  /** The station map's json says which shuttle templates to use (cargo_box etc) */
  mapShuttles: Record<string, string> = {};
  transitZ = 0;

  override init() {
    this.mapShuttles = SSmapping.config.shuttles;
    // The hyperspace level, where each shuttle in transit has its own room
    const lvl = world.addLevel("Transit", "transit", TRANSIT_SIZE, TRANSIT_SIZE);
    this.transitZ = lvl.z;
    transit.z = lvl.z;
    transit.size = TRANSIT_SIZE;
    for (let y = 1; y <= TRANSIT_SIZE; y++) for (let x = 1; x <= TRANSIT_SIZE; x++) world.spawnTurfRaw("/turf/open/space/transit", x, y, lvl.z, "/area/space");
    for (const D of [...docks.values()]) if (D instanceof RandomDock && D.pendingPlacement) D.place();
    // A frontier without the old station has nobody to evacuate or supply: its own ships are loaded by frontier/reach.ts
    if (isFrontier() && !world.levelsWithTrait("station").length) return;
    const emergencyTemplate = this.mapShuttles.emergency ?? "emergency_box";
    const away = docks.get("emergency_away");
    if (away) this.emergency = this.load("emergency", emergencyTemplate, away);
    const cargo = docks.get("supply_away");
    if (cargo) this.load("supply", this.mapShuttles.cargo ?? "cargo_box", cargo);
    for (const dock of [...docks.values()]) {
      if (!dock.roundstartTemplate) continue;
      const tpl = templateFile(dock.roundstartTemplate);
      if (tpl) this.load(String(dock.mapId ?? tpl), tpl, dock);
    }
    info(`shuttles: ${[...this.shuttles.keys()].join(", ")}`);
  }

  /** load_roundstart(): a template loaded at a dock and linked up */
  load(id: string, template: string, dock: DockingPort) {
    const sh = Shuttle.fromTemplate(id, template, dock);
    if (sh) {
      this.linkup(sh, template, dock);
      this.shuttles.set(sh.id, sh);
    }
    return sh;
  }

  /**
   * Not in the original: a ship loaded straight into a room of its own on the transit level, out in space with
   * nowhere it's headed (overmap/ships.ts). Linked up and registered like one loaded at a dock
   */
  loadInTransit(id: string, template: string | MapJson): Shuttle | null {
    const size: [number, number] | null = typeof template === "string" ? Shuttle.templateSize(template) : [template.size[0], template.size[1]];
    const reservation = {};
    const reach = typeof template === "string" ? null : Shuttle.reachOf(template);
    const spot = size && reserveTransit(reservation, isFrontier() && reach !== null ? 2 * reach + 1 : 2 * Math.max(...size));
    if (!spot) {
      warn(`no room in transit for ${typeof template === "string" ? template : template.name}`);
      return null;
    }
    const sh = Shuttle.fromTemplate(id, template, { x: spot.x, y: spot.y, z: transit.z, mapId: null });
    const block = transit.reserved.get(reservation)!;
    transit.reserved.delete(reservation);
    if (!sh) return null;
    transit.reserved.set(sh, block);
    this.linkup(sh, typeof template === "string" ? template : id, null);
    this.register(sh);
    // In flight with no destination, as a shuttle sent into transit for good
    sh.mode = ShuttleMode.Call;
    sh.timer = Infinity;
    return sh;
  }

  /** map_template/shuttle/load() where an admin places it, its bottom left corner at the spot */
  placeTemplate(id: string, map: string | MapJson, corner: { x: number; y: number; z: number }): Shuttle | null {
    const sh = Shuttle.fromTemplate(id, map, { ...corner, mapId: null, corner: true });
    if (sh) this.register(sh);
    return sh;
  }

  /**
   * linkup(): the second and later shuttles from one template get its number after their id and name, unless
   * the template set them, and everything aboard is connected to the shuttle
   */
  linkup(sh: Shuttle, template: string, dock: DockingPort | null) {
    // post_load(): the template's own movement force
    const S = shuttleTemplates.get(template);
    if (S?.movementForce) sh.movementForce = { KNOCKDOWN: S.movementForce.knockdown, THROW: S.movementForce.throw };
    const idnum = (this.templateCounts.get(template) ?? 0) + 1;
    this.templateCounts.set(template, idnum);
    if (idnum > 1) {
      if (sh.id === sh.initialId) sh.id = `${sh.id}${idnum}`;
      if (sh.name === sh.initialName) sh.name = `${sh.name} ${idnum}`;
    }
    for (const T of sh.turfs()) {
      for (const atom of [...T.contents]) (atom as { connectToShuttle?(port: Shuttle, dock: DockingPort | null, idnum: number): void }).connectToShuttle?.(sh, dock, idnum);
    }
  }
  private readonly templateCounts = new Map<string, number>();

  /** getShuttle() */
  getShuttle(id: string): Shuttle | null {
    for (const M of this.shuttles.values()) if (M.id === id) return M;
    return null;
  }

  /** moveShuttle(): 0 on success, 1 with no such shuttle, 2 when it refused */
  moveShuttle(shuttleId: string, dockId: string, timed: boolean, user: Mob | null = null): number {
    const M = this.getShuttle(shuttleId);
    if (!M) return 1;
    if (timed) {
      if (M.request(dockId, user)) return 2;
    } else if (!M.initiateDocking(dockId)) return 2;
    return 0;
  }

  /** toggleShuttle(): to the home dock, or away if it's home already */
  toggleShuttle(shuttleId: string, dockHome: string, dockAway: string, timed: boolean): number {
    const M = this.getShuttle(shuttleId);
    if (!M) return 1;
    const destination = M.currentDock === dockHome ? dockAway : dockHome;
    return this.moveShuttle(shuttleId, destination, timed);
  }

  // ---- the shuttle manipulator ----
  /** The template picked in the manipulator */
  selected: ShuttleTemplate | null = null;
  /** The shuttle a load will replace */
  existingShuttle: Shuttle | null = null;
  /** A template loaded out in transit, not yet registered */
  previewShuttle: Shuttle | null = null;
  previewTemplate: ShuttleTemplate | null = null;

  /** SSshuttle.arrivals */
  get arrivals(): ArrivalsShuttle | null {
    return ([...this.shuttles.values()].find((M) => M.portType === "/obj/docking_port/mobile/arrivals") as ArrivalsShuttle | undefined) ?? null;
  }

  /** backup_shuttle: kept whole for the round's sake */
  get backupShuttle(): Shuttle | null {
    return [...this.shuttles.values()].find((M) => M.portType === "/obj/docking_port/mobile/emergency/backup") ?? null;
  }

  /** load_template(): the template loaded, its own way round, into a block of the transit level reserved for it */
  loadTemplate(S: ShuttleTemplate): boolean {
    const id = templateShuttleId(S);
    const size = Shuttle.templateSize(id);
    const reservation = {};
    const spot = size && reserveTransit(reservation, 2 * Math.max(...size));
    if (!spot) {
      warn(`failed to reserve an area for shuttle template loading (${id})`);
      return false;
    }
    const sh = Shuttle.fromTemplate(S.portId, id, { x: spot.x, y: spot.y, z: transit.z, mapId: null });
    const block = transit.reserved.get(reservation)!;
    transit.reserved.delete(reservation);
    if (!sh) {
      const msg = `load_template(): Shuttle Template ${id} has no mobile docking port. Aborting import.`;
      messageAdmins(msg);
      warn(msg);
      return false;
    }
    // The reservation goes with the shuttle, freed when it docks or ceases
    transit.reserved.set(sh, block);
    this.previewShuttle = sh;
    return true;
  }

  /** unload_preview() */
  unloadPreview() {
    this.previewShuttle?.jumpToNullSpace();
    this.previewShuttle = null;
  }

  /**
   * action_load(): the template (the preview, if it is the one previewed) put in place of the existing shuttle, at
   * the dock it sits at with its timer and mode, or at the given dock; the existing shuttle and all aboard cease
   */
  actionLoad(S: ShuttleTemplate, destinationPort: string | null = null): Shuttle | null {
    // Check for an existing preview
    if (this.previewShuttle && S !== this.previewTemplate) {
      this.previewShuttle.jumpToNullSpace();
      this.previewShuttle = null;
      this.previewTemplate = null;
    }
    if (!this.previewShuttle) {
      if (this.loadTemplate(S)) this.linkup(this.previewShuttle!, templateShuttleId(S), destinationPort ? docks.get(destinationPort) ?? null : null);
      this.previewTemplate = S;
    }
    const preview = this.previewShuttle as Shuttle | null;
    if (!preview) return null;
    // The existing shuttle's information, if any
    let timer = 0;
    let mode = ShuttleMode.Idle;
    let D: string | null = null;
    if (destinationPort) D = destinationPort;
    else if (this.existingShuttle) {
      timer = this.existingShuttle.timer;
      mode = this.existingShuttle.mode;
      D = this.existingShuttle.currentDock;
    }
    if (D) {
      // Someone else docked there is fine: they're about to be replaced
      const result = preview.canDock(D);
      if (result !== DockStatus.CanDock && result !== DockStatus.SomeoneElseDocked) {
        warn(`Template shuttle ${preview.name} cannot dock at ${D} (${result}).`);
        return null;
      }
    }
    this.existingShuttle?.jumpToNullSpace();
    // With no dock it stays where it was loaded, out in transit
    if (D) {
      const forceMemory = preview.movementForce;
      preview.movementForce = { KNOCKDOWN: 0, THROW: 0 };
      preview.initiateDocking(D);
      preview.movementForce = forceMemory;
    }
    // Shuttle state is a mode and a timer based on world.time, so the existing shuttle's old values carry over
    preview.timer = timer;
    preview.mode = mode;
    this.register(preview);
    this.previewShuttle = null;
    this.previewTemplate = null;
    this.existingShuttle = null;
    this.selected = null;
    return preview;
  }

  /** register(): into SSshuttle.mobile; an emergency shuttle (but the backup) becomes the emergency shuttle */
  register(M: Shuttle) {
    // Two can share an id: whichever came first answers to it
    let key = M.id;
    for (let i = 2; this.shuttles.has(key) && this.shuttles.get(key) !== M; i++) key = `${M.id}#${i}`;
    this.shuttles.set(key, M);
    if (!M.portType.startsWith("/obj/docking_port/mobile/emergency") || M.portType === "/obj/docking_port/mobile/emergency/backup") return;
    this.emergency = M;
    // The construction kit docks at the station as soon as it's registered
    if (M.portType === "/obj/docking_port/mobile/emergency/shuttle_build") M.initiateDocking("emergency_home");
  }

  /** dock_id(): false when there is no such dock */
  moveToDock(sh: Shuttle, dockId: string) {
    return sh.initiateDocking(dockId);
  }

  /** Into the shuttle's room in hyperspace */
  moveToTransit(sh: Shuttle) {
    const spot = sh.transitSpot();
    if (spot) sh.moveTo(spot.x, spot.y, this.transitZ, sh.templateDir, null);
  }

  // ---- the timer ----
  setTimer(wait: number) {
    this.timer = world.time + wait;
    this.lastTimerLength = wait;
  }

  /** modTimer() */
  modTimer(multiple: number) {
    let remaining = this.timer - world.time;
    if (remaining < 0 || !this.lastTimerLength) return;
    remaining *= multiple;
    this.lastTimerLength *= multiple;
    this.setTimer(remaining);
  }

  /** invertTimer(): the time to go back is the time already flown */
  private invertTimer() {
    if (!this.lastTimerLength) return;
    const remaining = this.timer - world.time;
    if (remaining > 0) this.setTimer(this.lastTimerLength - remaining);
  }

  /** timeLeft(): what's left of the timer, in seconds by default */
  timeLeft(divisor = 10): number {
    if (divisor <= 0) divisor = 10;
    const remaining = !this.timer ? PORT_CALL_TIME * this.engineCoeff : Math.max(0, this.timer - world.time);
    return Math.round(remaining / divisor);
  }

  /** getModeStr(): the three letters on status displays and the status panel */
  getModeStr(): string {
    switch (this.mode) {
      case ShuttleMode.Igniting: return "IGN";
      case ShuttleMode.Recall: return "RCL";
      case ShuttleMode.Call: return "ETA";
      case ShuttleMode.Docked: return "ETD";
      case ShuttleMode.Escape: return "ESC";
      case ShuttleMode.Stranded: return "ERR";
      default: return "";
    }
  }

  /** getTimerStr() */
  getTimerStr(): string {
    if (this.mode === ShuttleMode.Stranded) return "--:--";
    const timeleft = this.timeLeft();
    if (timeleft > HOUR / 10) return "--:--";
    if (timeleft > 0) return `${String(Math.floor(timeleft / 60) % 60).padStart(2, "0")}:${String(timeleft % 60).padStart(2, "0")}`;
    return "00:00";
  }

  // ---- calling and recalling ----
  /**
   * request(): on its way, taking the call time scaled by the alert level (twice as long on green, half on red) or by
   * the coefficient given. An admin can call it while it is being recalled
   */
  request(signalOrigin: Area | null, reason: string, redAlert: boolean, setCoefficient?: number) {
    if (setCoefficient === undefined) {
      const level = SEC_LEVELS.indexOf(security.level);
      setCoefficient = level === 0 ? 2 : level === 1 ? 1 : 0.5;
    }
    const callTime = this.emergencyCallTime * setCoefficient * this.engineCoeff;
    if (this.mode !== ShuttleMode.Recall && this.mode !== ShuttleMode.Idle && this.mode !== ShuttleMode.Call) return;
    this.mode = ShuttleMode.Call;
    this.setTimer(callTime);
    this.emergencyCallAmount++;
    this.emergencyLastCallLoc = prob(70) ? signalOrigin : null;
    priorityAnnounce(`The emergency shuttle has been called. ${redAlert ? "Red Alert state confirmed: Dispatching priority shuttle. " : ""}It will arrive in ${this.timeLeft(600)} minutes.${reason}${this.emergencyLastCallLoc ? "\n\nCall signal traced. Results can be viewed on any communications console." : ""}`, "", "sound/ai/shuttlecalled", AnnounceType.Priority);
  }

  /** cancel(): turned round to fly home */
  cancel(signalOrigin: Area | null) {
    if (this.mode !== ShuttleMode.Call || this.emergencyNoRecall) return;
    this.invertTimer();
    this.mode = ShuttleMode.Recall;
    this.emergencyLastCallLoc = prob(70) ? signalOrigin : null;
    priorityAnnounce(`The emergency shuttle has been recalled.${this.emergencyLastCallLoc ? " Recall signal traced. Results can be viewed on any communications console." : ""}`, "", "sound/ai/shuttlerecalled", AnnounceType.Priority);
  }

  /** requestEvac(): a call from a communications console or an AI */
  requestEvac(user: Mob, callReason: string) {
    if (!this.emergency) return;
    const srd = settings.game.shuttleRefuelDelay;
    if (world.time - SSticker.roundStartTime < srd) {
      user.toChat(`The emergency shuttle is refueling. Please wait ${displayTimeText(srd - (world.time - SSticker.roundStartTime))} before trying again.`);
      return;
    }
    switch (this.mode) {
      case ShuttleMode.Recall: return user.toChat("The emergency shuttle may not be called while returning to CentCom.");
      case ShuttleMode.Call: return user.toChat("The emergency shuttle is already on its way.");
      case ShuttleMode.Docked: return user.toChat("The emergency shuttle is already here.");
      case ShuttleMode.Igniting: return user.toChat("The emergency shuttle is firing its engines to leave.");
      case ShuttleMode.Escape: return user.toChat("The emergency shuttle is moving away to a safe distance.");
      case ShuttleMode.Stranded: return user.toChat("The emergency shuttle has been disabled by CentCom.");
    }
    callReason = escapeHtml(callReason).trim();
    const level = SEC_LEVELS.indexOf(security.level);
    if (callReason.length < CALL_SHUTTLE_REASON_LENGTH && level > 0) return user.toChat("You must provide a reason.");
    const signalOrigin = user.getTurf()?.area ?? null;
    const emergencyReason = `\nNature of emergency:\n\n${unescape(callReason)}`;
    this.request(signalOrigin, emergencyReason, level >= 2);
    log(LogCategory.Game, `${user.userkey}/${user.realName} has called the shuttle.`);
    log(LogCategory.Shuttle, `${user.userkey}/${user.realName} has called the emergency shuttle: ${callReason}`);
    deadchatBroadcast(` has called the shuttle at <span class='name'>${escapeHtml(signalOrigin?.name ?? "")}</span>.`, `<span class='name'>${escapeHtml(user.realName)}</span>`, { follow: user });
    if (callReason) {
      SSblackbox.recordFeedback(FeedbackType.Text, "shuttle_reason", 1, callReason);
      log(LogCategory.Game, `Shuttle call reason: ${callReason}`);
    }
    const msg = `${escapeHtml(user.userkey ?? "")}/${escapeHtml(user.realName)} has called the shuttle. (<a href='#' data-action='ui' data-ui='admin' data-act='trigger_centcom_recall'>TRIGGER CENTCOM RECALL</a>)`;
    log(LogCategory.Admin, `${user.userkey}/${user.realName} has called the shuttle.`);
    for (const p of world.clients()) if (p.isAdmin()) p.toChat(`<span class='admin'><span class='prefix'>ADMIN LOG:</span> <span class='message'>${msg}</span></span>`, ChatType.Admin);
  }

  /** centcom_recall(): CentCom turns the shuttle round, with a report saying why, if it's still the same call */
  centcomRecall(oldTimer: number, admiralMessage: string | null, printReport: (text: string) => void) {
    if (this.mode !== ShuttleMode.Call || this.timer !== oldTimer) return;
    this.cancel(null);
    admiralMessage ||= pick(ADMIRAL_MESSAGES);
    printReport(
      `**Nanotrasen Update**: Request For Shuttle.\n---\nTo whom it may concern:\n\nWe have taken note of the situation upon ${stationName()} and have come to the conclusion that it does not warrant the abandonment of the station.\nIf you do not agree with our opinion we suggest that you open a direct line with us and explain the nature of your crisis.\n\n*This message has been automatically generated based upon readings from long range diagnostic tools. To assure the quality of your request every finalized report is reviewed by an on-call rear admiral.*\n**Rear Admiral's Notes:** *${admiralMessage}*`,
    );
  }

  /** The admiral messages an admin's CentCom recall offers by default */
  randomAdmiralMessage(): string {
    return pick(ADMIRAL_MESSAGES);
  }

  /** cancelEvac(): a recall from a communications console */
  cancelEvac(user: Mob): boolean {
    if (!this.canRecall()) return false;
    const area = user.getTurf()?.area ?? null;
    this.cancel(area);
    log(LogCategory.Game, `${user.userkey}/${user.realName} has recalled the shuttle.`);
    log(LogCategory.Shuttle, `${user.userkey}/${user.realName} has recalled the emergency shuttle`);
    messageAdmins(`${user.userkey}/${user.realName} has recalled the shuttle.`);
    deadchatBroadcast(` has recalled the shuttle from <span class='name'>${escapeHtml(area?.name ?? "")}</span>.`, `<span class='name'>${escapeHtml(user.realName)}</span>`, { follow: user });
    return true;
  }

  /** canRecall(): not too late for the alert level (no later than the call time on green, half that on blue, a quarter above) */
  canRecall(): boolean {
    if (!this.emergency || this.mode !== ShuttleMode.Call || this.emergencyNoRecall || SSticker.mode?.name === "meteor") return false;
    const left = this.timeLeft(1);
    const level = SEC_LEVELS.indexOf(security.level);
    if (level === 0) return left >= this.emergencyCallTime;
    if (level === 1) return left >= this.emergencyCallTime * 0.5;
    return left >= this.emergencyCallTime * 0.25;
  }

  /** block_recall(): no recalling the shuttle for a while */
  blockRecall(lockoutTimer: number) {
    this.emergencyNoRecall = true;
    this.addTimer(() => (this.emergencyNoRecall = false), lockoutTimer);
  }

  /** When the station last had a connected player alive on it, for the empty round's call */
  private lastOccupied = 0;
  /**
   * CheckAutoEvac(): too few of those who joined still alive, and the shuttle comes, unrecallable. Only those
   * connected count, as in the original's player_list. Not in the original: a minute with no connected player alive
   * on the station (or alive anywhere as one of its crew) calls it whatever the threshold, so a round that everyone
   * has died in or left ends. Ghosts and the lobby don't keep it going
   */
  private checkAutoEvac() {
    if (this.emergencyNoEscape || this.emergencyNoRecall || !this.emergency || !SSticker.hasRoundStarted()) return;
    let alive = 0;
    let crewed = false;
    for (const p of world.players) {
      if (!p.connected || p.inPanel) continue;
      const m = p.mob;
      if (!m || m.stat === Stat.Dead) continue;
      alive++;
      const T = m.getTurf();
      const role = m.mind?.assignedRole ?? "";
      if ((T && isStationLevel(T.z)) || ALL_JOBS.includes(role) || NONHUMAN_POSITIONS.includes(role)) crewed = true;
    }
    if (crewed) this.lastOccupied = world.time;
    const empty = !crewed && world.time - Math.max(this.lastOccupied, SSticker.roundStartTime) >= EMPTY_SERVER_GRACE;
    const threshold = settings.game.emergencyShuttleAutocallThreshold;
    if (!threshold && !empty) return;
    const total = SSticker.joinedPlayers.size;
    if (total <= 0 && !empty) return;
    if (empty || alive / total <= threshold) {
      const msg = "Automatically dispatching shuttle due to crew death.";
      messageAdmins(msg);
      log(LogCategory.Game, `${msg} Alive: ${alive}, Roundstart: ${total}, Threshold: ${threshold}`);
      this.emergencyNoRecall = true;
      priorityAnnounce("Catastrophic casualties detected: crisis shuttle protocols activated - jamming recall signals across all frequencies.");
      // The original only checks the time left, which for a shuttle not yet called is its 10 second transit, so it
      // could only hurry a shuttle already on its way. Here one at CentCom (or turned back) is called too
      const idle = this.mode === ShuttleMode.Idle || this.mode === ShuttleMode.Recall;
      if (idle || this.timeLeft(1) > this.emergencyCallTime * 0.4) this.request(null, "", false, 0.4);
    }
  }

  /** autoEvac(): with no working communications console or active AI left on the station, the shuttle calls itself */
  autoEvac() {
    if (SSticker.phase !== "playing") return;
    const callers: ShuttleCaller[] = [...shuttleCallerList];
    for (const m of world.mobs) {
      if (!m.isType("/mob/living/silicon/ai") || m.destroyed || m.stat === Stat.Dead) continue;
      const AI = m as Mob & { deployedShell?: Mob | null };
      callers.push({
        getTurf: () => AI.getTurf(),
        // An AI in an empty shell, or one out cold or without a player, can't
        canCallShuttle: () => !(AI.deployedShell && !AI.deployedShell.client) && !AI.stat && !!AI.client,
      });
    }
    for (const thing of callers) {
      if (!thing.canCallShuttle()) continue;
      const T = thing.getTurf();
      if (T && isStationLevel(T.z)) return;
    }
    if (this.mode === ShuttleMode.Idle || this.mode === ShuttleMode.Recall) {
      this.request(null, "", false, 2.5);
      log(LogCategory.Game, "There is no means of calling the shuttle anymore. Shuttle automatically called.");
      messageAdmins("All the communications consoles were destroyed and all AIs are inactive. Shuttle called.");
    }
  }

  // ---- hostile environments ----
  registerHostileEnvironment(bad: HostileEnvironment) {
    this.hostileEnvironments.add(bad);
    this.checkHostileEnvironment();
  }

  clearHostileEnvironment(bad: HostileEnvironment) {
    this.hostileEnvironments.delete(bad);
    this.checkHostileEnvironment();
  }

  /** checkHostileEnvironment(): a shuttle firing its engines is stranded while any remain, and given three minutes once none do */
  checkHostileEnvironment() {
    for (const d of [...this.hostileEnvironments]) if (d.destroyed) this.hostileEnvironments.delete(d);
    this.emergencyNoEscape = this.hostileEnvironments.size > 0;
    if (!this.emergency) return;
    if (this.emergencyNoEscape && this.mode === ShuttleMode.Igniting) {
      this.mode = ShuttleMode.Stranded;
      this.timer = 0;
      this.soundPlayed = false;
      priorityAnnounce("Hostile environment detected. Departure has been postponed indefinitely pending conflict resolution.", "", "sound/misc/notice1", AnnounceType.Priority);
    }
    if (!this.emergencyNoEscape && this.mode === ShuttleMode.Stranded) {
      this.mode = ShuttleMode.Docked;
      this.setTimer(this.emergencyDockTime);
      priorityAnnounce("Hostile environment resolved. You have 3 minutes to board the Emergency Shuttle.", "", "sound/ai/shuttledock", AnnounceType.Priority);
    }
  }

  /**
   * is_hijacked(): only antagonists aboard the emergency shuttle (crew in the brig don't count), and at least one
   * of them is out to hijack it
   */
  isHijacked(): boolean {
    const shuttle = this.emergency;
    if (!shuttle) return false;
    const areas = new Set(shuttle.turfs().map((t) => t.area));
    let hasPeople = false;
    let hijackerPresent = false;
    for (const p of world.players) {
      const player = p.mob;
      if (!(player instanceof Living) || !player.mind || player.stat === Stat.Dead) continue;
      // Borgs are technically dead anyway, animals don't count, and neither do brains
      if (player.isType("/mob/living/silicon") || player.isType("/mob/living/simple_animal") || player.isType("/mob/living/brain")) continue;
      const T = player.getTurf();
      if (!T || !areas.has(T.area)) continue;
      hasPeople = true;
      const location = player.mind.current?.getTurf();
      const inBrig = !!location && (location.isType("/turf/open/floor/plasteel/shuttle/red") || location.isType("/turf/open/floor/mineral/plastitanium/red/brig"));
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

  /** ShuttleDBStuff(): the round's shuttle name */
  private shuttleDBStuff() {
    if (!db.enabled || !this.emergency) return;
    void db.exec(`UPDATE ${db.t("round")} SET shuttle_name = ? WHERE id = ?`, [this.emergency.name, SSticker.roundId]);
  }

  /** enterTransit(): off into hyperspace, unless the station is locked down after the nuke */
  private enterTransit(sh: Shuttle) {
    if (this.lockdown && isStationLevel(sh.z)) {
      this.mode = ShuttleMode.Idle;
      return;
    }
    this.moveToTransit(sh);
  }

  override fire() {
    for (const P of this.shuttles.values()) if (P !== this.emergency) P.check();
    this.checkEmergency();
    this.checkAutoEvac();
  }

  /** /obj/docking_port/mobile/emergency/check() */
  private checkEmergency() {
    const sh = this.emergency;
    if (!sh || !this.timer) return;
    const timeLeft = this.timeLeft(1);
    // The emergency shuttle doesn't work like others so this ripple check is slightly different (and a recall leaves them)
    if (!sh.ripples.length && timeLeft <= SHUTTLE_RIPPLE_TIME && (this.mode === ShuttleMode.Call || this.mode === ShuttleMode.Escape)) {
      sh.createRipples(this.mode === ShuttleMode.Call ? "emergency_home" : "emergency_away");
    }
    switch (this.mode) {
      case ShuttleMode.Recall:
        if (timeLeft <= 0) {
          this.mode = ShuttleMode.Idle;
          this.timer = 0;
        }
        break;
      case ShuttleMode.Call:
        if (timeLeft <= 0) {
          if (!this.moveToDock(sh, "emergency_home")) {
            this.setTimer(20);
            return;
          }
          this.mode = ShuttleMode.Docked;
          this.setTimer(this.emergencyDockTime);
          priorityAnnounce(`The Emergency Shuttle has docked with the station. You have ${this.timeLeft(600)} minutes to board the Emergency Shuttle.`, "", "sound/ai/shuttledock", AnnounceType.Priority);
          this.shuttleDBStuff();
        }
        break;
      case ShuttleMode.Docked:
        if (timeLeft <= ENGINES_START_TIME) {
          this.mode = ShuttleMode.Igniting;
          this.checkHostileEnvironment();
        }
        break;
      case ShuttleMode.Igniting:
        // Stranded if anything hostile remains
        this.checkHostileEnvironment();
        if (this.emergencyNoEscape) return;
        // REV UP THOSE ENGINES: four seconds left, synced to the launch
        if (timeLeft <= 50 && !this.soundPlayed) {
          this.soundPlayed = true;
          hyperspaceSound(sh, "begin");
        }
        if (timeLeft <= 0 && !this.emergencyNoEscape) {
          // Each escape pod (or such spaceship) to its own transit room
          for (const M of [...this.shuttles.values()]) if (M !== sh) M.onEmergencyLaunch();
          hyperspaceSound(sh, "progress");
          this.enterTransit(sh);
          this.mode = ShuttleMode.Escape;
          this.setTimer(this.emergencyEscapeTime * this.engineCoeff);
          priorityAnnounce(`The Emergency Shuttle has left the station. Estimate ${this.timeLeft(600)} minutes until the shuttle docks at Central Command.`, "", null, AnnounceType.Priority);
          world.events.emit("shuttleDeparted");
        }
        break;
      case ShuttleMode.Stranded:
        this.checkHostileEnvironment();
        break;
      case ShuttleMode.Escape:
        if (this.soundPlayed && timeLeft <= HYPERSPACE_END_TIME) hyperspaceSound(sh, "end");
        if (timeLeft <= PARALLAX_LOOP_TIME) {
          // parallax_slowdown(), the pods' too
          sh.parallaxMovedir = 0;
          for (const M of this.shuttles.values()) if (M.launchStatus === LaunchStatus.EndgameLaunched && M.portType === "/obj/docking_port/mobile/pod") M.parallaxMovedir = 0;
        }
        if (timeLeft <= 0) {
          // Each escape pod to its own dock at CentCom
          for (const M of [...this.shuttles.values()]) if (M !== sh) M.onEmergencyDock();
          // Unless it's been hijacked, to CentCom
          let destinationDock = "emergency_away";
          if (this.isHijacked()) {
            destinationDock = "emergency_syndicate";
            minorAnnounce("Corruption detected in shuttle navigation protocols. Please contact your supervisor.", "SYSTEM ERROR:", true);
          }
          this.moveToDock(sh, destinationDock);
          if (destinationDock === "emergency_syndicate") openSyndicateDock(sh);
          this.mode = ShuttleMode.Endgame;
          this.timer = 0;
          world.events.emit("shuttleArrived", sh);
          SSticker.endRound("The emergency shuttle has docked at Central Command.");
        }
        break;
    }
  }

  /** Did this mob make it out on the shuttle (for objectives and the round end report) */
  escaped(m: Living): boolean {
    if (this.mode !== ShuttleMode.Endgame || !this.emergency) return false;
    return this.emergency.turfs().includes(m.getTurf()!) && m.stat !== Stat.Dead;
  }

  /** The status panel's line: the mode and the timer */
  statLines(): [string, string][] {
    if (!this.emergency) return [];
    const eta = this.getModeStr();
    return eta ? [[eta, this.getTimerStr()]] : [];
  }
}

/** html_decode() */
function unescape(s: string): string {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

/** "/datum/map_template/shuttle/arrival/box" -> "arrival_box" */
function templateFile(t: string) {
  const m = t.match(/\/datum\/map_template\/shuttle\/(\w+)\/(\w+)$/);
  return m ? `${m[1]}_${m[2]}` : null;
}

export const SSshuttle = Master.add(new ShuttleSubsystem());
shuttleHooks.lockdown = () => SSshuttle.lockdown;
// set_security_level(): a shuttle on its way (or on its way back) speeds up or slows down with the alert level
world.events.on("securityLevel", (level: SecLevel, old: SecLevel) => {
  if (SSshuttle.mode !== ShuttleMode.Call && SSshuttle.mode !== ShuttleMode.Recall) return;
  const from = SEC_LEVELS.indexOf(old);
  switch (level) {
    case "green":
      SSshuttle.modTimer(from >= 2 ? 4 : 2);
      break;
    case "blue":
      SSshuttle.modTimer(from < 1 ? 0.5 : 2);
      break;
    case "red":
      if (from < 2) SSshuttle.modTimer(from === 0 ? 0.25 : 0.5);
      break;
    case "delta":
      if (from === 0) SSshuttle.modTimer(0.25);
      else if (from === 1) SSshuttle.modTimer(0.5);
      break;
  }
});
shuttleHooks.messageAdmins = messageAdmins;
shuttleHooks.modEmergencyTimer = (sh, multiple) => {
  if (sh !== SSshuttle.emergency) return false;
  // in_flight(), which for this one is also the way out
  const flying = [ShuttleMode.Call, ShuttleMode.Recall, ShuttleMode.Prearrival, ShuttleMode.Escape];
  if (flying.includes(SSshuttle.mode)) SSshuttle.modTimer(multiple);
  return true;
};
shuttleHooks.deregister = (sh) => {
  for (const [id, M] of SSshuttle.shuttles) if (M === sh) SSshuttle.shuttles.delete(id);
};
shuttleHooks.shuttles = () => [...SSshuttle.shuttles.values()];
// An AI dying or deleted might have been the last thing that could call the shuttle
world.events.on("aiDied", () => SSshuttle.autoEvac());
world.events.on("aiDestroyed", () => SSshuttle.autoEvac());

/** Aboard the emergency shuttle after it has left the station */
function onDepartedShuttle(A: Atom): boolean {
  const T = A.getTurf();
  if (!T || !SSshuttle.emergency) return false;
  if (SSshuttle.mode !== ShuttleMode.Escape && SSshuttle.mode !== ShuttleMode.Endgame) return false;
  return SSshuttle.emergency.turfs().includes(T);
}

/** onCentCom(): at Central Command, or aboard a shuttle that got away to it */
export function onCentCom(A: Atom): boolean {
  const T = A.getTurf();
  if (!T) return false;
  if (onDepartedShuttle(A)) return true;
  if (!isCentcomLevel(T.z)) return false;
  return T.area.isType("/area/centcom");
}

/**
 * A departure: the syndicate base's blast doors at its shuttle dock (/obj/machinery/door/poddoor/shuttledock) open
 * when the hijacked emergency shuttle docks there. The original has their check() but nothing calls it, so they
 * stayed shut
 */
function openSyndicateDock(sh: Shuttle) {
  const turfs = sh.turfs();
  if (!turfs.length) return;
  const z = turfs[0].z;
  const xs = turfs.map((t) => t.x), ys = turfs.map((t) => t.y);
  const [x0, x1, y0, y1] = [Math.min(...xs) - 2, Math.max(...xs) + 2, Math.min(...ys) - 2, Math.max(...ys) + 2];
  for (const A of world.atoms.values()) {
    if (A.z !== z || A.x < x0 || A.x > x1 || A.y < y0 || A.y > y1 || !A.isType("/obj/machinery/door/poddoor/shuttledock")) continue;
    void (A as Atom & { open(): Promise<boolean> }).open();
  }
}
