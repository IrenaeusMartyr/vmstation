// Magic staves and wands, and the bolts they fire. Ported from modules/projectiles/guns/magic.dm,
// guns/magic/{staff,wand}.dm and projectile/magic.dm.
//
// Magic guns hold charges instead of ammo and (staves) slowly recharge them. Wands roll their charges when made and
// can be used on yourself, with consequences. The bolts: death, resurrection, teleportation, safety, door creation,
// change (the wabbajack), animation (objects come to life), the spellblade's cutting energy, arcane barrage, the
// locker bolt, flying, fetching, sapping, antimagic, necropotence, lightning and fireballs. Anti-magic stops all of
// them, each bolt checking for itself as it lands
import { getPolicy, PolicyKeyword } from "../policy";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Intent, Stat, factionRef, Mob } from "../../engine/mob";
import { antiMagicCheck } from "./anti_magic";
import { Item, type AttackType } from "../../engine/item";
import { Movable } from "../../engine/movable";
import { ForcedMovement } from "../forced_movement";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { initial, resolvedVars } from "../../engine/typetree";
import { BulletAct } from "../../engine/atom";
import { globalProc } from "../../engine/datum";
import { dirTo } from "@vmstation/shared";
import { angle2dir } from "../power/solar";
import { regenerateLimbs } from "../mobs/bodyparts";
import { grabGhost } from "../mobs/observer";
import { hasSoul, setSoul } from "../souls";
import { getEdgeTargetTurf } from "../util";
import { Gun, Projectile, BallisticGun, EnergyGun, projectilePathOf, type AmmoCasing, type EnergyCasing } from "./weapons";
import { SSobj } from "../../controllers/subsystems";
import { SuicideDamage } from "../../engine/item";
import { keyName } from "../investigate";
import { addFingerprint } from "../forensics";
import { HostileAnimal } from "../mobs/simple";
import type { Statue } from "../mobs/animals/hostiles";
import { Living } from "../mobs/living";
import { Carbon, Human, randomizeHuman } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { explosion } from "../explosion";
import { teslaZap, TESLA } from "../power/singularity";
import { addMoodEvent } from "../mood";
import { applyStatus, defineStatus } from "../status_effects";
import { beam, type Beam } from "../effects/beam";
import { capitalize, pick, pickWeight, prob, theName, pThem, pTheir, pTheyre } from "../util";
import { log, LogCategory } from "../../log";
import { Closet } from "../objects/closets";
import { doTeleport, TELEPORT_CHANNEL_MAGIC, findSafeTurf } from "../effects/teleport";
import { SmokeSpread } from "../effects/smoke";
import { spellsOf } from "../spells/spell";
import { Cyborg } from "../mobs/silicon";
import { BorgNotify } from "../mobs/robot_module";
import type { MMI } from "../silicon/mmi";
import { allSpecies } from "../mobs/species";
import { Storage } from "../items/storage";

const e = escapeHtml;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);
const inDen = (m: Mob) => !!m.getTurf()?.area.isType("/area/wizard_station");


// ---- the guns ----
/** /obj/item/gun/magic: charges instead of ammo, one casing chambered for good that's refilled from them */
export class MagicGun extends Gun {
  override type = "/obj/item/gun/magic";
  checksAntimagic = true;
  maxCharges = 6;
  charges = 0;
  rechargeRate = 4;
  chargeTick = 0;
  canCharge = true;
  ammoType: string | null = null;
  noDenUsage = 0;
  /** process_fire(): the Den is off limits for some, and anti-magic jams the lot */
  override processFire(target: Atom, user: Mob, message = true, params: Record<string, unknown> | null = null, zoneOverride: string | null = "", bonusSpread = 0) {
    if (this.noDenUsage) {
      if (inDen(user)) {
        addFingerprint(this, user);
        user.toChat(`<span class='warning'>You know better than to violate the security of The Den, best wait until you leave to use ${e(this.name)}.</span>`);
        return;
      }
      this.noDenUsage = 0;
    }
    if (this.checksAntimagic && user instanceof Living && antiMagicCheck(user, true, false, false, 0, true)) {
      addFingerprint(this, user);
      user.toChat(`<span class='warning'>Something is interfering with ${e(this.name)}.</span>`);
      return;
    }
    return super.processFire(target, user, message, params, zoneOverride, bonusSpread);
  }
  override canShoot() {
    return !!this.charges;
  }
  override rechargeNewshot() {
    if (this.charges && this.chambered && !this.chambered.BB) this.chambered.newshot();
  }
  override processChamber() {
    // if BB is null, i.e the shot has been fired...
    if (this.chambered && !this.chambered.BB) {
      // ... drain a charge
      this.charges--;
      this.rechargeNewshot();
    }
  }
  override initialize() {
    super.initialize();
    this.charges = this.maxCharges;
    this.chambered = world.spawn<AmmoCasing>(this.ammoType!, this);
    if (this.canCharge) SSobj.processing.add(this);
  }
  override destroy() {
    if (this.canCharge) SSobj.processing.delete(this);
    super.destroy();
  }
  process() {
    this.chargeTick++;
    if (this.chargeTick < this.rechargeRate || this.charges >= this.maxCharges) return 0;
    this.chargeTick = 0;
    this.charges++;
    if (this.charges === 1) this.rechargeNewshot();
    return 1;
  }
  override updateIcon() {}
  override shootWithEmptyChamber(user: Mob | null) {
    user?.toChat(`<span class='warning'>The ${e(this.name)} whizzles quietly.</span>`);
  }
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is twisting ${e(this.name)} above ${pTheir(user)} head, releasing a magical blast! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    this.loc?.playSound(this.fireSound, 50, true, -1);
    return SuicideDamage.Fire;
  }
}

