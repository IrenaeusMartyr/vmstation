// Slimecrossing weapons (crossbreeding/_weapons.dm): the boneblade, the rainbow knife and the blood chiller. The
// adamantine shield is only vars.
import { BulletAct } from "../../../engine/atom";
import type { Atom } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { NODROP } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { ArmBlade } from "../../antag/changeling_mutations";
import { KitchenKnife } from "../../items/hand_tools";
import { MagicBolt, MagicGun } from "../../combat/magic";
import { Living } from "../../mobs/living";
import { applyStatus } from "../../status_effects";
import { pick, prob } from "../../util";

/** Boneblade - Burning Green */
class SlimeBoneblade extends ArmBlade {
  override type = "/obj/item/melee/arm_blade/slime";

  override attack(L: Mob, user: Mob) {
    const r = super.attack(L, user);
    if (prob(20)) user.emote("scream");
    return r;
  }
}

/** Rainbow knife - Burning Rainbow: the kind of damage is picked after each hit, for the next one */
class RainbowKnife extends KitchenKnife {
  override type = "/obj/item/kitchen/knife/rainbowknife";

  override afterAttack(O: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    if (proximity && O instanceof Living) this.damtype = pick(["brute", "fire", "tox", "oxy", "clone"] as const);
    switch (this.damtype) {
      case "brute":
        this.hitsound = "sound/weapons/bladeslice.ogg";
        this.attackVerb = ["slashed", "sliced", "cut"];
        break;
      case "fire":
        this.hitsound = "sound/weapons/sear.ogg";
        this.attackVerb = ["burned", "singed", "heated"];
        break;
      case "tox":
        this.hitsound = "sound/weapons/pierce.ogg";
        this.attackVerb = ["poisoned", "dosed", "toxified"];
        break;
      case "oxy":
        this.hitsound = "sound/effects/space_wind.ogg";
        this.attackVerb = ["suffocated", "winded", "vacuumed"];
        break;
      case "clone":
        this.hitsound = "sound/items/geiger/ext1.ogg";
        this.attackVerb = ["irradiated", "mutated", "maligned"];
        break;
    }
    return super.afterAttack(O, user, proximity, params);
  }
}

/** Bloodchiller - Chilling Green: recharging costs blood */
class Bloodchiller extends MagicGun {
  override type = "/obj/item/gun/magic/bloodchill";

  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }

  override process() {
    this.chargeTick++;
    if (this.chargeTick < this.rechargeRate || this.charges >= this.maxCharges) return 0;
    this.chargeTick = 0;
    const M = this.loc;
    const blooded = M as Living & { bloodVolume?: number };
    if (M instanceof Living && (blooded.bloodVolume ?? 0) >= 20) {
      this.charges++;
      blooded.bloodVolume! -= 20;
    }
    if (this.charges === 1) this.rechargeNewshot();
    return 1;
  }
}

/** /obj/item/projectile/magic/bloodchill */
class BloodchillBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/bloodchill";

  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Living) applyStatus(target, "bloodchill");
    return r;
  }
}

registerType("/obj/item/melee/arm_blade/slime", SlimeBoneblade);
registerType("/obj/item/kitchen/knife/rainbowknife", RainbowKnife);
registerType("/obj/item/gun/magic/bloodchill", Bloodchiller);
registerType("/obj/item/projectile/magic/bloodchill", BloodchillBolt);
