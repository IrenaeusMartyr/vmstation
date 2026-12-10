// Hyposprays and medipens, from modules/reagents/reagent_containers/hypospray.dm: an instant injection into a
// carbon (past thick clothing with ignore_flags), copied rather than spent from an infinite one; a medipen is
// single-use, injected into yourself in hand, and spent once used.
import { escapeHtml as e } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { Carbon } from "../../mobs/human";
import { Living } from "../../mobs/living";
import { ReagentMethod } from "../reagent";
import { ReagentFlag } from "../reagent_flags";
import { ReagentContainer } from "./reagent_container";
import { logCombat } from "../../../log";
import { englishList } from "../../util";

const units = (n: number) => `${n} unit${n === 1 ? "" : "s"}`;

export class Hypospray extends ReagentContainer {
  override type = "/obj/item/reagent_containers/hypospray";
  override amountPerTransferFromThis = 5;
  override volume = 30;
  override possibleTransferAmounts: number[] = [];
  override reagentFlags: number = ReagentFlag.OpenContainer;
  ignoreFlags = 0;
  infinite = false;

  override attackPaw(user: Mob): boolean {
    return this.attackHand(user);
  }

  override attack(M: Mob, user: Mob) {
    this.inject(M, user);
  }

  /** inject(): handles all injection checks, injection and logging */
  inject(M: Mob, user: Mob): boolean {
    if (!this.reagents.total) {
      user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
      return false;
    }
    if (!(M instanceof Carbon)) return false;
    // Always log attemped injects for admins
    const contained = englishList(this.reagents.list.map((R) => R.name));
    logCombat(user, M, "attempted to inject", this, `(${contained})`);
    // Ignore flag should be checked first or there will be an error message.
    if (this.reagents.total && (this.ignoreFlags || M.canInject(user, true))) {
      M.toChat("<span class='warning'>You feel a tiny prick!</span>");
      user.toChat(`<span class='notice'>You inject ${e(M.name)} with ${e(this.name)}.</span>`);
      const fraction = Math.min(this.amountPerTransferFromThis / this.reagents.total, 1);
      this.reagents.reaction(M, ReagentMethod.Inject, fraction);
      if (M.reagents) {
        const trans = !this.infinite ? this.reagents.transferTo(M.reagents, this.amountPerTransferFromThis, 1, true, false, null, true, false, user) : this.reagents.copyTo(M.reagents, this.amountPerTransferFromThis);
        user.toChat(`<span class='notice'>${units(trans)} injected.  ${units(this.reagents.total)} remaining in ${e(this.name)}.</span>`);
        logCombat(user, M, "injected", this, `(${contained})`);
      }
      return true;
    }
    return false;
  }
}

export class Medipen extends Hypospray {
  override type = "/obj/item/reagent_containers/hypospray/medipen";
  override amountPerTransferFromThis = 10;
  override volume = 10;
  /** so you can medipen through hardsuits */
  override ignoreFlags = 1;
  override reagentFlags: number = ReagentFlag.Drawable;
  private baseIconState = "";

  override initialize() {
    this.baseIconState = this.iconState;
    super.initialize();
  }

  override inject(M: Mob, user: Mob): boolean {
    const injected = super.inject(M, user);
    if (injected) {
      // Makes them useless afterwards
      this.reagents.maxVolume = 0;
      this.reagents.flags = ReagentFlag.None;
      this.updateIcon();
    }
    return injected;
  }

  override attackSelf(user: Mob) {
    if (user instanceof Living && user.canUseTopic(this, true, false, true)) this.inject(user, user);
  }

  override updateIconState() {
    this.iconState = this.reagents?.total > 0 ? this.baseIconState : `${this.baseIconState}0`;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.reagents?.list.length ? "<span class='notice'>It is currently loaded.</span>" : "<span class='notice'>It is spent.</span>");
    return l;
  }
}

registerType("/obj/item/reagent_containers/hypospray", Hypospray);
registerType("/obj/item/reagent_containers/hypospray/medipen", Medipen);
