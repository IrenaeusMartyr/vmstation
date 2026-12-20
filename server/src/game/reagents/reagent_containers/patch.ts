// Patches, from modules/reagents/reagent_containers/patch.dm: pills applied to the skin over three seconds, only
// to an organic limb that's there, and never blocked by a mask.
import type { Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { Carbon, Human } from "../../mobs/human";
import { BODYPART_ORGANIC, checkZone, getBodypart } from "../../mobs/bodyparts";
import { ReagentMethod } from "../reagent";
import { Pill } from "./pill";

export class Patch extends Pill {
  override type = "/obj/item/reagent_containers/pill/patch";
  override possibleTransferAmounts: number[] = [];
  override volume = 40;
  override applyType = ReagentMethod.Patch;
  override applyMethod = "apply";
  /** three seconds */
  override selfDelay = 3000;
  override dissolvable = false;

  override async attack(L: Mob, user: Mob): Promise<boolean> {
    if (L instanceof Human) {
      const affecting = getBodypart(L, checkZone(user.zoneSelected));
      if (!affecting) {
        user.toChat("<span class='warning'>The limb is missing!</span>");
        return false;
      }
      if (affecting.status !== BODYPART_ORGANIC) {
        user.toChat("<span class='notice'>Medicine won't work on a robotic limb!</span>");
        return false;
      }
    }
    return super.attack(L, user);
  }

  /** Masks were stopping people from "eating" patches. Thanks, inheritance. */
  override canConsume(eater: Mob, _user: Mob | null): boolean {
    return eater instanceof Carbon;
  }
}

registerType("/obj/item/reagent_containers/pill/patch", Patch);