/** /obj/item/gun/magic/staff/healing: stops people trying to commit suicide to heal themselves */
export class HealingStaff extends MagicGun {
  override type = "/obj/item/gun/magic/staff/healing";
  override async handleSuicide() {}
}

const CHAOS_BOLTS = ["/obj/item/projectile/magic/change", "/obj/item/projectile/magic/animate", "/obj/item/projectile/magic/resurrection", "/obj/item/projectile/magic/death", "/obj/item/projectile/magic/teleport", "/obj/item/projectile/magic/door", "/obj/item/projectile/magic/aoe/fireball", "/obj/item/projectile/magic/spellblade", "/obj/item/projectile/magic/arcane_barrage", "/obj/item/projectile/magic/locker", "/obj/item/projectile/magic/flying", "/obj/item/projectile/magic/bounty", "/obj/item/projectile/magic/antimagic", "/obj/item/projectile/magic/fetch", "/obj/item/projectile/magic/sapping", "/obj/item/projectile/magic/necropotence", "/obj/item/projectile/magic", "/obj/item/projectile/temp/chill", "/obj/item/projectile/magic/wipe"];
/** The staff of chaos: the casing's next bolt is picked as it fires, so what leaves is the one picked last time */
export class ChaosStaff extends MagicGun {
  override type = "/obj/item/gun/magic/staff/chaos";
  override processFire(target: Atom, user: Mob, message = true, params: Record<string, unknown> | null = null, zoneOverride: string | null = "", bonusSpread = 0) {
    this.chambered!.projectileType = pick(CHAOS_BOLTS);
    return super.processFire(target, user, message, params, zoneOverride, bonusSpread);
  }
}
/** The spellblade cuts as well as it shoots */
export class Spellblade extends MagicGun {
  override type = "/obj/item/gun/magic/staff/spellblade";
  /** hit_reaction(): it parries blows, not bullets */
  override hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    if (attackType === "projectile") finalBlockChance = 0;
    return super.hitReaction(owner, hitby, attackText, finalBlockChance, damage, attackType);
  }
}

/** /obj/item/storage/belt/wands/full: all wands in this pack come in the best possible condition */
export class WandBelt extends Storage {
  override type = "/obj/item/storage/belt/wands/full";
  populateContents() {
    for (const W of this.contents) if (W instanceof Wand) W.charges = W.maxCharges = Number(initial(W.type, "maxCharges"));
  }
}
registerType("/obj/item/storage/belt/wands/full", WandBelt);

export class Wand extends MagicGun {
  override type = "/obj/item/gun/magic/wand";
  variableCharges = true;
  /** 25% chance of listed max charges, 50% chance of 1/2 max charges, 25% chance of 1/3 max charges */
  override initialize() {
    if (prob(75) && this.variableCharges) {
      if (prob(33)) this.maxCharges = Math.ceil(this.maxCharges / 3);
      else this.maxCharges = Math.ceil(this.maxCharges / 2);
    }
    super.initialize();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`Has ${this.charges} charge${this.charges === 1 ? "" : "s"} remaining.`);
    return out;
  }
  override attack(target: Mob, user: Mob) {
    if (target === user) return;
    return super.attack(target, user);
  }
  override afterAttack(target: Atom, user: Mob, flag: boolean, params?: Record<string, unknown>) {
    if (!this.charges) {
      this.shootWithEmptyChamber(user);
      return;
    }
    if (target === user) {
      if (this.noDenUsage) {
        if (inDen(user)) {
          user.toChat(`<span class='warning'>You know better than to violate the security of The Den, best wait until you leave to use ${e(this.name)}.</span>`);
          return;
        }
        this.noDenUsage = 0;
      }
      this.zapSelf(user);
    } else super.afterAttack(target, user, flag, params);
    this.updateIcon();
  }
  zapSelf(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(user.name)} zaps ${pThem(user)}self with ${e(this.name)}.</span>`);
    user.playSound(this.fireSound, 50, true);
    log(LogCategory.Attack, `${keyName(user)} zapped ${pThem(user)}self with a <b>${this.name}</b>`);
  }
}
export class DeathWand extends Wand {
  override type = "/obj/item/gun/magic/wand/death";
  override zapSelf(user: Mob) {
    super.zapSelf(user);
    user.toChat(`<span class='warning'>You irradiate yourself with pure energy! ${pick(["Do not pass go. Do not collect 200 zorkmids.", "You feel more confident in your spell casting skills.", "You Die...", "Do you want your possessions identified?"])}</span>`);
    (user as Living).adjustOxyLoss(500);
    this.charges--;
  }
}
export class ResurrectionWand extends Wand {
  override type = "/obj/item/gun/magic/wand/resurrection";
  override zapSelf(user: Mob) {
    super.zapSelf(user);
    this.charges--;
    if (user instanceof Living && antiMagicCheck(user)) {
      user.visibleMessage(`<span class='warning'>${e(this.name)} has no effect on ${e(user.name)}!</span>`);
      return;
    }
    (user as Living).revive(true);
    if (user instanceof Carbon) {
      regenerateLimbs(user);
      user.regenerateOrgans();
    }
    user.toChat("<span class='notice'>You feel great!</span>");
  }
}
export class PolymorphWand extends Wand {
  override type = "/obj/item/gun/magic/wand/polymorph";
  override zapSelf(user: Mob) {
    // because the user mob ceases to exists by the time wabbajack fully resolves
    super.zapSelf(user);
    wabbajack(user as Living);
    this.charges--;
  }
}
export class TeleportWand extends Wand {
  override type = "/obj/item/gun/magic/wand/teleport";
  override zapSelf(user: Mob) {
    if (doTeleport(user, user, { precision: 10, channel: TELEPORT_CHANNEL_MAGIC })) {
      new SmokeSpread().setUp(3, user.loc).start();
      this.charges--;
    }
    super.zapSelf(user);
  }
}
export class SafetyWand extends Wand {
  override type = "/obj/item/gun/magic/wand/safety";
  override zapSelf(user: Mob) {
    const origin = user.getTurf();
    const destination = findSafeTurf();
    if (destination && doTeleport(user, destination, { channel: TELEPORT_CHANNEL_MAGIC })) {
      for (const t of [origin, destination]) new SmokeSpread().setUp(0, t).start();
    }
    super.zapSelf(user);
  }
}
export class DoorWand extends Wand {
  override type = "/obj/item/gun/magic/wand/door";
  override zapSelf(user: Mob) {
    user.toChat("<span class='notice'>You feel vaguely more open with your feelings.</span>");
    this.charges--;
    super.zapSelf(user);
  }
}
export class FireballWand extends Wand {
  override type = "/obj/item/gun/magic/wand/fireball";
  override zapSelf(user: Mob) {
    super.zapSelf(user);
    explosion(user.loc, -1, 0, 2, 3, false, false, 2);
    this.charges--;
  }
}

/** /obj/item/gun/magic/hook/bounty: just a nerfed version of the real thing for the bounty hunters */
export class BountyHook extends MagicGun {
  override type = "/obj/item/gun/magic/hook/bounty";
  override shootWithEmptyChamber(user: Mob | null) {
    user?.toChat(`<span class='warning'>The ${e(this.name)} isn't ready to fire yet!</span>`);
  }
}

