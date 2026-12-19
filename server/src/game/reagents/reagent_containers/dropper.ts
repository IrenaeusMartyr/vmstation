// The dropper, from modules/reagents/reagent_containers/dropper.dm: squirting a few units into something
// injectable or into someone's eyes (caught by whatever covers a human's eyes), and drawing from anything
// drawable that isn't a mob.
import type { Atom } from "../../../engine/atom";
import { escapeHtml as e } from "../../../engine/atom";
import type { Item } from "../../../engine/item";
import { Mob } from "../../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../../engine/registry";
import { Human } from "../../mobs/human";
import { Reagents } from "../holder";
import { ReagentMethod } from "../reagent";
import { ReagentFlag } from "../reagent_flags";
import { ReagentContainer } from "./reagent_container";
import { logCombat } from "../../../log";

const units = (n: number) => `${n} unit${n === 1 ? "" : "s"}`;

export class Dropper extends ReagentContainer {
  override type = "/obj/item/reagent_containers/dropper";
  override amountPerTransferFromThis = 5;
  override possibleTransferAmounts = [1, 2, 3, 4, 5];
  override volume = 5;
  override reagentFlags: number = ReagentFlag.Transparent;

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    const other = (target as Atom & { reagents?: Reagents | null }).reagents;
    if (!other) return;
    if (this.reagents.total > 0) {
      if (other.total >= other.maxVolume) {
        user.toChat(`<span class='notice'>${e(target.name)} is full.</span>`);
        return;
      }
      if (!target.isInjectable(user)) {
        user.toChat(`<span class='warning'>You cannot transfer reagents to ${e(target.name)}!</span>`);
        return;
      }
      const fraction = Math.min(this.amountPerTransferFromThis / this.reagents.total, 1);
      if (target instanceof Mob) {
        if (target instanceof Human) {
          const safeThing = target.isEyesCovered() as (Item & { reagents?: Reagents | null }) | null;
          if (safeThing) {
            if (!safeThing.reagents) safeThing.reagents = new Reagents(100, safeThing);
            const trans = this.reagents.transferTo(safeThing.reagents, this.amountPerTransferFromThis, 1, true, false, ReagentMethod.Touch, true, false, user);
            target.visibleMessage(`<span class='danger'>${e(user.name)} tries to squirt something into ${e(target.name)}'s eyes, but fails!</span>`, `<span class='userdanger'>${e(user.name)} tries to squirt something into your eyes, but fails!</span>`);
            user.toChat(`<span class='notice'>You transfer ${units(trans)} of the solution.</span>`);
            this.updateIcon();
            return;
          }
        } else if (target.isType("/mob/living/carbon/alien")) {
          // hiss-hiss has no eyes!
          target.toChat(`<span class='danger'>${e(target.name)} does not seem to have any eyes!</span>`);
          return;
        }
        target.visibleMessage(`<span class='danger'>${e(user.name)} squirts something into ${e(target.name)}'s eyes!</span>`, `<span class='userdanger'>${e(user.name)} squirts something into your eyes!</span>`);
        this.reagents.reaction(target, ReagentMethod.Touch, fraction);
        const R = this.reagents.list.map((A) => `${A.name} (${A.volume}),`).join("");
        logCombat(user, target, "squirted", R);
      }
      const trans = this.reagents.transferTo(other, this.amountPerTransferFromThis, 1, true, false, null, true, false, user);
      user.toChat(`<span class='notice'>You transfer ${units(trans)} of the solution.</span>`);
      this.updateIcon();
      return;
    }
    // No drawing from mobs here
    if (!target.isDrawable(user, false)) {
      user.toChat(`<span class='warning'>You cannot directly remove reagents from ${e(target.name)}!</span>`);
      return;
    }
    if (!other.total) {
      user.toChat(`<span class='warning'>${e(target.name)} is empty!</span>`);
      return;
    }
    const trans = other.transferTo(this.reagents, this.amountPerTransferFromThis, 1, true, false, null, true, false, user);
    user.toChat(`<span class='notice'>You fill ${e(this.name)} with ${units(trans)} of the solution.</span>`);
    this.updateIcon();
  }

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.reagents?.total) o.push({ icon: "icons/obj/reagentfillings", state: "dropper", color: this.reagents.mixColor() });
    return o;
  }
}

registerType("/obj/item/reagent_containers/dropper", Dropper);
