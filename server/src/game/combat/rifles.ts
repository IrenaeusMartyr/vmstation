// Bolt rifles (guns/ballistic/rifle.dm): the bolt opens on a rack, ejecting the spent round, and must be closed
// again to chamber the next. The Mosin can be sawn off into an obrez. The enchanted rifle and the arcane barrage
// fire once, then a fresh one takes their place until the guns run out
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { BallisticGun } from "./weapons";
import { pick, theName } from "../util";

const e = escapeHtml;

/** /obj/item/gun/ballistic/rifle */
export class Rifle extends BallisticGun {
  override type = "/obj/item/gun/ballistic/rifle";
  override buildOverlays(): Overlay[] {
    return [...super.buildOverlays(), { icon: this.icon, state: `${this.iconState}_bolt${this.boltLocked ? "_locked" : ""}`, layer: 0.5 }];
  }
  override rack(user: Mob | null = null) {
    if (this.boltLocked === false) {
      user?.toChat(`<span class='notice'>You open the bolt of ${e(theName(this.name))}</span>`);
      this.playSound(this.rackSound, this.rackSoundVolume, this.rackSoundVary);
      this.processChamber(false, false, false);
      this.boltLocked = true;
      this.updateIcon();
      return;
    }
    this.dropBolt(user);
  }
  override canShoot() {
    if (this.boltLocked) return false;
    return super.canShoot();
  }
  override attackBy(A: Item, user: Mob, params?: Record<string, unknown>) {
    if (!this.boltLocked) {
      user.toChat("<span class='notice'>The bolt is closed!</span>");
      return false;
    }
    return super.attackBy(A, user, params);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`The bolt is ${this.boltLocked ? "open" : "closed"}.`);
    return out;
  }
}

/** /obj/item/gun/ballistic/rifle/boltaction: the Mosin Nagant */
export class BoltActionRifle extends Rifle {
  override type = "/obj/item/gun/ballistic/rifle/boltaction";
  override sawoff(user: Mob, saw: Item) {
    const r = super.sawoff(user, saw);
    return r?.then((done) => {
      if (done) {
        this.spread = 36;
        this.canBayonet = false;
      }
      return done;
    }) ?? null;
  }
  override blowUp(user: Mob) {
    if (this.chambered && this.chambered.BB) {
      this.processFire(user, user, false);
      return true;
    }
    return false;
  }
}

/** /obj/item/gun/ballistic/rifle/boltaction/enchanted */
export class EnchantedRifle extends BoltActionRifle {
  override type = "/obj/item/gun/ballistic/rifle/boltaction/enchanted";
  gunsLeft = 30;
  override dropped(user: Mob) {
    super.dropped(user);
    this.gunsLeft = 0;
  }
  /** discard_gun() */
  discardGun(user: Mob) {
    const from = user.getTurf();
    user.throwItem(from ? pick(world.oview(from, 7)) ?? null : null);
  }
  override attackSelf() {}
  override processFire(target: Atom, user: Mob, message = true, params: Record<string, unknown> | null = null, zoneOverride: string | null = "", bonusSpread = 0) {
    const fired = super.processFire(target, user, message, params, zoneOverride, bonusSpread);
    if (!fired) return fired;
    if (this.gunsLeft) {
      const gun = world.spawn<EnchantedRifle>(this.type, null);
      gun.gunsLeft = this.gunsLeft - 1;
      this.discardGun(user);
      user.swapHand();
      user.putInHands(gun);
    } else user.dropItemToGround(this);
    return fired;
  }
}

/** /obj/item/gun/ballistic/rifle/boltaction/enchanted/arcane_barrage: spent, it's simply gone */
export class ArcaneBarrage extends EnchantedRifle {
  override type = "/obj/item/gun/ballistic/rifle/boltaction/enchanted/arcane_barrage";
  override discardGun(_user: Mob) {
    this.qdel();
  }
}

registerType("/obj/item/gun/ballistic/rifle", Rifle);
registerType("/obj/item/gun/ballistic/rifle/boltaction", BoltActionRifle);
registerType("/obj/item/gun/ballistic/rifle/boltaction/enchanted", EnchantedRifle);
registerType("/obj/item/gun/ballistic/rifle/boltaction/enchanted/arcane_barrage", ArcaneBarrage);
