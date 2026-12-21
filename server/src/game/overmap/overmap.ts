// The overmap, after Baystation12's (code/modules/overmap): a map of space on which the station, lavaland, the debris
// field and the planets are sectors, each holding its z-levels, and advanced shuttles are ships that fly between them.
// Not in the original (a departure, docs/2026-12-20-space.md).
//
// A ship docked somewhere is at that place's sector. Launched, it goes into its room on the transit level, as any
// shuttle in flight does, and moves across the overmap under its engines' thrust: the faster it goes the faster space
// streams past. Stopped over a sector it can dock at one of that sector's docks, or land where its helm designates.
// The autopilot flies it to a sector and docks it, which is how the consoles that only call a shuttle still work.
import { NORTH, SOUTH, EAST, WEST, NORTHEAST, NORTHWEST, SOUTHEAST, SOUTHWEST } from "@vmstation/shared";
import { Master, Subsystem } from "../../controllers/master";
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { DockStatus, LaunchStatus, ShuttleMode, TransitTurf, docks, transit, shuttleHooks, type DockingPort, type Shuttle } from "../shuttle/shuttle";
import { log, LogCategory } from "../../log";

/** The overmap's size in sectors */
export const OVERMAP_SIZE = 15;
/** How long a docking approach takes once the ship has stopped over the sector */
export const DOCKING_APPROACH = 30;
/** Slower than this (sectors a second) and the ship counts as stopped */
export const STOPPED_SPEED = 0.015;

export type SectorKind = "station" | "planet" | "debris" | "void";

/** /obj/effect/overmap/visitable: a place on the overmap and the levels that are there */
export interface Sector {
  id: string;
  name: string;
  desc: string;
  x: number;
  y: number;
  levels: number[];
  kind: SectorKind;
  /** How it's drawn on the overmap */
  color: string;
  symbol: string;
  /** Charted: on everyone's sensors and in the autopilot. Others are found by flying there or a long-range scan */
  known: boolean;
  /** A short survey report, for the exploration console */
  survey?: () => string[];
}

/** /obj/effect/overmap/visitable/ship: a shuttle that flies the overmap */
export interface OvermapShip {
  shuttle: Shuttle;
  /** Where it is, in sectors (the middle of a sector is a whole number) */
  x: number;
  y: number;
  /** Sectors a second */
  vx: number;
  vy: number;
  /** Which way it last burned: the way space streams past */
  heading: number;
  /** Where the autopilot is taking it, and the dock it will take there */
  autopilot: { sector: string; dock: string | null } | null;
  /** Not on other ships' sensors (the pirates) */
  stealth: boolean;
  /** What happened last, for the helm */
  status: string;
}

/** The station's small shuttles that become ships. The arrivals, CentCom, escape, cargo and pods stay as they are */
export const ADVANCED_STATION_SHUTTLES = ["mining", "mining_common", "laborcamp", "whiteship"];

export const sectors = new Map<string, Sector>();
export const ships = new Map<string, OvermapShip>();
/** Docks any ship may take: the planets' landing pads */
export const publicDocks = new Set<string>();

export function addSector(s: Sector) {
  sectors.set(s.id, s);
  return s;
}

/** The sector a level belongs to */
export function sectorOfLevel(z: number): Sector | null {
  for (const s of sectors.values()) if (s.levels.includes(z)) return s;
  return null;
}

/** The sector at a place on the overmap */
export function sectorAt(x: number, y: number): Sector | null {
  const cx = Math.round(x);
  const cy = Math.round(y);
  for (const s of sectors.values()) if (s.x === cx && s.y === cy) return s;
  return null;
}

export function shipOf(sh: Shuttle | null | undefined): OvermapShip | null {
  if (!sh) return null;
  for (const S of ships.values()) if (S.shuttle === sh) return S;
  return null;
}

/** In flight: in its room on the transit level */
export function inSpace(S: OvermapShip) {
  return !!transit.z && S.shuttle.z === transit.z;
}

export const speedOf = (S: OvermapShip) => Math.hypot(S.vx, S.vy);

/** Its propulsion engines: what moves it */
export function engineCount(S: OvermapShip) {
  return S.shuttle.engines().filter((e) => e.isType("/obj/structure/shuttle/engine/propulsion")).length;
}

/** The most it can go, in sectors a second: more engines, more speed; more ship, less */
export function maxSpeed(S: OvermapShip) {
  const engines = engineCount(S);
  if (!engines) return 0;
  const mass = Math.max(1, S.shuttle.tiles.length);
  return Math.min(0.2, 0.04 + (0.06 * engines) / Math.sqrt(mass / 30));
}

