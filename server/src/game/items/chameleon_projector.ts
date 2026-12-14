// The chameleon projector (devices/chameleonproj.dm): scan something and become it. The holder hides in a dummy wearing
// the scanned appearance that creeps along slower the colder they are, and anything touching it, or the projector
// leaving their hands, breaks the disguise and fries the projector for five seconds.
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import type { Appearance } from "@vmstation/shared";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { initial, resolvedVars } from "../../engine/typetree";
import { iconStates } from "../../engine/iconpaths";
import { world } from "../../engine/world";
import { Effect, doSparks } from "../effects/effects";
import { Living } from "../mobs/living";

/** How long the dummy waits between steps, by the body temperature of whoever is inside */
function creepDelay(bodytemperature: number) {
  if (bodytemperature >= 300) return 10;
  if (bodytemperature >= 295) return 13;
  if (bodytemperature >= 280) return 16;
  if (bodytemperature >= 260) return 20;
  return 25;
}

/** /obj/item/chameleon */
export class ChameleonProjector extends Item {
  override type = "/obj/item/chameleon";
  canUse = true;
  activeDummy: ChameleonDummy | null = null;
  savedAppearance: Appearance | null = null;

  override initialize() {
    super.initialize();
    // initial(butt.appearance)
    const butt = resolvedVars("/obj/item/cigbutt");
    this.savedAppearance = {
      name: String(butt.name ?? "cigarette butt"),
      icon: String(butt.icon ?? ""),
      state: String(butt.iconState ?? ""),
      dir: 2,
      layer: Number(butt.layer ?? 3),
      plane: Number(butt.plane ?? -1),
    };
  }

  override dropped(user: Mob) {
    super.dropped(user);
    this.disrupt();
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    this.disrupt();
  }

  override attackSelf(user: Mob) {
    if (user.loc?.isTurf() || user.loc?.isType("/obj/structure") || this.activeDummy) this.toggle(user);
    else user.toChat(`<span class='warning'>You can't use ${escapeHtml(this.name)} while inside something!</span>`);
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    if (!proximity) return;
    if (!this.checkSprite(target)) return;
    // I now present you the blacklist
    if (this.activeDummy) return;
    if (target.isTurf() || target instanceof Mob || target.isType("/obj/structure/falsewall")) return;
    // be a footprint
    if (target.isType("/obj/effect") && !target.isType("/obj/effect/decal")) return;
    this.getTurf()?.playSound("sound/weapons/flash.ogg", 100, true, -6);
    user.toChat(`<span class='notice'>Scanned ${escapeHtml(target.name)}.</span>`);
    // scanning things in your inventory
    this.savedAppearance = {
      ...target.appearance(),
      name: target.name,
      layer: initial<number>(target.type, "layer") ?? target.layer,
      plane: initial<number>(target.type, "plane") ?? target.plane,
    };
  }

  /** check_sprite(): only things with a sprite to copy */
  checkSprite(target: Atom) {
    return iconStates(target.icon).includes(target.iconState);
  }

  toggle(user: Mob) {
    if (!this.canUse || !this.savedAppearance) return;
    if (this.activeDummy) {
      this.ejectAll();
      this.getTurf()?.playSound("sound/effects/pop.ogg", 100, true, -6);
      // Its Destroy() disrupts the projector while it is still active: sparks, and five seconds before it works again
      this.activeDummy.qdel();
      this.activeDummy = null;
      user.toChat(`<span class='notice'>You deactivate ${escapeHtml(this.theName())}.</span>`);
      world.spawn("/obj/effect/temp_visual/emp/pulse", this.getTurf());
    } else {
      this.getTurf()?.playSound("sound/effects/pop.ogg", 100, true, -6);
      const C = world.spawn<ChameleonDummy>("/obj/effect/dummy/chameleon", user.loc?.isTurf() ? user.loc : user.getTurf());
      C.activate(user, this.savedAppearance, this);
      user.toChat(`<span class='notice'>You activate ${escapeHtml(this.theName())}.</span>`);
      world.spawn("/obj/effect/temp_visual/emp/pulse", this.getTurf());
    }
    // cancel_camera()
    user.resetPerspective(null);
  }

  /** \the [src] */
  private theName() {
    return `the ${this.name}`;
  }

  disrupt(deleteDummy = true) {
    const dummy = this.activeDummy;
    if (!dummy) return;
    for (const M of dummy.contents) if (M instanceof Mob) M.toChat("<span class='danger'>Your chameleon-projector deactivates.</span>");
    doSparks(5, true, this);
    this.ejectAll();
    if (deleteDummy) dummy.qdel();
    this.activeDummy = null;
    this.canUse = false;
    this.addTimer(() => (this.canUse = true), 50);
  }

  ejectAll() {
    const dummy = this.activeDummy;
    if (!dummy) return;
    for (const A of [...dummy.contents]) {
      (A as Movable).forceMove(dummy.loc);
      if (A instanceof Mob) A.resetPerspective(null);
    }
  }
}

/** /obj/effect/dummy/chameleon: what the holder hides in */
export class ChameleonDummy extends Effect {
  override type = "/obj/effect/dummy/chameleon";
  override anchored = false;
  canMove = 0;
  master: ChameleonProjector | null = null;
  private saved: Appearance | null = null;

  override initialize() {
    super.initialize();
    this.name = "";
    this.desc = "";
  }

  activate(M: Mob, savedAppearance: Appearance, C: ChameleonProjector) {
    this.saved = savedAppearance;
    this.name = savedAppearance.name ?? "";
    this.layer = savedAppearance.layer ?? this.layer;
    this.plane = savedAppearance.plane ?? this.plane;
    this.changed();
    // Off any vehicle first
    const ride = M.buckledTo as (Atom & { unbuckle?(m: Living): void }) | null;
    if (ride?.isType("/obj/vehicle") && M instanceof Living) ride.unbuckle?.(M);
    M.forceMove(this);
    this.master = C;
    C.activeDummy = this;
  }

  /** appearance = saved_appearance */
  override appearance(): Appearance {
    if (!this.saved) return super.appearance();
    return { ...this.saved, dir: this.saved.dir ?? this.dir };
  }

  override attackBy(): boolean {
    this.master?.disrupt();
    return true;
  }
  override attackHand(): boolean {
    this.master?.disrupt();
    return true;
  }
  override attackAnimal(): boolean {
    this.master?.disrupt();
    return true;
  }
  override attackSlime(): boolean {
    this.master?.disrupt();
    return false;
  }
  override attackAlien() {
    this.master?.disrupt();
  }
  override exAct(severity: number, target?: Atom) {
    this.contentsExplosion(severity, target);
    this.master?.disrupt();
  }
  override bulletAct(proj: Projectile, defZone: string | null = null): BulletAct | false {
    const r = super.bulletAct(proj, defZone);
    this.master?.disrupt();
    return r;
  }

  /** relaymove(): no magical space movement, and slower the colder you are */
  relaymove(user: Mob, direction: number) {
    if (this.loc?.isType("/turf/open/space") || !direction) return 50;
    if (this.canMove < world.time) {
      const amount = creepDelay(user instanceof Living ? user.bodytemperature : 310);
      this.canMove = world.time + amount;
      this.step(direction);
    }
    return 50;
  }

  override destroy() {
    this.master?.disrupt(false);
    super.destroy();
  }
}

registerType("/obj/item/chameleon", ChameleonProjector);
registerType("/obj/effect/dummy/chameleon", ChameleonDummy);
