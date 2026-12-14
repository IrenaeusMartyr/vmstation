// Exosuit weapons (mecha/equipment/weapons/weapons.dm) and their ammo boxes (mecha_ammo.dm)
import { dirTo, turnDir } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Movable, type ThrownThing } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { globalProc } from "../../engine/datum";
import { log, LogCategory } from "../../log";
import type { Projectile } from "../combat/weapons";
import type { Grenade } from "../combat/weapons";
import { edgeTarget } from "../effects/edge";
import { beam } from "../effects/beam";
import { newtonianMove } from "../mobs/spacemove";
import { Carbon, Human, adjustEarDamageOf } from "../mobs/human";
import { Space } from "../turfs/turfs";
import { messageAdmins, messageAdminsHtml } from "../announce";
import { adminLookupFlw, adminVerboseJmp } from "../admin_links";
import { areaCoord, keyName } from "../investigate";
import { href, sendByjax } from "../browse";
import { prob } from "../util";
import { MechEquipment, MECHA_MELEE, MECHA_RANGED } from "./equipment_base";
import type { Mecha } from "./mecha";

const sleep = (ds: number) => new Promise<void>((r) => globalProc.addTimer(r, ds));

/** /obj/item/mecha_parts/mecha_equipment/weapon */
export class MechWeapon extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon";
  override range = MECHA_RANGED;
  override destroySound = "sound/mecha/weapdestr.ogg";
  projectile: string | null = null;
  fireSound: string | null = null;
  projectilesPerShot = 1;
  variance = 0;
  /** use random spread for machineguns, instead of shotgun scatter */
  randomspread = 0;
  projectileDelay = 0;
  /** the visual effect appearing when the weapon is fired. */
  firingEffectType: string | null = "/obj/effect/temp_visual/dir_setting/firing_effect";
  /** Will using this weapon in no grav push mecha back. */
  kickback = true;

  override canAttach(M: Mecha): boolean {
    if (!super.canAttach(M)) return false;
    if (M.isType("/obj/mecha/combat")) return true;
    if (M.contents.some((c) => c.isType("/obj/item/mecha_parts/concealed_weapon_bay")) && !M.equipment.some((q) => q instanceof MechWeapon)) return true;
    return false;
  }

  /** get_shot_amount() */
  getShotAmount() {
    return this.projectilesPerShot;
  }

  override async action(target: Atom, params?: Record<string, unknown>): Promise<unknown> {
    if (!this.actionChecks(target)) return 0;
    const c = this.chassis!;
    const curloc = c.getTurf();
    const targloc = target.getTurf();
    if (!targloc || !targloc.isTurf() || !curloc) return 0;
    if (targloc === curloc) return 0;

    this.setReadyState(0);
    for (let i = 1; i <= this.getShotAmount(); i++) {
      const A = world.spawn<Projectile>(this.projectile!, curloc);
      A.firer = c.occupant;
      A.original = target;
      if (!A.suppressed && this.firingEffectType) world.spawn(this.firingEffectType, this.getTurf(), { dir: c.dir });

      let spread = 0;
      if (this.variance) {
        if (this.randomspread) spread = Math.round((Math.random() - 0.5) * this.variance);
        else spread = Math.round((i / this.projectilesPerShot - 0.5) * this.variance);
      }
      A.preparePixelProjectile(target, c.occupant!, (params ?? null) as never, spread);

      A.fire();
      c.playSound(this.fireSound ?? "", 50, true);

      await sleep(Math.max(0, this.projectileDelay));
    }

    if (this.kickback) newtonianMove(c, turnDir(c.dir, 180));
    c.logMessage(`Fired from ${this.name}, targeting ${target.name}.`);
    return 1;
  }
}

/** Base energy weapon type */
export class MechEnergyWeapon extends MechWeapon {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon/energy";
  override firingEffectType: string | null = "/obj/effect/temp_visual/dir_setting/firing_effect/energy";

  override getShotAmount() {
    return Math.min(Math.floor(this.chassis!.cell!.charge / this.energyDrain), this.projectilesPerShot);
  }

  override startCooldown() {
    this.setReadyState(0);
    this.chassis!.usePower(this.energyDrain * this.getShotAmount());
    this.addTimer(() => this.setReadyState(1), this.equipCooldown);
  }
}

/** /obj/item/mecha_parts/mecha_equipment/weapon/energy/plasma */
export class MechPlasmaCutter extends MechEnergyWeapon {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon/energy/plasma";

  override canAttach(M: Mecha): boolean {
    // combat mech
    if (super.canAttach(M)) return true;
    else if (M.equipment.length < M.maxEquip && M.isType("/obj/mecha/working")) return true;
    return false;
  }
}

/** /obj/item/mecha_parts/mecha_equipment/weapon/honker */
export class MechHonker extends MechWeapon {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon/honker";
  override range = MECHA_MELEE | MECHA_RANGED;
  override kickback = false;

  override canAttach(M: Mecha): boolean {
    if (super.canAttach(M)) if (M.isType("/obj/mecha/combat/honker")) return true;
    return false;
  }