/** /obj/item/projectile/hook: drags what it snags back to the firer */
export class HookProjectile extends Projectile {
  override type = "/obj/item/projectile/hook";
  chain: Beam | null = null;
  override fire(angle: number | null = null, directTarget: Atom | null = null) {
    if (this.firer) this.chain = beam(this.firer, this, "chain", "icons/effects/beam", Infinity, Infinity);
    super.fire(angle, directTarget);
    // TODO: root the firer until the chain returns
  }
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Movable) {
      const A = target;
      if (A.anchored) return r;
      A.visibleMessage(`<span class='danger'>${e(A.name)} is snagged by ${e(this.firer?.name ?? "")}'s hook!</span>`);
      new ForcedMovement(A, this.firer?.getTurf() ?? null, 5, true);
      // TODO: keep the chain beamed to A, and a callback to delete the chain
    }
    return r;
  }
  override destroy() {
    this.chain?.qdel();
    this.chain = null;
    super.destroy();
  }
}

// ---- the bolts ----
export class MagicBolt extends Projectile {
  override type = "/obj/item/projectile/magic";
}
/** "[src] vanishes on contact with [target]!" */
function vanishes(bolt: Projectile, M: Atom, verb = "vanishes") {
  M.visibleMessage(`<span class='warning'>${e(bolt.name)} ${verb} on contact with ${e(M.name)}!</span>`);
}
export class DeathBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/death";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Mob) {
      if (antiMagicCheck(target)) {
        vanishes(this, target);
        return BulletAct.Block;
      }
      target.death();
    }
    return r;
  }
}
export class ResurrectionBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/resurrection";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Living) {
      const hell = { hellbound: false };
      world.events.emit("hellboundCheck", target, hell);
      if (hell.hellbound) return BulletAct.Block;
      if (antiMagicCheck(target)) {
        vanishes(this, target);
        return BulletAct.Block;
      }
      if (target instanceof Carbon) {
        regenerateLimbs(target);
        target.regenerateOrgans();
      }
      if (target.revive(true)) {
        // even suicides
        grabGhost(target, true);
        target.toChat("<span class='notice'>You rise with a start, you're alive!!!</span>");
      } else if (target.stat !== Stat.Dead) target.toChat("<span class='notice'>You feel great!</span>");
    }
    return r;
  }
}
export class TeleportBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/teleport";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Mob && antiMagicCheck(target)) {
      vanishes(this, target, "fizzles");
      return BulletAct.Block;
    }
    let teleammount = 0;
    const teleloc = target.isTurf() ? target : target.loc;
    for (const stuff of [...(teleloc?.contents ?? [])] as Movable[]) {
      if (stuff.anchored || !stuff.loc || stuff instanceof Observer) continue;
      if (doTeleport(stuff, stuff, { precision: 10, channel: TELEPORT_CHANNEL_MAGIC })) {
        teleammount++;
        // Smoke drops off if a lot of stuff is moved for the sake of sanity
        new SmokeSpread().setUp(Math.max(4 - teleammount, 0), stuff.loc).start();
      }
    }
    return r;
  }
}
export class SafetyBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/safety";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Mob && antiMagicCheck(target)) {
      vanishes(this, target, "fizzles");
      return BulletAct.Block;
    }
    if (target.isTurf()) return BulletAct.Hit;
    const origin = target.getTurf();
    const destination = findSafeTurf();
    if (destination && doTeleport(target as Movable, destination, { channel: TELEPORT_CHANNEL_MAGIC })) {
      for (const t of [origin, destination]) new SmokeSpread().setUp(0, t).start();
    }
    return r;
  }
}
const DOOR_TYPES = ["/obj/structure/mineral_door/wood", "/obj/structure/mineral_door/iron", "/obj/structure/mineral_door/silver", "/obj/structure/mineral_door/gold", "/obj/structure/mineral_door/uranium", "/obj/structure/mineral_door/sandstone", "/obj/structure/mineral_door/transparent/plasma", "/obj/structure/mineral_door/transparent/diamond"];
export class DoorBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/door";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target.isType("/obj/machinery/door")) this.openDoor(target as Atom & { locked?: boolean; open?(): void });
    else {
      const T = target.getTurf();
      if (T && T.isType("/turf/closed") && !T.isType("/turf/closed/indestructible")) this.createDoor(T);
    }
    return r;
  }
  /** CreateDoor() */
  createDoor(T: Turf) {
    const door = world.spawn<Atom & { open?(): void }>(pick(DOOR_TYPES), T);
    T.changeTurf("/turf/open/floor/plating");
    door.open?.();
  }
  /** OpenDoor() */
  openDoor(D: Atom & { locked?: boolean; open?(): void }) {
    if (D.isType("/obj/machinery/door/airlock")) D.locked = false;
    D.open?.();
  }
}
export class ChangeBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/change";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    super.onHit(target, blocked);
    if (target instanceof Mob && antiMagicCheck(target)) {
      vanishes(this, target, "fizzles");
      this.qdel();
      return BulletAct.Block;
    }
    if (target instanceof Living) wabbajack(target);
    this.qdel();
    return BulletAct.Hit;
  }
}
export class AnimateBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/animate";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    animateAtom(target, (this.firer instanceof Mob ? this.firer : null));
    return super.onHit(target, blocked);
  }
}
/** The spellblade's energy and the arcane barrage: anti-magic eats them before they land */
export class Spellbolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/spellblade";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    if (target instanceof Mob && antiMagicCheck(target)) {
      vanishes(this, target);
      this.qdel();
      return BulletAct.Block;
    }
    return super.onHit(target, blocked);
  }
}
export class ArcaneBarrageBolt extends Spellbolt {
  override type = "/obj/item/projectile/magic/arcane_barrage";
}
/** The locker bolt: it swallows whoever it passes, and lets them out in a magically sealed locker where it lands */
export class LockerBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/locker";
  weld = true;
  /** prevents creation of more then one locker if it has multiple hits */
  created = false;
  lockerSuck = true;
  lockerTempInstance: Closet | null = null;
  override initialize() {
    super.initialize();
    this.lockerTempInstance = world.spawn<Closet>("/obj/structure/closet/decay", this);
  }
  override prehit(A: Atom): boolean {
    if (A instanceof Living && this.lockerSuck) {
      if (antiMagicCheck(A)) {
        vanishes(this, A);
        this.qdel();
        return false;
      }
      if (!this.lockerTempInstance?.insertionAllowed(A)) return super.prehit(A);
      A.forceMove(this);
      return false;
    }
    return super.prehit(A);
  }
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    if (this.created) return super.onHit(target, blocked);
    const locker = this.lockerTempInstance;
    if (locker && this.contents.length) {
      for (const AM of [...this.contents] as Movable[]) if (AM !== locker) locker.insert(AM);
      locker.welded = this.weld;
      locker.updateIcon();
    }
    this.created = true;
    return super.onHit(target, blocked);
  }
  override destroy() {
    this.lockerSuck = false;
    const T = this.getTurf();
    for (const AM of [...this.contents] as Movable[]) AM.forceMove(T);
    super.destroy();
  }
}
/** /obj/structure/closet/decay: the cursed locker bursts open after five minutes, and fades away once it has been opened
 * or welded */
