// The energy guns with procs of their own (guns/energy/energy_gun.dm, laser.dm, pulse.dm, special.dm, mounted.dm
// and the casings of ammunition/energy/portal.dm and gravity.dm): the mini's built-in light, the nuclear gun's
// reactor, guns that shrug off EMPs, the prize pulse rifle, the decloner's spin, the plasma cutter that welds, the
// wormhole projector's portals and the borg printer
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { LaserBeam } from "./projectile_types";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { EnergyCasing, EnergyGun, Projectile } from "./weapons";
import { Living } from "../mobs/living";
import { SSobj } from "../../controllers/subsystems";
import { prob } from "../util";
import { Portal } from "../effects/portals";
import type { Turf } from "../../engine/turf";
import { messageAdmins } from "../announce";
import { areaCoord } from "../investigate";
import { log, LogCategory } from "../../log";
import { notifyGhosts } from "../mobs/observer";
import type { Stack } from "../items/items";
import type { Flashlight } from "../items/items";

const e = escapeHtml;
/** EMP_PROTECT_SELF */
const EMP_PROTECT_SELF = 1 << 0;

/** /obj/item/gun/energy/e_gun/mini: a seclite built in before the gun is made */
export class MiniEnergyGun extends EnergyGun {
  override type = "/obj/item/gun/energy/e_gun/mini";
  override initialize() {
    this.gunLight = world.spawn<Flashlight>("/obj/item/flashlight/seclite", this);
    super.initialize();
  }
  override buildOverlays(): Overlay[] {
    const out = super.buildOverlays();
    if (this.gunLight && this.gunLight.on) out.push({ icon: this.icon, state: "mini-light", layer: 0.6 });
    return out;
  }
}

/** /obj/item/gun/energy/e_gun/nuclear: a reactor that charges the cell and, now and then, the holder with rads */
export class NuclearEnergyGun extends EnergyGun {
  override type = "/obj/item/gun/energy/e_gun/nuclear";
  reactorOverloaded = false;
  failTick = 0;
  failChance = 0;
  override process() {
    if (this.failTick > 0) this.failTick--;
    super.process();
  }
  override shootLiveShot(user: Mob, pointblank = false, pbtarget: Atom | null = null, message = true) {
    this.failcheck();
    this.updateIcon();
    super.shootLiveShot(user, pointblank, pbtarget, message);
  }
  /** failcheck() */
  failcheck() {
    if (prob(this.failChance) && this.loc instanceof Living) {
      const M = this.loc;
      if (this.failTick <= 200) {
        this.failTick += 2 * this.failChance;
        M.radAct(40);
        M.toChat(`<span class='userdanger'>Your ${e(this.name)} feels warmer.</span>`);
      } else {
        SSobj.processing.delete(this);
        M.radAct(80);
        this.reactorOverloaded = true;
        M.toChat(`<span class='userdanger'>Your ${e(this.name)}'s reactor overloads!</span>`);
      }
    }
  }
  override empAct(severity: number): void {
    const protection = (super.empAct(severity) as unknown as number) || 0;
    if (protection & EMP_PROTECT_SELF) return protection as unknown as void;
    this.failChance = Math.min(this.failChance + Math.round(15 / severity), 100);
    return protection as unknown as void;
  }
  override buildOverlays(): Overlay[] {
    const out = super.buildOverlays();
    let state: string;
    if (this.reactorOverloaded) state = `${this.iconState}_fail_3`;
    else if (this.failTick === 0) state = `${this.iconState}_fail_0`;
    else if (this.failTick <= 150) state = `${this.iconState}_fail_1`;
    else state = `${this.iconState}_fail_2`;
    out.push({ icon: this.icon, state, layer: 0.6 });
    return out;
  }
}

/** Energy guns an EMP doesn't touch: the cyborg laser, the pulse rifles, the ion rifles, the borg printer and the
 *  instakill rifles */
export class EmpProofEnergyGun extends EnergyGun {
  override empAct(): void {}
}

/** /obj/item/gun/energy/pulse/prize: a prize the ghosts are told about */
export class PrizePulseRifle extends EmpProofEnergyGun {
  override type = "/obj/item/gun/energy/pulse/prize";
  override initialize() {
    super.initialize();
    const T = this.getTurf();
    messageAdmins(`A pulse rifle prize has been created at ${areaCoord(T)}`);
    log(LogCategory.Game, `A pulse rifle prize has been created at ${areaCoord(T)}`);
    notifyGhosts("Someone won a pulse rifle as a prize!", { source: this, action: "orbit" });
  }
}

/** /obj/item/gun/energy/pulse/destroyer */
export class PulseDestroyer extends EmpProofEnergyGun {
  override type = "/obj/item/gun/energy/pulse/destroyer";
  override attackSelf(user: Mob) {
    user.toChat(`<span class='danger'>${e(this.name)} has three settings, and they are all DESTROY.</span>`);
  }
}

