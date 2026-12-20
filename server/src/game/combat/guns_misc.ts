// The guns that don't hold cartridges (guns/misc/syringe_gun.dm, chem_gun.dm, grenade_launcher.dm, blastcannon.dm),
// their springs and synthesisers (ammunition/special/syringe.dm), the shotgun darts and foam darts with procs of
// their own, and the magazines that draw how full they are
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { MovementType } from "../../engine/movable";
import { AmmoBox, AmmoCasing, CaselessCasing, Gun, Projectile } from "./weapons";
import { Living } from "../mobs/living";
import { SSobj } from "../../controllers/subsystems";
import { Reagents } from "../reagents/holder";
import { ReagentFlag } from "../reagents/reagent_flags";
import type { Syringe } from "../reagents/reagent_containers/syringes";
import type { DnaInjector } from "../genetics/console";
import type { Grenade } from "./weapons";
import type { TransferValve } from "../atmos/bombs";
import { GasMixture } from "../atmos/gas";
import { TANK_FRAGMENT_PRESSURE, TANK_FRAGMENT_SCALE } from "../items/tanks";
import { messageAdminsHtml } from "../announce";
import { adminLookupFlw } from "../admin_links";
import { areaCoord, keyName } from "../investigate";
import { log, LogCategory } from "../../log";
import { prob, pTheir, theName } from "../util";
import { Wall } from "../turfs/turfs";

const e = escapeHtml;
/** EXPLODE_*: ex_act() severities */
const enum ExplodeSeverity {
  None = 0,
  Devastate = 1,
  Heavy = 2,
  Light = 3,
}
/** DM's round(x, y): to the nearest multiple of y */
const roundTo = (x: number, y: number) => Math.floor(x / y + 0.5) * y;
/** get_dist() */
const distBetween = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
/** A projectile that carries reagents (the darts) */
type DartView = Projectile & { reagents?: Reagents | null; piercing?: number; injector?: Item | null };

// ---- the syringe guns ----
/** /obj/item/gun/syringe */
export class SyringeGun extends Gun {
  override type = "/obj/item/gun/syringe";
  syringes: Item[] = [];
  maxSyringes = 1;
  override initialize() {
    super.initialize();
    this.chambered = world.spawn<AmmoCasing>("/obj/item/ammo_casing/syringegun", this);
  }
  override handleAtomDel(A: Atom) {
    super.handleAtomDel(A);
    const i = this.syringes.indexOf(A as Item);
    if (i >= 0) this.syringes.splice(i, 1);
  }
  override rechargeNewshot() {
    if (!this.syringes.length) return;
    this.chambered!.newshot();
  }
  override canShoot() {
    return !!this.syringes.length;
  }
  override processChamber() {
    // we just fired
    if (this.chambered && !this.chambered.BB) this.rechargeNewshot();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`Can hold ${this.maxSyringes} syringe${this.maxSyringes === 1 ? "" : "s"}. Has ${this.syringes.length} syringe${this.syringes.length === 1 ? "" : "s"} remaining.`);
    return out;
  }
  override attackSelf(user: Mob) {
    if (!this.syringes.length) {
      user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
      return;
    }
    const S = this.syringes[this.syringes.length - 1];
    if (!S) return;
    user.putInHands(S);
    this.syringes.splice(this.syringes.indexOf(S), 1);
    user.toChat(`<span class='notice'>You unload ${e(S.name)} from ${e(theName(this.name))}.</span>`);
  }
  override attackBy(A: Item, user: Mob, _params?: Record<string, unknown>) {
    if (A.isType("/obj/item/reagent_containers/syringe")) {
      if (this.syringes.length < this.maxSyringes) {
        if (!user.transferItemTo(A, this)) return false;
        user.toChat(`<span class='notice'>You load ${e(A.name)} into ${e(theName(this.name))}.</span>`);
        this.syringes.push(A);
        this.rechargeNewshot();
        return true;
      }
      user.toChat(`<span class='warning'>${e(this.name)} cannot hold more syringes!</span>`);
    }
    return false;
  }
}