export class DecayCloset extends Closet {
  override type = "/obj/structure/closet/decay";
  magicIcon = "cursed";
  weakenedIcon = "decursed";
  autoDestroy = true;
  override initialize() {
    super.initialize();
    if (this.autoDestroy) this.addTimer(() => this.bustOpen(), 300000);
    this.addTimer(() => this.magiclyLock(), 500);
  }
  private magiclyLock() {
    if (!this.welded) return;
    this.iconState = this.magicIcon;
    this.updateIcon();
  }
  protected override afterWeld(welded: boolean) {
    if (welded) this.unmagify();
  }
  override open(user: Atom | null = null): boolean {
    if (!super.open(user)) return false;
    // check if we used the magic icon at all before giving it the lesser magic icon
    if (this.iconState === this.magicIcon) this.unmagify();
    else this.addTimer(() => this.decay(), 15000);
    return true;
  }
  private unmagify() {
    this.iconState = this.weakenedIcon;
    this.updateIcon();
    this.addTimer(() => this.decay(), 15000);
    this.iconWelded = "welded";
  }
  /** decay(): animate(src, alpha = 0, time = 30) */
  private decay() {
    const from = this.alpha, steps = 6;
    for (let i = 1; i <= steps; i++) this.addTimer(() => (this.alpha = Math.round(from * (1 - i / steps))), (30 * i) / steps);
    this.addTimer(() => this.qdel(), 3000);
  }
}
export class FlyingBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/flying";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Living) {
      if (antiMagicCheck(target)) {
        vanishes(this, target);
        return BulletAct.Block;
      }
      const throwTarget = getEdgeTargetTurf(target, angle2dir(this.angle));
      if (throwTarget) target.throwAt(throwTarget, 200, 4);
    }
    return r;
  }
}
export class FetchBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/fetch";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Living) {
      const f = this.firer;
      if (antiMagicCheck(target) || !f) {
        vanishes(this, target);
        return BulletAct.Block;
      }
      const throwTarget = getEdgeTargetTurf(target, dirTo(target.x, target.y, f.x, f.y));
      if (throwTarget) target.throwAt(throwTarget, 200, 4);
    }
    return r;
  }
}
export class AntimagicBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/antimagic";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Living) {
      if (antiMagicCheck(target)) {
        vanishes(this, target);
        return BulletAct.Block;
      }
      applyStatus(target, "antimagic");
    }
    return r;
  }
}
defineStatus({
  id: "antimagic",
  duration: 10000,
  examineText: "<span class='notice'>They seem to be covered in a dull, grey aura.</span>",
  apply(s) {
    s.owner.visibleMessage(`<span class='notice'>${escapeHtml(s.owner.name)} is coated with a dull aura!</span>`);
    s.owner.traits.add(Trait.AntiMagic, "magic");
    s.owner.playSound("sound/weapons/fwoosh.ogg", 75, false);
  },
  remove(s) {
    s.owner.traits.delete(Trait.AntiMagic, "magic");
    s.owner.visibleMessage(`<span class='warning'>${escapeHtml(s.owner.name)}'s dull aura fades away...</span>`);
  },
});
export class SappingBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/sapping";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Mob) {
      if (antiMagicCheck(target)) {
        vanishes(this, target);
        return BulletAct.Block;
      }
      addMoodEvent(target, "sapped", "sapped");
    }
    return r;
  }
}
/** Necropotence: each hit eats some of your soul, and it puts your spells straight back on cooldown */
export class NecropotenceBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/necropotence";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Living) {
      const L = target;
      if (antiMagicCheck(L) || !L.mind || !hasSoul(L)) {
        vanishes(this, L);
        return BulletAct.Block;
      }
      L.toChat("<span class='danger'>Your body feels drained and there is a burning pain in your chest.</span>");
      L.maxHealth -= 20;
      L.health = Math.min(L.health, L.maxHealth);
      if (L.maxHealth <= 0) {
        L.toChat(`<span class='userdanger'>Your weakened soul is completely consumed by the ${e(this.name)}!</span>`);
        setSoul(L, false);
      }
      for (const S of spellsOf(L).mind) {
        S.chargeCounter = S.chargeMax;
        S.recharging = false;
        S.updateIcon();
      }
    }
    return r;
  }
}
/** The area bolts: they go off on any living thing that comes within a tile */
export class AoeBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/aoe";
  proxdet = true;
  /** Range(): a living, unshielded thing beside it gets bumped */
  override rangeStep(): boolean {
    if (this.proxdet) {
      const T = this.getTurf();
      if (T) {
        for (const L of [...world.turfsInRange(T, 1)].flatMap((t) => t.contents)) {
          if (L instanceof Living && L.stat !== Stat.Dead && L !== this.firer && !antiMagicCheck(L)) {
            this.bump(L);
            return !this.destroyed;
          }
        }
      }
    }
    return super.rangeStep();
  }
}
/** The lightning bolt drags a beam behind it and arcs on impact */
export class LightningBolt extends AoeBolt {
  override type = "/obj/item/projectile/magic/aoe/lightning";
  teslaPower = 20000;
  teslaRange = 15;
  chain: Beam | null = null;
  override fire(angle: number | null = null, directTarget: Atom | null = null) {
    if (this.firer) this.chain = beam(this.firer, this, `lightning${1 + Math.floor(Math.random() * 12)}`, "icons/effects/beam", Infinity, Infinity);
    super.fire(angle, directTarget);
  }
  teslaFlags = TESLA.MOB_DAMAGE | TESLA.MOB_STUN | TESLA.OBJ_DAMAGE;
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    super.onHit(target, blocked);
    if (target instanceof Mob && antiMagicCheck(target)) {
      this.visibleMessage(`<span class='warning'>${e(this.name)} fizzles on contact with ${e(target.name)}!</span>`);
      this.qdel();
      return BulletAct.Block;
    }
    teslaZap(this, this.teslaRange, this.teslaPower, this.teslaFlags);
    this.qdel();
    return BulletAct.Hit;
  }
  override destroy() {
    this.chain?.end();
    super.destroy();
  }
}
export class FireballBolt extends AoeBolt {
  override type = "/obj/item/projectile/magic/aoe/fireball";
  expHeavy = 0;
  expLight = 2;
  expFlash = 3;
  expFire = 2;
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Mob) {
      if (antiMagicCheck(target)) {
        this.visibleMessage(`<span class='warning'>${e(this.name)} vanishes into smoke on contact with ${e(target.name)}!</span>`);
        return BulletAct.Block;
      }
      // between this 10 burn, the 10 brute, the explosion brute, and the onfire burn, your at about 65 damage if you stop drop and roll immediately
      if (target instanceof Living) target.takeOverallDamage(0, 10);
    }
    explosion(target.getTurf(), -1, this.expHeavy, this.expLight, this.expFlash, false, false, this.expFire);
    return r;
  }
}
/** The infernal fireball: five flashes and fires in a row, and anti-magic stops it without a word */
export class InfernalFireballBolt extends FireballBolt {
  override type = "/obj/item/projectile/magic/aoe/fireball/infernal";
  override expHeavy = -1;
  override expLight = -1;
  override expFlash = 4;
  override expFire = 5;
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Mob && antiMagicCheck(target)) return BulletAct.Block;
    const T = target.getTurf();
    for (let i = 0; i < 50; i += 10) globalProc.addTimer(() => explosion(T, -1, this.expHeavy, this.expLight, this.expFlash, false, false, this.expFire), i);
    return r;
  }
}