/** /obj/item/gun/energy/decloner: spins while it can fire */
export class Decloner extends EnergyGun {
  override type = "/obj/item/gun/energy/decloner";
  override buildOverlays(): Overlay[] {
    const out = super.buildOverlays();
    const shot = this.ammoType[this.select - 1] as EnergyCasing;
    if (this.cell && !this.cell.destroyed && this.cell.charge > shot.eCost) out.push({ icon: this.icon, state: "decloner_spin", layer: 0.6 });
    return out;
  }
}

/** /obj/item/gun/energy/plasmacutter: a mining tool that's also a welder, recharged with plasma */
export class PlasmaCutter extends EnergyGun {
  override type = "/obj/item/gun/energy/plasmacutter";
  /** copypasta is best pasta */
  progressFlashDivisor = 10;
  lightIntensity = 1;
  /** amount of charge used up to start action (multiplied by amount) and per progress_flash_divisor ticks of welding */
  chargeWeld = 25;
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.cell) out.push(`<span class='notice'>${e(this.name)} is ${Math.round(this.cell.percent())}% charged.</span>`);
    return out;
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    // 2 = Refined stack, 1 = Ore
    let chargeMultiplier = 0;
    if (I.isType("/obj/item/stack/sheet/mineral/plasma")) chargeMultiplier = 2;
    if (I.isType("/obj/item/stack/ore/plasma")) chargeMultiplier = 1;
    if (chargeMultiplier) {
      if (this.cell!.charge === this.cell!.maxcharge) {
        // my cell is round and full
        user.toChat(`<span class='notice'>You try to insert ${e(I.name)} into ${e(this.name)}, but it's fully charged.</span>`);
        return false;
      }
      (I as Stack).use(1);
      this.cell!.give(500 * chargeMultiplier);
      user.toChat(`<span class='notice'>You insert ${e(I.name)} in ${e(this.name)}, recharging it.</span>`);
      return false;
    }
    return super.attackBy(I, user, params);
  }
  /** tool_start_check(): can we start welding? */
  override toolStartCheck(user: Mob, amount = 0) {
    const ok = this.toolUseCheck(user, amount);
    if (ok && user instanceof Living) user.flashAct(this.lightIntensity);
    return ok;
  }
  /** tool_use_check(): can we weld? Plasma cutter does not use charge continuously */
  override toolUseCheck(user: Mob, amount = 0) {
    if (!this.cell || this.cell.destroyed) {
      user.toChat(`<span class='warning'>${e(this.name)} does not have a cell, and cannot be used!</span>`);
      return false;
    }
    // Amount cannot be used if drain is made continuous, e.g. amount = 5, charge_weld = 25
    if (amount ? this.cell.charge < this.chargeWeld * amount : this.cell.charge < this.chargeWeld) {
      user.toChat("<span class='warning'>You need more charge to complete this task!</span>");
      return false;
    }
    return true;
  }
  override use(amount = 0) {
    return !!this.cell && !this.cell.destroyed && this.cell.use(amount ? amount * this.chargeWeld : this.chargeWeld);
  }
  /** tool_check_callback(): only called by use_tool() with a delay */
  override toolCheckCallback(user: Mob, amount: number, extraChecks?: () => boolean) {
    const ok = super.toolCheckCallback(user, amount, extraChecks);
    if (ok && user instanceof Living) {
      if (this.progressFlashDivisor === 0) {
        user.flashAct(Math.min(this.lightIntensity, 1));
        this.progressFlashDivisor = Number(initial(this.type, "progressFlashDivisor"));
      } else this.progressFlashDivisor--;
    }
    return ok;
  }
  override useTool(target: Atom, user: Mob, delayDs: number, volume = 50, amount = 1, extraChecks?: () => boolean) {
    return super.useTool(target, user, delayDs, volume, amount || 1, extraChecks);
  }
  override updateIcon() {}
}

