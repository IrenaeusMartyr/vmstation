// Revolvers (guns/ballistic/revolver.dm): a cylinder that keeps its empty chambers and turns once a shot, spun with
// alt-click. The detective's .38 blows up on .357 it wasn't reinforced for. The Russian revolver is for drinking
// games: it only fires at whoever's holding it, and the cylinder has to be spun before every pull
import { hasTrade } from "../mind";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Intent, Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { BallisticGun, Cylinder } from "./weapons";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { checkZone, getBodypart } from "../mobs/bodyparts";
import { Trait } from "../../engine/traits";
import { addFingerprint } from "../forensics";
import { capitalize, pTheir, pThem, prob, theName } from "../util";
import { world } from "../../engine/world";
import type { Soulstone } from "../antag/constructs";

const e = escapeHtml;

export class Revolver extends BallisticGun {
  override type = "/obj/item/gun/ballistic/revolver";
  spinDelay = 10;
  recentSpin = 0;
  override chamberRound(spinCylinder = true) {
    if (spinCylinder) this.chambered = this.magazine!.getRound(true);
    else this.chambered = this.magazine!.storedAmmo[0] ?? null;
  }
  override shootWithEmptyChamber(user: Mob | null) {
    super.shootWithEmptyChamber(user);
    this.chamberRound(true);
  }
  override altClick(user: Mob) {
    super.altClick(user);
    this.spin(user);
  }
  /** verb/spin(): "Spin Chamber" */
  spin(M: Mob) {
    if (M.stat || !M.adjacent(this)) return;
    if (this.recentSpin > world.time) return;
    this.recentSpin = world.time + this.spinDelay;
    if (this.doSpin()) {
      M.playSound("revolver_spin", 30, false);
      M.visibleMessage(`${e(M.name)} spins ${e(this.name)}'s chamber.`, `<span class='notice'>You spin ${e(this.name)}'s chamber.</span>`);
    }
  }
  /** do_spin() */
  doSpin() {
    const C = this.magazine;
    if (!(C instanceof Cylinder)) return false;
    C.spin();
    this.chamberRound(false);
    return true;
  }
  override getAmmo(countchambered = false, countempties = true) {
    // mature var names for mature people
    let boolets = 0;
    if (this.chambered && countchambered) boolets++;
    if (this.magazine) boolets += this.magazine.ammoCount(countempties);
    return boolets;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    const liveAmmo = this.getAmmo(false, false);
    l.push(`${liveAmmo ? liveAmmo : "None"} of those are live rounds.`);
    if (this.currentSkin) l.push("It can be spun with <b>alt+click</b>");
    return l;
  }
}

/** /obj/item/gun/ballistic/revolver/detective */
export class DetectiveRevolver extends Revolver {
  override type = "/obj/item/gun/ballistic/revolver/detective";
  override processFire(target: Atom, user: Mob, message = true, params: Record<string, unknown> | null = null, zoneOverride: string | null = "", bonusSpread = 0) {
    const mag = this.magazine!;
    if (mag.caliber !== initial(mag.type, "caliber")) {
      // minimum probability of 10, maximum of 60
      if (prob(70 - mag.ammoCount() * 10)) {
        user.playSound(this.fireSound, this.fireSoundVolume, this.varyFireSound);
        user.toChat(`<span class='userdanger'>${e(capitalize(theName(this.name)))} blows up in your face!</span>`);
        if (user instanceof Living) user.takeBodypartDamage(0, 20);
        user.dropItemToGround(this);
        return false;
      }
    }
    super.processFire(target, user, message, params, zoneOverride, bonusSpread);
  }
  override async screwdriverAct(user: Mob, I: Item) {
    if (await super.screwdriverAct(user, I)) return true;
    const mag = this.magazine!;
    if (mag.caliber === "38") {
      user.toChat(`<span class='notice'>You begin to reinforce the barrel of ${e(this.name)}...</span>`);
      if (mag.ammoCount()) {
        // you know the drill
        this.afterAttack(user, user, false);
        user.visibleMessage(`<span class='danger'>${e(this.name)} goes off!</span>`, `<span class='userdanger'>${e(this.name)} goes off in your face!</span>`);
        return true;
      }
      if (await I.useTool(this, user, 30)) {
        if (mag.ammoCount()) {
          user.toChat("<span class='warning'>You can't modify it!</span>");
          return true;
        }
        mag.caliber = "357";
        this.fireSound = "sound/weapons/revolver357shot.ogg";
        this.desc = "The barrel and chamber assembly seems to have been modified.";
        user.toChat(`<span class='notice'>You reinforce the barrel of ${e(this.name)}. Now it will fire .357 rounds.</span>`);
      }
    } else {
      user.toChat(`<span class='notice'>You begin to revert the modifications to ${e(this.name)}...</span>`);
      if (mag.ammoCount()) {
        // and again
        this.afterAttack(user, user, false);
        user.visibleMessage(`<span class='danger'>${e(this.name)} goes off!</span>`, `<span class='userdanger'>${e(this.name)} goes off in your face!</span>`);
        return true;
      }
      if (await I.useTool(this, user, 30)) {
        if (mag.ammoCount()) {
          user.toChat("<span class='warning'>You can't modify it!</span>");
          return false;
        }
        mag.caliber = "38";
        this.fireSound = "sound/weapons/revolver38shot.ogg";
        this.desc = String(initial(this.type, "desc") ?? "");
        user.toChat(`<span class='notice'>You remove the modifications on ${e(this.name)}. Now it will fire .38 rounds.</span>`);
      }
    }
    return true;
  }
}

