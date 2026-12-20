// The DRAGnet's shots (modules/projectiles/projectile/energy/net_snare.dm). Netting leaves a teleportation field under
// whoever it hits, which three seconds later sends them to the target of an engaged teleporter, or anywhere within
// fifteen tiles without one. Snares leave a hard-light beartrap.
import { BulletAct } from "../../engine/atom";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Projectile } from "./weapons";
import { Effect, doSparks } from "../effects/effects";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { TeleporterConsole } from "../machinery/teleporter";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";

/** /obj/item/projectile/energy/net */
export class NetProjectile extends Projectile {
  override type = "/obj/item/projectile/energy/net";

  override onHit(target: Atom, blocked = 0): BulletAct | false {
    if (target instanceof Living) {
      const Tloc = target.getTurf();
      if (Tloc && !Tloc.contents.some((c) => c instanceof NettingPortal)) {
        world.spawn("/obj/effect/nettingportal", Tloc);
      }
    }
    super.onHit(target, blocked);
    return false;
  }

  override onRange() {
    doSparks(1, true, this);
    super.onRange();
  }
}

/** /obj/effect/nettingportal: the DRAGnet teleportation field */
export class NettingPortal extends Effect {
  override type = "/obj/effect/nettingportal";

  override initialize() {
    super.initialize();
    let teletarget: Atom | null = null;
    for (const com of world.instancesOf(TeleporterConsole)) {
      const station = com.target ? com.powerStation : null;
      if (station?.teleporterHub && station.engaged) {
        teletarget = com.target;
      }
    }
    this.addTimer(() => this.pop(teletarget), 3000);
  }

  private pop(teletarget: Atom | null): void {
    const T = this.getTurf();
    for (const L of T ? T.contents.filter((c): c is Living => c instanceof Living) : []) {
      if (teletarget && !teletarget.destroyed) {
        doTeleport(L, teletarget, { precision: 2, channel: TELEPORT_CHANNEL_BLUESPACE }); // teleport what's in the tile to the beacon
      } else {
        doTeleport(L, L, { precision: 15, channel: TELEPORT_CHANNEL_BLUESPACE }); // Otherwise it just warps you off somewhere.
      }
    }
    this.qdel();
  }
}

/** /obj/item/projectile/energy/trap: an energy snare */
export class TrapProjectile extends Projectile {
  override type = "/obj/item/projectile/energy/trap";

  override onHit(target: Atom, blocked = 0): BulletAct | false {
    // Fully blocked by mob or collided with dense object - drop a trap
    if (!(target instanceof Mob) || blocked >= 100) {
      const T = this.getTurf();
      if (T) {
        world.spawn("/obj/item/restraints/legcuffs/beartrap/energy", T);
      }
    } else if (target instanceof Carbon) {
      const T = target.getTurf();
      if (T) {
        const B = world.spawn<Item>("/obj/item/restraints/legcuffs/beartrap/energy", T);
        B.crossed(target, T);
      }
    }
    super.onHit(target, blocked);
    return false;
  }

  override onRange() {
    const T = this.getTurf();
    if (T) {
      world.spawn("/obj/item/restraints/legcuffs/beartrap/energy", T);
    }
    super.onRange();
  }
}

/** /obj/item/projectile/energy/trap/cyborg: the energy bola shot */
export class CyborgTrapProjectile extends TrapProjectile {
  override type = "/obj/item/projectile/energy/trap/cyborg";

  override onHit(target: Atom, blocked = 0): BulletAct | false {
    if (!(target instanceof Mob) || blocked >= 100) {
      doSparks(1, true, this);
      this.qdel();
    }
    if (target instanceof Carbon) {
      const T = target.getTurf();
      if (T) {
        const B = world.spawn<Item>("/obj/item/restraints/legcuffs/beartrap/energy/cyborg", T);
        B.crossed(target, T);
      }
    }
    // QDEL_IN(src, 10)
    this.addTimer(() => this.destroyed || this.qdel(), 1000);
    // the energy trap's own on_hit, which (unless this is already gone) leaves a second trap on a carbon
    return super.onHit(target, blocked);
  }

  override onRange() {
    doSparks(1, true, this);
    this.qdel();
  }
}

registerType("/obj/item/projectile/energy/net", NetProjectile);
registerType("/obj/effect/nettingportal", NettingPortal);
registerType("/obj/item/projectile/energy/trap", TrapProjectile);
registerType("/obj/item/projectile/energy/trap/cyborg", CyborgTrapProjectile);