/** /obj/item/gun/energy/wormhole_projector: blue and orange portals, linked to each other */
export class WormholeProjector extends EnergyGun {
  override type = "/obj/item/gun/energy/wormhole_projector";
  pBlue: Portal | null = null;
  pOrange: Portal | null = null;
  atmosLink = false;
  override updateIcon() {
    this.iconState = `${initial(this.type, "iconState")}${this.select}`;
    this.itemState = this.iconState;
    this.changed();
  }
  override updateAmmoTypes() {
    super.updateAmmoTypes();
    for (const W of this.ammoType) {
      if (W instanceof WormholeCasing) {
        W.gun = this;
        if (W.BB instanceof Projectile) (W.BB as Projectile & { gun?: WormholeProjector }).gun = this;
      }
    }
  }
  override processChamber() {
    super.processChamber();
    this.selectFire(this.loc as Mob);
  }
  /** on_portal_destroy() */
  onPortalDestroy(P: Portal) {
    if (P === this.pBlue) this.pBlue = null;
    else if (P === this.pOrange) this.pOrange = null;
  }
  hasBluePortal() {
    return !!this.pBlue && !this.pBlue.destroyed;
  }
  hasOrangePortal() {
    return !!this.pOrange && !this.pOrange.destroyed;
  }
  crosslink() {
    if (!this.hasBluePortal() && !this.hasOrangePortal()) return;
    if (!this.hasBluePortal() && this.hasOrangePortal()) {
      this.pOrange!.linkPortal(null);
      return;
    }
    if (!this.hasOrangePortal() && this.hasBluePortal()) {
      this.pBlue!.linkPortal(null);
      return;
    }
    this.pOrange!.linkPortal(this.pBlue);
    this.pBlue!.linkPortal(this.pOrange);
  }
  /** create_portal() */
  createPortal(W: Projectile, target: Turf) {
    const P = world.spawn<Portal>("/obj/effect/portal", target);
    P.setUp(this, 300, null, false, null, this.atmosLink);
    if (W.isType("/obj/item/projectile/beam/wormhole/orange")) {
      this.pOrange?.qdel();
      this.pOrange = P;
      P.iconState = "portal1";
    } else {
      this.pBlue?.qdel();
      this.pBlue = P;
    }
    this.crosslink();
  }
}

/** /obj/item/ammo_casing/energy/wormhole */
export class WormholeCasing extends EnergyCasing {
  override type = "/obj/item/ammo_casing/energy/wormhole";
  gun: WormholeProjector | null = null;
  override throwProj(target: Atom, targloc: Turf | null, user: Mob, params: Record<string, unknown> | null, spread: number) {
    const r = super.throwProj(target, targloc, user, params, spread);
    if (this.BB && this.BB.isType("/obj/item/projectile/beam/wormhole")) (this.BB as Projectile & { gun?: WormholeProjector | null }).gun = this.gun;
    return r;
  }
}

/** /obj/item/gun/energy/printer: the borg's flechette LMG */
export class CyborgPrinter extends EmpProofEnergyGun {
  override type = "/obj/item/gun/energy/printer";
  override updateIcon() {}
}

/** /obj/item/ammo_casing/energy/gravity: knows the gravity gun it's in */
export class GravityCasing extends EnergyCasing {
  override type = "/obj/item/ammo_casing/energy/gravity";
  gun: EnergyGun | null = null;
  override initialize() {
    if (this.loc?.isType("/obj/item/gun/energy/gravity_gun")) this.gun = this.loc as EnergyGun;
    super.initialize();
  }
  override destroy() {
    this.gun = null;
    super.destroy();
  }
}

/** /obj/item/gun/energy/gravity_gun */
export class GravityGun extends EnergyGun {
  override type = "/obj/item/gun/energy/gravity_gun";
  power = 4;
}

registerType("/obj/item/gun/energy/e_gun/mini", MiniEnergyGun);
registerType("/obj/item/gun/energy/e_gun/nuclear", NuclearEnergyGun);
for (const p of ["/obj/item/gun/energy/laser/cyborg", "/obj/item/gun/energy/pulse", "/obj/item/gun/energy/ionrifle", "/obj/item/gun/energy/laser/instakill"]) registerType(p, EmpProofEnergyGun);
registerType("/obj/item/gun/energy/pulse/prize", PrizePulseRifle);
registerType("/obj/item/gun/energy/pulse/destroyer", PulseDestroyer);
registerType("/obj/item/gun/energy/decloner", Decloner);
registerType("/obj/item/gun/energy/plasmacutter", PlasmaCutter);
registerType("/obj/item/gun/energy/wormhole_projector", WormholeProjector);
registerType("/obj/item/ammo_casing/energy/wormhole", WormholeCasing);
registerType("/obj/item/gun/energy/printer", CyborgPrinter);
registerType("/obj/item/ammo_casing/energy/gravity", GravityCasing);
registerType("/obj/item/gun/energy/gravity_gun", GravityGun);

/** /obj/item/projectile/beam/laser/accelerator: the laser cannon's bolt, stronger and bigger every tile it flies */
export class AcceleratorLaser extends LaserBeam {
  override type = "/obj/item/projectile/beam/laser/accelerator";
  override rangeStep() {
    const r = super.rangeStep();
    this.damage += 7;
    // 20% larger per tile
    this.resize *= 1 + (this.damage / 7) * 0.2;
    this.changed();
    return r;
  }
}
registerType("/obj/item/projectile/beam/laser/accelerator", AcceleratorLaser);
