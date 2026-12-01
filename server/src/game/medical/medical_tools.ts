// Medical odds and ends from the original that had no behaviour yet:
//  - medical gels (reagent_containers/medigel.dm): sprayed on like a patch, ten units a go or five in short bursts
//  - the handheld crew monitor (sensor_device.dm): the crew monitoring console in your pocket
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { ReagentContainer } from "../reagents/containers";
import { PATCH } from "../reagents/holder";
import { Living } from "../mobs/living";
import { crewMonitorData } from "../machinery/consoles";
import { openUI, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";

const e = escapeHtml;

export class Medigel extends ReagentContainer {
  override type = "/obj/item/reagent_containers/medigel";
  squirtMode = false;
  squirtAmount = 5;
  selfDelay = 30;
  override attackSelf(user: Mob) {
    this.squirtMode = !this.squirtMode;
    this.amountPerTransferFromThis = this.squirtMode ? this.squirtAmount : 10;
    user.toChat(`<span class='notice'>You will now apply the medigel's contents in ${this.squirtMode ? "short bursts" : "extended sprays"}. You'll now use ${this.amountPerTransferFromThis} units per use.</span>`);
  }
  override async attack(target: Mob, user: Mob) {
    if (!(target instanceof Living)) return;
    if (!this.reagents.total) return user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
    if (target === user) {
      target.visibleMessage(`<span class='notice'>${e(user.name)} attempts to spray ${e(this.name)} on themself.</span>`);
      if (this.selfDelay && !(await user.doAfter(this.selfDelay, target))) return;
      if (!this.reagents.total) return;
      target.toChat(`<span class='notice'>You spray yourself with ${e(this.name)}.</span>`);
    } else {
      target.visibleMessage(`<span class='danger'>${e(user.name)} attempts to spray ${e(this.name)} on ${e(target.name)}.</span>`, `<span class='userdanger'>${e(user.name)} attempts to spray ${e(this.name)} on you.</span>`, undefined, target);
      if (!(await user.doAfter(30, target)) || !this.reagents.total) return;
      target.visibleMessage(`<span class='danger'>${e(user.name)} sprays ${e(target.name)} down with ${e(this.name)}.</span>`, `<span class='userdanger'>${e(user.name)} sprays you down with ${e(this.name)}.</span>`, undefined, target);
    }
    log(LogCategory.Attack, `${user.ckey ?? "?"} applied ${this.name} to ${target.ckey ?? target.name}`);
    this.playSound("sound/effects/spray.ogg", 30, true, -6);
    // trans_to(method = PATCH): it soaks in like a patch
    const amount = Math.min(this.amountPerTransferFromThis, this.reagents.total);
    this.reagents.reaction(target, PATCH, amount / this.reagents.total);
    const r = (target as Living & { reagents?: Medigel["reagents"] }).reagents;
    if (r) this.reagents.transferTo(r, amount, 1, PATCH);
  }
}

export class SensorDevice extends Item implements UIHost {
  override type = "/obj/item/sensor_device";
  uiKind = "crewmonitor";
  uiSize: [number, number] = [520, 520];
  uiData() {
    return crewMonitorData();
  }
  uiAct() {
    return false;
  }
  uiCanUse(user: Mob) {
    return user.holds(this) && !user.incapacitated();
  }
  override attackSelf(user: Mob) {
    openUI(user, this);
  }
}

registerType("/obj/item/reagent_containers/medigel", Medigel);
registerType("/obj/item/sensor_device", SensorDevice);
