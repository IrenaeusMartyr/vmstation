// /obj/item/storage/pod (modules/shuttle/emergency.dm): the safe of space suits on the wall of an escape pod. It opens on
// red alert or above, and for good once the pod has flown.
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { SEC_LEVELS, security } from "../announce";
import { Storage } from "../items/storage";
import { isCentcomLevel } from "../levels";

export class PodStorage extends Storage {
  override type = "/obj/item/storage/pod";
  unlocked = false;

  /** can_interact() */
  canInteract(user: Mob): boolean {
    if (!user.canReach(this)) return false;
    if (this.unlocked || SEC_LEVELS.indexOf(security.level) >= SEC_LEVELS.indexOf("red")) return true;
    user.toChat("The storage unit will only unlock during a Red or Delta security alert.");
    return false;
  }

  override attackBy(item: Item, user: Mob): boolean {
    return this.canInteract(user) ? super.attackBy(item, user) : true;
  }

  /** It is part of the wall: a click opens it, and never picks it up */
  override attackHand(user: Mob): boolean {
    if (this.canInteract(user)) this.userShowToMob(user);
    return true;
  }

  override mouseDragTo(over: Atom, M: Mob): boolean {
    return this.canInteract(M) ? super.mouseDragTo(over, M) : true;
  }

  override altClick(user: Mob): boolean {
    return this.canInteract(user) ? super.altClick(user) : true;
  }

  /** Unlocked once launched. Its move from Central Command doesn't count: that is how the pod gets to the station */
  override afterShuttleMove(oldT: Turf, rotation: number) {
    super.afterShuttleMove(oldT, rotation);
    if (!isCentcomLevel(oldT.z)) this.unlocked = true;
  }
}

registerType("/obj/item/storage/pod", PodStorage);
