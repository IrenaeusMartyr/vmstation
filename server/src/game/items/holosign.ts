// Holographic sign projectors, ported from game/objects/items/holosign_creator.dm and structures/holosign.dm:
// click a floor to project the projector's sign there (some take a few seconds), click the sign to switch it off,
// use the projector in hand to clear them all. Barriers block the way except to people walking
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { PASSTABLE, PASSGLASS, PASSGRILLE, type Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Cyborg } from "../mobs/silicon";
import { diseasesOf } from "../disease/disease";
import { airUpdate } from "../atmos/air";

const e = escapeHtml;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

/** is_blocked_turf(T, exclude_mobs = TRUE) */
function blocked(t: Turf) {
  return t.density || t.contents.some((c) => c.density && !(c instanceof Mob));
}

export class Holosign extends Structure {
  override type = "/obj/structure/holosign";
  projector: HolosignCreator | null = null;
  /** Barriers: carbons walking (not running) can pass */
  allowWalk = 0;
  /** PENLITE holobarriers: the biometric scanner switched off */
  forceAllaccess = false;
  buzzcd = 0;
  shockcd = false;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/structure/holosign/barrier/atmos")) airUpdate(this);
  }
  isBarrier() {
    return this.isType("/obj/structure/holosign/barrier");
  }
  override canPass(mover: Movable, target: Turf, from: Turf | null): boolean {
    if (this.isType("/obj/structure/holosign/barrier/medical")) return this.medicalPass(mover);
    if (!this.isBarrier()) return super.canPass(mover, target, from);
    if (!this.density) return true;
    if (mover.passFlags & (PASSGLASS | PASSTABLE | PASSGRILLE)) return true;
    // the janicart drives through wet floor barriers
    if (this.isType("/obj/structure/holosign/barrier/wetsign") && mover.isType("/obj/vehicle/ridden/janicart")) return true;
    if (this.allowWalk && mover instanceof Mob && mover.isType("/mob/living/carbon") && mover.moveIntent === "walk") return true;
    return false;
  }
  /** the PENLITE holobarrier: anyone with a worse than minor virus is turned away */
  medicalPass(mover: Movable) {
    this.iconState = "holo_medical";
    if (this.forceAllaccess || !(mover instanceof Human)) return true;
    const order = ["Positive", "Harmless", "Minor", "Medium", "Harmful", "Dangerous", "BIOHAZARD"];
    let worst = 0;
    for (const inf of diseasesOf(mover)) if (!inf.def.hidden) worst = Math.max(worst, order.indexOf(inf.def.severity) + 1);
    if (worst <= 3) return true;
    if (this.buzzcd < world.time) {
      this.playSound("sound/machines/buzz-sigh.ogg", 65, true, 4);
      this.buzzcd = world.time + 6000;
    }
    this.iconState = "holo_medical-deny";
    this.updateIcon();
    return false;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.isType("/obj/structure/holosign/barrier/medical")) l.push(`<span class='notice'>The biometric scanners are <b>${this.forceAllaccess ? "off" : "on"}</b>.</span>`);
    return l;
  }
  override attackHand(user: Mob) {
    if (this.isType("/obj/structure/holosign/barrier/medical") && user.intent === "help" && this.medicalPass(user)) {
      this.forceAllaccess = !this.forceAllaccess;
      // warning spans, because you can make the station sick
      user.toChat(`<span class='warning'>You ${this.forceAllaccess ? "deactivate" : "activate"} the biometric scanners.</span>`);
      return true;
    }
    // punching it
    user.changeNextMove(800);
    this.takeDamage(5, "brute", "melee", true);
    // the hacked cyborg field bites back
    if (!this.destroyed && this.isType("/obj/structure/holosign/barrier/cyborg/hacked") && !this.shockcd && user instanceof Living) {
      user.electrocuteAct(15, "Energy Barrier", 1, true);
      this.shockcd = true;
      this.addTimer(() => (this.shockcd = false), 500);
    }
    return true;
  }
  override playAttackSound() {
    this.playSound("sound/weapons/egloves.ogg", 80, true);
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (this.isType("/obj/structure/holosign/barrier/cyborg")) {
      // Yeah no this doesn't get projectile resistance
      if (this.isType("/obj/structure/holosign/barrier/cyborg/hacked")) this.takeDamage(P.damage, "brute", "melee", true);
      else {
        // Doesn't really matter what damage flag it is
        this.takeDamage(P.damage / 5, "brute", "melee", true);
        // Tasers aren't harmful
        if (P.isType("/obj/item/projectile/energy/electrode")) this.takeDamage(10, "brute", "melee", true);
        // Disablers aren't harmful
        if (P.isType("/obj/item/projectile/beam/disabler")) this.takeDamage(5, "brute", "melee", true);
      }
      return BulletAct.Hit;
    }
    return super.bulletAct(P, defZone);
  }
  override destroy() {
    this.projector?.signs.delete(this);
    this.projector = null;
    super.destroy();
  }
}