// ---- wabbajack ----
/** WABBAJACK: species it can turn someone into */
const WABBAJACK = 1 << 6;
const WABBAJACK_ROBOTS: Record<string, number> = {
  "/mob/living/silicon/robot": 200,
  "/mob/living/silicon/robot/modules/syndicate": 100,
  "/mob/living/silicon/robot/modules/syndicate/medical": 100,
  "/mob/living/silicon/robot/modules/syndicate/saboteur": 100,
  "/mob/living/simple_animal/drone/polymorphed": 200,
};
const WABBAJACK_ANIMALS = [
  "hostile/carp", "hostile/bear", "hostile/mushroom", "hostile/statue", "hostile/retaliate/bat", "hostile/retaliate/goat", "hostile/killertomato", "hostile/poison/giant_spider",
  "hostile/poison/giant_spider/hunter", "hostile/blob/blobbernaut/independent", "hostile/carp/ranged", "hostile/carp/ranged/chaos", "hostile/asteroid/basilisk/watcher",
  "hostile/asteroid/goliath/beast", "hostile/headcrab", "hostile/morph", "hostile/stickman", "hostile/stickman/dog", "hostile/megafauna/dragon/lesser", "hostile/gorilla", "parrot",
  "pet/dog/corgi", "crab", "pet/dog/pug", "pet/cat", "mouse", "chicken", "cow", "hostile/lizard", "pet/fox", "butterfly", "pet/cat/cak", "chick",
];
/** wabbajack(): a random new body, monkey to megafauna, and the old one is gone */
export function wabbajack(m: Living): Living | null {
  if (!(m instanceof Living) || m.stat === Stat.Dead || m.notransform || m.hasTrait(Trait.Godmode) || m.destroyed) return null;
  const at = m.getTurf();
  if (!at) return null;
  m.notransform = true;
  // Everything they carry falls to the floor. Organs and limbs are the body itself
  const carried = m.contents.filter((i): i is Item => i instanceof Item && !i.isType("/obj/item/organ") && !i.isType("/obj/item/bodypart"));
  if (m instanceof Cyborg) {
    m.mmi?.qdel();
    m.notifyAi(BorgNotify.NewBorg);
  } else for (const W of carried) if (!m.dropItemToGround(W)) W.qdel();

  const kind = pick(["monkey", "robot", "slime", "xeno", "humanoid", "animal"]);
  let n: Living;
  switch (kind) {
    case "monkey":
      n = world.spawn<Living>("/mob/living/carbon/monkey", at);
      break;
    case "robot":
      n = world.spawn<Living>(pickWeight(WABBAJACK_ROBOTS)!, at);
      if (n instanceof Cyborg) {
        (n as Living & { gender?: string }).gender = (m as Living & { gender?: string }).gender;
        n.job = "Cyborg";
        n.lawupdate = false;
        n.connectedAi = null;
        (n.mmi as MMI | null)?.transferIdentity(m);
        n.clearInherentLaws(false);
        n.clearZerothLaw(false, false);
      }
      break;
    case "slime":
      n = world.spawn<Living>("/mob/living/simple_animal/slime/random", at);
      break;
    case "xeno":
      n = world.spawn<Living>(pick(["/mob/living/carbon/alien/humanoid/hunter", m.userkey ? "/mob/living/carbon/alien/humanoid/sentinel" : "/mob/living/simple_animal/hostile/alien/sentinel"]), at);
      break;
    case "animal":
      n = world.spawn<Living>(`/mob/living/simple_animal/${pick(WABBAJACK_ANIMALS)}`, at);
      break;
    default: {
      const H = world.spawn<Human>("/mob/living/carbon/human", at);
      if (prob(50)) world.events.emit("setSpecies", H, pick(allSpecies().filter((S) => S.changesourceFlags & WABBAJACK)).id);
      randomizeHuman(H);
      n = H;
    }
  }
  n.grantLanguage("galactic_common");
  // Some forms can still wear some items
  if (n instanceof Human) for (const W of carried) if (!W.destroyed) n.equipToAppropriateSlot(W);
  log(LogCategory.Attack, `${m.userkey ?? "npc"}/${m.name} became ${n.name}`);
  n.intent = Intent.Harm;
  m.wabbajackAct(n);
  n.toChat(`<span class='warning'>Your form morphs into that of a ${kind}.</span>`);
  const polyMsg = getPolicy(PolicyKeyword.Polymorph);
  if (polyMsg) n.toChat(polyMsg);
  for (const p of world.players) if (p.mob instanceof Observer && p.mob.orbiting === m) p.mob.orbit(n);
  m.qdel();
  return n;
}

