// The overmap, after Baystation12's (code/modules/overmap): a map of space on which the station, lavaland, the debris
// field and the planets are sectors, each holding its z-levels, and advanced shuttles are ships that fly between them.
// Not in the original (a departure, docs/2026-12-20-space.md).
//
// A ship docked somewhere is at that place's sector. Launched, it goes into its room on the transit level, as any
// shuttle in flight does, and moves across the overmap under its engines' thrust: the faster it goes the faster space
// streams past. Stopped over a sector it can dock at one of that sector's docks, or land where its helm designates.
// The autopilot flies it to a sector and docks it, which is how the consoles that only call a shuttle still work.
//
// Nothing moves without plasma (engines.ts): lifting off, every burn and setting down each cost every thruster some
// of what its heater holds, and lifting off a planet's ground costs three times what leaving a dock in space does.
// Coasting is free. A ship that runs dry drifts on as it was going until someone feeds its fuel port, or, for the
// station's own, until the bridge sends a tug.
import { NORTH, SOUTH, EAST, WEST, NORTHEAST, NORTHWEST, SOUTHEAST, SOUTHWEST } from "@vmstation/shared";
import { Master, Subsystem } from "../../controllers/master";
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { DockStatus, LaunchStatus, ShuttleMode, TransitTurf, docks, transit, shuttleHooks, type DockingPort, type Shuttle } from "../shuttle/shuttle";
import { log, LogCategory } from "../../log";
import { isFrontier } from "../frontier/mode";
import { BURN_FUEL, DOCK_FUEL, LAUNCH_FUEL, PLANET_LAUNCH, canFire, fire, fitEngines, fuelOf, thrusterSound, thrustersOf } from "./engines";

/** The overmap's size in sectors */
export const OVERMAP_SIZE = isFrontier() ? 31 : 15;
/** How long a docking approach takes once the ship has stopped over the sector */
export const DOCKING_APPROACH = 30;
/** Slower than this (sectors a second) and the ship counts as stopped */
export const STOPPED_SPEED = 0.015;

/** "ship": a ship too big to land, which other ships dock in: the sector goes where she goes (worldship.ts) */
export type SectorKind = "station" | "planet" | "debris" | "void" | "star" | "derelict" | "ship";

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
  /** Whose it is, for a ship: a faction */
  owner?: string;
  /** How fast it is going, for one that moves */
  vx?: number;
  vy?: number;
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
  /** Under tow by the station's tug: it flies home slowly, burning nothing */
  towed: boolean;
  /** world.time it may next be warned about its plasma */
  nextFuelWarning: number;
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
  for (const s of sectors.values()) if (s.kind !== "ship" && s.x === cx && s.y === cy) return s;
  return null;
}
/** How near a moving one has to be for a ship to be alongside, in sectors */
const ALONGSIDE = 0.5;
/** Every place within reach of a point: the sector there, and any ship too big to land that is passing */
export function placesAt(S: OvermapShip): Sector[] {
  const here = sectorAt(S.x, S.y);
  const own = sectorOfLevel(S.shuttle.z);
  return [...(here ? [here] : []), ...[...sectors.values()].filter((s) => s.kind === "ship" && s !== own && Math.hypot(s.x - S.x, s.y - S.y) < ALONGSIDE)];
}

export function shipOf(sh: Shuttle | null | undefined): OvermapShip | null {
  if (!sh) return null;
  for (const S of ships.values()) if (S.shuttle === sh) return S;
  return null;
}

/** In flight: in its room on the transit level */
export function inSpace(S: OvermapShip) {
  return !!transit.z && (S.shuttle.z === transit.z || transit.worlds.get(S.shuttle.z) === S.shuttle);
}

export const speedOf = (S: OvermapShip) => Math.hypot(S.vx, S.vy);

/** Its thrusters that have a heater to feed them: what moves it, while there is plasma */
export function engineCount(S: OvermapShip) {
  return thrustersOf(S.shuttle).filter((T) => T.heater()).length;
}

/** A tug's speed, in sectors a second */
export const TUG_SPEED = 0.04;
/** Below this part of its plasma a ship in flight is warned */
export const LOW_FUEL = 0.15;