/** How much speed one burn adds */
export const thrustOf = (S: OvermapShip) => maxSpeed(S) / 4;

/** The sector it's over (in space) or docked in */
export function currentSector(S: OvermapShip): Sector | null {
  if (!inSpace(S)) return sectorOfLevel(S.shuttle.z);
  return sectorAt(S.x, S.y);
}

/** Over a sector and stopped, or docked: it can dock or land there */
export function canApproach(S: OvermapShip): boolean {
  if (!inSpace(S)) return true;
  const s = sectorAt(S.x, S.y);
  return !!s && speedOf(S) <= STOPPED_SPEED && Math.hypot(S.x - s.x, S.y - s.y) < 0.5;
}

/** The docks it may take in a sector: its consoles' destinations, its own custom ports and the public pads */
export function docksFor(S: OvermapShip, sector: Sector): DockingPort[] {
  const own = new Set<string>(ownDestinations(S.shuttle));
  const out: DockingPort[] = [];
  for (const [id, D] of docks) {
    if (!sector.levels.includes(D.z)) continue;
    if (!own.has(id) && !publicDocks.has(id) && !id.startsWith(`${S.shuttle.id}_custom`)) continue;
    const status = S.shuttle.canDock(id);
    if (status === DockStatus.CanDock || status === DockStatus.AlreadyDocked) out.push(D);
  }
  return out;
}

/** Every dock its consoles list */
export function ownDestinations(sh: Shuttle): string[] {
  return overmapHooks.destinations(sh);
}

// ---- making a shuttle a ship ----
/** A shuttle becomes an advanced one, flown on the overmap from its helm */
export function makeShip(sh: Shuttle, opts: { stealth?: boolean; x?: number; y?: number } = {}): OvermapShip {
  const existing = shipOf(sh);
  if (existing) return existing;
  const where = sectorOfLevel(sh.z);
  const S: OvermapShip = { shuttle: sh, x: opts.x ?? where?.x ?? 0, y: opts.y ?? where?.y ?? 0, vx: 0, vy: 0, heading: sh.preferredDirection || NORTH, autopilot: null, stealth: !!opts.stealth, status: "" };
  ships.set(sh.id, S);
  overmapHooks.fitHelm(S);
  return S;
}

/** What the helm module does to a new ship: its console becomes a helm */
export const overmapHooks = {
  fitHelm: (_S: OvermapShip) => {},
  /** The docks its consoles and helm list */
  destinations: (_sh: Shuttle): string[] => [],
  /** Laying out the overmap at the start of the round (setup.ts) */
  setup: () => {},
};

// ---- flying ----
/** Off its dock and out into space, after its ignition */
export function launch(S: OvermapShip, user: Mob | null = null): boolean {
  const sh = S.shuttle;
  if (inSpace(S)) return false;
  if (sh.mode !== ShuttleMode.Idle) return (S.status = "The engines are busy."), false;
  if (sh.launchStatus === LaunchStatus.EndgameLaunched) return false;
  if (!engineCount(S)) return (S.status = "No engines."), false;
  const here = sectorOfLevel(sh.z);
  if (here) [S.x, S.y] = [here.x, here.y];
  S.vx = S.vy = 0;
  sh.destination = null;
  sh.mode = ShuttleMode.Igniting;
  sh.setTimer(sh.ignitionTime);
  S.status = "Igniting.";
  log(LogCategory.Shuttle, `${user ? `${user.userkey ?? "npc"}/${user.name}` : "automatic"} launched ${sh.name} (${sh.id}) onto the overmap`);
  return true;
}

/** A burn: speed that way, up to its most */
export function burn(S: OvermapShip, dir: number): boolean {
  if (!inSpace(S) || S.shuttle.destination) return false;
  const [dx, dy] = dirVector(dir);
  const thrust = thrustOf(S);
  if (!thrust) return (S.status = "No engines."), false;
  S.autopilot = null;
  S.vx += dx * thrust;
  S.vy += dy * thrust;
  const max = maxSpeed(S);
  const v = speedOf(S);
  if (v > max) {
    S.vx *= max / v;
    S.vy *= max / v;
  }
  S.heading = dir;
  S.status = "";
  updateStream(S);
  return true;
}

/** Slowing down: one burn's worth */
export function brake(S: OvermapShip): boolean {
  if (!inSpace(S)) return false;
  const v = speedOf(S);
  const thrust = thrustOf(S);
  if (!v) return false;
  if (!thrust) return (S.status = "No engines."), false;
  S.autopilot = null;
  const left = Math.max(0, v - thrust);
  S.vx *= left / v;
  S.vy *= left / v;
  if (left < STOPPED_SPEED / 2) S.vx = S.vy = 0;
  updateStream(S);
  return true;
}