// ---- animation: objects come alive ----
/** GLOB.protected_objects: what animation and copy mimics leave alone */
const PROTECTED_OBJECTS = ["/obj/structure/table", "/obj/structure/cable", "/obj/structure/window"];
const COPY_MIMIC = "/mob/living/simple_animal/hostile/mimic/copy";
const COPY_MIMIC_RANGED = "/mob/living/simple_animal/hostile/mimic/copy/ranged";
const PETRIFIED_STATUE = "/obj/structure/statue/petrified";
const ANIMATED_STATUE = "/mob/living/simple_animal/hostile/statue";
/** The googly eyes stuck on whatever a copy mimic copies */
const GOOGLY_EYES = { icon: "icons/mob/mob", state: "googly_eyes" };

/** isitem() || isstructure() */
function isItemOrStructure(O: Atom): boolean {
  return O instanceof Item || O.isType("/obj/structure");
}

/**
 * animate_atom_living(): items and structures come alive as mimics loyal to whoever animated them (guns as ones that
 * shoot), a petrified statue as an animate statue with the stoned mob's mind in it, and a copy mimic changes sides
 */
export function animateAtom(a: Atom, owner: Mob | null) {
  if (isItemOrStructure(a) && !PROTECTED_OBJECTS.some((p) => a.isType(p))) {
    if (a.isType(PETRIFIED_STATUE)) {
      const P = a as Movable & { petrified: Living | null };
      const L = P.petrified;
      if (!L) return;
      const S = world.spawn<Statue>(ANIMATED_STATUE, P.loc);
      S.setCreator(owner instanceof Living ? owner : null);
      S.name = `statue of ${L.name}`;
      if (owner) S.faction = [factionRef(owner)];
      S.icon = P.icon;
      S.iconState = P.iconState;
      S.copyOverlays(P, true);
      S.color = P.color;
      S.copyAtomColours(P);
      if (L.mind) {
        L.mind.transferTo(S);
        if (owner) S.toChat(`<span class='userdanger'>You are an animate statue. You cannot move when monitored, but are nearly invincible and deadly when unobserved! Do not harm ${escapeHtml(owner.name)}, your creator.</span>`);
      }
      P.forceMove(S);
      return;
    }
    const m = world.spawn<CopyMimic>(a instanceof Gun ? COPY_MIMIC_RANGED : COPY_MIMIC, a.loc);
    m.copyObject(a as Movable, owner);
  } else if (a instanceof CopyMimic) {
    // Change our allegiance!
    if (owner) a.changeOwner(owner);
  }
}
world.events.on("animateAtomLiving", (a: Atom, owner: Mob | null) => animateAtom(a, owner));

