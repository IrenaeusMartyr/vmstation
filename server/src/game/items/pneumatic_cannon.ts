// The pneumatic cannon, the pie cannon and the kinetic speargun: game/objects/items/pneumaticCannon.dm
import type { Overlay } from "@vmstation/shared";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Intent, inRange, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { pathOf } from "../../engine/typetree";
import { world } from "../../engine/world";
import { SSobj } from "../../controllers/subsystems";
import { logCombat } from "../../log";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { aAn, clamp, pick, prob, pTheir } from "../util";
import { Tank } from "./tanks";

const e = escapeHtml;

/** fire_mode: everything at once, the last thing loaded first, or the first thing loaded first */
enum FireMode {
  All = 1,
  Filo = 2,
  Fifo = 3,
}

/** /obj/item/pneumatic_cannon: fires whatever is loaded into it on the gas of an internals tank */
export class PneumaticCannon extends Item {
  override type = "/obj/item/pneumatic_cannon";
  /** The most weight that fits, and the weight loaded */
  maxWeightClass = 20;
  loadedWeightClass = 0;
  tank: Tank | null = null;
  /** Gas drawn from the tank for each shot, for every step of pressure */
  gasPerThrow = 3;
  loadedItems: Item[] = [];
  /** Higher pressure, more gas and harder throws */
  pressureSetting = 1;
  checktank = true;
  rangeMultiplier = 1;
  /** Items thrown for each shot when it doesn't fire everything */
  throwAmount = 20;
  fireMode: FireMode = FireMode.All;
  automatic = false;
  clumsyCheck = true;
  /** allowed_typecache: the only things that fit, null for anything */
  protected allowedType: string | null = null;
  chargeAmount = 1;
  chargeTicks = 1;
  chargeTick = 0;
  chargeType: unknown = null;
  selfcharge = false;
  fireSound = "sound/weapons/sonic_jackhammer.ogg";
  /** Do the projectiles spin when launched? */
  spinItem = true;