  override async action(target: Atom): Promise<unknown> {
    if (!this.actionChecks(target)) return undefined;
    const c = this.chassis!;
    c.playSound("sound/items/airhorn.ogg", 100, true);
    c.occupantMessage("<font color='red' size='5'>HONK</font>");
    for (const M of world.mobsInView(c, 6)) {
      if (!(M instanceof Carbon)) continue;
      if (M instanceof Human && M.slots.ears?.isType("/obj/item/clothing/ears/earmuffs")) continue;
      const turfCheck = M.getTurf();
      // in space nobody can hear you honk.
      if (turfCheck instanceof Space && !turfCheck.adjacent(this)) continue;
      M.toChat("<font color='red' size='7'>HONK</font>");
      M.setSleeping(0);
      M.stuttering += 20;
      adjustEarDamageOf(M, 0, 30);
      M.paralyze(60);
      if (prob(30)) {
        M.stun(200);
        M.unconscious(80);
      } else M.jitter(500);
    }

    this.logMessage("Honked from " + this.name + ". HONK!");
    const T = this.getTurf();
    messageAdminsHtml(`${adminLookupFlw(c.occupant!)} used a Mecha Honker in ${adminVerboseJmp(T)}`);
    log(LogCategory.Game, `${keyName(c.occupant)} used a Mecha Honker in ${areaCoord(T)}`);
    return 1;
  }
}

/** Base ballistic weapon type */
export class MechBallistic extends MechWeapon {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic";
  override fireSound: string | null = "sound/weapons/gunshot.ogg";
  projectiles = 0;
  /** ammo to be loaded in, if possible. */
  projectilesCache = 0;
  projectilesCacheMax = 0;
  projectileEnergyCost = 0;
  /** For weapons with no cache (like the rockets) which are reloaded by hand */
  disabledreload = 0;
  ammoType: string | null = null;

  override getShotAmount() {
    return Math.min(this.projectiles, this.projectilesPerShot);
  }

  override actionChecks(target: Atom | null): boolean {
    if (!super.actionChecks(target)) return false;
    if (this.projectiles <= 0) return false;
    return true;
  }

  override getEquipInfo(): string | null {
    const full = initial<number>(this.type, "projectiles") ?? 0;
    return `${super.getEquipInfo()} [${this.projectiles}${this.projectilesCacheMax && !this.projectileEnergyCost ? `/${this.projectilesCache}` : ""}]${!this.disabledreload && this.projectiles < full ? ` - <a ${href(this, { rearm: 1 })}>Rearm</a>` : ""}`;
  }

  override rearm(): unknown {
    const full = initial<number>(this.type, "projectiles") ?? 0;
    if (this.projectiles < full) {
      const c = this.chassis!;
      let projectilesToAdd = full - this.projectiles;

      if (this.projectileEnergyCost) {
        while ((c.getCharge() ?? 0) >= this.projectileEnergyCost && projectilesToAdd) {
          this.projectiles++;
          projectilesToAdd--;
          c.usePower(this.projectileEnergyCost);
        }
      } else {
        if (!this.projectilesCache) return false;
        if (projectilesToAdd <= this.projectilesCache) {
          this.projectiles = this.projectiles + projectilesToAdd;
          this.projectilesCache = this.projectilesCache - projectilesToAdd;
        } else {
          this.projectiles = this.projectiles + this.projectilesCache;
          this.projectilesCache = 0;
        }
      }

      sendByjax(c.occupant, "exosuit.browser", String(this.id), this.getEquipInfo());
      this.logMessage(`Rearmed ${this.name}.`);
      return true;
    }
    return undefined;
  }

  override needsRearm(): unknown {
    return !(this.projectiles > 0);
  }

  override topic(usr: Mob, hrefList: Record<string, string>): void | Promise<void> {
    super.topic(usr, hrefList);
    if (hrefList.rearm) this.rearm();
    return undefined;
  }

  override async action(target: Atom, params?: Record<string, unknown>): Promise<unknown> {
    if (await super.action(target, params)) {
      this.projectiles -= this.getShotAmount();
      sendByjax(this.chassis!.occupant, "exosuit.browser", String(this.id), this.getEquipInfo());
      return 1;
    }
    return undefined;
  }
}

/** /obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher */
export class MechLauncher extends MechBallistic {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher";
  missileSpeed = 2;
  missileRange = 30;
  diagsFirst = false;

  override async action(target: Atom): Promise<unknown> {
    if (!this.actionChecks(target)) return undefined;
    const c = this.chassis!;
    const O = world.spawn<Movable>(this.projectile!, c.loc);
    c.playSound(this.fireSound ?? "", 50, true);
    this.logMessage(`Launched a ${O.name} from ${this.name}, targeting ${target.name}.`);
    this.projectiles--;
    this.projInit(O);
    O.throwAt(target, this.missileRange, this.missileSpeed, c.occupant, false, this.diagsFirst);
    return 1;
  }