/** /mob/living/simple_animal/hostile/mimic/copy: an object come alive, hitting with its weight and wearing googly eyes */
export class CopyMimic extends HostileAnimal {
  override type = COPY_MIMIC;
  creator: Mob | null = null;
  destroyObjects = 0;
  /** knockdown_people: dense, anchored things knock people over */
  knockdownPeople = 0;
  overlayGooglyEyes = true;
  /** Objects eventually revert to normal if no one is around to terrorize */
  idledamage = true;

  /** CheckObject() */
  checkObject(O: Atom): boolean {
    return isItemOrStructure(O) && !PROTECTED_OBJECTS.some((p) => O.isType(p));
  }

  /**
   * CopyObject(): the object goes inside and lends its look; structures and machines take a beating and knock people
   * down if they were bolted down, items hit as hard as they would and move as slowly as they're big
   */
  copyObject(O: Movable, user: Mob | null, destroyOriginal = false): boolean {
    if (!destroyOriginal && !this.checkObject(O)) return false;
    O.forceMove(this);
    this.name = O.name;
    this.desc = O.desc;
    this.icon = O.icon;
    this.iconState = O.iconState;
    this.iconLiving = this.iconState;
    this.copyOverlays(O);
    if (this.overlayGooglyEyes) this.addOverlay(GOOGLY_EYES);
    if (O.isType("/obj/structure") || O.isType("/obj/machinery")) {
      // The mob's own anchored, not the object's
      this.health = (this.anchored ? 1 : 0) * 50 + 50;
      this.destroyObjects = 1;
      if (O.density && O.anchored) {
        this.knockdownPeople = 1;
        this.meleeDamageLower *= 2;
        this.meleeDamageUpper *= 2;
      }
    } else if (O instanceof Item) {
      this.health = 15 * O.wClass;
      this.meleeDamageLower = 2 + O.force;
      this.meleeDamageUpper = 2 + O.force;
      this.moveToDelay = 2 * O.wClass + 1;
    }
    this.maxHealth = this.health;
    if (user) {
      this.creator = user;
      this.faction.push(factionRef(user));
    }
    if (destroyOriginal) O.qdel();
    return true;
  }

  override life(seconds: number) {
    super.life(seconds);
    if (this.destroyed) return;
    if (this.idledamage && !this.target && !this.userkey) this.adjustBruteLoss(1);
    // A fix for animated statues from the flesh to stone spell
    for (const M of [...this.contents]) if (M instanceof Living) this.death();
  }

  /** death(): whatever it was drops out */
  override death(gibbed = false) {
    const T = this.getTurf();
    for (const M of [...this.contents]) M.forceMove(T);
    super.death(gibbed);
  }

  /** ListTargets(): never its creator */
  override listTargets(): Atom[] {
    return super.listTargets().filter((A) => A !== this.creator);
  }

  /** ChangeOwner(): a new creator, whose side it is now on too */
  changeOwner(owner: Mob) {
    if (owner === this.creator) return;
    this.loseTarget();
    this.creator = owner;
    const ref = factionRef(owner);
    if (!this.faction.includes(ref)) this.faction.push(ref);
  }

  /** DestroySurroundings(): only the structures and machines break things in the way */
  override destroySurroundings() {
    if (this.destroyObjects) super.destroySurroundings();
  }

  /** AttackingTarget(): the heavy ones can knock their target down */
  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (this.knockdownPeople && r && prob(15) && t instanceof Carbon) {
      t.paralyze(4000);
      t.visibleMessage(`<span class='danger'>${escapeHtml(capitalize(theName(this.name)))} knocks down ${escapeHtml(theName(t.name))}!</span>`, `<span class='userdanger'>${escapeHtml(capitalize(theName(this.name)))} knocks you down!</span>`);
    }
    return r;
  }
}

/** /mob/living/simple_animal/hostile/mimic/copy/ranged: an animated gun, shooting with the gun's own ammo until it runs dry */
export class RangedCopyMimic extends CopyMimic {
  override type = COPY_MIMIC_RANGED;
  trueGun: Gun | null = null;
  zapstick: MagicGun | null = null;
  pewgun: BallisticGun | null = null;
  zapgun: EnergyGun | null = null;