/**
 * Every thruster burns this much: the part of its full thrust that came of it, from none to all. A ship under tow
 * burns nothing and always gets all of it
 */
function spend(S: OvermapShip, molesEach: number): number {
  if (S.towed) return 1;
  const n = engineCount(S);
  return n ? Math.min(1, fire(S.shuttle, molesEach) / n) : 0;
}
/** What lifting off from where it is costs each thruster */
export function launchCost(S: OvermapShip) {
  return LAUNCH_FUEL * (sectorOfLevel(S.shuttle.z)?.kind === "planet" ? PLANET_LAUNCH : 1);
}
/** What the autopilot would burn, each thruster, to get to a sector and set down there */
export function courseCost(S: OvermapShip, sector: { x: number; y: number }): number {
  const thrust = thrustOf(S);
  if (!thrust) return Infinity;
  const from = inSpace(S) ? S : (sectorOfLevel(S.shuttle.z) ?? S);
  const dist = Math.hypot(sector.x - from.x, sector.y - from.y);
  // Speeding up for k seconds and slowing down for k more covers k * k * thrust, up to its best speed
  const k = Math.min(maxSpeed(S) / thrust, Math.sqrt(dist / thrust));
  const stopping = inSpace(S) ? speedOf(S) / thrust : 0;
  return (inSpace(S) ? 0 : launchCost(S)) + (2 * k + stopping) * BURN_FUEL + DOCK_FUEL;
}

/** The most it can go, in sectors a second: more engines, more speed; more ship, less */
export function maxSpeed(S: OvermapShip) {
  const engines = engineCount(S);
  if (!engines) return 0;
  const mass = Math.max(1, S.shuttle.tiles.length);
  return Math.min(0.2, 0.04 + (0.06 * engines) / Math.sqrt(mass / 30)) * overmapHooks.speed(S);
}

/** How much speed one burn adds */
export const thrustOf = (S: OvermapShip) => maxSpeed(S) / 4;

/** The sector it's over (in space) or docked in */
export function currentSector(S: OvermapShip): Sector | null {
  if (!inSpace(S)) return sectorOfLevel(S.shuttle.z);
  return sectorAt(S.x, S.y);
}

