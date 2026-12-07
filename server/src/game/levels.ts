// Z-level and location checks, ported from __HELPERS/level_traits.dm and the location procs of atoms.dm.
import { world } from "../engine/world";
import type { Atom } from "../engine/atom";
import { SSshuttle } from "./shuttle/emergency";

/** The traits a z-level is tagged with (ZTRAIT_*) */
export enum LevelTrait {
  Station = "station",
  CentCom = "centcom",
  Mining = "mining",
  Reserved = "reserved",
  Away = "away",
}

function levelHas(z: number, trait: LevelTrait): boolean {
  return world.levelsWithTrait(trait).some((l) => l.z === z);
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
  return levelHas(z, LevelTrait.Reserved);
}

/** is_away_level(): an away mission */
export function isAwayLevel(z: number): boolean {
  return levelHas(z, LevelTrait.Away);
}

/** Aboard the emergency shuttle after it has left the station */
function onDepartedShuttle(A: Atom): boolean {
  const T = A.getTurf();
  if (!T || !SSshuttle.emergency) return false;
  if (SSshuttle.mode !== "escape" && SSshuttle.mode !== "endgame") return false;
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