/** /obj/item/gun/syringe/dna: fires DNA injectors */
export class DnaSyringeGun extends SyringeGun {
  override type = "/obj/item/gun/syringe/dna";
  override initialize() {
    super.initialize();
    this.chambered = world.spawn<AmmoCasing>("/obj/item/ammo_casing/dnainjector", this);
  }
  override attackBy(A: Item, user: Mob) {
    if (A.isType("/obj/item/dnainjector")) {
      const D = A as DnaInjector;
      if (D.used) {
        user.toChat("<span class='warning'>This injector is used up!</span>");
        return false;
      }
      if (this.syringes.length < this.maxSyringes) {
        if (!user.transferItemTo(D, this)) return false;
        user.toChat(`<span class='notice'>You load ${e(theName(D.name))} into ${e(theName(this.name))}.</span>`);
        this.syringes.push(D);
        this.rechargeNewshot();
        return true;
      }
      user.toChat(`<span class='warning'>${e(this.name)} cannot hold more syringes!</span>`);
    }
    return false;
  }
}

/** /obj/item/gun/syringe/blowgun: aim, then blow */
export class Blowgun extends SyringeGun {
  override type = "/obj/item/gun/syringe/blowgun";
  override processFire(target: Atom, user: Mob, message = true, params: Record<string, unknown> | null = null, zoneOverride: string | null = "", bonusSpread = 0) {
    this.visibleMessage(`<span class='danger'>${e(user.name)} starts aiming with a blowgun!</span>`);
    void user.doAfter(2500, this).then((ok) => {
      if (!ok) return;
      if (user instanceof Living) {
        user.adjustStaminaLoss(20);
        user.adjustOxyLoss(20);
      }
      super.processFire(target, user, message, params, zoneOverride, bonusSpread);
    });
  }
}

/** /obj/item/ammo_casing/syringegun: throws the first syringe loaded, its reagents in the dart */
export class SyringegunSpring extends AmmoCasing {
  override type = "/obj/item/ammo_casing/syringegun";
  override readyProj(target: Atom, user: Mob, quiet: boolean, zoneOverride = "", firedFrom: Atom | null = null) {
    if (!this.BB) return;
    if (this.loc instanceof SyringeGun) {
      const SG = this.loc;
      if (!SG.syringes.length) return;
      const S = SG.syringes[0] as Syringe;
      const D = this.BB as DartView;
      if (D.reagents) S.reagents!.transferTo(D.reagents, S.reagents!.total, 1, true, false, null, true, false, user);
      D.name = S.name;
      D.piercing = S.projPiercing;
      SG.syringes.splice(0, 1);
      S.qdel();
    }
    super.readyProj(target, user, quiet, zoneOverride, firedFrom);
  }
}

/** /obj/item/ammo_casing/dnainjector: the first injector loaded rides the dart */
export class DnaInjectorSpring extends AmmoCasing {
  override type = "/obj/item/ammo_casing/dnainjector";
  override readyProj(target: Atom, user: Mob, quiet: boolean, zoneOverride = "", firedFrom: Atom | null = null) {
    if (!this.BB) return;
    if (this.loc instanceof DnaSyringeGun) {
      const SG = this.loc;
      if (!SG.syringes.length) return;
      // popleft()
      const S = SG.syringes.shift()!;
      const D = this.BB as DartView;
      S.forceMove(D);
      D.injector = S;
    }
    super.readyProj(target, user, quiet, zoneOverride, firedFrom);
  }
}

// ---- the chem gun ----
/** /obj/item/gun/chem: synthesises its own darts and fills them from its tank */
export class ChemGun extends Gun {
  override type = "/obj/item/gun/chem";
  timePerSyringe = 25000;
  syringesLeft = 4;
  maxSyringes = 4;
  lastSynth = 0;
  reagents: Reagents | null = null;
  override initialize() {
    super.initialize();
    this.chambered = world.spawn<AmmoCasing>("/obj/item/ammo_casing/chemgun", this);
    SSobj.processing.add(this);
    this.reagents = new Reagents(100, this, ReagentFlag.OpenContainer);
  }
  override destroy() {
    super.destroy();
    SSobj.processing.delete(this);
  }
  override canShoot() {
    return !!this.syringesLeft;
  }
  override processChamber() {
    if (this.chambered && !this.chambered.BB && this.syringesLeft) this.chambered.newshot();
  }
  process() {
    if (this.syringesLeft >= this.maxSyringes) return;
    if (world.time < this.lastSynth + this.timePerSyringe) return;
    if (this.loc instanceof Living) this.loc.toChat(`<span class='warning'>You hear a click as ${e(this.name)} synthesizes a new dart.</span>`);
    this.syringesLeft++;
    if (this.chambered && !this.chambered.BB) this.chambered.newshot();
    this.lastSynth = world.time;
  }
}