  /** proj_init(): used for projectile initilisation (priming flashbang) and additional logging */
  projInit(_O: Movable) {}
}

/** /obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/flashbang */
export class MechFlashbangLauncher extends MechLauncher {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/flashbang";
  detTime = 20;

  override projInit(F: Movable) {
    const c = this.chassis!;
    const T = this.getTurf();
    messageAdminsHtml(`${adminLookupFlw(c.occupant!)} fired a ${e(this.name)} in ${adminVerboseJmp(T)}`);
    log(LogCategory.Game, `${keyName(c.occupant)} fired a ${this.name} in ${areaCoord(T)}`);
    F.addTimer(() => (F as Grenade).prime(), this.detTime);
  }
}

/** The clown launchers only fit the H.O.N.K. */
function honkerOnly(base: boolean, M: Mecha) {
  if (base) if (M.isType("/obj/mecha/combat/honker")) return true;
  return false;
}

/** /obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/banana_mortar */
export class MechBananaMortar extends MechLauncher {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/banana_mortar";

  override canAttach(M: Mecha): boolean {
    return honkerOnly(super.canAttach(M), M);
  }
}

/** /obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/mousetrap_mortar */
export class MechMousetrapMortar extends MechLauncher {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/mousetrap_mortar";

  override canAttach(M: Mecha): boolean {
    return honkerOnly(super.canAttach(M), M);
  }

  override projInit(M: Movable) {
    (M as Movable & { secured: boolean }).secured = true;
  }
}

/** Classic extending punching glove, but weaponised! */
export class MechPunchingGlove extends MechLauncher {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/punching_glove";
  override range = MECHA_MELEE | MECHA_RANGED;

  override canAttach(M: Mecha): boolean {
    return honkerOnly(super.canAttach(M), M);
  }

  override async action(target: Atom): Promise<unknown> {
    const ret = await super.action(target);
    if (ret) this.chassis!.occupantMessage("<font color='red' size='5'>HONK</font>");
    return ret;
  }

  override projInit(PG: Movable) {
    if (!(PG instanceof PunchingGlove)) return;
    // has to be low sleep or it looks weird, the beam doesn't exist for very long so it's a non-issue
    beam(this.chassis!, PG, "chain", undefined, this.missileRange * 20, this.missileRange + 2, undefined, 1);
  }
}

/** /obj/item/punching_glove */
export class PunchingGlove extends Item {
  override type = "/obj/item/punching_glove";

  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    if (!super.throwImpact(hitAtom, TT)) {
      if (hitAtom instanceof Movable) hitAtom.safeThrowAt(edgeTarget(hitAtom, dirTo(this.x, this.y, hitAtom.x, hitAtom.y)), 7, 2);
      this.qdel();
    }
    return false;
  }
}

/** /obj/item/mecha_ammo */
export class MechAmmo extends Item {
  override type = "/obj/item/mecha_ammo";
  rounds = 0;
  roundTerm = "round";
  /** For weapons where we re-load the weapon itself rather than adding to the ammo storage. */
  directLoad = false;
  loadAudio = "sound/weapons/gun_magazine_insert_empty_1.ogg";
  ammoType: string | null = null;

  /** update_name() */
  updateName() {
    if (!this.rounds) {
      this.name = "empty ammo box";
      this.desc = "An exosuit ammuniton box that has since been emptied. Please recycle.";
      this.iconState = "empty";
    }
  }

  override attackSelf(user: Mob) {
    super.attackSelf(user);
    if (this.rounds) {
      user.toChat("<span class='warning'>You cannot flatten the ammo box until it's empty!</span>");
      return;
    }

    user.toChat(`<span class='notice'>You fold ${e(this.name)} flat.</span>`);
    const I = world.spawn<Item>("/obj/item/stack/sheet/metal", user.loc);
    this.qdel();
    user.putInHands(I);
  }

  override examine(user: Mob): string[] {
    const ret = super.examine(user);
    if (this.rounds) ret.push(`There ${this.rounds > 1 ? "are" : "is"} ${this.rounds} ${this.roundTerm}${this.rounds > 1 ? "s" : ""} left.`);
    return ret;
  }
}

registerType("/obj/item/mecha_parts/mecha_equipment/weapon", MechWeapon);
registerType("/obj/item/mecha_parts/mecha_equipment/weapon/energy", MechEnergyWeapon);
registerType("/obj/item/mecha_parts/mecha_equipment/weapon/energy/plasma", MechPlasmaCutter);
registerType("/obj/item/mecha_parts/mecha_equipment/weapon/honker", MechHonker);
registerType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic", MechBallistic);
registerType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher", MechLauncher);
registerType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/flashbang", MechFlashbangLauncher);
registerType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/banana_mortar", MechBananaMortar);
registerType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/mousetrap_mortar", MechMousetrapMortar);
registerType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/punching_glove", MechPunchingGlove);
registerType("/obj/item/punching_glove", PunchingGlove);
registerType("/obj/item/mecha_ammo", MechAmmo);