// A gun to play Russian Roulette! You can spin the chamber to randomize the position of the bullet.
export class RussianRevolver extends Revolver {
  override type = "/obj/item/gun/ballistic/revolver/russian";
  spun = false;
  override doSpin() {
    const ok = super.doSpin();
    if (ok) this.spun = true;
    return ok;
  }
  override attackBy(A: Item, user: Mob, params?: Record<string, unknown>) {
    const r = super.attackBy(A, user, params);
    const after = () => {
      if (this.getAmmo() > 0) this.spin(user);
      this.updateIcon();
      A.updateIcon();
      return true;
    };
    return r instanceof Promise ? r.then(after) : after();
  }
  override attackSelf(user: Mob) {
    if (!this.spun) {
      this.spin(user);
      this.spun = true;
      return;
    }
    return super.attackSelf(user);
  }
  override afterAttack(target: Atom, user: Mob, flag: boolean, params?: Record<string, unknown>) {
    super.afterAttack(null as unknown as Atom, user, flag, params);
    if (flag) {
      // Flogging action
      if (!user.contents.includes(target as never) && target instanceof Mob && user.intent === Intent.Harm) return;
    }
    if (user instanceof Living && !this.canTriggerGun(user)) return;
    if (target !== user) {
      if (target instanceof Mob) user.toChat("<span class='warning'>A mechanism prevents you from shooting anyone but yourself!</span>");
      return;
    }
    if (user instanceof Human) {
      const H = user;
      if (!this.spun) {
        user.toChat(`<span class='warning'>You need to spin ${e(theName(this.name))}'s chamber first!</span>`);
        return;
      }
      this.spun = false;
      if (this.chambered) {
        const AC = this.chambered;
        if (AC.fireCasing(user, user, null, 0, false, "", 0, null)) {
          user.playSound(this.fireSound, this.fireSoundVolume, this.varyFireSound);
          const zone = checkZone(user.zoneSelected);
          const affecting = getBodypart(H, zone);
          if (zone === "head" || zone === "eyes" || zone === "mouth") this.shootSelf(H, affecting?.bodyZone ?? "head");
          else user.visibleMessage(`<span class='danger'>${e(user.name)} cowardly fires ${e(this.name)} at ${pTheir(user)} ${e(affecting?.name ?? "")}!</span>`, `<span class='userdanger'>You cowardly fire ${e(this.name)} at your ${e(affecting?.name ?? "")}!</span>`, "<span class='italics'>You hear a gunshot!</span>");
          this.chambered = null;
          return;
        }
      }
      user.visibleMessage("<span class='danger'>*click*</span>");
      this.playSound(this.dryFireSound, 30, true);
    }
  }
  override processFire(_target: Atom, user: Mob) {
    addFingerprint(this, user);
    this.playSound(this.dryFireSound, 30, true);
    user.visibleMessage(`<span class='danger'>${e(user.name)} tries to fire ${e(theName(this.name))} at the same time, but only succeeds at looking like an idiot.</span>`, `<span class='danger'>${e(capitalize(theName(this.name)))}'s anti-combat mechanism prevents you from firing it at the same time!</span>`);
  }
  /** shoot_self() */
  shootSelf(user: Human, affecting = "head") {
    user.applyDamage(300, "brute", affecting);
    user.visibleMessage(`<span class='danger'>${e(user.name)} fires ${e(this.name)} at ${pTheir(user)} head!</span>`, `<span class='userdanger'>You fire ${e(this.name)} at your head!</span>`, "<span class='italics'>You hear a gunshot!</span>");
  }
}

/** /obj/item/gun/ballistic/revolver/russian/soul: lose the gamble and the soul's forfeit */
export class SoulRevolver extends RussianRevolver {
  override type = "/obj/item/gun/ballistic/revolver/russian/soul";
  override shootSelf(user: Human) {
    super.shootSelf(user);
    const SS = world.spawn<Soulstone>("/obj/item/soulstone/anybody", this.getTurf());
    // Something went wrong
    void SS.forceCapture(user, null).then((ok) => {
      if (!ok) {
        SS.qdel();
        return;
      }
      user.visibleMessage(`<span class='danger'>${e(user.name)}'s soul is captured by ${e(theName(this.name))}!</span>`, "<span class='userdanger'>You've lost the gamble! Your soul is forfeit!</span>");
    });
  }
}

/** Fires directly at its user... unless the user is a clown, of course */
export class ReverseRevolver extends Revolver {
  override type = "/obj/item/gun/ballistic/revolver/reverse";
  override canTriggerGun(user: Mob) {
    if ((user instanceof Living && user.traits.has(Trait.Clumsy)) || hasTrade(user, "Clown")) return super.canTriggerGun(user);
    if (this.processFire(user, user, false, null, "head")) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} somehow manages to shoot ${pThem(user)}self in the face!</span>`, "<span class='userdanger'>You somehow shoot yourself in the face! How the hell?!</span>");
      user.emote("scream");
      if (user instanceof Living) {
        user.dropAllHeld();
        user.paralyze(80);
      }
    }
    return false;
  }
}

registerType("/obj/item/gun/ballistic/revolver", Revolver);
registerType("/obj/item/gun/ballistic/revolver/detective", DetectiveRevolver);
registerType("/obj/item/gun/ballistic/revolver/russian", RussianRevolver);
registerType("/obj/item/gun/ballistic/revolver/russian/soul", SoulRevolver);
registerType("/obj/item/gun/ballistic/revolver/reverse", ReverseRevolver);
