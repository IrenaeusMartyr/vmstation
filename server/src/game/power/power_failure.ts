// Station-wide power failures and restores. Ported from __HELPERS/game.dm (power_fail()) and
// game/gamemodes/events.dm (power_failure(), power_restore(), power_restore_quick()).
import { stage } from "../events/stage";
import { world } from "../../engine/world";
import type { Area } from "../../engine/area";
import { theStationAreas } from "../../engine/area";
import { priorityAnnounce } from "../announce";
import { stationName } from "../station_name";
import { apcsList, type Apc } from "./apc";
import { Smes } from "./smes";
import { rand } from "../util";

/** GLOB.typecache_powerfailure_safe_areas: these keep their power through a grid check */
const POWERFAILURE_SAFE_AREAS = ["/area/engine/engineering", "/area/engine/supermatter", "/area/engine/atmospherics_engine", "/area/ai_monitored/turret_protected/ai"];
function isSafeArea(A: Area) {
  return POWERFAILURE_SAFE_AREAS.some((t) => A.type === t || A.type.startsWith(`${t}/`));
}
const onStation = (z: number) => world.level(z)?.trait === "station";
const failing = (A: Apc) => stage()?.has(A) ?? onStation(A.z);

/** power_fail(): every station APC with a cell fails for a while (the grid check event) */
export function powerFail(durationMin: number, durationMax: number) {
  for (const C of apcsList) {
    if (!C.cell || !failing(C)) continue;
    const A = C.area;
    if (A && isSafeArea(A)) continue;
    C.energyFail(rand(durationMin, durationMax));
  }
}

/** power_failure(): drain every station SMES and APC cell and cut the station areas' power */
export function powerFailure() {
  priorityAnnounce(`Abnormal activity detected in ${stationName()}'s powernet. As a precautionary measure, the station's power will be shut off for an indeterminate duration.`, "Critical Power Failure", "sound/ai/poweroff");
  for (const S of world.instancesOf(Smes)) {
    if (S.getTurf()?.area.isType("/area/ai_monitored/turret_protected") || !onStation(S.z)) continue;
    S.charge = 0;
    S.outputLevel = 0;
    S.outputAttempt = false;
    S.updateIcon();
    S.powerChange();
  }
  const types = theStationAreas();
  for (const A of world.areas.values()) {
    if (!types.has(A.type)) continue;
    if (!A.requiresPower || A.alwaysUnpowered) continue;
    if (isSafeArea(A)) continue;
    A.powerLight = false;
    A.powerEquip = false;
    A.powerEnviron = false;
    A.powerChange();
  }
  for (const C of apcsList) {
    if (!C.cell || !onStation(C.z)) continue;
    const A = C.area;
    if (A && isSafeArea(A)) continue;
    C.cell.charge = 0;
  }
}

/** power_restore(): fill every station APC cell and SMES, and switch the station areas back on */
export function powerRestore() {
  priorityAnnounce(`Power has been restored to ${stationName()}. We apologize for the inconvenience.`, "Power Systems Nominal", "sound/ai/poweron");
  for (const C of apcsList) {
    if (!C.cell || !onStation(C.z)) continue;
    C.cell.charge = C.cell.maxcharge;
    C.failureTimer = 0;
  }
  rechargeSmes();
  const types = theStationAreas();
  for (const A of world.areas.values()) {
    if (!types.has(A.type)) continue;
    if (!A.requiresPower || A.alwaysUnpowered) continue;
    if (!A.isType("/area/shuttle")) {
      A.powerLight = true;
      A.powerEquip = true;
      A.powerEnviron = true;
      A.powerChange();
    }
  }
}

/** power_restore_quick(): recharge every station SMES */
export function powerRestoreQuick() {
  priorityAnnounce(`All SMESs on ${stationName()} have been recharged. We apologize for the inconvenience.`, "Power Systems Nominal", "sound/ai/poweron");
  rechargeSmes();
}

function rechargeSmes() {
  for (const S of world.instancesOf(Smes)) {
    if (!onStation(S.z)) continue;
    S.charge = S.capacity;
    S.outputLevel = S.outputLevelMax;
    S.outputAttempt = true;
    S.updateIcon();
    S.powerChange();
  }
}