/** Over a sector and stopped, or docked: it can dock or land there. One that moves has only to be kept up with */
export function canApproach(S: OvermapShip, s: Sector | null = sectorAt(S.x, S.y)): boolean {
  if (!inSpace(S)) return true;
  return !!s && Math.hypot(S.vx - (s.vx ?? 0), S.vy - (s.vy ?? 0)) <= STOPPED_SPEED && Math.hypot(S.x - s.x, S.y - s.y) < ALONGSIDE;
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
export function makeShip(sh: Shuttle, opts: { stealth?: boolean; x?: number; y?: number; fuel?: number } = {}): OvermapShip {
  const existing = shipOf(sh);
  if (existing) return existing;
  const where = sectorOfLevel(sh.z);
  const S: OvermapShip = { shuttle: sh, x: opts.x ?? where?.x ?? 0, y: opts.y ?? where?.y ?? 0, vx: 0, vy: 0, heading: sh.preferredDirection || NORTH, autopilot: null, stealth: !!opts.stealth, status: "", towed: false, nextFuelWarning: 0 };
  ships.set(sh.id, S);
  fitEngines(sh, opts.fuel ?? 1);
  overmapHooks.fitHelm(S);
  return S;
}

/** What the helm module does to a new ship: its console becomes a helm */
/** Somewhere an autopilot can steer for that isn't a sector: a point in space, or something that moves, which it falls in
 *  with at `hold` sectors off */
export interface Bound {
  id: string;
  name: string;
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  hold?: number;
}
/** Where an autopilot's course goes */
export const boundFor = (S: OvermapShip, id: string): Bound | null => sectors.get(id) ?? overmapHooks.bound(S, id);
export const overmapHooks = {
  /** A course to somewhere that isn't a sector (frontier/helm.ts) */
  bound: (_S: OvermapShip, _id: string): Bound | null => null,
  fitHelm: (_S: OvermapShip) => {},
  /** The docks its consoles and helm list */
  destinations: (_sh: Shuttle): string[] => [],
  /** Laying out the overmap at the start of the round (setup.ts) */
  setup: () => {},
  /** The helm speaks to those aboard, with a sound (helm.ts) */
  announce: (_S: OvermapShip, _message: string, _sound: string | null) => {},
  /** How well its engines are doing, with 1 as they should: a frontier ship shares its reactor's power out */
  speed: (_S: OvermapShip) => 1,
  /** Whether a ship has a sector on its chart, and putting it there: a frontier faction keeps its own (frontier/charts.ts) */
  charted: (_S: OvermapShip, s: Sector) => s.known,
  chart: (_S: OvermapShip, s: Sector) => void (s.known = true),
  /** Once a second: the planets' weather (planet_life.ts) */
  tick: () => {},
};

// ---- flying ----
/** Off its dock and out into space, after its ignition */
export function launch(S: OvermapShip, user: Mob | null = null): boolean {
  const sh = S.shuttle;
  if (inSpace(S)) return false;
  if (sh.mode !== ShuttleMode.Idle) return (S.status = "The engines are busy."), false;
  if (sh.launchStatus === LaunchStatus.EndgameLaunched) return false;
  if (!S.towed && !engineCount(S)) return (S.status = "No working engines: a thruster needs an engine heater beside it."), false;
  const cost = launchCost(S);
  if (!S.towed && !canFire(sh, cost)) return (S.status = `Not enough plasma to lift off: each thruster needs ${cost} mol.`), false;
  const here = sectorOfLevel(sh.z);
  if (here) [S.x, S.y] = [here.x, here.y];
  // Off a ship under way, it is under way as well
  S.vx = here?.vx ?? 0;
  S.vy = here?.vy ?? 0;
  if (!S.towed) thrusterSound(sh, "sound/vehicles/rocketlaunch.ogg", 60);
  spend(S, cost);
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
  const full = thrustOf(S);
  if (!full) return (S.status = "No working engines."), false;
  if (S.towed) return (S.status = "Under tow."), false;
  thrusterSound(S.shuttle, "sound/weapons/fwoosh.ogg");
  const thrust = full * spend(S, BURN_FUEL);
  if (!thrust) return outOfFuel(S), false;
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
  const full = thrustOf(S);
  if (!v) return false;
  if (!full) return (S.status = "No working engines."), false;
  if (S.towed) return (S.status = "Under tow."), false;
  thrusterSound(S.shuttle, "sound/weapons/fwoosh.ogg");
  // Only as much as it takes to stop
  const thrust = full * spend(S, BURN_FUEL * Math.min(1, v / full));
  if (!thrust) return outOfFuel(S), false;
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
  const sector = D ? (inSpace(S) ? placesAt(S) : [currentSector(S)]).find((s) => s?.levels.includes(D.z)) : null;
  if (!D || !sector) return (S.status = "That dock isn't here."), false;
  if (!canApproach(S, sector)) return (S.status = sector.kind === "ship" ? `Match her speed to dock: set a course for ${sector.name}.` : "Stop over the sector to dock."), false;
  if (sh.canDock(dockId) !== DockStatus.CanDock) return (S.status = "The dock is taken."), false;
  if (!inSpace(S)) {
    // Docked in the sector already: a short hop by way of space
    if (sh.mode !== ShuttleMode.Idle) return (S.status = "The engines are busy."), false;
    S.autopilot = { sector: sector.id, dock: dockId };
    return launch(S, user);
  }
  if (!S.towed && !canFire(sh, DOCK_FUEL)) return (S.status = `Not enough plasma to set down: each thruster needs ${DOCK_FUEL} mol.`), false;
  spend(S, DOCK_FUEL);
  if (!S.towed) thrusterSound(sh, "sound/weapons/fwoosh.ogg");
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
  const sector = boundFor(S, sectorId);
  if (!sector) return false;
  if (!engineCount(S)) return (S.status = "No working engines: a thruster needs an engine heater beside it."), false;
  if (!S.towed) {
    // It won't set out on a course it can't finish
    const need = courseCost(S, sector);
    if (!canFire(S.shuttle, need)) return (S.status = `Not enough plasma for ${sector.name}: each thruster needs about ${Math.ceil(need)} mol. Feed the fuel port.`), false;
  }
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
  if (!setAutopilot(S, sector.id, dockId, user)) user?.toChat(`<span class='warning'>${sh.name}: ${S.status}</span>`);
  return true;
}
shuttleHooks.overmapRequest = requestByOvermap;

/** One second of flight for everything in space */
function fly(S: OvermapShip) {
  const sh = S.shuttle;
  if (!inSpace(S)) {
    const here = sectorOfLevel(sh.z);
    if (here) [S.x, S.y, S.vx, S.vy] = [here.x, here.y, 0, 0];
    // The tug lets go once it's down
    if (S.towed && sh.mode === ShuttleMode.Idle) S.towed = false;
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
  warnOfFuel(S);
  S.x = Math.min(OVERMAP_SIZE - 1, Math.max(0, S.x + S.vx));
  S.y = Math.min(OVERMAP_SIZE - 1, Math.max(0, S.y + S.vy));
  // The edge of the map stops it
  if (S.x === 0 || S.x === OVERMAP_SIZE - 1) S.vx = 0;
  if (S.y === 0 || S.y === OVERMAP_SIZE - 1) S.vy = 0;
  // Somewhere never charted is charted by going there
  const s = sectorAt(S.x, S.y);
  if (s && !overmapHooks.charted(S, s) && Math.hypot(S.x - s.x, S.y - s.y) < 0.5) {
    overmapHooks.chart(S, s);
    S.status = `New sector charted: ${s.name}.`;
    overmapHooks.announce(S, `New sector charted: ${s.name}.`, "sound/machines/ping.ogg");
  }
  updateStream(S);
}

/** The autopilot's steering: at its best speed towards the sector, slowing down to stop right over it */
function steer(S: OvermapShip) {
  const target = boundFor(S, S.autopilot!.sector);
  if (!target) {
    S.autopilot = null;
    return void (S.status = "Autopilot: lost it.");
  }
  const dx = target.x - S.x;
  const dy = target.y - S.y;
  const away = Math.hypot(dx, dy);
  const dist = Math.max(0, away - (target.hold ?? 0));
  const max = S.towed ? TUG_SPEED : maxSpeed(S);
  const thrust = S.towed ? TUG_SPEED / 4 : thrustOf(S);
  if (!max) return void (S.autopilot = null);
  if (!target.hold && dist < 0.05 && Math.hypot(S.vx - (target.vx ?? 0), S.vy - (target.vy ?? 0)) <= thrust) {
    [S.x, S.y, S.vx, S.vy] = [target.x, target.y, target.vx ?? 0, target.vy ?? 0];
    const dockId = S.autopilot!.dock;
    const place = sectors.get(S.autopilot!.sector);
    S.autopilot = null;
    // Beside a ship under way it stays there, until somebody takes the helm or finds a dock
    if (place?.kind === "ship" && !S.towed && !(dockId && dock(S, dockId))) {
      S.autopilot = { sector: place.id, dock: null };
      if (dockId) overmapHooks.announce(S, S.status, "sound/machines/buzz-sigh.ogg");
      return void (S.status = `Keeping pace with ${place.name}.`);
    }
    if (S.shuttle.destination) return;
    if (!dockId || !place) S.status = `Arrived: ${target.name}.`;
    else if (!dock(S, dockId)) {
      // A tug doesn't give up: another dock there, or it waits for this one
      const other = S.towed ? docksFor(S, place).find((D) => S.shuttle.canDock(String(D.mapId)) === DockStatus.CanDock) : null;
      if (other && dock(S, String(other.mapId))) return;
      if (S.towed) S.autopilot = { sector: place.id, dock: dockId };
      else overmapHooks.announce(S, S.status, "sound/machines/buzz-sigh.ogg");
    }
    return;
  }
  // The speed it can still stop from, given how far there is to go
  const want = Math.min(max, Math.sqrt(2 * thrust * dist), dist);
  // Right over it but still moving: stop where it is
  let tvx = dist > 1e-6 ? (dx / away) * want + (target.vx ?? 0) : (target.vx ?? 0);
  let tvy = dist > 1e-6 ? (dy / away) * want + (target.vy ?? 0) : (target.vy ?? 0);
  const over = Math.hypot(tvx, tvy) / max;
  if (over > 1) [tvx, tvy] = [tvx / over, tvy / over];
  let ax = tvx - S.vx;
  let ay = tvy - S.vy;
  let a = Math.hypot(ax, ay);
  if (a > thrust) {
    ax *= thrust / a;
    ay *= thrust / a;
    a = thrust;
  }
  if (a > 1e-6) {
    // It burns for what it changes, and gets what it could pay for
    const got = spend(S, BURN_FUEL * (a / thrust));
    if (!got) {
      S.autopilot = null;
      return outOfFuel(S);
    }
    if (a > thrust / 2 && !S.towed) thrusterSound(S.shuttle, "sound/weapons/fwoosh.ogg", 30);
    ax *= got;
    ay *= got;
  }
  S.vx += ax;
  S.vy += ay;
  if (Math.hypot(dx, dy) > 0.1) S.heading = vectorDir(dx, dy);
}

/** The heaters ran dry mid-burn: it keeps the speed it has and nothing more */
function outOfFuel(S: OvermapShip) {
  S.status = speedOf(S) > STOPPED_SPEED ? "Out of plasma. Drifting." : "Out of plasma.";
  if (world.time >= S.nextFuelWarning) {
    S.nextFuelWarning = world.time + 300;
    overmapHooks.announce(S, "Fuel exhausted. Feed the fuel port.", "sound/machines/engine_alert2.ogg");
  }
}

/** A ship in flight is told when its plasma runs low, every minute until it's fed */
function warnOfFuel(S: OvermapShip) {
  if (S.towed || world.time < S.nextFuelWarning) return;
  const { fuel, capacity } = fuelOf(S.shuttle);
  if (!capacity || fuel / capacity >= LOW_FUEL) return;
  S.nextFuelWarning = world.time + 600;
  overmapHooks.announce(S, fuel > 0 ? `Fuel low: ${Math.round((fuel / capacity) * 100)}% left.` : "Fuel exhausted. Feed the fuel port.", fuel > 0 ? "sound/machines/engine_alert1.ogg" : "sound/machines/engine_alert2.ogg");
}

/**
 * The station's tug takes a ship that can't fly home: it is flown to a dock by autopilot, slowly, burning none of
 * its own plasma. For a ship in space, or one sat on the ground with dry heaters
 */
export function tow(S: OvermapShip, sectorId: string, dockId: string): boolean {
  const sector = sectors.get(sectorId);
  if (!sector || S.towed) return false;
  S.towed = true;
  S.vx = S.vy = 0;
  S.autopilot = { sector: sectorId, dock: dockId };
  S.status = `Under tow to ${sector.name}.`;
  if (!inSpace(S)) {
    if (S.shuttle.mode !== ShuttleMode.Idle || !launch(S)) {
      S.towed = false;
      S.autopilot = null;
      return false;
    }
  }
  overmapHooks.announce(S, `A tug has taken the ship in tow for ${sector.name}.`, "sound/machines/twobeep.ogg");
  return true;
}

/** Those aboard see space stream past the way it's going, and not at all when it's still */
function updateStream(S: OvermapShip) {
  const sh = S.shuttle;
  if (!inSpace(S)) return;
  const moving = speedOf(S) > STOPPED_SPEED;
  const flow = cardinalOf(S.heading);
  sh.parallaxMovedir = moving ? flow : 0;
  const r = sh.room ?? transit.reserved.get(sh);
  if (!r || (sh as Shuttle & { streamDir?: number }).streamDir === flow) return;
  (sh as Shuttle & { streamDir?: number }).streamDir = flow;
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const T = world.turfAt(x, y, sh.z);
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
    overmapHooks.tick();
  }
}
/** Whether the shuttle still exists (a deleted one leaves the overmap) */
const SSshuttleHas = (sh: Shuttle) => shuttleHooks.shuttles().includes(sh);

export const SSovermap = Master.add(new OvermapSubsystem());