/** Down onto a dock in the sector it's stopped over */
export function dock(S: OvermapShip, dockId: string, user: Mob | null = null): boolean {
  const sh = S.shuttle;
  const D = docks.get(dockId);
  const sector = currentSector(S);
  if (!D || !sector || !sector.levels.includes(D.z)) return (S.status = "That dock isn't here."), false;
  if (!canApproach(S)) return (S.status = "Stop over the sector to dock."), false;
  if (sh.canDock(dockId) !== DockStatus.CanDock) return (S.status = "The dock is taken."), false;
  if (!inSpace(S)) {
    // Docked in the sector already: a short hop by way of space
    if (sh.mode !== ShuttleMode.Idle) return (S.status = "The engines are busy."), false;
    S.autopilot = { sector: sector.id, dock: dockId };
    return launch(S, user);
  }
  S.vx = S.vy = 0;
  [S.x, S.y] = [sector.x, sector.y];
  sh.destination = dockId;
  sh.mode = ShuttleMode.Call;
  sh.setTimer(DOCKING_APPROACH);
  S.status = `Docking at ${D.name}.`;
  log(LogCategory.Shuttle, `${user ? `${user.userkey ?? "npc"}/${user.name}` : "automatic"} docked ${sh.name} (${sh.id}) at ${D.name}`);
  return true;
}

/** The autopilot: to a sector, and onto a dock there if it's given one */
export function setAutopilot(S: OvermapShip, sectorId: string, dockId: string | null = null, user: Mob | null = null): boolean {
  const sector = sectors.get(sectorId);
  if (!sector) return false;
  if (!engineCount(S)) return (S.status = "No engines."), false;
  S.autopilot = { sector: sectorId, dock: dockId };
  S.status = `Autopilot: ${sector.name}.`;
  if (!inSpace(S)) {
    if (currentSector(S) === sector && dockId) return dock(S, dockId, user);
    if (S.shuttle.mode === ShuttleMode.Idle) launch(S, user);
  }
  return true;
}

/** Shuttle.request() for a ship: a console's "Send to" flies there by autopilot */
function requestByOvermap(sh: Shuttle, dockId: string, user: Mob | null): boolean {
  const S = shipOf(sh);
  if (!S) return false;
  const D = docks.get(dockId);
  const sector = D ? sectorOfLevel(D.z) : null;
  if (!D || !sector) {
    S.status = "That place isn't on the overmap.";
    return true;
  }
  if (sh.currentDock === dockId && !inSpace(S)) return true;
  setAutopilot(S, sector.id, dockId, user);
  return true;
}
shuttleHooks.overmapRequest = requestByOvermap;

/** One second of flight for everything in space */
function fly(S: OvermapShip) {
  const sh = S.shuttle;
  if (!inSpace(S)) {
    const here = sectorOfLevel(sh.z);
    if (here) [S.x, S.y, S.vx, S.vy] = [here.x, here.y, 0, 0];
    // Launched by the autopilot from somewhere else in the sector: it goes on once it's out
    return;
  }
  // Docking: holding still for the approach
  if (sh.destination) return;
  // Back in transit idle (a docking that failed): flying again, with nowhere to be
  if (sh.mode === ShuttleMode.Idle) {
    sh.mode = ShuttleMode.Call;
    sh.timer = Infinity;
  }
  if (S.autopilot) steer(S);
  S.x = Math.min(OVERMAP_SIZE - 1, Math.max(0, S.x + S.vx));
  S.y = Math.min(OVERMAP_SIZE - 1, Math.max(0, S.y + S.vy));
  // The edge of the map stops it
  if (S.x === 0 || S.x === OVERMAP_SIZE - 1) S.vx = 0;
  if (S.y === 0 || S.y === OVERMAP_SIZE - 1) S.vy = 0;
  // Somewhere never charted is charted by going there
  const s = sectorAt(S.x, S.y);
  if (s && !s.known && Math.hypot(S.x - s.x, S.y - s.y) < 0.5) {
    s.known = true;
    S.status = `New sector charted: ${s.name}.`;
  }
  updateStream(S);
}