export class HolosignCreator extends Item {
  override type = "/obj/item/holosign_creator";
  maxSigns = 10;
  /** Milliseconds to project one */
  creationTime = 0;
  holosignType: unknown = "/obj/structure/holosign/wetsign";
  holocreatorBusy = false;
  signs = new Set<Holosign>();

  signPath() {
    return pathOf(this.holosignType) ?? "/obj/structure/holosign/wetsign";
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    const t = target.getTurf();
    if (!t) return;
    const existing = t.contents.find((c) => c instanceof Holosign && c.isType(this.signPath()));
    if (existing) {
      user.toChat(`<span class='notice'>You use ${e(this.name)} to deactivate ${e(existing.name)}.</span>`);
      existing.qdel();
      return;
    }
    if (blocked(t)) {
      user.toChat(`<span class='notice'>${e(this.name)} can't place a hologram there.</span>`);
      return;
    }
    this.requestSign(t, user);
  }

  /** Projectors that need something from the user first (the royal scepter's mandate) override this */
  requestSign(t: Turf, user: Mob) {
    void this.place(t, user);
  }

  /** Project a sign onto `t`. Returns it, or null if that didn't happen */
  async place(t: Turf, user: Mob): Promise<Holosign | null> {
    if (this.holocreatorBusy) {
      user.toChat(`<span class='notice'>${e(this.name)} is busy creating a hologram.</span>`);
      return null;
    }
    if (this.signs.size >= this.maxSigns) {
      user.toChat(`<span class='notice'>${e(this.name)} is projecting at max capacity!</span>`);
      return null;
    }
    this.playSound("sound/machines/click.ogg", 20, true);
    if (this.creationTime) {
      this.holocreatorBusy = true;
      const ok = await user.doAfter(this.creationTime, t);
      this.holocreatorBusy = false;
      // Don't let anything dense sneak onto the tile during the wait
      if (!ok || this.signs.size >= this.maxSigns || blocked(t)) return null;
    }
    const path = this.signPath();
    if (!typeExists(path)) return null;
    const sign = world.spawn<Holosign>(path, t);
    sign.projector = this;
    this.signs.add(sign);
    user.toChat(`<span class='notice'>You create ${e(sign.name)} with ${e(this.name)}.</span>`);
    return sign;
  }

  // Projectors don't bludgeon people
  override attack() {}

  override attackSelf(user: Mob) {
    if (!this.signs.size) return;
    for (const s of [...this.signs]) s.qdel();
    user.toChat("<span class='notice'>You clear all active holograms.</span>");
  }

  override destroy() {
    for (const s of [...this.signs]) s.qdel();
    super.destroy();
  }
}

/** A peacekeeper cyborg's energy barrier projector. Emagged, using it in hand switches between the ordinary fields and
 * charged ones that shock whoever touches them */
export class CyborgHolosignCreator extends HolosignCreator {
  override type = "/obj/item/holosign_creator/cyborg";
  shock = false;

  override attackSelf(user: Mob) {
    if (!(user instanceof Cyborg) || (!this.shock && !user.emagged)) return super.attackSelf(user);
    if (this.shock) {
      user.toChat("<span class='notice'>You clear all active holograms, and reset your projector to normal.</span>");
      this.holosignType = "/obj/structure/holosign/barrier/cyborg";
      this.creationTime = 500;
    } else {
      user.toChat("<span class='warning'>You clear all active holograms, and overload your energy projector!</span>");
      this.holosignType = "/obj/structure/holosign/barrier/cyborg/hacked";
      this.creationTime = 3000;
    }
    for (const s of [...this.signs]) s.qdel();
    this.shock = !this.shock;
  }
}

registerType("/obj/item/holosign_creator", HolosignCreator);
registerType("/obj/item/holosign_creator/cyborg", CyborgHolosignCreator);
registerType("/obj/structure/holosign", Holosign);
