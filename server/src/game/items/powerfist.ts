// The power-fist (game/objects/items/powerfist.dm): a gauntlet whose piston ram runs on an internals tank
import { escapeHtml } from "../../engine/atom";
import { inRange, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { logCombat } from "../../log";
import { assumeAir } from "../atmos/air";
import { Living } from "../mobs/living";
import { getEdgeTargetTurf, pThey, aAn } from "../util";
import { dirTo } from "@vmstation/shared";
import { Tank } from "./tanks";

const e = escapeHtml;

export class PowerFist extends Item {
  override type = "/obj/item/melee/powerfist";
  clickDelay = 1.5;
  /** The piston valve: 1 to 3, how much gas each punch takes and how hard it lands */
  fistoSetting = 1;
  gasperfist = 3;
  /** Tank used for the gauntlet's piston-ram */
  tank: Tank | null = null;
  override examine(user: Mob) {
    const out = super.examine(user);
    if (!inRange(user, this, 1)) out.push("<span class='notice'>You'll need to get closer to see any more.</span>");
    else if (this.tank) out.push(`<span class='notice'>It has ${aAn(this.tank.name)} mounted onto it.</span>`);
    return out;
  }
  override attackBy(W: Item, user: Mob) {
    if (W instanceof Tank && W.isType("/obj/item/tank/internals")) {
      if (this.tank) return true;
      if (W.volume <= 3) user.toChat(`<span class='warning'>The ${e(W.name)} is too small for the ${e(this.name)}.</span>`);
      else this.updateTank(W, false, user);
    } else if (W.isTool("wrench")) {
      this.fistoSetting = (this.fistoSetting % 3) + 1;
      W.playToolSound(this);
      user.toChat(`<span class='notice'>You tweak the ${e(this.name)}'s piston valve to ${this.fistoSetting}.</span>`);
    } else if (W.isTool("screwdriver") && this.tank) this.updateTank(this.tank, true, user);
    return true;
  }
  /** updateTank() */
  updateTank(tank: Tank, removing: boolean, user: Mob) {
    if (removing) {
      if (!this.tank) return user.toChat(`<span class='notice'>The ${e(this.name)} currently has no tank attached to it.</span>`);
      user.toChat(`<span class='notice'>You detach the ${e(tank.name)} from the ${e(this.name)}.</span>`);
      this.tank.forceMove(user.getTurf());
      user.putInHands(this.tank);
      this.tank = null;
      return;
    }
    if (this.tank) return user.toChat(`<span class='warning'>The ${e(this.name)} already has a tank.</span>`);
    if (!user.transferItemTo(tank, this)) return;
    user.toChat(`<span class='notice'>You hook the ${e(tank.name)} up to the ${e(this.name)}.</span>`);
    this.tank = tank;
  }
  override attack(target: Mob, user: Mob): unknown {
    if (!this.tank) {
      user.toChat(`<span class='warning'>The ${e(this.name)} can't operate without a source of gas!</span>`);
      return undefined;
    }
    const T = this.getTurf();
    if (!T || !(target instanceof Living)) return undefined;
    const needed = this.gasperfist * this.fistoSetting;
    const gasUsed = this.tank.air.remove(needed);
    const moles = gasUsed.totalMoles();
    assumeAir(T, gasUsed);
    const punches = `${pThey(user)} punch${(user as { gender?: string }).gender === "plural" ? "" : "es"}`;
    if (!moles) {
      user.toChat(`<span class='warning'>The ${e(this.name)}'s tank is empty!</span>`);
      target.applyDamage(this.force / 5, "brute");
      this.playSound("sound/weapons/punch1.ogg", 50, true);
      target.visibleMessage(`<span class='danger'>${e(user.name)}'s powerfist lets out a dull thunk as ${punches} ${e(target.name)}!</span>`, `<span class='userdanger'>${e(user.name)}'s punches you!</span>`);
      return undefined;
    }
    if (moles < needed) {
      user.toChat(`<span class='warning'>The ${e(this.name)}'s piston-ram lets out a weak hiss, it needs more gas!</span>`);
      this.playSound("sound/weapons/punch4.ogg", 50, true);
      target.applyDamage(this.force / 2, "brute");
      target.visibleMessage(`<span class='danger'>${e(user.name)}'s powerfist lets out a weak hiss as ${punches} ${e(target.name)}!</span>`, `<span class='userdanger'>${e(user.name)}'s punch strikes with force!</span>`);
      return undefined;
    }
    target.applyDamage(this.force * this.fistoSetting, "brute");
    target.visibleMessage(`<span class='danger'>${e(user.name)}'s powerfist lets out a loud hiss as ${punches} ${e(target.name)}!</span>`, `<span class='userdanger'>You cry out in pain as ${e(user.name)}'s punch flings you backwards!</span>`);
    world.spawn("/obj/effect/temp_visual/kinetic_blast", target.getTurf());
    this.playSound("sound/weapons/resonator_blast.ogg", 50, true);
    this.playSound("sound/weapons/genhit2.ogg", 50, true);
    target.throwAt(getEdgeTargetTurf(target, dirTo(T.x, T.y, target.x, target.y) || user.dir), 5 * this.fistoSetting, 0.5 + this.fistoSetting / 2);
    logCombat(user, target, "power fisted", this);
    user.changeNextMove(8 * this.clickDelay); // CLICK_CD_MELEE
    return undefined;
  }
}

registerType("/obj/item/melee/powerfist", PowerFist);
