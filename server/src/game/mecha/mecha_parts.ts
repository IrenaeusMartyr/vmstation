// Mecha parts (mecha_parts.dm): what's attached to a finished mech goes into it, limbs excepted. The chassis is in
// construction.ts; the limbs and exosuit boards are typetree data.
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import type { Mecha } from "./mecha";

/** /obj/item/mecha_parts */
export class MechaPart extends Item {
  override type = "/obj/item/mecha_parts";

  /** try_attach_part(): for attaching parts to a finished mech */
  tryAttachPart(user: Mob, M: Mecha): boolean | undefined {
    if (!user.transferItemTo(this, M)) {
      user.toChat(`<span class='warning'>The ${e(this.name)} is stuck to your hand, you cannot put it in the ${e(M.name)}!</span>`);
      return false;
    }
    user.visibleMessage(`${e(user.name)} attaches ${e(this.name)} to ${e(M.name)}.`, `<span class='notice'>You attach ${e(this.name)} to ${e(M.name)}.</span>`);
    return true;
  }
}

/** /obj/item/mecha_parts/part: limbs don't go on a finished mech */
export class MechaLimb extends MechaPart {
  override type = "/obj/item/mecha_parts/part";

  override tryAttachPart(_user: Mob, _M: Mecha): undefined {
    return undefined;
  }
}

/** /obj/item/mecha_parts/concealed_weapon_bay (weapon_bay.dm) */
export class ConcealedWeaponBay extends MechaPart {
  override type = "/obj/item/mecha_parts/concealed_weapon_bay";

  override tryAttachPart(user: Mob, M: Mecha): boolean | undefined {
    if (M.isType("/obj/mecha/combat")) {
      user.toChat(`<span class='warning'>${e(M.name)} can already hold weapons!</span>`);
      return undefined;
    }
    if (M.contents.some((c) => c.isType("/obj/item/mecha_parts/concealed_weapon_bay"))) {
      user.toChat(`<span class='warning'>${e(M.name)} already has a concealed weapon bay!</span>`);
      return undefined;
    }
    return super.tryAttachPart(user, M);
  }
}

registerType("/obj/item/mecha_parts", MechaPart);
registerType("/obj/item/mecha_parts/concealed_weapon_bay", ConcealedWeaponBay);
registerType("/obj/item/mecha_parts/part", MechaLimb);
