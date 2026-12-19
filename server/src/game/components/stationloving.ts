// The stationloving component, from datums/components/stationloving.dm: the nuclear authentication disk and the blob
// core never leave the station (or Central Command, or a shuttle that's on its way). Taken out of bounds, hidden
// somewhere secluded or destroyed, the thing turns up again somewhere safe on the station.
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { Movable } from "../../engine/movable";
import { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { isCentcomLevel, isReservedLevel, isStationLevel } from "../levels";
import { findSafeTurf } from "../effects/teleport";
import { landmarks } from "../jobs";
import { messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { pick } from "../util";

/** The shuttles a station-loving thing may ride in hyperspace */
const ALLOWED_SHUTTLES = ["/area/shuttle/syndicate", "/area/shuttle/escape", "/area/shuttle/pod_1", "/area/shuttle/pod_2", "/area/shuttle/pod_3", "/area/shuttle/pod_4"];
/** The parts of Central Command's level that don't count */
const DISALLOWED_CENTCOM_AREAS = ["/area/abductor_ship", "/area/awaymission/errorroom"];

const locName = (T: Turf | null) => (T ? `${T.area.name} (${T.x}, ${T.y}, ${T.z})` : "nullspace");

export class StationLoving {
  /** disallow_soul_imbue: no lich may make it a phylactery (COMSIG_ITEM_IMBUE_SOUL) */
  readonly disallowSoulImbue = true;

  constructor(
    readonly parent: Movable,
    public informAdmins = false,
    public allowDeath = false,
  ) {}

  /** relocate(): somewhere safe on the station, or a blob start */
  relocate(): Turf | null {
    let targetturf = findSafeTurf();
    if (!targetturf) {
      const starts = landmarks("/obj/effect/landmark/blobstart");
      if (!starts.length) {
        log(LogCategory.Game, "Unable to find a blobstart landmark");
        return null;
      }
      targetturf = pick(starts).getTurf();
    }
    const holder = this.carrier();
    this.parent.forceMove(targetturf);
    holder?.toChat("<span class='danger'>You can't help but feel that you just lost something back there...</span>");
    return targetturf;
  }

  /** get(parent, /mob): whoever has it on them */
  private carrier(): Mob | null {
    for (let A: Atom | null = this.parent.loc; A; A = A.loc) if (A instanceof Mob) return A;
    return null;
  }

  /** check_in_bounds() */
  checkInBounds() {
    if (this.inBounds()) return;
    const currentturf = this.parent.getTurf();
    const targetturf = this.relocate();
    log(LogCategory.Game, `${this.parent.name} has been moved out of bounds in ${locName(currentturf)}. Moving it to ${locName(targetturf)}.`);
    if (this.informAdmins) messageAdmins(`${this.parent.name} has been moved out of bounds in ${locName(currentturf)}. Moving it to ${locName(targetturf)}.`);
  }

  /** in_bounds() */
  inBounds(): boolean {
    const T = this.parent.getTurf();
    if (!T) return false;
    const A = T.area;
    if (isStationLevel(T.z)) return true;
    if (isCentcomLevel(T.z)) return !DISALLOWED_CENTCOM_AREAS.some((p) => A.isType(p));
    if (isReservedLevel(T.z)) return ALLOWED_SHUTTLES.some((p) => A.isType(p));
    return false;
  }

  /** check_deletion(): true when the deletion is stopped and the thing moved instead */
  checkDeletion(force: boolean): boolean {
    const T = this.parent.getTurf();
    if (this.informAdmins && force) {
      messageAdmins(`${this.parent.name} has been !!force deleted!! in ${locName(T)}.`);
      log(LogCategory.Game, `${this.parent.name} has been !!force deleted!! in ${locName(T)}.`);
    }
    if (!force && !this.allowDeath) {
      const targetturf = this.relocate();
      log(LogCategory.Game, `${this.parent.name} has been destroyed in ${locName(T)}. Moving it to ${locName(targetturf)}.`);
      if (this.informAdmins) messageAdmins(`${this.parent.name} has been destroyed in ${locName(T)}. Moving it to ${locName(targetturf)}.`);
      return true;
    }
    return false;
  }
}

const components = new WeakMap<Movable, StationLoving>();

/** AddComponent(/datum/component/stationloving, inform_admins, allow_death) */
export function addStationLoving(parent: Movable, informAdmins = false, allowDeath = false) {
  const existing = components.get(parent);
  if (existing) {
    // InheritComponent()
    existing.informAdmins = informAdmins;
    existing.allowDeath = allowDeath;
    return existing;
  }
  const C = new StationLoving(parent, informAdmins, allowDeath);
  components.set(parent, C);
  // Just in case something is being created outside of the station or CentCom
  C.checkInBounds();
  return C;
}

export const stationLovingOf = (AM: Atom): StationLoving | null => (AM instanceof Movable ? (components.get(AM) ?? null) : null);

/** COMSIG_MOVABLE_SECLUDED_LOCATION: the thing and everything on it went somewhere out of reach */
export function secludedLocation(AM: Movable) {
  for (const thing of [AM, ...AM.contents]) {
    const C = thing instanceof Movable ? components.get(thing) : null;
    C?.relocate();
  }
}

// COMSIG_MOVABLE_Z_CHANGED
world.events.on("movableZChanged", (AM: Movable) => components.get(AM)?.checkInBounds());