  override copyObject(O: Movable, creator: Mob | null, destroyOriginal = false): boolean {
    if (!super.copyObject(O, creator, destroyOriginal)) return false;
    this.emoteSee = ["aims menacingly"];
    this.objDamage = 0;
    // ENVIRONMENT_SMASH_NONE
    this.environmentSmash = 0;
    this.ranged = 1;
    // Just enough to shoot
    this.retreatDistance = 1;
    this.minimumDistance = 6;
    const G = O as Gun;
    this.meleeDamageUpper = G.force;
    this.meleeDamageLower = G.force - Math.max(0, G.force / 2);
    this.moveToDelay = 2 * G.wClass + 1;
    this.projectilesound = G.fireSound;
    this.trueGun = G;
    if (G instanceof MagicGun) {
      this.zapstick = G;
      this.projectiletype = G.ammoType ? projectilePathOf(G.ammoType) : null;
    }
    if (G instanceof BallisticGun) {
      this.pewgun = G;
      this.casingtype = pathOf(resolvedVars(G.magType).ammoType);
    }
    if (G instanceof EnergyGun) {
      this.zapgun = G;
      const E = G.ammoType[G.select - 1];
      this.projectiletype = E ? projectilePathOf(typeof E === "string" ? E : E.type) : null;
    }
    return true;
  }

  /** OpenFire(): only while the gun has charge or rounds; empty, it charges in to hit with it */
  override openFire(theTarget: Atom) {
    const zapgun = this.zapgun, zapstick = this.zapstick, pewgun = this.pewgun;
    if (zapgun) {
      if (zapgun.cell) {
        const shot = zapgun.ammoType[zapgun.select - 1] as EnergyCasing;
        if (zapgun.cell.charge >= shot.eCost) {
          zapgun.cell.use(shot.eCost);
          zapgun.updateIcon();
          super.openFire(theTarget);
        }
      }
    } else if (zapstick) {
      if (zapstick.charges) {
        zapstick.charges--;
        zapstick.updateIcon();
        super.openFire(theTarget);
      }
    } else if (pewgun) {
      if (pewgun.chambered) {
        if (pewgun.chambered.BB) {
          pewgun.chambered.BB.qdel();
          // because qdel takes too long, ensures icon update
          pewgun.chambered.BB = null;
          pewgun.chambered.updateIcon();
          super.openFire(theTarget);
        } else this.visibleMessage(`<span class='danger'>The <b>${escapeHtml(this.name)}</b> clears a jam!</span>`);
        // rip revolver immersions, blame shotgun snowflake procs
        pewgun.chambered.forceMove(this.loc);
        pewgun.chambered = null;
        if (pewgun.magazine && pewgun.magazine.storedAmmo.length) {
          pewgun.chambered = pewgun.magazine.getRound(false);
          pewgun.chambered!.forceMove(pewgun);
        }
        pewgun.updateIcon();
      } else if (pewgun.magazine && pewgun.magazine.storedAmmo.length) {
        // only true for pumpguns i think
        pewgun.chambered = pewgun.magazine.getRound(false);
        pewgun.chambered!.forceMove(pewgun);
        this.visibleMessage(`<span class='danger'>The <b>${escapeHtml(this.name)}</b> cocks itself!</span>`);
      }
    } else {
      // BANZAIIII
      this.ranged = 0;
      this.retreatDistance = 0;
      this.minimumDistance = 1;
      return;
    }
    if (this.trueGun) {
      this.iconState = this.trueGun.iconState;
      this.iconLiving = this.trueGun.iconState;
    }
  }
}

registerType("/obj/item/gun/magic", MagicGun);
registerType("/obj/item/gun/magic/staff/chaos", ChaosStaff);
registerType("/obj/item/gun/magic/hook/bounty", BountyHook);
registerType("/obj/item/projectile/hook", HookProjectile);
registerType("/obj/item/gun/magic/staff/healing", HealingStaff);
registerType("/obj/item/gun/magic/staff/spellblade", Spellblade);
registerType("/obj/item/gun/magic/wand", Wand);
registerType("/obj/item/gun/magic/wand/death", DeathWand);
registerType("/obj/item/gun/magic/wand/resurrection", ResurrectionWand);
registerType("/obj/item/gun/magic/wand/polymorph", PolymorphWand);
registerType("/obj/item/gun/magic/wand/teleport", TeleportWand);
registerType("/obj/item/gun/magic/wand/safety", SafetyWand);
registerType("/obj/item/gun/magic/wand/door", DoorWand);
registerType("/obj/item/gun/magic/wand/fireball", FireballWand);
registerType("/obj/item/projectile/magic", MagicBolt);
registerType("/obj/item/projectile/magic/death", DeathBolt);
registerType("/obj/item/projectile/magic/resurrection", ResurrectionBolt);
registerType("/obj/item/projectile/magic/teleport", TeleportBolt);
registerType("/obj/item/projectile/magic/safety", SafetyBolt);
registerType("/obj/item/projectile/magic/door", DoorBolt);
registerType("/obj/item/projectile/magic/change", ChangeBolt);
registerType("/obj/item/projectile/magic/animate", AnimateBolt);
registerType("/obj/item/projectile/magic/spellblade", Spellbolt);
registerType("/obj/item/projectile/magic/arcane_barrage", ArcaneBarrageBolt);
registerType("/obj/item/projectile/magic/locker", LockerBolt);
registerType("/obj/structure/closet/decay", DecayCloset);
registerType("/obj/item/projectile/magic/flying", FlyingBolt);
registerType("/obj/item/projectile/magic/fetch", FetchBolt);
registerType("/obj/item/projectile/magic/antimagic", AntimagicBolt);
registerType("/obj/item/projectile/magic/sapping", SappingBolt);
registerType("/obj/item/projectile/magic/necropotence", NecropotenceBolt);
registerType("/obj/item/projectile/magic/aoe/lightning", LightningBolt);
registerType("/obj/item/projectile/magic/aoe", AoeBolt);
registerType("/obj/item/projectile/magic/aoe/fireball", FireballBolt);
registerType("/obj/item/projectile/magic/aoe/fireball/infernal", InfernalFireballBolt);
registerType(COPY_MIMIC, CopyMimic);
registerType(COPY_MIMIC_RANGED, RangedCopyMimic);