  override initialize() {
    super.initialize();
    if (this.selfcharge) SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  process() {
    const type = pathOf(this.chargeType);
    if (++this.chargeTick >= this.chargeTicks && type) this.fillWithType(type, this.chargeAmount);
  }
  override canItemAutoclick(): number {
    return this.automatic ? 1 : 0;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (!inRange(user, this, 1)) return out;
    for (const I of this.loadedItems) out.push(`<span class='info'>It has ${aAn(I.name)} loaded.</span>`);
    if (this.tank) out.push(`<span class='notice'>It has ${aAn(this.tank.name)} mounted onto it.</span>`);
    return out;
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (user.intent === Intent.Harm) return super.attackBy(W, user, params);
    if (W instanceof Tank && W.isType("/obj/item/tank/internals")) {
      if (this.tank) return true;
      if (W.volume <= 3) user.toChat(`<span class='warning'>The ${e(W.name)} is too small for the ${e(this.name)}.</span>`);
      else this.updateTank(W, false, user);
    } else if (W.type === this.type) {
      user.toChat("<span class='warning'>You're fairly certain that putting a pneumatic cannon inside another pneumatic cannon would cause a spacetime disruption.</span>");
    } else if (W.isTool("wrench")) {
      this.pressureSetting = (this.pressureSetting % 3) + 1;
      user.toChat(`<span class='notice'>You tweak the ${e(this.name)}'s pressure output to ${this.pressureSetting}.</span>`);
    } else if (W.isTool("screwdriver")) {
      if (this.tank) this.updateTank(this.tank, true, user);
    } else if (this.loadedWeightClass >= this.maxWeightClass) user.toChat(`<span class='warning'>The ${e(this.name)} can't hold any more items!</span>`);
    else this.loadItem(W, user);
    return true;
  }
  /** can_load_item() */
  canLoadItem(I: Item, user: Mob | null): boolean {
    if (this.allowedType && !I.isType(this.allowedType)) {
      user?.toChat(`<span class='warning'>${e(I.name)} won't fit into ${e(this.name)}!</span>`);
      return false;
    }
    if (this.loadedWeightClass + I.wClass > this.maxWeightClass) {
      user?.toChat(`<span class='warning'>The ${e(I.name)} won't fit into the ${e(this.name)}!</span>`);
      return false;
    }
    if (I.wClass > this.wClass) {
      user?.toChat(`<span class='warning'>The ${e(I.name)} is too large to fit into the ${e(this.name)}!</span>`);
      return false;
    }
    return true;
  }
  /** load_item() */
  loadItem(I: Item, user: Mob | null): boolean {
    if (!this.canLoadItem(I, user)) return false;
    if (user) {
      if (!user.transferItemTo(I, this)) return false;
      user.toChat(`<span class='notice'>You load the ${e(I.name)} into the ${e(this.name)}.</span>`);
    } else I.forceMove(this);
    this.loadedItems.push(I);
    this.loadedWeightClass += I.wClass;
    return true;
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (proximity && user.intent === Intent.Harm) return; // melee attack
    if (user instanceof Living) this.fire(user, target);
  }
  /** Fire() */
  fire(user: Living, target: Atom) {
    if (!user.canUseGuns(this)) return;
    if (!this.loadedItems.length || !this.loadedWeightClass) return user.toChat(`<span class='warning'>The ${e(this.name)} has nothing loaded.</span>`);
    if (!this.tank && this.checktank) return user.toChat(`<span class='warning'>The ${e(this.name)} can't fire without a source of gas.</span>`);
    if (this.tank && !this.tank.air.remove(this.gasPerThrow * this.pressureSetting).totalMoles()) return user.toChat(`<span class='warning'>The ${e(this.name)} lets out a weak hiss and doesn't react!</span>`);
    let discharge = false;
    if (user.hasTrait(Trait.Clumsy) && prob(75) && this.clumsyCheck && user instanceof Carbon) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} loses ${pTheir(user)} grip on ${e(this.name)}, causing it to go off!</span>`, `<span class='userdanger'>${e(this.name)} slips out of your hands and goes off!</span>`);
      user.dropItemToGround(this);
      target = prob(10) ? user.getTurf()! : pick([...world.turfsInRange(this, 3)].flatMap((T): Atom[] => [T, ...T.contents]));
      discharge = true;
    }
    if (!discharge) user.visibleMessage(`<span class='danger'>${e(user.name)} fires the ${e(this.name)}!</span>`, `<span class='danger'>You fire the ${e(this.name)}!</span>`);
    logCombat(user, target, "fired at", this);
    const T = this.getTarget(target, this.getTurf()!);
    this.playSound(this.fireSound, 50, true);
    this.fireItems(T, user);
    if (this.pressureSetting >= 3 && user instanceof Carbon) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} is thrown down by the force of the cannon!</span>`, `<span class='userdanger'>${e(this.name)} slams into your shoulder, knocking you down!</span>`);
      user.paralyze(6000);
    }
  }
  /** fire_items() */
  fireItems(target: Atom | null, user: Mob) {
    if (this.fireMode === FireMode.All) {
      for (const I of [...this.loadedItems]) this.throwItem(target, I, user);
      return;
    }
    for (let i = 0; i < this.throwAmount && this.loadedItems.length; i++) {
      this.throwItem(target, this.fireMode === FireMode.Filo ? this.loadedItems[this.loadedItems.length - 1] : this.loadedItems[0], user);
    }
  }
  /** throw_item() */
  throwItem(target: Atom | null, I: Item, user: Mob) {
    this.unload(I);
    I.forceMove(this.getTurf());
    I.throwAt(target, this.pressureSetting * 10 * this.rangeMultiplier, this.pressureSetting * 2, user, this.spinItem);
  }
  private unload(I: Item): boolean {
    const i = this.loadedItems.indexOf(I);
    if (i < 0) return false;
    this.loadedItems.splice(i, 1);
    this.loadedWeightClass -= I.wClass;
    return true;
  }
  /** get_target(): farther along the same line for the long-ranged ones */
  getTarget(target: Atom, starting: Turf): Atom | null {
    if (this.rangeMultiplier === 1) return target;
    const T = target.getTurf();
    const level = world.level(starting.z);
    if (!T || !level) return target;
    return world.turfAt(clamp(starting.x + (T.x - starting.x) * this.rangeMultiplier, 1, level.width), clamp(starting.y + (T.y - starting.y) * this.rangeMultiplier, 1, level.height), starting.z);
  }
  override handleAtomDel(A: Atom) {
    super.handleAtomDel(A);
    if (A instanceof Item && this.unload(A)) return;
    if (A === this.tank) {
      this.tank = null;
      this.updateIcon();
    }
  }
  /** updateTank() */
  updateTank(tank: Tank, removing: boolean, user: Mob) {
    if (removing) {
      if (!this.tank) return;
      user.toChat(`<span class='notice'>You detach the ${e(tank.name)} from the ${e(this.name)}.</span>`);
      this.tank.forceMove(user.dropLocation());
      user.putInHands(this.tank);
      this.tank = null;
    } else {
      if (this.tank) return user.toChat(`<span class='warning'>The ${e(this.name)} already has a tank.</span>`);
      if (!user.transferItemTo(tank, this)) return;
      user.toChat(`<span class='notice'>You hook the ${e(tank.name)} up to the ${e(this.name)}.</span>`);
      this.tank = tank;
    }
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const out = super.buildOverlays();
    if (this.tank) out.push({ icon: this.icon, state: this.tank.iconState });
    return out;
  }
  /** fill_with_type() */
  fillWithType(type: string, amount: number) {
    for (let i = 0; i < amount; i++) {
      const I = world.spawn<Item>(type, this);
      if (!this.loadItem(I, null)) return void I.qdel();
    }
  }
}

/** The pie cannon, loaded with pies and nothing else */
export class PieCannon extends PneumaticCannon {
  override type = "/obj/item/pneumatic_cannon/pie";
  protected override allowedType = "/obj/item/reagent_containers/food/snacks/pie";
}
/** The kinetic speargun, loaded with magspears */
export class SpearGun extends PneumaticCannon {
  override type = "/obj/item/pneumatic_cannon/speargun";
  protected override allowedType = "/obj/item/throwing_star/magspear";
}

registerType("/obj/item/pneumatic_cannon", PneumaticCannon);
registerType("/obj/item/pneumatic_cannon/pie", PieCannon);
registerType("/obj/item/pneumatic_cannon/speargun", SpearGun);
