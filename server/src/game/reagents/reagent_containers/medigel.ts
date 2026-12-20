// Medical gels, from modules/reagents/reagent_containers/medigel.dm: sprayed on like a patch after a delay on
// yourself or a struggle on someone else, ten units a go or five in short bursts.
import { escapeHtml as e } from "../../../engine/atom";
import { NOBLUDGEON, type Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import type { Reagents } from "../holder";
import { ReagentMethod } from "../reagent";
import { ReagentFlag } from "../reagent_flags";
import { ReagentContainer } from "./reagent_container";
import { logCombat } from "../../../log";
import { pThem } from "../../util";

export class Medigel extends ReagentContainer {
  override type = "/obj/item/reagent_containers/medigel";
  override itemFlags = NOBLUDGEON;
  override reagentFlags: number = ReagentFlag.OpenContainer;
  override amountPerTransferFromThis = 10;
  override volume = 60;
  canFillFromContainer = true;
  applyType = ReagentMethod.Patch;
  /** the thick gel is sprayed and then dries into patch like film. */
  applyMethod = "spray";
  selfDelay = 3000;
  squirtMode = 0;
  squirtAmount = 5;
  private initialAmount = 0;

  override initialize() {
    this.initialAmount = this.amountPerTransferFromThis;
    super.initialize();
  }

  override attackSelf(user: Mob) {
    this.squirtMode = this.squirtMode ? 0 : 1;
    this.amountPerTransferFromThis = this.squirtMode ? this.squirtAmount : this.initialAmount;
    user.toChat(`<span class='notice'>You will now apply the medigel's contents in ${this.squirtMode ? "short bursts" : "extended sprays"}. You'll now use ${this.amountPerTransferFromThis} units per use.</span>`);
  }

  override async attack(M: Mob, user: Mob) {
    if (!this.reagents || !this.reagents.total) {
      user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
      return;
    }
    if (M === user) {
      M.visibleMessage(`<span class='notice'>${e(user.name)} attempts to ${this.applyMethod} ${e(this.name)} on ${pThem(user)}self.</span>`);
      if (this.selfDelay) {
        if (!(await user.doMob(M, this.selfDelay))) return;
        if (!this.reagents || !this.reagents.total) return;
      }
      M.toChat(`<span class='notice'>You ${this.applyMethod} yourself with ${e(this.name)}.</span>`);
    } else {
      logCombat(user, M, "attempted to apply", this, this.reagents.logList());
      M.visibleMessage(`<span class='danger'>${e(user.name)} attempts to ${this.applyMethod} ${e(this.name)} on ${e(M.name)}.</span>`, `<span class='userdanger'>${e(user.name)} attempts to ${this.applyMethod} ${e(this.name)} on you.</span>`);
      if (!(await user.doMob(M))) return;
      if (!this.reagents || !this.reagents.total) return;
      M.visibleMessage(`<span class='danger'>${e(user.name)} ${this.applyMethod}s ${e(M.name)} down with ${e(this.name)}.</span>`, `<span class='userdanger'>${e(user.name)} ${this.applyMethod}s you down with ${e(this.name)}.</span>`);
    }
    if (!this.reagents || !this.reagents.total) return;
    logCombat(user, M, "applied", this, this.reagents.logList());
    this.playSound("sound/effects/spray.ogg", 30, true, -6);
    const into = (M as Mob & { reagents?: Reagents | null }).reagents;
    if (into) this.reagents.transferTo(into, this.amountPerTransferFromThis, 1, true, false, this.applyType, true, false, user);
  }
}

registerType("/obj/item/reagent_containers/medigel", Medigel);
