// Revolvers (guns/ballistic/revolver.dm): alt-click spins the cylinder. The Russian revolver is for drinking games:
// it only fires at whoever's holding it, and the cylinder has to be spun before every pull
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { BallisticGun } from "./weapons";
import { Human } from "../mobs/human";
import { shuffle } from "../util";

const e = escapeHtml;

export class Revolver extends BallisticGun {
  override type = "/obj/item/gun/ballistic/revolver";
  spinDelay = 10;
  recentSpin = 0;
  /** Live rounds in the cylinder, chambered included */
  liveRounds() {
    return (this.magazine?.rounds.length ?? 0) + (this.chambered ? 1 : 0);
  }
  /** do_spin(): the cylinder stops at a random chamber, which may be an empty one */
  doSpin() {
    if (!this.magazine) return false;
    const all = shuffle([...this.magazine.rounds, ...(this.chambered ? [this.chambered] : [])]);
    const slots = Math.max(this.magazine.maxAmmo, all.length);
    const live = Math.floor(Math.random() * slots) < all.length;
    this.chambered = live ? all.pop() ?? null : null;
    this.magazine.rounds = all;
    return true;
  }
  /** spin() */
  spin(user: Mob) {
    if (user.stat || (!user.adjacent(this) && !user.holds(this))) return;
    if (this.recentSpin > Date.now()) return;
    this.recentSpin = Date.now() + this.spinDelay * 100;
    if (this.doSpin()) {
      user.playSound("revolver_spin", 30, false);
      user.visibleMessage(`${e(user.name)} spins ${e(this.name)}'s chamber.`, `<span class='notice'>You spin ${e(this.name)}'s chamber.</span>`);
    }
  }
  override altClick(user: Mob) {
    this.spin(user);
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    const live = this.liveRounds();
    l.push(`${live ? live : "None"} of those are live rounds.`);
    return l;
  }
}

export class RussianRevolver extends Revolver {
  override type = "/obj/item/gun/ballistic/revolver/russian";
  spun = false;
  override doSpin() {
    const ok = super.doSpin();
    if (ok) this.spun = true;
    return ok;
  }
  override attackBy(item: Item, user: Mob) {
    const r = super.attackBy(item, user);
    if (this.liveRounds() > 0) this.spin(user);
    this.updateIcon();
    item.updateIcon();
    return r;
  }
  override attackSelf(user: Mob) {
    if (!this.spun) {
      this.spin(user);
      this.spun = true;
      return;
    }
    super.attackSelf(user);
  }
  override attack(target: Mob, user: Mob) {
    // Flogging people with it is allowed
    if (target !== user && user.intent === Intent.Harm) return super.attack(target, user);
    this.roulette(target, user);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (proximity && target !== user && (target as Mob).isMob?.() && user.intent === Intent.Harm) return;
    this.roulette(target, user);
  }
  roulette(target: Atom, user: Mob) {
    if (target !== user) {
      if ((target as Mob).isMob?.()) user.toChat("<span class='warning'>A mechanism prevents you from shooting anyone but yourself!</span>");
      return;
    }
    if (!(user instanceof Human)) return;
    if (!this.spun) {
      user.toChat(`<span class='warning'>You need to spin \\the ${e(this.name)}'s chamber first!</span>`);
      return;
    }
    this.spun = false;
    const round = this.chambered;
    if (round) {
      this.chambered = null;
      this.playSound(this.fireSound, this.fireSoundVolume, false);
      const zone = user.zoneSelected;
      if (zone === "head" || zone === "eyes" || zone === "mouth") this.shootSelf(user);
      else {
        const part = { chest: "chest", groin: "groin", l_arm: "left arm", r_arm: "right arm", l_leg: "left leg", r_leg: "right leg" }[zone] ?? "chest";
        user.visibleMessage(`<span class='danger'>${e(user.name)} cowardly fires ${e(this.name)} at their ${part}!</span>`, `<span class='userdanger'>You cowardly fire ${e(this.name)} at your ${part}!</span>`);
        // fire_casing(user, user): a .357 round, point blank
        user.applyDamage(60, "brute", zone);
      }
      // The next round (if any) comes round to the hammer
      this.chambered = this.magazine?.rounds.pop() ?? null;
      return;
    }
    user.visibleMessage("<span class='danger'>*click*</span>");
    this.playSound(this.dryFireSound, 30, true);
    this.chambered = this.magazine?.rounds.pop() ?? null;
  }
  /** shoot_self() */
  shootSelf(user: Human) {
    user.applyDamage(60 + 300, "brute", "head");
    user.visibleMessage(`<span class='danger'>${e(user.name)} fires ${e(this.name)} at their head!</span>`, `<span class='userdanger'>You fire ${e(this.name)} at your head!</span>`);
  }
}

registerType("/obj/item/gun/ballistic/revolver", Revolver);
registerType("/obj/item/gun/ballistic/revolver/russian", RussianRevolver);