/** /obj/item/ammo_casing/chemgun: fifteen units from the gun's tank to each dart */
export class DartSynthesiser extends AmmoCasing {
  override type = "/obj/item/ammo_casing/chemgun";
  override readyProj(target: Atom, user: Mob, quiet: boolean, zoneOverride = "", firedFrom: Atom | null = null) {
    if (!this.BB) return;
    if (this.loc instanceof ChemGun) {
      const CG = this.loc;
      if (CG.syringesLeft <= 0) return;
      const D = this.BB as DartView;
      if (D.reagents) CG.reagents!.transferTo(D.reagents, 15, 1, true, false, null, true, false, user);
      D.name = "chemical dart";
      CG.syringesLeft--;
    }
    super.readyProj(target, user, quiet, zoneOverride, firedFrom);
  }
}

// ---- the grenade launcher ----
/** /obj/item/gun/grenadelauncher: lobs real grenades, primed */
export class GrenadeLauncherGun extends Gun {
  override type = "/obj/item/gun/grenadelauncher";
  grenades: Grenade[] = [];
  maxGrenades = 3;
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`${this.grenades.length} / ${this.maxGrenades} grenades loaded.`);
    return out;
  }
  override attackBy(I: Item, user: Mob, _params?: Record<string, unknown>) {
    if (I.isType("/obj/item/grenade")) {
      if (this.grenades.length < this.maxGrenades) {
        if (!user.transferItemTo(I, this)) return false;
        this.grenades.push(I as Grenade);
        user.toChat("<span class='notice'>You put the grenade in the grenade launcher.</span>");
        user.toChat(`<span class='notice'>${this.grenades.length} / ${this.maxGrenades} Grenades.</span>`);
      } else user.toChat("<span class='warning'>The grenade launcher cannot hold more grenades!</span>");
    }
    return false;
  }
  override canShoot() {
    return !!this.grenades.length;
  }
  override processFire(target: Atom, user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(user.name)} fired a grenade!</span>`, "<span class='danger'>You fire the grenade launcher!</span>");
    // Now with less copypasta!
    const F = this.grenades.shift()!;
    F.forceMove(user.loc);
    F.throwAt(target, 30, 2, user);
    messageAdminsHtml(`${adminLookupFlw(user)} fired a grenade (${e(F.name)}) from a grenade launcher (${e(this.name)}) from ${escapeHtml(areaCoord(user))} at ${e(target.name)} ${escapeHtml(areaCoord(target))}.`);
    log(LogCategory.Game, `${keyName(user)} fired a grenade (${F.name}) with a grenade launcher (${this.name}) from ${areaCoord(user)} at ${target.name} ${areaCoord(target)}.`);
    F.active = true;
    F.iconState = `${initial(F.type, "iconState")}_active`;
    user.loc?.playSound("sound/weapons/armbomb.ogg", 75, true, -3);
    F.addTimer(() => F.prime(), 1500);
  }
}

// ---- the blast cannon ----
/** /obj/item/gun/blastcannon: a transfer valve bomb, opened into a blast wave instead of a blast */
export class BlastCannon extends Gun {
  override type = "/obj/item/gun/blastcannon";
  iconStateLoaded = "loaded_blastcannon";
  hugbox = true;
  maxPower = Infinity;
  reactionVolumeMod = 0;
  /** How many times gases react() before calculation. Very finnicky value, do not mess with without good reason */
  reactionCycles = 3;
  prereaction = true;
  bombcheck = true;
  debugPower = 0;
  bomb: TransferValve | null = null;
  override initialize() {
    super.initialize();
    if (!this.pin) this.pin = world.spawn("/obj/item/firing_pin", this);
  }
  override destroy() {
    this.bomb?.qdel();
    this.bomb = null;
    super.destroy();
  }
  override attackSelf(user: Mob) {
    if (this.bomb) {
      this.bomb.forceMove(user.loc);
      user.putInHands(this.bomb);
      user.visibleMessage(`<span class='warning'>${e(user.name)} detaches ${e(this.bomb.name)} from ${e(this.name)}.</span>`);
      this.bomb = null;
    }
    this.updateIcon();
    return super.attackSelf(user);
  }
  override updateIconState() {
    this.iconState = this.bomb ? this.iconStateLoaded : String(initial(this.type, "iconState"));
    this.name = this.bomb ? "blast cannon" : String(initial(this.type, "name"));
    this.desc = this.bomb ? "A makeshift device used to concentrate a bomb's blast energy to a narrow wave." : String(initial(this.type, "desc"));
  }
  override attackBy(O: Item, user: Mob, params?: Record<string, unknown>) {
    if (O.isType("/obj/item/transfer_valve")) {
      const T = O as TransferValve;
      if (!T.tankOne || !T.tankTwo) {
        user.toChat("<span class='warning'>What good would an incomplete bomb do?</span>");
        return false;
      }
      if (!user.transferItemTo(T, this)) {
        user.toChat(`<span class='warning'>${e(T.name)} seems to be stuck to your hand!</span>`);
        return false;
      }
      user.visibleMessage(`<span class='warning'>${e(user.name)} attaches ${e(T.name)} to ${e(this.name)}!</span>`);
      this.bomb = T;
      this.updateIcon();
      return true;
    }
    return super.attackBy(O, user, params);
  }
  /** calculate_bomb(): the third value of a bomb blast */
  calculateBomb() {
    const bomb = this.bomb;
    if (!bomb || !bomb.tankOne || !bomb.tankTwo) return 0;
    const temp = new GasMixture(Math.max(this.reactionVolumeMod, 0));
    bomb.mergeGases(temp);
    if (this.prereaction) {
      temp.react(this);
      if (temp.pressure() < TANK_FRAGMENT_PRESSURE) return 0;
    }
    for (let i = 1; i <= this.reactionCycles; i++) temp.react(this);
    const pressure = temp.pressure();
    if (pressure < TANK_FRAGMENT_PRESSURE) return 0;
    return (pressure - TANK_FRAGMENT_PRESSURE) / TANK_FRAGMENT_SCALE;
  }
  override afterAttack(target: Atom, user: Mob, flag: boolean, params?: Record<string, unknown>) {
    const T = target?.getTurf();
    const U = user.getTurf();
    if ((!this.bomb && this.bombcheck) || !target || (T && U && distBetween(T, U) <= 2)) return super.afterAttack(target, user, flag, params);
    let power = this.bomb ? this.calculateBomb() : this.debugPower;
    power = Math.min(power, this.maxPower);
    this.bomb?.qdel();
    this.bomb = null;
    this.updateIcon();
    const heavy = power * 0.25;
    const medium = power * 0.5;
    const light = power;
    // the bomb's already gone, so it opens nothing
    user.visibleMessage(`<span class='danger'>${e(user.name)} opens  on ${pTheir(user)} ${e(this.name)} and fires a blast wave at ${e(target.name)}!</span>`, `<span class='danger'>You open  on your ${e(this.name)} and fire a blast wave at ${e(target.name)}!</span>`);
    user.playSound("explosion", 100, true);
    const starting = user.getTurf();
    const targturf = target.getTurf();
    messageAdminsHtml(`Blast wave fired from ${escapeHtml(areaCoord(starting))} at ${escapeHtml(areaCoord(targturf))} (${e(target.name)}) by ${adminLookupFlw(user)} with power ${heavy}/${medium}/${light}.`);
    log(LogCategory.Game, `Blast wave fired from ${areaCoord(starting)} at ${areaCoord(targturf)} (${target.name}) by ${keyName(user)} with power ${heavy}/${medium}/${light}.`);
    const BW = world.spawn<Blastwave>("/obj/item/projectile/blastwave", this.loc);
    BW.heavyr = heavy;
    BW.mediumr = medium;
    BW.lightr = light;
    BW.hugbox = this.hugbox;
    const from = this.getTurf();
    if (from) {
      BW.preparePixelProjectile(target, from);
      BW.firer = user;
      BW.fire();
    }
  }
}

/** /obj/item/projectile/blastwave: wrecks what it passes through, weaker each tile */
export class Blastwave extends Projectile {
  override type = "/obj/item/projectile/blastwave";
  heavyr = 0;
  mediumr = 0;
  lightr = 0;
  hugbox = true;
  override initialize() {
    super.initialize();
    this.movementType |= MovementType.Flying | MovementType.Unstoppable;
  }
  override rangeStep() {
    const r = super.rangeStep();
    let amountDestruction = ExplodeSeverity.None;
    let wallbreakChance = 0;
    if (this.heavyr) {
      amountDestruction = ExplodeSeverity.Devastate;
      wallbreakChance = 99;
    } else if (this.mediumr) {
      amountDestruction = ExplodeSeverity.Heavy;
      wallbreakChance = 66;
    } else if (this.lightr) {
      amountDestruction = ExplodeSeverity.Light;
      wallbreakChance = 33;
    }
    const here = this.loc;
    if (amountDestruction) {
      if (this.hugbox) {
        here?.contentsExplosion(ExplodeSeverity.Heavy, here);
        if (here instanceof Wall && prob(wallbreakChance)) here.dismantleWall(true, true);
      } else here?.exAct(amountDestruction);
    } else this.qdel();
    this.heavyr = Math.max(this.heavyr - 1, 0);
    this.mediumr = Math.max(this.mediumr - 1, 0);
    this.lightr = Math.max(this.lightr - 1, 0);
    return r && !this.destroyed;
  }
  override exAct() {}
}

// ---- shotgun and foam darts ----
/** /obj/item/ammo_casing/shotgun/dart: an open container for its shot */
export class ShotgunDart extends AmmoCasing {
  override type = "/obj/item/ammo_casing/shotgun/dart";
  reagentAmount = 30;
  reagents: Reagents | null = null;
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.reagentAmount, this, ReagentFlag.OpenContainer);
  }
  override attackBy() {
    return false;
  }
}
/** /obj/item/ammo_casing/shotgun/dart/noreact: a cryostasis dart */
export class CryostasisShotgunDart extends ShotgunDart {
  override type = "/obj/item/ammo_casing/shotgun/dart/noreact";
  override initialize() {
    super.initialize();
    this.reagents!.flags |= ReagentFlag.NoReact;
  }
}
/** /obj/item/ammo_casing/shotgun/dart/bioterror */
export class BioterrorShotgunDart extends ShotgunDart {
  override type = "/obj/item/ammo_casing/shotgun/dart/bioterror";
  override initialize() {
    super.initialize();
    const R = this.reagents!;
    R.add("/datum/reagent/consumable/ethanol/neurotoxin", 6);
    R.add("/datum/reagent/toxin/spore", 6);
    // ;HELP OPS IN MAINT
    R.add("/datum/reagent/toxin/mutetoxin", 6);
    R.add("/datum/reagent/toxin/coniine", 6);
    R.add("/datum/reagent/toxin/sodium_thiopental", 6);
  }
}

/** The foam dart's projectile as its casing sees it */
type FoamDartView = Projectile & { modified?: boolean; pen?: Item | null };
/** /obj/item/ammo_casing/caseless/foam_dart: pop the cap and a pen fits in it */
export class FoamDart extends CaselessCasing {
  override type = "/obj/item/ammo_casing/caseless/foam_dart";
  modified = false;
  override updateIconState() {
    super.updateIconState();
    if (this.modified) {
      this.iconState = "foamdart_empty";
      this.desc = "It's nerf or nothing! ... Although, this one doesn't look too safe.";
      if (this.BB) this.BB.iconState = "foamdart_empty";
    } else {
      this.iconState = String(initial(this.type, "iconState"));
      this.desc = "It's nerf or nothing! Ages 8 and up.";
      if (this.BB) this.BB.iconState = String(initial(this.BB.type, "iconState"));
    }
  }
  override attackBy(A: Item, user: Mob, params?: Record<string, unknown>) {
    const FD = this.BB as FoamDartView;
    if (A.toolBehaviour === "screwdriver" && !this.modified) {
      this.modified = true;
      FD.modified = true;
      FD.damageType = "brute";
      user.toChat(`<span class='notice'>You pop the safety cap off ${e(this.name)}.</span>`);
      this.updateIcon();
    } else if (A.isType("/obj/item/pen")) {
      if (this.modified) {
        if (!FD.pen) {
          this.harmful = true;
          if (!user.transferItemTo(A, FD)) return false;
          FD.pen = A;
          FD.damage = 5;
          FD.nodamage = false;
          user.toChat(`<span class='notice'>You insert ${e(A.name)} into ${e(this.name)}.</span>`);
        } else user.toChat(`<span class='warning'>There's already something in ${e(this.name)}.</span>`);
      } else user.toChat(`<span class='warning'>The safety cap prevents you from inserting ${e(A.name)} into ${e(this.name)}.</span>`);
    } else return super.attackBy(A, user, params);
    return false;
  }
  override attackSelf(user: Mob) {
    const FD = this.BB as FoamDartView;
    if (FD.pen) {
      FD.damage = Number(initial(FD.type, "damage"));
      FD.nodamage = !!initial(FD.type, "nodamage");
      user.putInHands(FD.pen);
      user.toChat(`<span class='notice'>You remove ${e(FD.pen.name)} from ${e(this.name)}.</span>`);
      FD.pen = null;
    }
  }
}

