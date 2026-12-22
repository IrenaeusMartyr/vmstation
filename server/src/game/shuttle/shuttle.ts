// shuttles. Ported from modules/shuttle. a shuttle is a bunch of turfs in an /area/shuttle that
// gets picked up and put down somewhere else, rotated to match the dock. Emergency shuttle, arrivals,
// cargo, all the same machinery underneath
import fs from "node:fs";
import path from "node:path";
import { NORTH, SOUTH, EAST, WEST, turnDir, type Overlay } from "@vmstation/shared";
import { Obj, EMAGGED, INDESTRUCTIBLE } from "../../engine/obj";
import { escapeHtml, NOJAUNT_1, type Atom } from "../../engine/atom";
import { ChangeTurfFlag, type Turf } from "../../engine/turf";
import type { Area } from "../../engine/area";
import { MOVE_FORCE_EXTREMELY_STRONG, Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { world, type MapJson } from "../../engine/world";
import { isSubtype, typeExists } from "../../engine/typetree";
import { DATA } from "../../config";
import { info, warn, log, LogCategory } from "../../log";
import { Space } from "../turfs/turfs";
import { Living } from "../mobs/living";
import { airOf, airUpdateTurf, initTurfAir } from "../atmos/air";
import type { GasMixture } from "../atmos/gas";
import { OpenTurf } from "../turfs/turfs";
import { readJson } from "../../util/json";
import { SSblackbox, FeedbackType } from "../blackbox";
import { isStationLevel } from "../levels";
import { security, SEC_LEVELS } from "../announce";
import { Mob } from "../../engine/mob";
import { edgeTarget } from "../effects/edge";
import { pick, rand, shakeCamera } from "../util";
import { crosslinkedLevels, TRANSITIONEDGE } from "../space_transition";
import "./ripple";
import { prompts } from "../input";
import { game } from "../hooks";
import { isFrontier } from "../frontier/mode";
import type { Ripple } from "./ripple";

/** SHUTTLE_RIPPLE_TIME: how long before arriving the ripples show where it will land */
export const SHUTTLE_RIPPLE_TIME = 100;
/** PARALLAX_LOOP_TIME: how long before arriving the stars start to slow down */
export const PARALLAX_LOOP_TIME = 25;
/** The bounds of a shuttle's engine coefficient, and how many engines get one that started without any to full speed */
const ENGINE_COEFF_MIN = 0.5;
const ENGINE_COEFF_MAX = 2;
const ENGINE_DEFAULT_MAXSPEED_ENGINES = 5;

const ANGLE: Record<number, number> = { [NORTH]: 0, [EAST]: 90, [SOUTH]: 180, [WEST]: 270 };
const DIR_AT: Record<number, number> = { 0: NORTH, 90: EAST, 180: SOUTH, 270: WEST };

/** rotate a map-space offset clockwise by degrees */
function rotate(dx: number, dy: number, deg: number): [number, number] {
  switch (((deg % 360) + 360) % 360) {
    case 90: return [dy, -dx];
    case 180: return [-dx, -dy];
    case 270: return [-dy, dx];
    default: return [dx, dy];
  }
}


export class DockingPort extends Obj {
  override singularityAct(): number {
    return 0;
  }
  override type = "/obj/docking_port";
  override anchored = true;
  mapId: string | null = null;
  width = 0;
  height = 0;
  dwidth = 0;
  dheight = 0;
  jsonKey: string | null = null;
  roundstartTemplate: string | null = null;
  /** hidden: kept off the navigation computers' screens */
  hidden = false;
  /** delete_after: a one-use port, gone once its shuttle flies off */
  deleteAfter = false;
  /** return_coords(): the corners of the rectangle the port covers, set down at x, y facing dir */
  returnCoords(x = this.x, y = this.y, dir = this.dir): [number, number, number, number] {
    return portCoords(this, x, y, dir);
  }
  override initialize() {
    super.initialize();
    this.invisibility = 101;
    if (!this.isType("/obj/docking_port/stationary")) return;
    // Stationary ports are numbered in the order they come, unless mapped with an id
    stationaryCount++;
    this.mapId ??= String(stationaryCount);
    if (this.name === "dock") this.name = `dock${stationaryCount}`;
    docks.set(String(this.mapId), this);
  }
}

/** /obj/docking_port/stationary/public_mining_dock: stays behind when the mining base leaves, and from then on the mining shuttles can dock there */
export class PublicMiningDock extends DockingPort {
  override type = "/obj/docking_port/stationary/public_mining_dock";
  enable() {
    if (docks.get(String(this.mapId)) === this) docks.delete(String(this.mapId));
    this.mapId = "mining_public";
    docks.set(this.mapId, this);
  }
}

/** SSshuttle.stationary, by id */
export const docks = new Map<string, DockingPort>();

/** A port's size, and where it sits within it */
interface PortBounds {
  width: number;
  height: number;
  dwidth: number;
  dheight: number;
}

/** return_coords(): x0, y0, x1, y1, the bounding corners of a port's rectangle set down at x, y facing dir */
export function portCoords(port: PortBounds, x: number, y: number, dir: number): [number, number, number, number] {
  // byond's sin and cos functions are inaccurate. This is faster and perfectly accurate
  let cos = 1;
  let sin = 0;
  if (dir === WEST) [cos, sin] = [0, 1];
  else if (dir === SOUTH) [cos, sin] = [-1, 0];
  else if (dir === EAST) [cos, sin] = [0, -1];
  const { width, height, dwidth, dheight } = port;
  return [x + -dwidth * cos - -dheight * sin, y + -dwidth * sin + -dheight * cos, x + (-dwidth + width - 1) * cos - (-dheight + height - 1) * sin, y + (-dwidth + width - 1) * sin + (-dheight + height - 1) * cos];
}

/** The x and y values two rectangles share (get_overlap()) */
export interface DockOverlap {
  xs: Set<number>;
  ys: Set<number>;
}

function spanOf(a: number, b: number) {
  const out = new Set<number>();
  for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.add(i);
  return out;
}

/** get_dock_overlap(): every stationary port on a level whose rectangle meets this one */
export function dockOverlap(x0: number, y0: number, x1: number, y1: number, z: number): Map<DockingPort, DockOverlap> {
  const out = new Map<DockingPort, DockOverlap>();
  const xs0 = spanOf(x0, x1), ys0 = spanOf(y0, y1);
  for (const port of new Set(docks.values())) {
    if (port.destroyed || port.z !== z) continue;
    const [a, b, c, d] = port.returnCoords();
    const xs = new Set([...spanOf(a, c)].filter((x) => xs0.has(x)));
    const ys = new Set([...spanOf(b, d)].filter((y) => ys0.has(y)));
    if (xs.size && ys.size) out.set(port, { xs, ys });
  }
  return out;
}

/** What a hidden shuttle's landing turf looked like before it landed: navigation computers keep showing that */
export interface HiddenTurf {
  x: number;
  y: number;
  z: number;
  type: string;
  icon: string;
  iconState: string;
  dir: number;
}

/** A turf's place, which outlasts the turf itself changing */
export const turfKey = (T: { x: number; y: number; z: number }) => `${T.x},${T.y},${T.z}`;

/** SSshuttle.hidden_shuttle_turfs: the turfs hidden shuttles sit on, as they looked before, by place */
export const hiddenShuttleTurfs = new Map<string, HiddenTurf>();

/** update_hidden_docking_ports(): unhide some turfs, hide others, and tell the navigation computers */
export function updateHiddenDockingPorts(removeTurfs: string[] | null, addTurfs: Turf[] | null) {
  if (removeTurfs) for (const k of removeTurfs) hiddenShuttleTurfs.delete(k);
  if (addTurfs) for (const T of addTurfs) hiddenShuttleTurfs.set(turfKey(T), { x: T.x, y: T.y, z: T.z, type: T.type, icon: T.icon, iconState: T.iconState, dir: T.dir });
  world.events.emit("hiddenDockingPortsChanged");
}
let stationaryCount = 0;

/**
 * /obj/docking_port/stationary/random: a pod's landing spot, put at random on lavaland's outdoors when the map
 * loads, kept clear of the map's edge
 */
export class RandomDock extends DockingPort {
  override type = "/obj/docking_port/stationary/random";
  targetArea = "/area/lavaland/surface/outdoors";
  edgeDistance = 16;
  /** Placed once every level has loaded */
  pendingPlacement = false;
  override initialize() {
    super.initialize();
    if (world.mapload) this.pendingPlacement = true;
  }
  /** Initialize()'s placement; false (and deleted) if nowhere was suitable */
  place(): boolean {
    this.pendingPlacement = false;
    const turfs = [...world.getArea(this.targetArea).turfs];
    const originalLen = turfs.length;
    while (turfs.length) {
      const i = Math.floor(Math.random() * turfs.length);
      const T = turfs[i];
      const lvl = world.level(T.z);
      const maxx = lvl?.width ?? 255;
      const maxy = lvl?.height ?? 255;
      if (T.x < this.edgeDistance || T.y < this.edgeDistance || maxx + 1 - T.x < this.edgeDistance || maxy + 1 - T.y < this.edgeDistance) turfs.splice(i, 1);
      else {
        this.forceMove(T);
        return true;
      }
    }
    warn(`docking port '${this.mapId}' could not be randomly placed in ${this.targetArea}: of ${originalLen} turfs, none were suitable`);
    docks.delete(String(this.mapId));
    this.qdel();
    return false;
  }
}

/** A shuttle's modes (SHUTTLE_*) */
export enum ShuttleMode {
  Idle = "idle",
  Igniting = "igniting",
  Recall = "recalled",
  Call = "called",
  Docked = "docked",
  Stranded = "stranded",
  Escape = "escape",
  Endgame = "endgame",
  Recharging = "recharging",
  Prearrival = "landing",
}

/** Launching shuttles to CentCom when the emergency shuttle leaves */
export enum LaunchStatus {
  NoLaunch = -1,
  Unlaunched = 0,
  EndgameLaunched = 1,
  EarlyLaunched = 2,
  EndgameTransit = 3,
}

/** canDock()'s answers */
export enum DockStatus {
  CanDock = "can_dock",
  NotADockingPort = "not a docking port",
  DwidthTooLarge = "docking width too large",
  WidthTooLarge = "width too large",
  DheightTooLarge = "docking height too large",
  HeightTooLarge = "height too large",
  AlreadyDocked = "we are already docked",
  SomeoneElseDocked = "someone else docked",
}

/** The mobile docking port vars a template's port can override */
interface PortVars {
  id?: string;
  name?: string;
  dir?: number;
  callTime?: number;
  ignitionTime?: number;
  rechargeTime?: number;
  prearrivalTime?: number;
  portDirection?: number;
  preferredDirection?: number;
  launchStatus?: LaunchStatus;
  movementForce?: { KNOCKDOWN: number; THROW: number };
  hidden?: number | boolean;
}

/** The vars each kind of mobile docking port starts with (the typetree doesn't carry docking ports) */
const PORT_DEFAULTS: Record<string, PortVars> = {
  "/obj/docking_port/mobile": {},
  "/obj/docking_port/mobile/emergency": { id: "emergency", name: "emergency shuttle", dir: EAST, portDirection: WEST },
  "/obj/docking_port/mobile/emergency/backup": { id: "backup", name: "backup shuttle", dir: EAST, portDirection: WEST },
  "/obj/docking_port/mobile/emergency/shuttle_build": { id: "emergency", name: "emergency shuttle", dir: EAST, portDirection: WEST },
  "/obj/docking_port/mobile/pod": { id: "pod", name: "escape pod", launchStatus: LaunchStatus.Unlaunched },
  "/obj/docking_port/mobile/arrivals": { id: "arrivals", name: "arrivals shuttle", dir: WEST, portDirection: SOUTH, callTime: Infinity, ignitionTime: 50 },
  "/obj/docking_port/mobile/pirate": { id: "pirateship", name: "pirate shuttle", rechargeTime: 1800 },
  "/obj/docking_port/mobile/supply": { id: "supply", name: "supply shuttle", callTime: 600, dir: WEST, portDirection: EAST, movementForce: { KNOCKDOWN: 0, THROW: 0 } },
  "/obj/docking_port/mobile/elevator": { id: "elevator", name: "elevator", movementForce: { KNOCKDOWN: 0, THROW: 0 } },
  "/obj/docking_port/mobile/assault_pod": { id: "steel_rain", name: "assault pod" },
  "/obj/docking_port/mobile/auxillary_base": { id: "colony_drop", name: "auxillary base" },
};

/** SHUTTLE_TRANSIT_BORDER: the space kept clear round a shuttle in transit */
const SHUTTLE_TRANSIT_BORDER = 8;

/** The hyperspace level, and the room each shuttle in transit has on it (SSmapping's transit reservations) */
export const transit = {
  z: 0,
  size: 0,
  /** Blocks of the transit level, by the shuttle (or template being previewed) holding them */
  reserved: new Map<object, { x: number; y: number; w: number; h: number }>(),
  /** Not in the original: levels that are one ship each, under way and never landing (overmap/worldship.ts) */
  worlds: new Map<number, Shuttle>(),
};

/** A free square block of the transit level for its owner, room for its side plus the border all round; its centre */
export function reserveTransit(owner: object, size: number): { x: number; y: number } | null {
  let r = transit.reserved.get(owner);
  if (!r) {
    const side = size + SHUTTLE_TRANSIT_BORDER * 2;
    for (let y = 1; !r && y + side - 1 <= transit.size; y++) {
      for (let x = 1; x + side - 1 <= transit.size; x++) {
        const clash = [...transit.reserved.values()].some((o) => x < o.x + o.w && o.x < x + side && y < o.y + o.h && o.y < y + side);
        if (!clash) {
          r = { x, y, w: side, h: side };
          break;
        }
      }
    }
    if (!r) return null;
    transit.reserved.set(owner, r);
  }
  return { x: r.x + Math.floor(r.w / 2), y: r.y + Math.floor(r.h / 2) };
}

/** The mobile port subtypes with procs of their own, by type */
export const shuttleClasses = new Map<string, new (id: string, name: string) => Shuttle>();

/** Where a template is loaded: a dock, or a spot in transit with no dock */
export interface TemplateSpot {
  x: number;
  y: number;
  z: number;
  dir?: number;
  mapId: string | null;
  /** The spot is where the template's bottom left corner goes, rather than its port */
  corner?: boolean;
}

/** What the shuttles ask of SSshuttle, which imports this module */
export const shuttleHooks = {
  /** SSshuttle.lockdown: no transit off the station after the nuke goes off */
  lockdown: () => false,
  messageAdmins: (_msg: string) => {},
  /** SSshuttle.mobile */
  shuttles: (): Shuttle[] => [],
  /** Destroy(force): out of SSshuttle.mobile */
  deregister: (_sh: Shuttle) => {},
  /** The emergency shuttle's engines changed: its mode and timer are SSshuttle's. False for any other shuttle */
  modEmergencyTimer: (_sh: Shuttle, _multiple: number): boolean => false,
  /** An advanced shuttle (overmap/overmap.ts) is sent somewhere by flying there: true when the overmap took it */
  overmapRequest: (_sh: Shuttle, _dockId: string, _user: Mob | null): boolean => false,
};

/** get_docked(): the shuttle sitting at a dock */
export function dockedAt(dockId: string): Shuttle | null {
  return shuttleHooks.shuttles().find((sh) => sh.currentDock === dockId) ?? null;
}
/** SSshuttle.is_in_shuttle_bounds(): in a shuttle's area (not transit's), or within a mobile shuttle's bounds */
export function isInShuttleBounds(A: Atom): boolean {
  const current = A.getTurf()?.area;
  if (current?.isType("/area/shuttle") && !current.isType("/area/shuttle/transit")) return true;
  return shuttleHooks.shuttles().some((M) => M.isInShuttleBounds(A));
}
/** SSshuttle.get_containing_shuttle() */
export function containingShuttle(A: Atom): Shuttle | null {
  // A ship docked inside another (overmap/worldship.ts) is the smaller of the two
  let best: Shuttle | null = null;
  for (const M of shuttleHooks.shuttles()) if (M.isInShuttleBounds(A) && (!best || M.tiles.length < best.tiles.length)) best = M;
  return best;
}
/** area.parallax_movedir: the way the shuttle flying through this part of hyperspace is headed, or 0 anywhere else */
game.parallaxMovedir = (T) => {
  const whole = transit.worlds.get(T.z);
  if (whole) return whole.parallaxMovedir;
  if (T.z !== transit.z) return 0;
  for (const [owner, r] of transit.reserved) {
    if (owner instanceof Shuttle && T.x >= r.x && T.x < r.x + r.w && T.y >= r.y && T.y < r.y + r.h) return owner.parallaxMovedir;
  }
  return 0;
};
/** /obj/docking_port/stationary: a spot shuttles dock at, which stays put while they come and go */
function isStationaryPort(a: import("../../engine/atom").Atom) {
  return a instanceof DockingPort && a.isType("/obj/docking_port/stationary");
}
/** Doesn't leave with the shuttle: the spot's docking ports, and camera mobs (move_on_shuttle) */
function staysBehind(a: import("../../engine/atom").Atom) {
  return isStationaryPort(a) || (a instanceof Mob && !a.moveOnShuttle) || (a.isType("/obj/structure/ladder") && !!((a as Obj).resistanceFlags & INDESTRUCTIBLE));
}

interface Tile {
  /** Offset from the mobile port in the shuttle's own (template) frame */
  ox: number;
  oy: number;
}

interface Underlying {
  type: string;
  area: Area;
}

export class Shuttle {
  id: string;
  name: string;
  tiles: Tile[] = [];
  /** Current pivot (where the mobile port sits) */
  x = 0;
  y = 0;
  z = 0;
  /** Degrees the shuttle is rotated from its template */
  angle = 0;
  templateDir = NORTH;
  /** What was under each tile at the current spot, so we can put it back when we leave */
  underlying = new Map<string, Underlying>();
  currentDock: string | null = null;
  area: Area | null = null;
  /** The kind of mobile docking port it has */
  portType = "/obj/docking_port/mobile";
  /** initial(id) and initial(name): its kind's own */
  initialId: string | null = null;
  initialName = "shuttle";
  mode = ShuttleMode.Idle;
  /** The world.time its timer runs out, or 0 with none running */
  timer = 0;
  private lastTimerLength = 0;
  /** Time spent in transit */
  callTime = 100;
  /** Time spent starting the engines */
  ignitionTime = 55;
  /** Time spent after arrival before it can begin ignition */
  rechargeTime = 0;
  /** Time spent after transit landing before actually arriving */
  prearrivalTime = 0;
  preferredDirection = NORTH;
  portDirection = NORTH;
  /** The dock it's headed for, and the one it left */
  destination: string | null = null;
  previous: string | null = null;
  launchStatus = LaunchStatus.NoLaunch;
  movementForce = { KNOCKDOWN: 3, THROW: 0 };
  /** engine_coeff: what its engines make of its flight times */
  engineCoeff = 1;
  /** current_engines and initial_engines: the power of the engines it has and had at first */
  private currentEngines = 0;
  private initialEngines = 0;
  /** parallax_movedir of its areas: the way the stars stream past those aboard, 0 while it isn't in flight */
  parallaxMovedir = 0;
  /** hidden: navigation computers can't see where it lands */
  hidden = false;
  /** hidden_turfs: the places it's hiding now */
  hiddenTurfs: string[] = [];
  /** The covered area, perpendicular to and along the port's direction, and the port's place in it */
  width = 0;
  height = 0;
  dwidth = 0;
  dheight = 0;

  constructor(id: string, name: string) {
    this.id = id;
    this.name = name;
  }

  // ---- the timer ----
  setTimer(wait: number) {
    this.timer = world.time + wait;
    this.lastTimerLength = wait;
  }

  /** modTimer(): what's left of the flight made longer or shorter */
  modTimer(multiple: number) {
    const remaining = this.timer - world.time;
    if (remaining < 0 || !this.lastTimerLength) return;
    const length = this.lastTimerLength * multiple;
    this.setTimer(remaining * multiple);
    this.lastTimerLength = length;
  }

  // ---- engines ----
  /** The engines aboard, as hyperspace_sound() and count_engines() look for them */
  engines(): Atom[] {
    return this.turfs().flatMap((t) => t.contents.filter((c) => c.isType("/obj/structure/shuttle/engine") && !c.destroyed));
  }
  /** count_engines(): the engines it was built with, which its speed is measured against */
  countEngines() {
    this.initialEngines = this.engines().reduce((n, E) => n + ((E as Atom & { enginePower?: number }).enginePower ?? 0), 0);
    this.currentEngines = this.initialEngines;
  }
  /** alter_engines(): engines welded on or lost; a flight under way is made shorter or longer */
  alterEngines(mod: number) {
    if (!mod) return;
    const old = this.engineCoeff;
    this.currentEngines = Math.max(0, this.currentEngines + mod);
    this.engineCoeff = this.getEngineCoeff(this.currentEngines);
    const multiple = this.engineCoeff / old;
    if (!shuttleHooks.modEmergencyTimer(this, multiple) && this.inFlight()) this.modTimer(multiple);
  }
  /** get_engine_coeff(): double the first engines for twice the speed, lose them all for half of it. One built without
   *  any needs five to double its speed */
  private getEngineCoeff(engines: number): number {
    const initial = this.initialEngines;
    if (engines === initial) return 1;
    const perEngine = engines > initial ? (1 - ENGINE_COEFF_MIN) / (initial || ENGINE_DEFAULT_MAXSPEED_ENGINES) : (ENGINE_COEFF_MAX - 1) / initial;
    return Math.min(ENGINE_COEFF_MAX, Math.max(ENGINE_COEFF_MIN, 1 - (engines - initial) * perEngine));
  }
  /** in_flight() */
  private inFlight(): boolean {
    return this.mode === ShuttleMode.Call || this.mode === ShuttleMode.Recall || this.mode === ShuttleMode.Prearrival;
  }

  /** invertTimer(): the time back is the time already flown */
  invertTimer() {
    if (!this.lastTimerLength) return;
    const remaining = this.timer - world.time;
    if (remaining > 0) this.setTimer(this.lastTimerLength - remaining);
  }

  /** timeLeft(): what's left of the timer, in seconds by default; a timer not running reads as the call time */
  timeLeft(divisor = 10): number {
    if (divisor <= 0) divisor = 10;
    const remaining = !this.timer ? this.callTime * this.engineCoeff : Math.max(0, this.timer - world.time);
    return Math.round(remaining / divisor);
  }

  /** getTimerStr() */
  getTimerStr(): string {
    if (this.mode === ShuttleMode.Stranded) return "--:--";
    const timeleft = this.timeLeft();
    if (timeleft > 3600) return "--:--";
    if (timeleft > 0) return `${String(Math.floor(timeleft / 60) % 60).padStart(2, "0")}:${String(timeleft % 60).padStart(2, "0")}`;
    return "00:00";
  }

  /** getModeStr(): the three letters on status displays */
  getModeStr(): string {
    switch (this.mode) {
      case ShuttleMode.Igniting: return "IGN";
      case ShuttleMode.Recall: return "RCL";
      case ShuttleMode.Call: return "ETA";
      case ShuttleMode.Docked: return "ETD";
      case ShuttleMode.Escape: return "ESC";
      case ShuttleMode.Stranded: return "ERR";
      case ShuttleMode.Recharging: return "RCH";
      case ShuttleMode.Prearrival: return "LDN";
      default: return "";
    }
  }

  /** In transit: docked at no dock, on the hyperspace level */
  inTransit(): boolean {
    return this.z === transit.z && !this.currentDock;
  }

  /** getStatusText(): where it's docked, or where it's flying to */
  getStatusText(): string {
    const dockedAt = this.currentDock ? docks.get(this.currentDock) : undefined;
    if (this.inTransit()) {
      if (this.timeLeft() > 3600) return "hyperspace";
      const dst = this.mode === ShuttleMode.Recall ? this.previous : this.destination;
      return `transit towards ${(dst && docks.get(dst)?.name) || "unknown location"} (${this.getTimerStr()})`;
    }
    const dockedName = dockedAt?.name || "unknown";
    if (this.mode === ShuttleMode.Recharging) return `${dockedName}, recharging ${this.getTimerStr()}`;
    return dockedName;
  }

  // ---- docking ----
  /** canMove(): a hook for shuttles that can be stopped */
  canMove(): boolean {
    return true;
  }

  /** canDock(): whether it fits the dock, and nobody else is there */
  canDock(dockId: string | null): DockStatus {
    const S = dockId ? docks.get(dockId) : undefined;
    if (!S || !isStationaryPort(S)) return DockStatus.NotADockingPort;
    if (this.portType.startsWith("/obj/docking_port/mobile/emergency")) return DockStatus.CanDock;
    if (this.dwidth > S.dwidth) return DockStatus.DwidthTooLarge;
    if (this.width - this.dwidth > S.width - S.dwidth) return DockStatus.WidthTooLarge;
    if (this.dheight > S.dheight) return DockStatus.DheightTooLarge;
    if (this.height - this.dheight > S.height - S.dheight) return DockStatus.HeightTooLarge;
    const docked = dockedAt(dockId!);
    if (docked) return docked !== this ? DockStatus.SomeoneElseDocked : DockStatus.AlreadyDocked;
    return DockStatus.CanDock;
  }

  /** check_dock(): admins hear why it can't, unless it's already there */
  checkDock(dockId: string | null, silent = false): boolean {
    const status = this.canDock(dockId);
    if (status === DockStatus.CanDock) return true;
    if (status !== DockStatus.AlreadyDocked && !silent) shuttleHooks.messageAdmins(`Shuttle ${this.name} cannot dock at ${dockId ? docks.get(dockId)?.name ?? dockId : "null"}, error: ${status}`);
    return false;
  }

  /** initiate_docking(): false if there's no such dock, or (unless forced) it can't dock there or move at all */
  initiateDocking(dockId: string | null, movementDirection = 0, force = false): boolean {
    const docked = this.dock(dockId, movementDirection, force);
    // The assault pod lands with a bang (transit isn't a dock here, so every docking counts)
    if (this.portType === "/obj/docking_port/mobile/assault_pod") world.turfAt(this.x, this.y, this.z)?.playSound("sound/effects/explosion1.ogg", 50, true);
    return docked;
  }

  private dock(dockId: string | null, movementDirection: number, force: boolean): boolean {
    const d = dockId ? docks.get(dockId) : undefined;
    if (!d) return false;
    if (dockedAt(dockId!) === this) {
      this.removeRipples();
      return true;
    }
    if (!force && (!this.checkDock(dockId) || !this.canMove())) {
      this.removeRipples();
      return false;
    }
    this.releaseTransit();
    this.parallaxMovedir = 0;
    this.moveTo(d.x, d.y, d.z, d.dir, dockId, movementDirection);
    // remove any stragglers just in case, and clear the list
    this.removeRipples();
    return true;
  }

  /**
   * request(): called to a dock, starting its engines if it was idle. True when refused: an escape pod off red
   * alert with its console unemagged. A pod already launched, or an assault pod that has left the station, goes
   * nowhere without saying so
   */
  request(dockId: string, user: Mob | null = null): boolean {
    // elevator.dm: no transit, no ignition, just a simple up/down platform
    if (this.portType === "/obj/docking_port/mobile/elevator") {
      this.initiateDocking(dockId, 0, true);
      return false;
    }
    if (this.portType === "/obj/docking_port/mobile/pod") {
      const C = this.getControlConsole();
      if (C?.isType("/obj/machinery/computer/shuttle/pod")) {
        if (SEC_LEVELS.indexOf(security.level) >= 2 || C.objFlags & EMAGGED) {
          if (this.launchStatus !== LaunchStatus.Unlaunched) return false;
          this.launchStatus = LaunchStatus.EarlyLaunched;
        } else {
          user?.toChat('<span class=\'warning\'>Escape pods will only launch during "Code Red" security alert.</span>');
          return true;
        }
      }
    }
    if (this.portType === "/obj/docking_port/mobile/assault_pod" && isStationLevel(this.z)) return false;
    // Not in the original: an advanced shuttle flies there over the overmap
    if (shuttleHooks.overmapRequest(this, dockId, user)) return false;
    if (!this.checkDock(dockId)) return false;
    if (this.mode === ShuttleMode.Igniting && this.destination === dockId) return false;
    log(LogCategory.Shuttle, `${user ? `${user.userkey ?? "npc"}/${user.name}` : "automatic"} sent ${this.name} (${this.id}) to ${docks.get(dockId)?.name ?? dockId}`);
    switch (this.mode) {
      case ShuttleMode.Call:
        if (dockId === this.destination) {
          if (this.timeLeft(1) < this.callTime * this.engineCoeff) this.setTimer(this.callTime * this.engineCoeff);
        } else {
          this.destination = dockId;
          this.setTimer(this.callTime * this.engineCoeff);
        }
        break;
      case ShuttleMode.Recall:
        if (dockId === this.destination) this.setTimer(this.callTime * this.engineCoeff - this.timeLeft(1));
        else {
          this.destination = dockId;
          this.setTimer(this.callTime * this.engineCoeff);
        }
        this.mode = ShuttleMode.Call;
        break;
      case ShuttleMode.Idle:
      case ShuttleMode.Igniting:
        this.destination = dockId;
        this.mode = ShuttleMode.Igniting;
        this.setTimer(this.ignitionTime);
        break;
    }
    return false;
  }

  /** cancel(): back to where it was */
  cancel(): void {
    if (this.mode !== ShuttleMode.Call) return;
    log(LogCategory.Shuttle, `${this.name} (${this.id}) was recalled`);
    this.removeRipples();
    this.invertTimer();
    this.mode = ShuttleMode.Recall;
  }

  /** enterTransit(): into hyperspace, unless the station is locked down after the nuke (or it can't move) */
  enterTransit(): void {
    if ((shuttleHooks.lockdown() && isStationLevel(this.z)) || !this.canMove()) {
      this.mode = ShuttleMode.Idle;
      return;
    }
    this.previous = null;
    // Sent to transit with no destination: an unlimited timer
    if (!this.destination) this.timer = Infinity;
    const S0 = this.currentDock;
    const spot = this.transitSpot();
    if (!spot) return;
    this.setTransitFlow();
    // It seems to come from its preferred direction, whichever side its port is on
    const angle = (ANGLE[this.preferredDirection] ?? 0) + (ANGLE[this.portDirection] ?? 0) + 180;
    this.moveTo(spot.x, spot.y, transit.z, DIR_AT[angle % 360], null);
    this.parallaxMovedir = this.preferredDirection;
    const old = S0 ? docks.get(S0) : undefined;
    if (old?.deleteAfter) {
      docks.delete(S0!);
      old.qdel();
    } else this.previous = S0;
  }

  /** The middle of this shuttle's room on the hyperspace level, reserved for it if it has none */
  transitSpot(): { x: number; y: number } | null {
    // The port sits in the middle, and the shuttle can reach its full length out from it any way round
    if (!isFrontier() || !this.width) return reserveTransit(this, 2 * Math.max(this.width, this.height));
    // The frontier keeps eight ships and their visitors in flight at once, with their ports amidships: only what they need
    return reserveTransit(this, 2 * Math.max(this.dwidth, this.width - 1 - this.dwidth, this.dheight, this.height - 1 - this.dheight) + 1);
  }
  /** How far a template reaches from its port, whichever way it's furthest */
  static reachOf(map: MapJson): number | null {
    const isPort = (k: string) => map.keys[k]?.some((a) => a.type.startsWith("/obj/docking_port/mobile"));
    const [w, h] = map.size;
    for (let r = 0; r < map.levels[0].length; r++) {
      const c = map.levels[0][r].split(" ").findIndex(isPort);
      if (c >= 0) return Math.max(c, w - 1 - c, r, h - 1 - r);
    }
    return null;
  }

  releaseTransit() {
    transit.reserved.delete(this);
  }

  /** The turfs of its room flow past the way it's headed (the transit turf path of generate_transit_dock()) */
  private setTransitFlow() {
    const r = transit.reserved.get(this);
    if (!r) return;
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        const T = world.turfAt(x, y, transit.z);
        if (T instanceof TransitTurf) T.setFlow(this.preferredDirection);
      }
    }
  }

  /** check(): the timer has run out, so on to the next stage */
  check(): void {
    this.checkEffects();
    if (this.timeLeft(1) > 0) return;
    switch (this.mode) {
      case ShuttleMode.Call:
      case ShuttleMode.Prearrival:
        if (this.prearrivalTime && this.mode !== ShuttleMode.Prearrival) {
          this.mode = ShuttleMode.Prearrival;
          this.setTimer(this.prearrivalTime);
          return;
        }
        if (!this.destination || !docks.has(this.destination)) {
          const msg = `A mobile dock in transit exited initiate_docking() with an error. This is most likely a mapping problem: Error: null destination, (${this.name}) (${this.previous} -> ${this.destination})`;
          warn(msg);
          shuttleHooks.messageAdmins(msg);
          this.mode = ShuttleMode.Idle;
          return;
        }
        this.initiateDocking(this.destination, this.preferredDirection);
        if (this.rechargeTime) {
          this.mode = ShuttleMode.Recharging;
          this.setTimer(this.rechargeTime);
          return;
        }
        break;
      case ShuttleMode.Recall:
        if (!this.initiateDocking(this.previous)) {
          this.setTimer(20);
          return;
        }
        break;
      case ShuttleMode.Igniting:
        this.mode = ShuttleMode.Call;
        this.setTimer(this.callTime * this.engineCoeff);
        this.enterTransit();
        return;
    }
    this.mode = ShuttleMode.Idle;
    this.timer = 0;
    this.destination = null;
  }

  /** on_emergency_launch(): pods (and anything else waiting to) launch with the emergency shuttle */
  onEmergencyLaunch(): void {
    if (this.launchStatus === LaunchStatus.Unlaunched) {
      this.launchStatus = LaunchStatus.EndgameLaunched;
      this.enterTransit();
    }
  }

  /** on_emergency_dock(): pods dock at CentCom; anything else flies off into the sunset */
  onEmergencyDock(): void {
    if (this.launchStatus !== LaunchStatus.EndgameLaunched) return;
    if (this.portType === "/obj/docking_port/mobile/pod") {
      this.initiateDocking(`${this.id}_away`);
      this.mode = ShuttleMode.Endgame;
    } else this.launchStatus = LaunchStatus.EndgameTransit;
  }

  /** getControlConsole(): the shuttle console aboard for this shuttle */
  getControlConsole(): (Obj & { shuttleId: string }) | null {
    for (const t of this.turfs()) for (const c of t.contents) if (c.isType("/obj/machinery/computer/shuttle") && (c as Obj & { shuttleId?: string }).shuttleId === this.id) return c as Obj & { shuttleId: string };
    return null;
  }

  worldPos(t: Tile, x = this.x, y = this.y, angle = this.angle): [number, number] {
    const [rx, ry] = rotate(t.ox, t.oy, angle);
    return [x + rx, y + ry];
  }

  private bounds: { angle: number; tiles: number; x0: number; y0: number; x1: number; y1: number } | null = null;
  /** The level she has to herself, for a ship too big to land (overmap/worldship.ts) */
  room: { x: number; y: number; w: number; h: number } | null = null;
  /** is_in_shuttle_bounds(): within the rectangle its port covers (return_coords) */
  isInShuttleBounds(A: Atom): boolean {
    const T = A.getTurf();
    if (!T || T.z !== this.z || !this.tiles.length) return false;
    // The rectangle is worked out once for each way round it has been
    let b = this.bounds;
    if (!b || b.angle !== this.angle || b.tiles !== this.tiles.length) {
      b = { angle: this.angle, tiles: this.tiles.length, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (const t of this.tiles) {
        const [x, y] = this.worldPos(t, 0, 0);
        b.x0 = Math.min(b.x0, x);
        b.y0 = Math.min(b.y0, y);
        b.x1 = Math.max(b.x1, x);
        b.y1 = Math.max(b.y1, y);
      }
      this.bounds = b;
    }
    const [dx, dy] = [T.x - this.x, T.y - this.y];
    return dx >= b.x0 && dx <= b.x1 && dy >= b.y0 && dy <= b.y1;
  }

  turfs(): Turf[] {
    const out: Turf[] = [];
    for (const t of this.tiles) {
      const [x, y] = this.worldPos(t);
      const tt = world.turfAt(x, y, this.z);
      if (tt) out.push(tt);
    }
    return out;
  }

  /** Everything living on board */
  mobsOnBoard(): Living[] {
    const out: Living[] = [];
    for (const t of this.turfs()) for (const c of t.contents) if (c instanceof Living) out.push(c);
    return out;
  }

  /** Pick the whole shuttle up and put it down on another dock */
  moveTo(x: number, y: number, z: number, dir: number, dockId: string | null, movementDirection = 0) {
    // Things aboard are thrown the way the shuttle came from unless told otherwise
    movementDirection ||= turnDir(this.preferredDirection, 180);
    const moved: { thing: Movable; from: Turf }[] = [];
    const angle = (ANGLE[dir] ?? 0) - (ANGLE[this.templateDir] ?? 0);
    const deltaAngle = angle - this.angle;
    for (const t of this.turfs()) for (const m of [...t.contents] as Movable[]) {
      if (m instanceof PublicMiningDock) m.enable();
      else if (!staysBehind(m) && !m.destroyed) m.beforeShuttleMove();
    }
    // 1. Collect what's on the shuttle now
    const cargo: { tile: Tile; from: Turf; type: string; vars: { dir: number; decals?: Overlay[] }; area: Area; things: Movable[]; air: GasMixture | null }[] = [];
    for (const tile of this.tiles) {
      const [ox, oy] = this.worldPos(tile);
      const t = world.turfAt(ox, oy, this.z);
      if (!t) continue;
      cargo.push({ tile, from: t, type: t.type, vars: { dir: t.dir, decals: (t as any).decals }, area: t.area, things: t.contents.filter((c) => !staysBehind(c)) as Movable[], air: airOf(t)?.copy() ?? null });
    }
    // 2. Put the old spot back the way it was
    for (const c of cargo) {
      const [ox, oy] = this.worldPos(c.tile);
      const t = world.turfAt(ox, oy, this.z);
      if (!t) continue;
      const under = this.underlying.get(`${ox},${oy}`);
      const ports = t.contents.filter(staysBehind);
      for (const m of c.things) m.loc = null;
      t.contents = [];
      const fresh = t.changeTurf(under?.type ?? "/turf/open/space");
      for (const p of ports) {
        p.loc = fresh;
        if (!fresh.contents.includes(p)) fresh.contents.push(p);
      }
      setArea(fresh, under?.area ?? world.getArea("/area/space"));
    }
    // A hidden shuttle hides the turfs it lands on, as they looked before it landed
    const newHiddenTurfs = this.hidden ? cargo.map((c) => world.turfAt(...this.worldPos(c.tile, x, y, angle), z)).filter((t): t is Turf => !!t) : null;
    if (newHiddenTurfs) updateHiddenDockingPorts(null, newHiddenTurfs);
    // The way the port faces before it docks
    const shuttleDir = DIR_AT[((((ANGLE[this.templateDir] ?? 0) + this.angle) % 360) + 360) % 360] ?? NORTH;
    for (const c of cargo) {
      const [nx, ny] = this.worldPos(c.tile, x, y, angle);
      const t = world.turfAt(nx, ny, z);
      if (!t) continue;
      // toShuttleMove(): the living where it lands are gibbed, loose things pushed on a step, the rest deleted.
      // Other mobs (eyes, cameras) aren't affected, and neither are singularities short of Nar'Sie
      for (const thing of [...t.contents] as Movable[]) {
        if (isStationaryPort(thing)) continue;
        if (thing instanceof Living) {
          thing.buckledTo?.unbuckleMob(thing, true);
          thing.pulledBy?.stopPulling();
          thing.stopPulling();
          thing.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} slams into ${escapeHtml(thing.name)}!</span>`);
          log(LogCategory.Attack, `${thing.userkey ?? "npc"}/${thing.name} was crushed by shuttle ${this.id}`);
          SSblackbox.recordFeedback(FeedbackType.Tally, "shuttle_gib", 1, thing.type);
          thing.gib();
        } else if (thing.isType("/mob")) continue;
        else if (thing.isType("/obj/singularity") && !thing.isType("/obj/singularity/narsie")) continue;
        else if (!thing.anchored) thing.step(shuttleDir);
        else thing.qdel();
      }
    }
    // auxillary_base/takeoff(): the base digs away the rock where it lands
    if (this.portType === "/obj/docking_port/mobile/auxillary_base") {
      for (const c of cargo) {
        const t = world.turfAt(...this.worldPos(c.tile, x, y, angle), z);
        if (t?.isType("/turf/closed/mineral")) t.scrapeAway();
      }
    }
    // 3. Land at the new spot
    this.underlying.clear();
    for (const c of cargo) {
      const [nx, ny] = this.worldPos(c.tile, x, y, angle);
      const t = world.turfAt(nx, ny, z);
      if (!t) continue;
      this.underlying.set(`${nx},${ny}`, { type: t.type, area: t.area });
      const fresh = t.changeTurf(c.type, { dir: turnDir(Number(c.vars.dir) || 2, deltaAngle) });
      // The decals turn with the turf under them (rotate_react())
      if (Array.isArray(c.vars.decals)) (fresh as Turf & { decals: Overlay[] }).decals = c.vars.decals.map((d) => (d.dir ? { ...d, dir: turnDir(d.dir, deltaAngle) } : d));
      // The air on the shuttle comes along for the ride
      if (fresh instanceof OpenTurf && c.air) fresh.air = c.air;
      setArea(fresh, c.area);
      for (const m of c.things) {
        m.loc = fresh;
        fresh.contents.push(m);
        m.glideMs = 0;
        m.moveVersion++;
        m.changed();
        moved.push({ thing: m, from: c.from });
      }
    }
    this.x = x;
    this.y = y;
    this.z = z;
    this.angle = angle;
    this.currentDock = dockId;
    for (const { thing, from } of moved) if (!thing.destroyed && thing.loc) thing.afterShuttleMove(from, deltaAngle);
    for (const t of this.turfs()) airUpdateTurf(t, true);
    // shuttleRotate(): everything aboard smooths again where it landed, and so does what it landed beside
    for (const t of this.turfs()) {
      world.queueSmooth(t);
      world.queueSmoothNeighbors(t);
    }
    if (newHiddenTurfs) {
      updateHiddenDockingPorts(this.hiddenTurfs, null);
      this.hiddenTurfs = newHiddenTurfs.map(turfKey);
    }
    // mob/afterShuttleMove(): the bump shakes the view of everyone aboard, a quarter as much for the buckled
    const shakeForce = Math.max(this.movementForce.THROW, this.movementForce.KNOCKDOWN);
    for (const { thing: m } of moved) if (m instanceof Mob) shakeCamera(m, m.buckledTo ? shakeForce * 0.25 : shakeForce, 1);
    for (const { thing: m } of moved) if (!m.destroyed) this.lateShuttleMove(m, movementDirection);
    log(LogCategory.Shuttle, `${this.name} (${this.id}) moved to ${dockId ? docks.get(dockId)?.name ?? dockId : "transit"} at ${x},${y},${z}`);
  }

  // ---- ripples ----
  /** Where it's about to land */
  ripples: Ripple[] = [];

  /** check_effects(): ripples on the destination for the last ten seconds of a flight (a recall's too) */
  protected checkEffects() {
    // parallax_slowdown()
    if (this.inTransit() && this.timeLeft(1) <= PARALLAX_LOOP_TIME) this.parallaxMovedir = 0;
    if (this.ripples.length || (this.mode !== ShuttleMode.Call && this.mode !== ShuttleMode.Recall)) return;
    const tl = this.timeLeft(1);
    if (tl <= SHUTTLE_RIPPLE_TIME) this.createRipples(this.destination, tl);
  }

  /** create_ripples(): a ripple on each turf of the dock the shuttle's floor will cover */
  createRipples(dockId: string | null, animateTime = 0) {
    const d = dockId ? docks.get(dockId) : undefined;
    if (!d) return;
    const angle = (ANGLE[d.dir] ?? 0) - (ANGLE[this.templateDir] ?? 0);
    for (const tile of this.tiles) {
      const [x, y] = this.worldPos(tile, d.x, d.y, angle);
      const T = world.turfAt(x, y, d.z);
      if (!T) continue;
      const ripple = world.spawn<Ripple>("/obj/effect/abstract/ripple", T);
      ripple.startFade(animateTime);
      this.ripples.push(ripple);
    }
  }

  /** remove_ripples() */
  removeRipples() {
    for (const ripple of this.ripples) if (!ripple.destroyed) ripple.qdel();
    this.ripples = [];
  }

  /** lateShuttleMove(): the loose things aboard thrown by the movement force, and the unbuckled knocked down by it */
  private lateShuttleMove(m: Movable, moveDir: number) {
    if (m instanceof Living && m.buckledTo) return;
    const throwForce = this.movementForce.THROW;
    if (!m.anchored && throwForce) {
      let range = throwForce * 10;
      range = (Math.ceil(rand(range - range * 0.1, range + range * 0.1) / 10) * 10) / 10;
      m.safeThrowAt(edgeTarget(m, moveDir), range, range / 5, null, true, false, null, MOVE_FORCE_EXTREMELY_STRONG);
    }
    if (m instanceof Living && this.movementForce.KNOCKDOWN) m.paralyze(this.movementForce.KNOCKDOWN);
  }

  /**
   * jumpToNullSpace(): the shuttle and everything aboard simply cease, all but ghosts, landmarks and docking ports,
   * and the spot it sat on is put back as it was
   */
  jumpToNullSpace() {
    for (const tile of this.tiles) {
      const [x, y] = this.worldPos(tile);
      const t = world.turfAt(x, y, this.z);
      if (!t) continue;
      for (const thing of [...t.contents]) {
        if (thing.isType("/mob/dead") || thing.isType("/obj/effect/landmark") || thing instanceof DockingPort) continue;
        thing.qdel();
      }
      const under = this.underlying.get(`${x},${y}`);
      const ports = t.contents.filter(isStationaryPort);
      const kept = t.contents.filter((c) => !isStationaryPort(c));
      t.contents = [];
      const fresh = t.changeTurf(under?.type ?? "/turf/open/space");
      for (const thing of [...ports, ...kept]) {
        thing.loc = fresh;
        if (!fresh.contents.includes(thing)) fresh.contents.push(thing);
      }
      setArea(fresh, under?.area ?? world.getArea("/area/space"));
      airUpdateTurf(fresh, true);
    }
    this.underlying.clear();
    this.tiles = [];
    this.currentDock = null;
    // Destroy(force)
    this.destination = null;
    this.previous = null;
    this.releaseTransit();
    this.removeRipples();
    shuttleHooks.deregister(this);
  }

  /** Initialize() and LateInitialize(), once the template and everything aboard has loaded */
  lateInitialize() {}

  /** intoTheSunset(): everyone aboard escapes (but for those in its brig), left as ghosts, and the shuttle is gone */
  intoTheSunset() {
    for (const T of this.turfs()) {
      for (const M of T.getAllContents()) {
        if (!(M instanceof Living)) continue;
        // If they have a mind and they're not in the brig, they escaped
        if (M.mind && !T.isType("/turf/open/floor/plasteel/shuttle/red") && !T.isType("/turf/open/floor/mineral/plastitanium/red/brig")) M.mind.forceEscaped = true;
        // Ghostize them and put them in nullspace stasis (for stat & possession checks)
        M.notransform = true;
        M.ghostize(false);
        M.forceMove(null);
      }
    }
    this.jumpToNullSpace();
  }

  /** getDbgStatusText(): where it's docked, or where it's flying to, for the shuttle manipulator */
  getDbgStatusText(): string {
    const dockedAt = this.currentDock ? docks.get(this.currentDock) : undefined;
    if (this.inTransit()) {
      const dst = this.mode === ShuttleMode.Recall ? this.previous : this.destination;
      const D = dst ? docks.get(dst) : undefined;
      return D ? `(transit to) ${D.name || D.mapId}` : "(transit to) nowhere";
    }
    if (dockedAt) return dockedAt.name || String(dockedAt.mapId);
    return "unknown";
  }

  /** The docks it can dock at now, by name, for an admin to fly it to */
  adminDestinations(): Map<string, string> {
    const options = new Map<string, string>();
    for (const [id, S] of docks) if (this.canDock(id) === DockStatus.CanDock) options.set(S.name || id, id);
    return options;
  }

  /** admin_fly_shuttle(): somewhere it can dock, into transit for good, deleted, or into the sunset */
  async adminFlyShuttle(user: Mob) {
    // The emergency shuttle has its own verbs
    if (this.portType.startsWith("/obj/docking_port/mobile/emergency")) return;
    const options = this.adminDestinations();
    const choices = [...options.keys(), "--------", "Infinite Transit", "Delete Shuttle", "Into The Sunset (delete & greentext 'escape')"];
    const selection = await prompts.choose(user, `Select where to fly ${this.name || this.id}:`, choices);
    if (!selection) return;
    switch (selection) {
      case "Infinite Transit":
        this.destination = null;
        this.mode = ShuttleMode.Igniting;
        this.setTimer(this.ignitionTime);
        break;
      case "Delete Shuttle":
        if ((await prompts.alert(user, `Really delete ${this.name || this.id}?`, "Delete Shuttle", ["Cancel", "Really!"])) !== "Really!") return;
        this.jumpToNullSpace();
        break;
      case "Into The Sunset (delete & greentext 'escape')":
        if ((await prompts.alert(user, `Really delete ${this.name || this.id} and greentext escape objectives?`, "Delete Shuttle", ["Cancel", "Really!"])) !== "Really!") return;
        this.intoTheSunset();
        break;
      default:
        if (options.has(selection)) this.request(options.get(selection)!);
    }
  }

  /** A template's width and height, or null if there's no such map */
  static templateSize(file: string): [number, number] | null {
    const full = path.join(DATA, "maps", "shuttles", file.endsWith(".json") ? file : `${file}.json`);
    if (!fs.existsSync(full)) return null;
    const [w, h] = (readJson(full) as { size: [number, number, number] }).size;
    return [w, h];
  }

  /** First time placement from a template json; with no dir, the template's own way round */
  static fromTemplate(id: string, file: string | MapJson, dock: TemplateSpot): Shuttle | null {
    if (typeof file !== "string") return Shuttle.fromMap(id, file, dock);
    const full = path.join(DATA, "maps", "shuttles", file.endsWith(".json") ? file : `${file}.json`);
    if (!fs.existsSync(full)) {
      warn(`shuttle template ${file} is missing`);
      return null;
    }
    return Shuttle.fromMap(id, readJson(full) as MapJson, dock);
  }
  private static fromMap(id: string, map: MapJson, dock: TemplateSpot): Shuttle {
    const [w, h] = map.size;
    const rows = map.levels[0];
    // find the mobile port. Its position is our pivot
    let px = 0, py = 0;
    let portType = "/obj/docking_port/mobile";
    let portVars: PortVars & Record<string, unknown> = {};
    for (let r = 0; r < rows.length; r++) {
      const keys = rows[r].split(" ");
      for (let c = 0; c < keys.length; c++) {
        for (const a of map.keys[keys[c]] ?? []) {
          if (a.type.startsWith("/obj/docking_port/mobile")) {
            px = c + 1;
            py = h - r;
            portType = a.type;
            portVars = { ...(PORT_DEFAULTS[a.type] ?? {}), ...(a.vars ?? {}) };
          }
        }
      }
    }
    const pdir = Number(portVars.dir ?? NORTH);
    // The mobile port's id ("mining", "arrivals", "syndicate"...) is what consoles look for
    const Cls = shuttleClasses.get(portType) ?? Shuttle;
    const sh = new Cls(typeof portVars.id === "string" && portVars.id ? portVars.id : id, String(portVars.name ?? "shuttle"));
    sh.portType = portType;
    sh.initialId = PORT_DEFAULTS[portType]?.id ?? null;
    sh.initialName = PORT_DEFAULTS[portType]?.name ?? "shuttle";
    if (portVars.callTime !== undefined) sh.callTime = portVars.callTime;
    if (portVars.ignitionTime !== undefined) sh.ignitionTime = portVars.ignitionTime;
    if (portVars.rechargeTime !== undefined) sh.rechargeTime = portVars.rechargeTime;
    if (portVars.prearrivalTime !== undefined) sh.prearrivalTime = portVars.prearrivalTime;
    if (portVars.portDirection !== undefined) sh.portDirection = portVars.portDirection;
    if (portVars.preferredDirection !== undefined) sh.preferredDirection = portVars.preferredDirection;
    if (portVars.launchStatus !== undefined) sh.launchStatus = portVars.launchStatus;
    if (portVars.movementForce) sh.movementForce = { ...portVars.movementForce };
    sh.hidden = !!portVars.hidden;
    // The template's load(): the port covers the whole template, measured from where it sits
    switch (pdir) {
      case NORTH:
        [sh.width, sh.height, sh.dwidth, sh.dheight] = [w, h, px - 1, py - 1];
        break;
      case EAST:
        [sh.width, sh.height, sh.dwidth, sh.dheight] = [h, w, h - py, px - 1];
        break;
      case SOUTH:
        [sh.width, sh.height, sh.dwidth, sh.dheight] = [w, h, w - px, h - py];
        break;
      case WEST:
        [sh.width, sh.height, sh.dwidth, sh.dheight] = [h, w, py - 1, w - px];
        break;
    }
    sh.templateDir = pdir;
    sh.angle = dock.dir === undefined ? 0 : (ANGLE[dock.dir] ?? 0) - (ANGLE[pdir] ?? 0);
    sh.x = dock.corner ? dock.x + px - 1 : dock.x;
    sh.y = dock.corner ? dock.y + py - 1 : dock.y;
    sh.z = dock.z;
    sh.currentDock = dock.mapId === null ? null : String(dock.mapId);
    world.loading = true;
    for (let r = 0; r < rows.length; r++) {
      const keys = rows[r].split(" ");
      for (let c = 0; c < keys.length; c++) {
        const cell = map.keys[keys[c]] ?? [];
        const areaDef = cell.find((a) => a.type.startsWith("/area"));
        const turfDef = cell.find((a) => a.type.startsWith("/turf"));
        if (!areaDef || areaDef.type.startsWith("/area/template_noop")) continue;
        const tile: Tile = { ox: c + 1 - px, oy: h - r - py };
        sh.tiles.push(tile);
        const [x, y] = sh.worldPos(tile);
        const t = world.turfAt(x, y, sh.z);
        if (!t) continue;
        sh.underlying.set(`${x},${y}`, { type: t.type, area: t.area });
        if (!dock.corner) for (const thing of [...t.contents]) if (!isStationaryPort(thing)) thing.qdel();
        let fresh = t;
        if (turfDef && !turfDef.type.startsWith("/turf/template_noop") && typeExists(turfDef.type)) {
          // The original loads the template into transit space and docks it with copyTurf(), which gives each turf the
          // template's own look. A floor changed straight into another floor would keep the old floor's (CentCom's snow
          // under the syndicate infiltrator), so it goes by way of space
          if (isSubtype(t.type, "/turf/open/floor") && isSubtype(turfDef.type, "/turf/open/floor")) fresh = t.changeTurf("/turf/open/space", undefined, ChangeTurfFlag.DeferChange);
          fresh = fresh.changeTurf(turfDef.type, { ...(turfDef.vars ?? {}), dir: turnDir(Number(turfDef.vars?.dir ?? 2), sh.angle) });
        }
        const area = world.getArea(areaDef.type, areaDef.vars);
        sh.area = area;
        setArea(fresh, area);
        for (const a of cell) {
          if (a.type.startsWith("/turf") || a.type.startsWith("/area") || !typeExists(a.type)) continue;
          const thing = world.spawn(a.type, fresh, a.vars);
          if (sh.angle && thing instanceof Movable) thing.shuttleRotate(sh.angle);
        }
      }
    }
    world.loading = false;
    const pending = world.pendingInit;
    world.pendingInit = [];
    // Templates load through the map loader in the original, so their atoms initialise with mapload set
    world.mapload = true;
    try {
      for (const a of pending) a.initialize();
    } finally {
      world.mapload = false;
    }
    // The second pass, as the map loader's: what the template's atoms made while initialising (a window spawner's
    // windows) included
    const spawned = world.takeSpawnedDuringMapload();
    for (const a of [...pending, ...spawned]) if (!a.destroyed) (a as any).lateInitialize?.();
    sh.countEngines();
    sh.lateInitialize();
    // fresh templates get their proper initial air (they replaced space, which would make them vacuum)
    for (const t of sh.turfs()) {
      initTurfAir(t);
      airUpdateTurf(t, true);
    }
    info(`loaded shuttle ${id} (${map.name}) at ${dock.mapId ?? `${dock.x},${dock.y},${dock.z}`}`);
    return sh;
  }
}

function setArea(t: Turf, area: Area) {
  const old = t.area;
  if (old === area) return;
  if (old) {
    const i = old.turfs.indexOf(t);
    if (i >= 0) old.turfs.splice(i, 1);
  }
  t.area = area;
  area.turfs.push(t);
}

/**
 * hyperspace_sound(): the engines winding up, flying and winding down. Heard in full by anyone within the shuttle's
 * size of its first engine (or a door, if it has none), and as a distant rumble from two and a half times that
 */
export function hyperspaceSound(sh: Shuttle, phase: "begin" | "progress" | "end") {
  const range = sh.engineCoeff * Math.max(sh.width, sh.height);
  const longRange = range * 2.5;
  const source = sh.engines()[0] ?? sh.turfs().flatMap((t) => t.contents.filter((c) => c.isType("/obj/machinery/door")))[0];
  if (!source) return;
  for (const p of world.players) {
    const t = p.mob instanceof Living ? p.mob.getTurf() : null;
    if (!t || t.z !== sh.z) continue;
    const dist = Math.max(Math.abs(t.x - source.x), Math.abs(t.y - source.y));
    // playsound_local() from the engine itself rather than its turf: no direction, and no fading with the distance
    if (dist <= range) p.playSoundLocal({ file: `sound/effects/hyperspace_${phase}`, volume: 100 });
    else if (dist <= longRange) p.playSoundLocal({ file: `sound/effects/hyperspace_${phase}_distance`, volume: 100 });
  }
}

/** get_transit_state(): which speedspace frame a transit turf shows, staggered along its flow */
export function getTransitState(T: Turf): number {
  const p = 9;
  let s: number;
  switch (T.dir) {
    case NORTH:
      s = ((-p * T.x + T.y) % 15) + 1;
      if (s < 1) s += 15;
      return s;
    case EAST:
      return ((T.x + p * T.y) % 15) + 1;
    case WEST:
      s = ((T.x - p * T.y) % 15) + 1;
      if (s < 1) s += 15;
      return s;
    default:
      return ((p * T.x + T.y) % 15) + 1;
  }
}
/** get_transit_angle(): the speedspace frames run north to south, turned to the turf's flow */
export function getTransitAngle(T: Turf): number {
  switch (T.dir) {
    case NORTH:
      return 180;
    case EAST:
      return 90;
    case WEST:
      return -90;
    default:
      return 0;
  }
}

/** /turf/open/space/transit: hyperspace. Shuttles sit here while flying, and whatever drifts off one is flung out
 * at the edge of a crosslinked level */
export class TransitTurf extends Space {
  override type = "/turf/open/space/transit";
  override flags1 = NOJAUNT_1;
  override explosionBlock = Infinity;
  override initialize() {
    super.initialize();
    this.updateTransitIcon();
    for (const AM of [...this.contents]) this.throwAtom(AM as Movable);
  }
  /** Which way hyperspace flows here */
  setFlow(dir: number) {
    if (this.dir === dir) return;
    this.dir = dir;
    this.updateTransitIcon();
  }
  /** update_icon() */
  private updateTransitIcon() {
    this.iconState = `speedspace_ns_${getTransitState(this)}`;
    this.turn = getTransitAngle(this);
  }
  override getSmoothUnderlayIcon(underlay: Overlay, askingTurf: Turf, adjacencyDir: number): boolean {
    super.getSmoothUnderlayIcon(underlay, askingTurf, adjacencyDir);
    underlay.state = `speedspace_ns_${getTransitState(askingTurf)}`;
    underlay.turn = getTransitAngle(askingTurf);
    return true;
  }
  override entered(AM: Movable, oldLoc: Atom | null) {
    super.entered(AM, oldLoc);
    if (!this.locate("/obj/structure/lattice")) this.throwAtom(AM);
  }
  /** throw_atom(): out to a random border turf of a crosslinked level, on the side the flow comes from */
  private throwAtom(AM: Movable) {
    if (!AM || AM.isType("/obj/docking_port")) return;
    // Multi-tile objects are "in" multiple locs but its loc is it's true placement
    if (AM.loc !== this) return;
    const maxx = Math.max(...world.levels.map((l) => l.width));
    const max = maxx - TRANSITIONEDGE;
    const min = 1 + TRANSITIONEDGE;
    const z = pick(crosslinkedLevels());
    // now select coordinates for a border turf
    let x: number;
    let y: number;
    switch (this.dir) {
      case SOUTH:
        x = rand(min, max);
        y = max;
        break;
      case WEST:
        x = max;
        y = rand(min, max);
        break;
      case EAST:
        x = min;
        y = rand(min, max);
        break;
      default:
        x = rand(min, max);
        y = min;
    }
    AM.forceMove(world.turfAt(x, y, z));
  }
  /** CanBuildHere() */
  protected override canBuildHere() {
    return isInShuttleBounds(this);
  }
}

registerType("/obj/docking_port", DockingPort);
registerType("/obj/docking_port/stationary/random", RandomDock);
registerType("/obj/docking_port/stationary/public_mining_dock", PublicMiningDock);
registerType("/turf/open/space/transit", TransitTurf);
