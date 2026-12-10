// The tesla bolts (modules/projectiles/projectile/energy/tesla.dm): a lightning beam back to whoever fired it, and a
// tesla zap from whatever it hits
import { BulletAct } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { TESLA_MOB_DAMAGE, TESLA_OBJ_DAMAGE } from "../../engine/obj";
import { Projectile } from "./weapons";
import { beam, type Beam } from "../effects/beam";
import { teslaZap } from "../power/singularity";
import { rand } from "../util";

/** /obj/item/projectile/energy/tesla */
export class TeslaProjectile extends Projectile {
  override type = "/obj/item/projectile/energy/tesla";
  chain: Beam | null = null;
  teslaFlags = TESLA_MOB_DAMAGE | TESLA_OBJ_DAMAGE;
  zapRange = 3;
  power = 10000;

  override fire(from: Turf, target: Atom, firer: Mob | null, angleOffset = 0) {
    if (firer) this.chain = beam(firer, this, `lightning${rand(1, 12)}`, "icons/effects/beam.dmi", Infinity, Infinity);
    super.fire(from, target, firer, angleOffset);
  }

  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    teslaZap(target, this.zapRange, this.power, this.teslaFlags);
    this.qdel();
    return r;
  }

  override destroy() {
    this.chain?.end();
    this.chain = null;
    super.destroy();
  }
}

registerType("/obj/item/projectile/energy/tesla", TeslaProjectile);