// ---- magazines that draw how full they are ----
/** /obj/item/ammo_box/magazine/recharge: the laser rifle's */
export class RechargeMagazine extends AmmoBox {
  override type = "/obj/item/ammo_box/magazine/recharge";
  override updateIconState() {
    this.desc = `${initial(this.type, "desc")} It has ${this.storedAmmo.length} shot${this.storedAmmo.length === 1 ? "" : "s"} left.`;
    this.iconState = `oldrifle-${roundTo(this.ammoCount(), 4)}`;
  }
  /** No popping out the "bullets" */
  override attackSelf() {}
}

/** Each magazine's update_icon(), run after the ammo box's */
const MAGAZINE_SPRITES: [string, (M: AmmoBox) => string][] = [
  ["/obj/item/ammo_box/magazine/mm712x82", (M) => `a762-${roundTo(M.ammoCount(), 10)}`],
  ["/obj/item/ammo_box/magazine/toy/smg", (M) => (M.ammoCount() ? "smg9mm-42" : "smg9mm-0")],
  ["/obj/item/ammo_box/magazine/toy/smgm45", (M) => `c20r45-${roundTo(M.ammoCount(), 2)}`],
  ["/obj/item/ammo_box/magazine/toy/m762", (M) => `a762-${roundTo(M.ammoCount(), 10)}`],
  ["/obj/item/ammo_box/magazine/sniper_rounds", (M) => (M.ammoCount() ? `${initial(M.type, "iconState")}-ammo` : String(initial(M.type, "iconState")))],
  ["/obj/item/ammo_box/magazine/m12g", (M) => `${initial(M.type, "iconState")}-${Math.ceil(M.ammoCount(false) / 8) * 8}`],
  ["/obj/item/ammo_box/magazine/m10mm/rifle", (M) => (M.ammoCount() ? "75-8" : "75-0")],
  ["/obj/item/ammo_box/magazine/m45", (M) => (M.ammoCount() >= 8 ? "45-8" : `45-${M.ammoCount()}`)],
  ["/obj/item/ammo_box/magazine/pistolm9mm", (M) => `9x19p-${M.ammoCount() ? "8" : "0"}`],
  ["/obj/item/ammo_box/magazine/wt550m9", (M) => `46x30mmt-${roundTo(M.ammoCount(), 4)}`],
  ["/obj/item/ammo_box/magazine/wt550m9/wtap", (M) => `46x30mmtA-${roundTo(M.ammoCount(), 4)}`],
  ["/obj/item/ammo_box/magazine/wt550m9/wtic", (M) => `46x30mmtI-${roundTo(M.ammoCount(), 4)}`],
  ["/obj/item/ammo_box/magazine/uzim9mm", (M) => `uzi9mm-${roundTo(M.ammoCount(), 4)}`],
  ["/obj/item/ammo_box/magazine/smgm9mm", (M) => `smg9mm-${M.ammoCount() ? "42" : "0"}`],
  ["/obj/item/ammo_box/magazine/smgm45", (M) => `c20r45-${roundTo(M.ammoCount(), 2)}`],
];
for (const [path, sprite] of MAGAZINE_SPRITES) {
  registerType(
    path,
    class extends AmmoBox {
      override type = path;
      override updateIconState() {
        super.updateIconState();
        this.iconState = sprite(this);
      }
    },
  );
}

registerType("/obj/item/gun/syringe", SyringeGun);
registerType("/obj/item/gun/syringe/dna", DnaSyringeGun);
registerType("/obj/item/gun/syringe/blowgun", Blowgun);
registerType("/obj/item/ammo_casing/syringegun", SyringegunSpring);
registerType("/obj/item/ammo_casing/dnainjector", DnaInjectorSpring);
registerType("/obj/item/gun/chem", ChemGun);
registerType("/obj/item/ammo_casing/chemgun", DartSynthesiser);
registerType("/obj/item/gun/grenadelauncher", GrenadeLauncherGun);
registerType("/obj/item/gun/blastcannon", BlastCannon);
registerType("/obj/item/projectile/blastwave", Blastwave);
registerType("/obj/item/ammo_casing/shotgun/dart", ShotgunDart);
registerType("/obj/item/ammo_casing/shotgun/dart/noreact", CryostasisShotgunDart);
registerType("/obj/item/ammo_casing/shotgun/dart/bioterror", BioterrorShotgunDart);
registerType("/obj/item/ammo_casing/caseless/foam_dart", FoamDart);
registerType("/obj/item/ammo_box/magazine/recharge", RechargeMagazine);