/** The autopilot's steering: at its best speed towards the sector, slowing down to stop right over it */
function steer(S: OvermapShip) {
  const target = sectors.get(S.autopilot!.sector);
  if (!target) return void (S.autopilot = null);
  const dx = target.x - S.x;
  const dy = target.y - S.y;
  const dist = Math.hypot(dx, dy);
  const max = maxSpeed(S);
  const thrust = thrustOf(S);
  if (!max) return void (S.autopilot = null);
  if (dist < 0.05 && speedOf(S) <= thrust) {
    [S.x, S.y, S.vx, S.vy] = [target.x, target.y, 0, 0];
    const dockId = S.autopilot!.dock;
    S.autopilot = null;
    if (dockId) dock(S, dockId);
    else S.status = `Arrived: ${target.name}.`;
    return;
  }
  // The speed it can still stop from, given how far there is to go
  const want = Math.min(max, Math.sqrt(2 * thrust * dist), dist);
  // Right over it but still moving: stop where it is
  const tvx = dist > 1e-6 ? (dx / dist) * want : 0;
  const tvy = dist > 1e-6 ? (dy / dist) * want : 0;
  let ax = tvx - S.vx;
  let ay = tvy - S.vy;
  const a = Math.hypot(ax, ay);
  if (a > thrust) {
    ax *= thrust / a;
    ay *= thrust / a;
  }
  S.vx += ax;
  S.vy += ay;
  if (Math.hypot(dx, dy) > 0.1) S.heading = vectorDir(dx, dy);
}

/** Those aboard see space stream past the way it's going, and not at all when it's still */
function updateStream(S: OvermapShip) {
  const sh = S.shuttle;
  if (!inSpace(S)) return;
  const moving = speedOf(S) > STOPPED_SPEED;
  const flow = cardinalOf(S.heading);
  sh.parallaxMovedir = moving ? flow : 0;
  const r = transit.reserved.get(sh);
  if (!r || (sh as Shuttle & { streamDir?: number }).streamDir === flow) return;
  (sh as Shuttle & { streamDir?: number }).streamDir = flow;
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const T = world.turfAt(x, y, transit.z);
      if (T instanceof TransitTurf) T.setFlow(flow);
    }
  }
}

// ---- directions ----
const VECTORS: [number, number, number][] = [
  [NORTH, 0, 1], [SOUTH, 0, -1], [EAST, 1, 0], [WEST, -1, 0],
  [NORTHEAST, Math.SQRT1_2, Math.SQRT1_2], [NORTHWEST, -Math.SQRT1_2, Math.SQRT1_2], [SOUTHEAST, Math.SQRT1_2, -Math.SQRT1_2], [SOUTHWEST, -Math.SQRT1_2, -Math.SQRT1_2],
];
export function dirVector(dir: number): [number, number] {
  const v = VECTORS.find(([d]) => d === dir);
  return v ? [v[1], v[2]] : [0, 0];
}
/** The nearest of the eight directions to a vector */
export function vectorDir(dx: number, dy: number): number {
  let best = NORTH;
  let bestDot = -Infinity;
  const len = Math.hypot(dx, dy) || 1;
  for (const [d, vx, vy] of VECTORS) {
    const dot = (dx * vx + dy * vy) / len;
    if (dot > bestDot) [best, bestDot] = [d, dot];
  }
  return best;
}
/** The flow of the transit turfs is cardinal: a diagonal flows its north or south way */
function cardinalOf(dir: number) {
  if (dir & NORTH) return NORTH;
  if (dir & SOUTH) return SOUTH;
  return dir & EAST ? EAST : WEST;
}
const DIR_NAMES: Record<number, string> = { [NORTH]: "north", [SOUTH]: "south", [EAST]: "east", [WEST]: "west", [NORTHEAST]: "northeast", [NORTHWEST]: "northwest", [SOUTHEAST]: "southeast", [SOUTHWEST]: "southwest" };
export const dirName = (dir: number) => DIR_NAMES[dir] ?? "nowhere";

/** A bearing from one place to another, as the compass says it */
export function bearing(fromX: number, fromY: number, toX: number, toY: number): string {
  const d = Math.hypot(toX - fromX, toY - fromY);
  if (d < 0.5) return "here";
  return `${d.toFixed(1)} sectors ${dirName(vectorDir(toX - fromX, toY - fromY))}`;
}

class OvermapSubsystem extends Subsystem {
  override name = "Overmap";
  override wait = 10;
  override priority = 45;
  /** After SSshuttle (15): the shuttles and the transit level are there */
  override init() {
    overmapHooks.setup();
  }
  fire() {
    for (const S of [...ships.values()]) {
      if (!S.shuttle.tiles.length || !SSshuttleHas(S.shuttle)) {
        ships.delete(S.shuttle.id);
        continue;
      }
      fly(S);
    }
  }
}
/** Whether the shuttle still exists (a deleted one leaves the overmap) */
const SSshuttleHas = (sh: Shuttle) => shuttleHooks.shuttles().includes(sh);

export const SSovermap = Master.add(new OvermapSubsystem());
