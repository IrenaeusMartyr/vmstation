// Z-level and location checks, ported from __HELPERS/level_traits.dm and the location procs of atoms.dm.
import { world } from "../engine/world";
import type { Atom } from "../engine/atom";
import { SSshuttle, ShuttleMode } from "./shuttle/emergency";
import { setupMapTransitions } from "./space_transition";

/** The traits a z-level is tagged with (ZTRAIT_*) */
export enum LevelTrait {
  Station = "station",
  CentCom = "centcom",
  Mining = "mining",
  Reserved = "reserved",
  /** Hyperspace for moving shuttles, which the original keeps on its reserved level */
  Transit = "transit",
  Away = "away",
  /** The City of Cogs */
  Reebe = "reebe",
  /** SSmapping.empty_space: the level with no ruins, for ships that arrive from deep space */
  Empty = "empty",
}

function levelHas(z: number, trait: LevelTrait): boolean {
  return world.levelsWithTrait(trait).some((l) => l.z === z);
}

/**
 * SSmapping.empty_space: the original adds one ruinless space level at init (space_empty_levels = 1). Here it is made
 * the first time something needs it, to spare every round the memory of a level that is rarely used.
 */
export function emptySpace() {
  const existing = world.levelsWithTrait(LevelTrait.Empty)[0];
  if (existing) return existing;
  const level = world.loadSpaceLevel("Empty Area", LevelTrait.Empty, 255, 255, []);
  // It joins the crosslinked levels, which are laid out again with it
  setupMapTransitions();
  return level;
}

/** is_station_level() */
export function isStationLevel(z: number): boolean {
  return levelHas(z, LevelTrait.Station);
}

/** is_mining_level() */
export function isMiningLevel(z: number): boolean {
  return levelHas(z, LevelTrait.Mining);
}

/** is_centcom_level() */
export function isCentcomLevel(z: number): boolean {
  return levelHas(z, LevelTrait.CentCom);
}

/** is_reserved_level(): transit space and other reserved turfs */
export function isReservedLevel(z: number): boolean {
  return levelHas(z, LevelTrait.Reserved) || levelHas(z, LevelTrait.Transit);
}

/** is_away_level(): an away mission */
export function isAwayLevel(z: number): boolean {
  return levelHas(z, LevelTrait.Away);
}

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

/** onSyndieBase(): at the Syndicate's base or aboard one of its shuttles there */
export function onSyndieBase(A: Atom): boolean {
  const T = A.getTurf();
  if (!T || !isCentcomLevel(T.z)) return false;
  return T.area.isType("/area/shuttle/syndicate") || T.area.isType("/area/syndicate_mothership") || T.area.isType("/area/shuttle/assault_pod");
}

/** onAwayMission(): on an away mission's level (gamemode win conditions use it) */
export function onAwayMission(A: Atom): boolean {
  const T = A.getTurf();
  return !!T && isAwayLevel(T.z);
}
