// Guns, projectiles, batons, cuffs, flashes, flashbangs and power cells.
// Ported from modules/projectiles, game/objects/items/weapons/stunbaton.dm, restraints.dm, assembly/flash.dm
import { REFLECT_NORMAL, ON_BORDER_1, COMBAT_MESSAGE_RANGE, BulletAct } from "../../engine/atom";
import { dirTo, turnDir } from "@vmstation/shared";
import { Item, SuicideDamage, TRIGGER_GUARD_NORMAL, type AttackType } from "../../engine/item";
import { Obj, CHECK_RICOCHET_1 } from "../../engine/obj";

import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { MovementType, PASSMOB, type Movable, type ThrownThing } from "../../engine/movable";
import { escapeHtml } from "../../engine/atom";
import { registerType, create } from "../../engine/registry";
import { world } from "../../engine/world";
import { resolvedVars, typeExists, initial, pathOf } from "../../engine/typetree";
import { Subsystem, Master } from "../../controllers/master";
import { Living, type DamageKind } from "../mobs/living";
import { combatHooks } from "../mobs/simple";
import { Carbon, Human } from "../mobs/human";
import { log, LogCategory } from "../../log";
import { prob, rand, pick, pTheir, pThem, pThey, pTheyre, pS, displayTimeText } from "../util";
import type { Organ } from "../medical/organs";
import { getBodypart, ranZone, parseZone } from "../mobs/bodyparts";
import { rangedTarget } from "../effects/edge";
import { doSparks } from "../effects/effects";
import { Stat, Intent, Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { logBomber } from "../../admin/secrets_logs";
import { prompts } from "../input";
import { gasHooks } from "../atmos/gas";
import type { Reagents } from "../reagents/holder";

// Power cells live in power/cell.ts
export { Cell } from "../power/cell";
import { Cell } from "../power/cell";
import { addFingerprint } from "../forensics";
import { Igniter } from "../items/assembly";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { SSblackbox, FeedbackType } from "../blackbox";

export { REFLECT_NORMAL };
export const REFLECT_FAKEPROJECTILE = 1 << 1;
/** projectiles won't hit objects at or below this layer if possible */
export const PROJECTILE_HIT_THRESHHOLD_LAYER = 2.75;
/** add_dent()'s bullet hole */
const WALL_DENT_SHOT = 2;

// ---- projectiles ----
export class Projectile extends Obj {
  /** Projectiles ignore spacewind */
  override experiencePressureDifference() {}
  override type = "/obj/item/projectile";
  damage = 10;
  damageType: DamageKind = "brute";
  /** armor flag: bullet, laser, energy, bomb */
  flag = "bullet";
  nodamage = false;
  /** The higher the number, the greater the bonus to dismembering. 0 will not dismember at all */
  dismemberment = 0;
  stun = 0;
  knockdown = 0;
  paralyze = 0;
  stamina = 0;
  stutter = 0;
  jitter = 0;
  eyeblur = 0;
  drowsy = 0;
  unconscious = 0;
  irradiate = 0;
  slur = 0;
  immobilize = 0;
  range = 50;
  speed = 0.8;
  hitsound: string | null = "sound/weapons/pierce.ogg";
  /** hitsound_wall: played on hitting a turf, louder than the hit itself */
  hitsoundWall: string | null = null;
  /** suppressed: only the one shot hears the hit */
  suppressed = false;
  /** impact_effect_type: the temp visual left where it hits */
  impactEffectType: unknown = null;
  /** hitscan: a beam that's there at once, leaving no impact effect */
  hitscan = false;
  /** force_hit: it can't be dodged or reflected */
  forceHit = false;
  /** temporary_unstoppable_movement: piercing through something this step only */
  temporaryUnstoppableMovement = false;
  /** fired_from: the gun (or whatever) it came out of */
  firedFrom: Atom | null = null;
  /** p_x/p_y: where in the clicked tile it was aimed, 16 for the centre */
  pX = 16;
  pY = 16;
  firer: Mob | null = null;
  /** ignore_source_check: it can hit whoever fired it (it came back through a portal) */
  ignoreSourceCheck = false;
  /** Step direction (unit vector, can be diagonal-ish) */
  vx = 0;
  vy = 0;
  fx = 0;
  fy = 0;
  defZone = "chest";
  /** Frozen in a timestop */
  paused = false;
  /** Tiles of movement owed, at one per `speed` deciseconds */
  stepBudget = 1;
  /** How many tiles travelled */
  travelled = 0;
  original: Atom | null = null;
  /** The turf it was fired from */
  starting: Turf | null = null;
  armourPenetration = 0;
  /** reflectable: REFLECT_NORMAL for beams and energy bolts a reflector turns back */
  reflectable = 0;
  /** /obj/item/projectile/temp: pulls the target's body temperature towards this */
  temperature = 0;
  /** ricochets: how many times it has bounced, up to ricochets_max, each with ricochet_chance */
  ricochets = 0;
  ricochetsMax = 2;
  ricochetChance = 30;
  /** decayedRange: the range it started with, cut by reflect_range_decrease on every bounce */
  decayedRange = 50;
  reflectRangeDecrease = 5;

  override initialize() {
    super.initialize();
    this.decayedRange = this.range;
  }

  /** check_ricochet() */
  checkRicochet() {
    return prob(this.ricochetChance);
  }
  /** check_ricochet_flag() */
  checkRicochetFlag(A: Atom) {
    return (A.flags1 & CHECK_RICOCHET_1) !== 0;
  }
  /** on_ricochet() */
  onRicochet(_A: Atom) {}

  /** Point the projectile at a BYOND angle (0 = north, clockwise) */
  setAngle(deg: number) {
    const r = (deg * Math.PI) / 180;
    this.vx = Math.sin(r);
    this.vy = Math.cos(r);
    this.turn = Math.round(deg);
  }
  get angle() {
    return ((Math.atan2(this.vx, this.vy) * 180) / Math.PI + 360) % 360;
  }

  /** preparePixelProjectile() without mouse params: from the source's turf, aimed at the target's */
  preparePixelProjectile(target: Atom, source: Atom, spread = 0) {
    const curloc = source.getTurf();
    const targloc = target.getTurf();
    if (!curloc) return;
    this.forceMove(curloc);
    this.fx = curloc.x;
    this.fy = curloc.y;
    this.starting = curloc;
    this.original = target;
    if (!targloc) {
      this.qdel();
      return;
    }
    this.setAngle((Math.atan2(targloc.x - curloc.x, targloc.y - curloc.y) * 180) / Math.PI + spread);
  }

  /** fire(): off from a turf at the target, `angleOffset` degrees clockwise off the line to it (preparePixelProjectile's spread) */
  fire(from: Turf, target: Atom, firer: Mob | null, angleOffset = 0) {
    const t = target.getTurf();
    if (!t) return;
    this.starting = from;
    this.firer = firer;
    this.original = target;
    this.defZone = firer?.zoneSelected ?? "chest";
    let dx = t.x - from.x;
    let dy = t.y - from.y;
    if (angleOffset) {
      const a = Math.atan2(dx, dy) + (angleOffset * Math.PI) / 180;
      const r = Math.hypot(dx, dy);
      dx = Math.sin(a) * r;
      dy = Math.cos(a) * r;
    }
    const len = Math.max(Math.abs(dx), Math.abs(dy)) || 1;
    this.vx = dx / len;
    this.vy = dy / len;
    this.fx = from.x;
    this.fy = from.y;
    this.turn = Math.round((Math.atan2(dx, dy) * 180) / Math.PI);
    this.forceMove(from);
    SSprojectiles.flying.add(this);
  }

  /** prehit(): just before hitting something; false lets it pass that target by */
  prehit(_target: Atom): boolean {
    return true;
  }

  /** on_hit(): the hit landed (blocked is the armour, 100 when a shield took it). A wall gets a dent, anything else
   *  that isn't living an impact effect; the living bleed, are told and logged */
  onHit(target: Atom, blocked = 0): BulletAct | false {
    // COMSIG_PROJECTILE_ON_HIT on what fired it
    if (this.firedFrom) world.events.emit("projectileOnHit", this.firedFrom, this.firer, target, this.angle);
    const targetLoca = target.getTurf();
    let hitx: number;
    let hity: number;
    if (target === this.original) {
      hitx = target.pixelX + this.pX - 16;
      hity = target.pixelY + this.pY - 16;
    } else {
      hitx = target.pixelX + rand(-8, 8);
      hity = target.pixelY + rand(-8, 8);
    }
    const impact = pathOf(this.impactEffectType);
    if (!this.nodamage && (this.damageType === "brute" || this.damageType === "fire") && targetLoca?.isType("/turf/closed/wall") && prob(75)) {
      if (impact && !this.hitscan) world.spawn(impact, targetLoca, { pixelX: hitx, pixelY: hity });
      (targetLoca as Turf & { addDent(denttype: number, x: number, y: number): void }).addDent(WALL_DENT_SHOT, hitx, hity);
      return BulletAct.Hit;
    }
    if (!(target instanceof Living)) {
      if (impact && !this.hitscan && targetLoca) world.spawn(impact, targetLoca, { pixelX: hitx, pixelY: hity });
      return BulletAct.Hit;
    }
    const L = target;
    // not completely blocked
    if (blocked !== 100) {
      if (this.damage && (L as Living & { bloodVolume?: number }).bloodVolume && this.damageType === "brute") {
        let splatterDir = this.dir;
        if (this.starting && targetLoca) splatterDir = dirTo(this.starting.x, this.starting.y, targetLoca.x, targetLoca.y);
        world.spawn(L.isType("/mob/living/carbon/alien") ? "/obj/effect/temp_visual/dir_setting/bloodsplatter/xenosplatter" : "/obj/effect/temp_visual/dir_setting/bloodsplatter", targetLoca, { dir: splatterDir });
        if (prob(33)) world.events.emit("addSplatterFloor", L, targetLoca, false);
      } else if (impact && !this.hitscan && targetLoca) world.spawn(impact, targetLoca, { pixelX: hitx, pixelY: hity });
      let organHitText = "";
      // to get the correct message info
      const limbHit = L.checkLimbHit(this.defZone);
      if (limbHit) organHitText = ` in the ${parseZone(limbHit)}`;
      if (this.suppressed) {
        this.playSound(this.hitsound, 5, true, -1);
        L.toChat(`<span class='userdanger'>You're shot by ${this.aName()}${organHitText}!</span>`);
      } else {
        if (this.hitsound) this.playSound(this.hitsound, this.volByDamage(), true, -1);
        L.visibleMessage(`<span class='danger'>${escapeHtml(L.name)} is hit by ${this.aName()}${organHitText}!</span>`, `<span class='userdanger'>You're hit by ${this.aName()}${organHitText}!</span>`, undefined, null, COMBAT_MESSAGE_RANGE);
      }
      L.onHit(this);
    }
    let reagentNote = "";
    const reagents = (this as { reagents?: Reagents | null }).reagents;
    if (reagents?.list.length) {
      reagentNote = " REAGENTS:";
      for (const R of reagents.list) reagentNote += `${R.name} (${R.volume})`;
    }
    if (this.firer instanceof Mob) log(LogCategory.Attack, `${this.firer.ckey ?? "npc"}/${this.firer.name} shot ${L.ckey ?? "npc"}/${L.name} with ${this.name}${reagentNote}`);
    else log(LogCategory.Attack, `${L.ckey ?? "npc"}/${L.name} has been shot by ${(this.firer as Atom | null)?.name ?? "nothing"} with ${this.name}`);
    return BulletAct.Hit;
  }

  /** vol_by_damage(): the hit sound gets louder with the damage */
  volByDamage() {
    // if the projectile doesn't do damage, play its hitsound at 50% volume
    return this.damage ? Math.max(30, Math.min(100, this.damage * 0.67)) : 50;
  }

  /** on_range(): ran out of range without hitting anything; the subsystem deletes it */
  onRange() {}
  /** Moved(): after each step */
  onStep() {}
  /** homing: re-aims at the target each step, turning at most this many degrees */
  homingTarget: Atom | null = null;
  homingTurnSpeed = 10;
  /** set_homing_target() */
  setHomingTarget(A: Atom | null) {
    this.homingTarget = A;
  }
  private homeIn() {
    const A = this.homingTarget;
    if (!A || A.destroyed || A.z !== this.z) return;
    const want = (Math.atan2(A.x - this.fx, A.y - this.fy) * 180) / Math.PI;
    const have = (Math.atan2(this.vx, this.vy) * 180) / Math.PI;
    let diff = ((want - have + 540) % 360) - 180;
    diff = Math.max(-this.homingTurnSpeed, Math.min(this.homingTurnSpeed, diff));
    const r = ((have + diff) * Math.PI) / 180;
    const len = Math.max(Math.abs(Math.sin(r)), Math.abs(Math.cos(r))) || 1;
    this.vx = Math.sin(r) / len;
    this.vy = Math.cos(r) / len;
  }

  /** Bump(): a ricochet if it can, otherwise a hit on the turf it ran into, the less accurately the further it came */
  override bump(A: Atom): boolean {
    const T = A.getTurf();
    if (this.checkRicochet() && this.checkRicochetFlag(A) && this.ricochets < this.ricochetsMax) {
      this.ricochets++;
      if (A.handleRicochet(this)) {
        this.onRicochet(A);
        this.ignoreSourceCheck = true;
        this.decayedRange = Math.max(0, this.decayedRange - this.reflectRangeDecrease);
        this.range = this.decayedRange;
        return true;
      }
    }
    // Get the distance between the turf shot from and the mob we hit and use that for the calculations
    const distance = T && this.starting ? Math.max(Math.abs(T.x - this.starting.x), Math.abs(T.y - this.starting.y)) : 0;
    // Lower accurancy/longer range tradeoff. 7 is a balanced number to use
    this.defZone = ranZone(this.defZone, Math.max(100 - 7 * distance, 5));
    if (A.isTurf() && this.hitsoundWall) {
      let volume = Math.max(0, Math.min(100, this.volByDamage() + 20));
      if (this.suppressed) volume = 5;
      this.playSound(this.hitsoundWall, volume, true, -1);
    }
    return this.processHit(T, this.selectTarget(T, A));
  }

  /** process_hit(): bullet_act() on the target; a pierce or a turf hit goes on to the next thing there */
  processHit(T: Turf | null, target: Atom | null, qdelSelf = ProcessHitQdel.None, hitSomething = false): boolean {
    const deleteNow = (q: ProcessHitQdel) => q === ProcessHitQdel.Force || (q === ProcessHitQdel.Self && !this.temporaryUnstoppableMovement && !(this.movementType & MovementType.Unstoppable));
    // We're done, nothing's left
    if (this.destroyed || !T || !target) {
      if (deleteNow(qdelSelf)) this.qdel();
      return hitSomething;
    }
    // Make sure we're never hitting it again
    this.permutated.add(target);
    // Hit whatever else we can since that didn't work
    if (!this.prehit(target)) return this.processHit(T, this.selectTarget(T), qdelSelf, hitSomething);
    world.events.emit("projectilePrehit", target, this);
    const result = target.bulletAct(this, this.defZone);
    if (result === BulletAct.ForcePierce) {
      if (!(this.movementType & MovementType.Unstoppable)) {
        this.temporaryUnstoppableMovement = true;
        this.movementType |= MovementType.Unstoppable;
      }
      // Hit whatever else we can since we're piercing through but we're still on the same tile
      return this.processHit(T, this.selectTarget(T), qdelSelf, true);
    } else if (result === BulletAct.Turf) {
      // We hit the turf but instead we're going to also hit something else on it
      return this.processHit(T, this.selectTarget(T), ProcessHitQdel.Self, true);
    }
    // Whether it hit or blocked, we're done!
    if (deleteNow(ProcessHitQdel.Self)) this.qdel();
    return true;
  }

  /** select_target(): the original if it's here, then what we ran into, then a mob, then a machine or structure, then
   *  the turf */
  selectTarget(T: Turf | null, target: Atom | null = null): Atom | null {
    if (!T) return null;
    if (this.original && T.contents.includes(this.original as Movable) && this.canHitTarget(this.original, this.permutated, true, true)) return this.original;
    if (target && this.canHitTarget(target, this.permutated, target === this.original, true)) return target;
    const mobs = T.contents.filter((M) => M instanceof Living && this.canHitTarget(M, this.permutated, M === this.original, true)) as Living[];
    if (mobs.length) {
      // lowest_buckled_mob()
      let M: Mob = pick(mobs);
      while (M.buckledTo instanceof Mob) M = M.buckledTo;
      return M;
    }
    const objs = T.contents.filter((O) => (O.isType("/obj/machinery") || O.isType("/obj/structure")) && this.canHitTarget(O, this.permutated, O === this.original, true));
    if (objs.length) return pick(objs);
    // Nothing else is here that we can hit, hit the turf if we haven't
    if (!this.permutated.has(T) && this.canHitTarget(T, this.permutated, T === this.original, true)) return T;
    return null;
  }

  /** can_hit_target(): on our turf and above the right layer; a mob that isn't the one aimed at has to be up and about */
  canHitTarget(target: Atom, passthrough: ReadonlySet<Atom> = this.permutated, directTarget = false, ignoreLoc = false): boolean {
    if (target.destroyed) return false;
    if (!this.ignoreSourceCheck && this.firer) {
      const M = this.firer;
      if (target === M || (target === M.loc && M.loc?.isType("/obj/mecha")) || M.buckledMobs.includes(target as Living) || (M instanceof Mob && M.buckledTo === target)) return false;
    }
    if (!ignoreLoc && this.loc !== target.loc) return false;
    if (passthrough.has(target)) return false;
    // This thing blocks projectiles, hit it regardless of layer/mob stuns/etc
    if (target.density) return true;
    if (!(target instanceof Living)) {
      if (target.layer < PROJECTILE_HIT_THRESHHOLD_LAYER) return false;
    } else if (!directTarget) {
      // If they're able to stand, use items or move, and they're not in soft crit, they can't dodge projectiles passing over
      if (!(target.mobilityItem || !target.lying || target.mobilityMove) || target.stat !== Stat.Conscious) return false;
    }
    return true;
  }

  /** One step along the line, as pixel_move() and Range() take it. Returns false when it's done */
  stepOnce(): boolean {
    const here = this.getTurf();
    if (!here) return false;
    if (this.homingTarget) this.homeIn();
    this.fx += this.vx;
    this.fy += this.vy;
    const T = world.turfAt(Math.round(this.fx), Math.round(this.fy), here.z);
    if (!T) {
      this.qdel();
      return false;
    }
    this.travelled++;
    if (T !== here) this.projectileMove(T, here);
    if (this.destroyed) return false;
    return this.rangeStep();
  }

  /** Range(): one tile less to go, and on_range() once it's out. Returns false when it's done */
  rangeStep(): boolean {
    this.range--;
    if (this.range <= 0 && this.loc) {
      this.onRange();
      return false;
    }
    return !this.destroyed;
  }

  /** step_towards() for a projectile: turf/Exit() and turf/Enter() with their bumps, UNSTOPPABLE ones passing through
   *  what they bump, then Move()'s hit on the original once it's here */
  private projectileMove(T: Turf, here: Turf) {
    const unstoppable = () => (this.movementType & MovementType.Unstoppable) !== 0;
    // turf/Exit()
    for (const thing of [...here.contents]) {
      if (thing === this) continue;
      if (!thing.checkExit(this, T)) {
        if (thing.flags1 & ON_BORDER_1) this.bump(thing);
        if (!unstoppable()) return;
      }
      if (this.destroyed) return;
    }
    // turf/Enter()
    let firstbump: Atom | null = null;
    const canPassSelf = T.canPass(this, T, here);
    if (canPassSelf || unstoppable()) {
      for (const thing of [...T.contents]) {
        if (this.destroyed) return;
        if (thing === this) continue;
        if (!thing.canPass(this, T, here)) {
          if (this.destroyed) return;
          if (unstoppable()) {
            this.bump(thing);
            continue;
          }
          if (!firstbump || ((thing.layer > firstbump.layer || thing.flags1 & ON_BORDER_1) && !(firstbump.flags1 & ON_BORDER_1))) firstbump = thing;
        }
      }
    }
    if (this.destroyed) return;
    // Even if mover is unstoppable they need to bump us
    if (!canPassSelf) firstbump = T;
    if (firstbump) {
      this.bump(firstbump);
      if (!unstoppable() || this.destroyed) return;
    }
    this.glideMs = 40;
    this.setLoc(T, true);
    // Move()
    if (this.temporaryUnstoppableMovement) {
      this.temporaryUnstoppableMovement = false;
      this.movementType &= ~MovementType.Unstoppable;
    }
    if (this.original && this.canHitTarget(this.original, this.permutated, true)) this.bump(this.original);
    if (this.destroyed) return;
    this.onStep();
  }

  /** Crossed(): a mob moving on a tile with a projectile is hit by it */
  override crossed(AM: Movable, oldLoc: Atom | null) {
    super.crossed(AM, oldLoc);
    if (AM instanceof Living && !(this.passFlags & PASSMOB) && this.canHitTarget(AM, this.permutated, AM === this.original)) this.bump(AM);
  }

  /** permutated: what it has already hit, never to be hit again */
  readonly permutated = new Set<Atom>();
}

/** /obj/item/projectile/temp: the freeze and heat beams */
export class TempProjectile extends Projectile {
  override type = "/obj/item/projectile/temp";
  override temperature = 100;
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    // the new body temperature is adjusted by 100-blocked % of the delta between body temperature and the bullet's effect temperature
    if (target instanceof Living) target.adjustBodytemperature(((100 - blocked) / 100) * (this.temperature - target.bodytemperature));
    return r;
  }
}
/** /obj/item/projectile/temp/cryo: freezes over the tile where it runs out */
export class CryoProjectile extends TempProjectile {
  override type = "/obj/item/projectile/temp/cryo";
  override onRange() {
    const T = this.getTurf();
    if (T?.isType("/turf/open")) gasHooks.freonAct?.(T);
    super.onRange();
  }
}

/** process_hit()'s qdel_self */
const enum ProcessHitQdel {
  None = 0,
  /** Delete if we're not UNSTOPPABLE flagged non-temporarily */
  Self = 1,
  /** Pass through */
  DoNotQdel = 2,
  /** Force deletion */
  Force = 3,
}

class ProjectileSubsystem extends Subsystem {
  override name = "projectiles";
  override wait = 0.5;
  override priority = 24;
  flying = new Set<Projectile>();
  override fire() {
    for (const p of [...this.flying]) {
      if (p.paused) continue;
      // process(): a tile for every `speed` deciseconds that have passed (pixel_move, one tile per move)
      p.stepBudget += this.wait / Math.max(0.05, p.speed);
      let alive = true;
      while (alive && p.stepBudget >= 1) {
        p.stepBudget--;
        alive = p.stepOnce();
      }
      if (!alive || p.destroyed) {
        this.flying.delete(p);
        p.addTimer(() => p.qdel(), 1);
      }
    }
  }
}
export const SSprojectiles = Master.add(new ProjectileSubsystem());
combatHooks.fireProjectile = (type, from, target, firer) => fireProjectile(type, from, target, firer);

/** spawn a projectile of a type and send it at something */
export function fireProjectile(type: string, from: Turf, target: Atom, firer: Mob | null, spread = 0): Projectile | null {
  if (!typeExists(type)) return null;
  const p = world.spawn<Projectile>(type, null);
  let tgt: Atom = target;
  if (spread) {
    const t = target.getTurf();
    if (t) tgt = world.turfAt(t.x + rand(-spread, spread), t.y + rand(-spread, spread), t.z) ?? target;
  }
  p.fire(from, tgt, firer);
  return p;
}

// ---- guns ----
/** How far and fast a brain blown out flies */
const BRAINS_BLOWN_THROW_RANGE = 3;
const BRAINS_BLOWN_THROW_SPEED = 1;
/** A casing's BB: the projectile it fires */
export function projectilePathOf(casing: string): string | null {
  const projType = resolvedVars(casing).projectileType as { $type?: string } | string | null | undefined;
  const path = typeof projType === "string" ? projType : (projType?.$type ?? null);
  return path && typeExists(path) ? path : null;
}
export class Gun extends Item {
  override type = "/obj/item/gun";
  fireSound = "gunshot";
  fireSoundVolume = 50;
  dryFireSound = "sound/weapons/gun_dry_fire.ogg";
  fireDelay = 0;
  burstSize = 1;
  spread = 0;
  recoil = 0;
  suppressed: Item | null = null;
  lastFire = 0;
  /** true for automatic weapons, we treat them like semi with burst */
  automatic = 0;
  override triggerGuard = TRIGGER_GUARD_NORMAL;
  /** weapon_weight: WEAPON_LIGHT 1 (can be dual wielded), WEAPON_MEDIUM 2, WEAPON_HEAVY 3 (needs both hands) */
  weaponWeight = 1;
  /** clumsy_check: clumsy people shoot themselves in the foot with it (laser tag guns turn it off) */
  clumsyCheck = true;
  /** The firing pin. Starts as the type's default pin path from the typetree, made into a real pin on initialize */
  pin: (Item & { pinAuth(u: Mob): boolean; authFail(u: Mob): void }) | null = null;

  override initialize() {
    super.initialize();
    // gun/Initialize(): pin = new pin(src)
    const raw = this.pin as unknown;
    const path = typeof raw === "string" ? raw : (raw as { $type?: string } | null)?.$type ?? null;
    this.pin = null;
    if (path && typeExists(path)) this.pin = world.spawn(path, this) as Gun["pin"];
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.pin ? `It has a ${escapeHtml(this.pin.name)} installed.` : "It doesn't have a <b>firing pin</b> installed, and won't fire.");
    return l;
  }
  /** gun/unlock(): a plain firing pin in place of whatever it had (summon guns, admins) */
  unlock() {
    this.pin?.qdel();
    this.pin = world.spawn("/obj/item/firing_pin", this) as Gun["pin"];
  }
  /** handle_pins() */
  handlePins(user: Mob): boolean {
    if (this.pin) {
      if (this.pin.pinAuth(user) || this.pin.objFlags & 1) return true;
      this.pin.authFail(user);
      return false;
    }
    user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s trigger is locked. This weapon doesn't have a firing pin installed!</span>`);
    return false;
  }
  /** can_trigger_gun(): fingers that fit, a willingness to shoot, and the pin's say */
  canTriggerGun(user: Mob): boolean {
    if (user instanceof Living && !user.canUseGuns(this)) return false;
    if (user instanceof Living && user.hasTrait(Trait.Pacifism) && this.harmful()) {
      user.toChat("<span class='warning'>You don't want to risk harming anyone!</span>");
      return false;
    }
    return this.handlePins(user);
  }

  /** What to shoot next (null = click, empty) */
  nextShot(): string | null {
    return null;
  }
  afterShot() {}
  /** Called on each projectile as it leaves the barrel (the kinetic accelerator's modkits) */
  modifyProjectile(_p: Projectile) {}

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (proximity && !(target instanceof Living)) return; // Shooting the table next to you is silly
    if (proximity && user.intent !== Intent.Harm && target instanceof Living) return; // Point blank only on harm
    this.shoot(target, user);
  }

  override attack(target: Mob, user: Mob) {
    // Point blank shots on harm intent, otherwise pistol whip
    if (user.intent === Intent.Harm) {
      this.shoot(target, user);
      return;
    }
    super.attack(target, user);
  }

  /** afterattack(): the trigger checks, the clumsy check, heavy guns taking both hands, and a light gun in the
   * other hand firing too (dual wielding) */
  shoot(target: Atom, user: Mob, bonusSpread = 0, akimbo = false) {
    const now = Date.now();
    if (now - this.lastFire < this.fireDelay * 100 + 200) return;
    if (!this.canTriggerGun(user)) return;
    const from = user.getTurf();
    if (!from) return;
    // clumsy people shoot themselves in the foot 40% of the time
    if (!akimbo && this.clumsyCheck && user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(40)) {
      user.toChat(`<span class='userdanger'>You shoot yourself in the foot with ${escapeHtml(this.name)}!</span>`);
      this.shootPointBlank(user, pick(["l_leg", "r_leg"]));
      user.dropItem(this);
      return;
    }
    if (!akimbo && this.weaponWeight >= 3 && user.getInactiveHeld()) {
      user.toChat(`<span class='warning'>You need both hands free to fire ${escapeHtml(this.name)}!</span>`);
      return;
    }
    if (!akimbo && user.intent === Intent.Harm && user.isType("/mob/living/carbon/human")) {
      let extra = 0;
      let n = 0;
      for (const g of user.held) {
        if (!(g instanceof Gun) || g === this || g.weaponWeight >= 2) continue;
        if (!g.canTriggerGun(user)) continue;
        // bonus_spread += 24 * weapon_weight (degrees, about two tiles at range here)
        extra += 2 * g.weaponWeight;
        n++;
        const spread = extra;
        g.addTimer(() => user.held.includes(g) && g.shoot(target, user, spread, true), n);
      }
      bonusSpread += extra;
    }
    this.lastFire = now;
    user.changeNextMove(4);
    this.processFire(target, user, from, bonusSpread);
  }
  /** process_fire() at the shooter themselves: no flight, the shot lands where it's aimed */
  shootPointBlank(user: Living, zone: string) {
    const shot = this.nextShot();
    if (!shot) return;
    const casing = resolvedVars(shot);
    const projType = (casing.projectileType as { $type?: string } | string | null);
    const path = typeof projType === "string" ? projType : projType?.$type;
    if (!path || !typeExists(path)) return;
    const p = world.spawn<Projectile>(path, user.getTurf());
    p.firer = user;
    p.original = user;
    p.defZone = zone;
    // process_hit() on the user's own turf
    p.processHit(user.getTurf(), user);
    if (!p.destroyed) p.qdel();
    const snd = (casing.fireSound as string) || this.fireSound;
    this.playSound(snd, this.fireSoundVolume, true);
    this.afterShot();
    this.updateIcon();
  }
  processFire(target: Atom, user: Mob, from: Turf, bonusSpread: number) {
    let fired = 0;
    for (let i = 0; i < Math.max(1, this.burstSize); i++) {
      const shot = this.nextShot();
      if (!shot) break;
      const casing = resolvedVars(shot);
      const projType = (casing.projectileType as any)?.$type ?? casing.projectileType;
      const pellets = Number(casing.pellets ?? 1);
      for (let p = 0; p < pellets; p++) {
        // TRAIT_POOR_AIM adds 25 degrees of bonus spread in the original, about two tiles at range here
        const poorAim = user instanceof Living && user.hasTrait(Trait.PoorAim) ? 2 : 0;
        if (typeof projType !== "string") continue;
        const proj = fireProjectile(projType, from, target, user, this.spread + bonusSpread + (pellets > 1 ? 1 : 0) + Number(casing.variance ?? 0) / 25 + poorAim);
        if (proj) {
          // ready_proj(): what fired it, and whether it was quiet
          proj.firedFrom = this;
          proj.suppressed = !!this.suppressed;
          this.modifyProjectile(proj);
        }
      }
      const snd = (casing.fireSound as string) || this.fireSound;
      this.playSound(this.suppressed ? "sound/weapons/gunshot_silenced.ogg" : snd, this.suppressed ? 10 : this.fireSoundVolume, true);
      this.afterShot();
      fired++;
    }
    if (!fired) {
      this.playSound(this.dryFireSound, 30, true);
      user.toChat("<span class='danger'>*click*</span>");
      return;
    }
    if (!this.suppressed) user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} fires ${escapeHtml(this.name)}!</span>`, undefined, "<span class='danger'>You hear a gunshot!</span>", null);
    if (this.recoil && user instanceof Living) world.fx({ kind: "shake", duration: 100 }, user);
    this.updateIcon();
    user.updateInhands();
    SSblackbox.recordFeedback(FeedbackType.Tally, "gun_fired", 1, this.type);
  }

  harmful() {
    return true;
  }
}

export class EnergyGun extends Gun {
  override type = "/obj/item/gun/energy";
  cellType = "/obj/item/stock_parts/cell";
  cell: Cell | null = null;
  ammoType: string[] = ["/obj/item/ammo_casing/energy"];
  select = 0;
  modifystate = 0;
  selfcharge = 0;
  chargeSections = 4;
  canCharge = true;
  override fireSound = "sound/weapons/laser.ogg";

  override initialize() {
    super.initialize();
    this.cell = create<Cell>(this.cellType);
    world.register(this.cell);
    this.cell.forceMove(this);
    this.cell.initialize();
    this.select = 0;
    this.updateIcon();
    if (this.selfcharge) world.events.on("selfchargeTick", () => this.cell?.give(100));
  }

  current() {
    return this.ammoType[this.select] ?? null;
  }

  eCost() {
    const c = this.current();
    return c ? Number(resolvedVars(c).eCost ?? 100) : 100;
  }

  override nextShot() {
    const c = this.current();
    if (!c || !this.cell || !this.cell.use(this.eCost())) return null;
    return c;
  }

  override harmful() {
    const c = this.current();
    return c ? resolvedVars(c).harmful !== false : true;
  }

  override attackSelf(user: Mob) {
    if (this.ammoType.length < 2) return;
    this.select = (this.select + 1) % this.ammoType.length;
    const name = String(resolvedVars(this.current()!).selectName ?? "fire");
    user.toChat(`<span class='notice'>${escapeHtml(this.name)} is now set to ${escapeHtml(name)}.</span>`);
    this.playSound("sound/weapons/empty.ogg", 100, true);
    this.updateIcon();
    user.updateInhands();
  }

  override buildOverlays() {
    const o = [];
    if (!this.cell) return [];
    const ratio = Math.ceil((this.cell.charge / this.cell.maxcharge) * this.chargeSections);
    const base = this.iconState;
    const mode = this.modifystate ? `_${String(resolvedVars(this.current() ?? "").selectName ?? "")}` : "";
    for (let i = 1; i <= ratio; i++) o.push({ icon: this.icon, state: `${base}_charge${mode}`, px: (i - 1) * 2, layer: 0.1 * i });
    return o;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.cell) l.push(`It has ${Math.floor(this.cell.charge / this.eCost())} shot(s) remaining.`);
    return l;
  }

  /** can_shoot(): enough charge for the selected shot */
  canShoot() {
    return !!this.cell && this.cell.charge >= this.eCost();
  }

  /** ignition_effect(): a burning shot lights it; a harmless one does nothing, and any other destroys it */
  override ignitionEffect(A: Atom, user: Mob): string {
    const casing = this.current();
    if (!this.canShoot() || !casing) {
      // shoot_with_empty_chamber() with nobody to tell
      this.playSound(this.dryFireSound, 30, true);
      return "";
    }
    const bb = projectilePathOf(casing);
    if (!bb) return "";
    const P = resolvedVars(bb) as { nodamage?: unknown; damage?: unknown; damageType?: unknown; hitsound?: unknown };
    const fireSound = String(resolvedVars(casing).fireSound ?? this.fireSound);
    const hitsound = typeof P.hitsound === "string" ? P.hitsound : null;
    const damageType = String(P.damageType ?? "brute");
    const sounds = () => {
      user.playSound(fireSound, 50, true);
      if (hitsound) user.playSound(hitsound, 50, true);
      this.cell?.use(this.eCost());
    };
    if (P.nodamage || !Number(P.damage) || damageType === "stamina") {
      user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} tries to light ${pTheir(user)} ${escapeHtml(A.name)} with ${escapeHtml(this.name)}, but it doesn't do anything. Dumbass.</span>`);
      sounds();
      return "";
    }
    if (damageType !== "fire") {
      user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} tries to light ${pTheir(user)} ${escapeHtml(A.name)} with ${escapeHtml(this.name)}, but only succeeds in utterly destroying it. Dumbass.</span>`);
      sounds();
      A.qdel();
      return "";
    }
    sounds();
    return `<span class='danger'>${escapeHtml(user.name)} casually lights their ${escapeHtml(A.name)} with ${escapeHtml(this.name)}. Damn.</span>`;
  }

  /** suicide_act(): in the mouth, the face melts off; let go of it on the way and they choke */
  override async suicideAct(user: Mob): Promise<SuicideDamage> {
    if (user instanceof Living && this.canShoot() && this.canTriggerGun(user) && user instanceof Carbon && getBodypart(user, "head")) {
      user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} is putting the barrel of ${escapeHtml(this.name)} in ${pTheir(user)} mouth.  It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
      await new Promise<void>((r) => this.addTimer(r, 25));
      if (user.isHolding(this)) {
        user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} melts ${pTheir(user)} face off with ${escapeHtml(this.name)}!</span>`);
        this.loc?.playSound(this.fireSound, 50, true, -1);
        this.cell?.use(this.eCost());
        this.updateIcon();
        return SuicideDamage.Fire;
      }
      user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} panics and starts choking to death!</span>`);
      return SuicideDamage.Oxy;
    }
    user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} is pretending to melt ${pTheir(user)} face off with ${escapeHtml(this.name)}! It looks like ${pTheyre(user)} trying to commit suicide!</b></span>`);
    this.playSound(this.dryFireSound, 30, true);
    return SuicideDamage.Oxy;
  }
}

export class AmmoBox extends Item {
  override type = "/obj/item/ammo_box";
  ammoType = "/obj/item/ammo_casing";
  maxAmmo = 7;
  caliber: string | null = null;
  rounds: string[] = [];
  override initialize() {
    super.initialize();
    for (let i = 0; i < this.maxAmmo; i++) this.rounds.push(this.ammoType);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`There are ${this.rounds.length} round${this.rounds.length === 1 ? "" : "s"} left!`);
    return l;
  }
}

export class BallisticGun extends Gun {
  override type = "/obj/item/gun/ballistic";
  magType = "/obj/item/ammo_box/magazine/m10mm";
  magazine: AmmoBox | null = null;
  chambered: string | null = null;
  spawnMag = true;
  internalMagazine = false;
  loadSound = "gun_insert_full_magazine";
  ejectSound = "gun_remove_empty_magazine";
  rackSound = "gun_slide_lock";

  override initialize() {
    super.initialize();
    if (this.spawnMag && typeExists(this.magType)) {
      this.magazine = create<AmmoBox>(this.magType);
      world.register(this.magazine);
      this.magazine.forceMove(this);
      this.magazine.initialize();
      this.chambered = this.magazine.rounds.pop() ?? null;
    }
    this.internalMagazine = this.isType("/obj/item/gun/ballistic/revolver") || this.isType("/obj/item/gun/ballistic/shotgun") || this.isType("/obj/item/gun/ballistic/rifle");
  }

  /** suicide_act(): a live round in the mouth blows the brain out across the room; without one they pretend */
  override async suicideAct(user: Mob): Promise<SuicideDamage> {
    const B = user instanceof Carbon ? (user.contents.find((c) => c.isType("/obj/item/organ/brain") && (c as Organ).owner === user) as Organ | undefined) : undefined;
    const projectile = this.chambered ? projectilePathOf(this.chambered) : null;
    if (B && projectile && this.canTriggerGun(user) && !resolvedVars(projectile).nodamage && user instanceof Carbon) {
      user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} is putting the barrel of ${escapeHtml(this.name)} in ${pTheir(user)} mouth.  It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
      await new Promise<void>((r) => this.addTimer(r, 25));
      if (user.isHolding(this)) {
        const T = user.getTurf();
        this.shootPointBlank(user, "head");
        user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} blows ${pTheir(user)} brain${pS(user)} out with ${escapeHtml(this.name)}!</span>`);
        const target = rangedTarget(user, turnDir(user.dir, 180), BRAINS_BLOWN_THROW_RANGE);
        B.remove(user);
        B.forceMove(T);
        B.throwAt(target, BRAINS_BLOWN_THROW_RANGE, BRAINS_BLOWN_THROW_SPEED, null, true, false, () => world.spawn("/obj/effect/gibspawner/generic", B.getTurf(), { sourceMob: user }));
        return SuicideDamage.Brute;
      }
      user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} panics and starts choking to death!</span>`);
      return SuicideDamage.Oxy;
    }
    user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} is pretending to blow ${pTheir(user)} brain${pS(user)} out with ${escapeHtml(this.name)}! It looks like ${pTheyre(user)} trying to commit suicide!</b></span>`);
    this.playSound(this.dryFireSound, 30, true);
    return SuicideDamage.Oxy;
  }

  override nextShot() {
    const c = this.chambered;
    if (!c) return null;
    this.chambered = this.magazine?.rounds.pop() ?? null;
    return c;
  }

  override attackBy(item: Item, user: Mob) {
    if (item instanceof AmmoBox) {
      if (this.internalMagazine || item.isType("/obj/item/ammo_box/a357") || item.isType("/obj/item/ammo_box/c38") || item.isType("/obj/item/ammo_box/a762")) {
        // Speedloaders / stripper clips: move rounds in
        const space = (this.magazine ? this.magazine.maxAmmo - this.magazine.rounds.length : 0) + (this.chambered ? 0 : 1);
        let n = 0;
        while (n < space && item.rounds.length) {
          const r = item.rounds.pop()!;
          if (!this.chambered) this.chambered = r;
          else this.magazine?.rounds.push(r);
          n++;
        }
        if (n) user.toChat(`<span class='notice'>You load ${n} shell${n === 1 ? "" : "s"} into ${escapeHtml(this.name)}.</span>`);
        this.playSound("sound/weapons/bulletinsert.ogg", 60, true);
        return true;
      }
      if (this.magazine) {
        user.toChat("<span class='warning'>There's already a magazine in it!</span>");
        return true;
      }
      if (!item.isType(this.magType) && (item as AmmoBox).caliber !== (create<AmmoBox>(this.magType) as AmmoBox).caliber) {
        user.toChat("<span class='warning'>That magazine doesn't fit!</span>");
        return true;
      }
      if (!user.transferItemTo(item, this)) return true;
      this.magazine = item;
      this.playSound(this.loadSound, 40, true);
      if (!this.chambered) this.chambered = this.magazine.rounds.pop() ?? null;
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }

  override attackSelf(user: Mob) {
    if (this.internalMagazine) {
      // pump/rack: chamber the next round
      if (!this.chambered && this.magazine?.rounds.length) this.chambered = this.magazine.rounds.pop()!;
      this.playSound(this.rackSound, 60, true);
      return;
    }
    if (!this.magazine) {
      this.playSound(this.rackSound, 60, true);
      return;
    }
    const mag = this.magazine;
    this.magazine = null;
    mag.forceMove(user.getTurf());
    user.putInHands(mag);
    this.playSound(this.ejectSound, 40, true);
    user.toChat(`<span class='notice'>You pull the magazine out of ${escapeHtml(this.name)}.</span>`);
    this.updateIcon();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`It has ${(this.magazine?.rounds.length ?? 0) + (this.chambered ? 1 : 0)} round${(this.magazine?.rounds.length ?? 0) + (this.chambered ? 1 : 0) === 1 ? "" : "s"} remaining.`);
    return l;
  }
}

// ---- stun baton ----
/** /obj/item/melee/baton (stunbaton.dm): on, it paralyzes whoever it touches, as long as its cell holds out */
export class StunBaton extends Item {
  override type = "/obj/item/melee/baton";
  stunforce = 140;
  status = 0;
  cell: Cell | null = null;
  hitcost = 1000;
  /** The chance a thrown baton that's on stuns whoever it hits */
  throwHitChance = 35;
  /** The cell it starts with, if any */
  preloadCellType: string | null = null;

  override initialize() {
    super.initialize();
    if (this.preloadCellType) {
      if (!this.preloadCellType.startsWith("/obj/item/stock_parts/cell") || !typeExists(this.preloadCellType)) {
        log(LogCategory.Game, `${this.name} at ${this.x},${this.y},${this.z} had an invalid preload_cell_type: ${this.preloadCellType}.`);
      } else {
        this.cell = world.spawn<Cell>(this.preloadCellType, this);
      }
    }
    this.updateIcon();
  }

  getCell(): Cell | null {
    return this.cell;
  }

  /** suicide_act() */
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} is putting the live ${escapeHtml(this.name)} in ${pTheir(user)} mouth! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    return SuicideDamage.Fire;
  }

  /** throw_impact(): a live baton can stun a carbon it hits */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    const caught = super.throwImpact(hit, TT);
    if (this.status && prob(this.throwHitChance) && hit instanceof Carbon) this.batonStun(hit, null);
    return caught;
  }

  /** deductcharge(): whether there was the charge to use. Below the cost of a hit, it turns off */
  deductCharge(amount: number): boolean {
    if (!this.cell) {
      return false;
    }
    const used = this.cell.use(amount);
    if (this.status && this.cell.charge < this.hitcost) {
      // we're below minimum, turn off
      this.status = 0;
      this.updateIcon();
      this.playSound("sparks", 75, true, -1);
    }
    return used;
  }

  override updateIconState() {
    const base = String(initial(this.type, "icon_state") ?? this.iconState);
    this.iconState = this.status ? `${base}_active` : !this.cell ? `${base}_nocell` : base;
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.cell) {
      out.push(`<span class='notice'>\The ${escapeHtml(this.name)} is ${Math.round(this.cell.percent())}% charged.</span>`);
    } else {
      out.push(`<span class='warning'>\The ${escapeHtml(this.name)} does not have a power source installed.</span>`);
    }
    return out;
  }

  override attackBy(W: Item, user: Mob): boolean | Promise<boolean> {
    if (W instanceof Cell) {
      if (this.cell) {
        user.toChat(`<span class='notice'>${escapeHtml(this.name)} already has a cell.</span>`);
      } else {
        if (W.maxcharge < this.hitcost) {
          user.toChat(`<span class='notice'>${escapeHtml(this.name)} requires a higher capacity cell.</span>`);
          return true;
        }
        user.unequip(W, true);
        W.forceMove(this);
        this.cell = W;
        user.toChat(`<span class='notice'>You install a cell in ${escapeHtml(this.name)}.</span>`);
        this.updateIcon();
      }
      return true;
    }
    if (W.toolBehaviour === "screwdriver") {
      if (this.cell) {
        this.cell.updateIcon();
        this.cell.forceMove(this.getTurf());
        this.cell = null;
        user.toChat(`<span class='notice'>You remove the cell from ${escapeHtml(this.name)}.</span>`);
        this.status = 0;
        this.updateIcon();
      }
      return true;
    }
    return super.attackBy(W, user);
  }

  override attackSelf(user: Mob) {
    if (this.cell && this.cell.charge > this.hitcost) {
      this.status = this.status ? 0 : 1;
      user.toChat(`<span class='notice'>${escapeHtml(this.name)} is now ${this.status ? "on" : "off"}.</span>`);
      this.playSound("sparks", 75, true, -1);
    } else {
      this.status = 0;
      if (!this.cell) {
        user.toChat(`<span class='warning'>${escapeHtml(this.name)} does not have a power source!</span>`);
      } else {
        user.toChat(`<span class='warning'>${escapeHtml(this.name)} is out of charge.</span>`);
      }
    }
    this.updateIcon();
    addFingerprint(this, user);
  }

  override attack(M: Mob, user: Mob) {
    if (this.status && user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(50)) {
      user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} accidentally hits ${pThem(user)}self with ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>You accidentally hit yourself with ${escapeHtml(this.name)}!</span>`);
      user.paralyze(this.stunforce * 3);
      this.deductCharge(this.hitcost);
      return;
    }
    if (M.isType("/mob/living/silicon/robot")) {
      super.attack(M, user);
      return;
    }
    if (M instanceof Human && user instanceof Human && martialCounterHook.check?.(this, M, user)) {
      return;
    }
    if (user.intent !== Intent.Harm) {
      if (this.status) {
        if (M instanceof Living && this.batonStun(M, user)) {
          user.doAttackAnimation(M, this);
          return;
        }
      } else {
        M.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} has prodded ${escapeHtml(M.name)} with ${escapeHtml(this.name)}. Luckily it was off.</span>`, `<span class='warning'>${escapeHtml(user.name)} has prodded you with ${escapeHtml(this.name)}. Luckily it was off</span>`, undefined, M);
      }
    } else {
      if (this.status && M instanceof Living) {
        this.batonStun(M, user);
      }
      super.attack(M, user);
    }
  }

  /** baton_stun(): blocked by a shield, or out of charge, it does nothing */
  batonStun(L: Living, user: Mob | null): boolean {
    if (L instanceof Human && L.checkShields(this, 0, `${user ? user.name : "someone"}'s ${this.name}`, "melee")) { // No message; check_shields() handles that
      L.playSound("sound/weapons/genhit.ogg", 50, true);
      return false;
    }
    const robot = this.loc?.isType("/mob/living/silicon/robot") ? (this.loc as Mob & { cell?: Cell | null }) : null;
    if (robot) {
      if (!robot.cell?.use(this.hitcost)) {
        return false;
      }
    } else if (!this.deductCharge(this.hitcost)) {
      return false;
    }
    L.paralyze(this.stunforce);
    L.stuttering = Math.max(L.stuttering, this.stunforce);
    world.events.emit("minorShock", L);
    if (user) {
      L.lastAttacker = user.ckey;
      L.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} has stunned ${escapeHtml(L.name)} with ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} has stunned you with ${escapeHtml(this.name)}!</span>`, undefined, L);
      log(LogCategory.Attack, `${user.ckey}/${user.name} stunned ${L.ckey ?? "npc"}/${L.name} with ${this.name}`);
    }
    this.playSound("sound/weapons/egloves.ogg", 50, true, -1);
    return true;
  }

  override empAct(severity: number): void {
    super.empAct(severity);
    this.deductCharge(1000 / severity);
  }
}

/** check_martial_counter(), filled in by the martial arts, which load after the weapons */
export const martialCounterHook: { check: ((weapon: Item, target: Human, user: Human) => boolean) | null } = { check: null };

/** /obj/item/melee/baton/cattleprod: an improvised baton. Its igniter has to spark for it to stun */
export class Cattleprod extends StunBaton {
  override type = "/obj/item/melee/baton/cattleprod";
  private sparkler: Igniter | null = null;

  override initialize() {
    super.initialize();
    this.sparkler = world.spawn<Igniter>("/obj/item/assembly/igniter", this);
  }

  override batonStun(L: Living, user: Mob | null): boolean {
    if (this.sparkler?.activate()) {
      return super.batonStun(L, user);
    }
    return false;
  }

  /** A bluespace crystal on the end, with no cell in it, makes a teleprod */
  override attackBy(I: Item, user: Mob): boolean | Promise<boolean> {
    if (I.isType("/obj/item/stack/ore/bluespace_crystal")) {
      if (!this.cell) {
        const S = world.spawn<Item>("/obj/item/melee/baton/cattleprod/teleprod", user.getTurf());
        user.unequip(this, true);
        this.qdel();
        (I as Item & { use(n: number): boolean }).use(1);
        user.putInHands(S);
        user.toChat("<span class='notice'>You place the bluespace crystal firmly into the igniter.</span>");
      } else {
        user.visibleMessage("<span class='warning'>You can't put the crystal onto the stunprod while it has a power cell installed!</span>");
      }
      return true;
    }
    return super.attackBy(I, user);
  }
}

/** /obj/item/melee/baton/cattleprod/teleprod (teleprod.dm): whoever it stuns ends up somewhere nearby */
export class Teleprod extends Cattleprod {
  override type = "/obj/item/melee/baton/cattleprod/teleprod";

  override attack(M: Mob, user: Mob) {
    super.attack(M, user);
    if (this.status && user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(50)) {
      user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} accidentally hits ${pThem(user)}self with ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>You accidentally hit yourself with ${escapeHtml(this.name)}!</span>`);
      const T = user.getTurf();
      const teleported = !!T && doTeleport(user, T, { precision: 50, channel: TELEPORT_CHANNEL_BLUESPACE }); // honk honk
      world.events.emit("minorShock", user);
      user.paralyze(this.stunforce * 3);
      this.deductCharge(teleported ? this.hitcost : this.hitcost / 4);
      return;
    }
    if (this.status && M instanceof Living && !M.anchored) {
      world.events.emit("minorShock", M);
      const T = M.getTurf();
      if (T) {
        doTeleport(M, T, { precision: 15, channel: TELEPORT_CHANNEL_BLUESPACE });
      }
    }
  }
}

// ---- restraints ----
export class Handcuffs extends Item {
  override type = "/obj/item/restraints/handcuffs";
  override breakouttime = 600;
  cuffSound = "sound/weapons/handcuffs.ogg";
  /** Zipties and cable break when removed */
  trashtype: string | null = null;
  override async attack(target: Mob, user: Mob) {
    if (!(target instanceof Carbon) || target.handcuffed) return;
    if (user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(50)) {
      user.toChat("<span class='warning'>Uh... how do those things work?!</span>");
      return;
    }
    target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} is trying to put ${escapeHtml(this.name)} on ${escapeHtml(target.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} is trying to put ${escapeHtml(this.name)} on you!</span>`, undefined, target);
    this.playSound(this.cuffSound, 30, true, -2);
    if (!(await user.doMob(target, 30)) || target.handcuffed || !(target instanceof Human)) return;
    if (!user.isHolding(this)) return;
    user.unequip(this, true);
    target.equipToSlot(this, "handcuffed", true);
    target.dropAllHeld();
    target.stopPulling();
    user.toChat(`<span class='notice'>You handcuff ${escapeHtml(target.name)}.</span>`);
    SSblackbox.recordFeedback(FeedbackType.Tally, "handcuffs", 1, this.type);
    log(LogCategory.Attack, `${user.ckey}/${user.name} handcuffed ${target.ckey ?? "npc"}/${target.name}`);
  }
}

/** Bolas (handcuffs.dm): thrown at someone, they wrap around their legs */
export class Bola extends Item {
  override type = "/obj/item/restraints/legcuffs/bola";
  override breakouttime = 35;
  knockdown = 0;
  override throwAt(target: Atom | null, range: number, speed: number, thrower: Atom | null = null, spin = true, diagonalsFirst = false, callback: (() => void) | null = null, force?: number): boolean {
    if (!super.throwAt(target, range, speed, thrower, spin, diagonalsFirst, callback, force)) return false;
    this.playSound("sound/weapons/bolathrow.ogg", 75, true);
    return true;
  }
  /** throw_impact(): unless it's caught, it wraps around the legs of whoever it hits */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    if (super.throwImpact(hit, TT) || !(hit instanceof Human)) return false;
    // A bola already gone (the energy bola) has nothing left to ensnare with
    if (this.destroyed) return false;
    this.ensnare(hit);
    return false;
  }
  /** ensnare(): only someone with both legs who isn't legcuffed already */
  ensnare(c: Human) {
    if (c.legcuffed || c.getNumLegs(false) < 2) return;
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} ensnares ${escapeHtml(c.name)}!</span>`);
    if (this.loc instanceof Mob) this.loc.unequip(this, true);
    c.equipToSlot(this, "legcuffed", true);
    SSblackbox.recordFeedback(FeedbackType.Tally, "handcuffs", 1, this.type);
    c.toChat(`<span class='userdanger'>${escapeHtml(this.name)} ensnares you!</span>`);
    if (this.knockdown) c.paralyze(this.knockdown);
    this.playSound("sound/effects/snap.ogg", 50, true);
  }
}

/** The energy bola: it leaves a hard-light trap around the legs of the carbon it hits, then fades */
export class EnergyBola extends Bola {
  override type = "/obj/item/restraints/legcuffs/bola/energy";
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    if (hit instanceof Carbon) {
      const trap = world.spawn<Item>("/obj/item/restraints/legcuffs/beartrap/energy/cyborg", hit.getTurf()!);
      trap.crossed(hit as Movable, null);
      this.qdel();
    }
    return super.throwImpact(hit, TT);
  }
}

// ---- flashes ----
/** get_eye_protection(): kept for the callers that read it here */
export function flashProtection(m: Living): number {
  return m.flashProtection();
}


// ---- grenades ----
/** clumsy_check values: clumsy users may fumble it, or only non-clumsy ones do (the clown's honk grenades) */
export const GRENADE_CLUMSY_FUMBLE = 1;
export const GRENADE_NONCLUMSY_FUMBLE = 2;

/**
 * /obj/item/grenade (grenades/grenade.dm): pull the pin and it primes after its timer. A multitool sets the timer
 * between three and five seconds (or instant), a screwdriver cycles it. Each kind does its own thing in prime(); the
 * kinds are in combat/grenades.ts and combat/chem_grenades.ts.
 */
export class Grenade extends Item {
  override type = "/obj/item/grenade";
  active = false;
  detTime = 50;
  displayTimer = true;
  clumsyCheck = GRENADE_CLUMSY_FUMBLE;

  /** suicide_act(): prime it, eat it, and wait out the fuse so the death isn't instant */
  override suicideAct(user: Mob): SuicideDamage | Promise<SuicideDamage> {
    user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} primes ${escapeHtml(this.name)}, then eats it! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    this.playSound("sound/items/eatfood.ogg", 50, true);
    this.preprime(user, this.detTime);
    user.transferItemTo(this, user);
    return new Promise<SuicideDamage>((r) => user.addTimer(() => r(SuicideDamage.Brute), this.detTime));
  }
  override deconstruct(disassembled = true) {
    if (!disassembled) this.prime();
    if (!this.destroyed) this.qdel();
  }
  /** clown_check(): false if the user fumbled it and it's already primed */
  clownCheck(user: Mob): boolean {
    const clumsy = user instanceof Living && user.hasTrait(Trait.Clumsy);
    if (clumsy && this.clumsyCheck === GRENADE_CLUMSY_FUMBLE) {
      if (prob(50)) {
        user.toChat("<span class='warning'>Huh? How does this thing work?</span>");
        this.preprime(user, 5, false);
        return false;
      }
    } else if (!clumsy && this.clumsyCheck === GRENADE_NONCLUMSY_FUMBLE) {
      user.toChat(`<span class='warning'>You pull the pin on ${escapeHtml(this.name)}. Attached to it is a pink ribbon that says, "<span class='clown'>HONK</span>"</span>`);
      this.preprime(user, 5, false);
      return false;
    }
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.displayTimer) {
      if (this.detTime > 0) l.push(`The timer is set to ${displayTimeText(this.detTime)}.`);
      else l.push(`The ${escapeHtml(this.name)} is set for instant detonation.`);
    }
    return l;
  }
  override attackSelf(user: Mob) {
    if (!this.active && this.clownCheck(user)) this.preprime(user);
  }
  /** log_grenade() */
  logGrenade(user: Mob | null, T: Turf | null) {
    logBomber(`${user?.ckey ?? "*null*"} has primed a ${this.name} for detonation at ${T ? `${T.area?.name ?? ""} (${T.x}, ${T.y}, ${T.z})` : "nowhere"}`);
    log(LogCategory.Attack, `${user?.ckey ?? "*null*"} has primed a ${this.name} for detonation`);
  }
  /** preprime(): arm it and start the timer (or the given delay) */
  preprime(user: Mob | null, delayoverride?: number | null, msg = true, volume = 60) {
    const T = this.getTurf();
    this.logGrenade(user, T);
    if (user && msg) {
      const when = displayTimeText(this.detTime);
      user.toChat(`<span class='warning'>You prime ${escapeHtml(this.name)}! ${when.charAt(0).toUpperCase()}${when.slice(1)}!</span>`);
    }
    this.playSound("sound/weapons/armbomb.ogg", volume, true);
    this.active = true;
    this.iconState = `${String(resolvedVars(this.type).iconState ?? this.iconState)}_active`;
    this.addTimer(() => this.prime(), delayoverride ?? this.detTime);
  }
  /** prime(): what the grenade does when it goes off */
  prime() {}
  /** Kept for the callers that set grenades off directly */
  detonate() {
    this.prime();
  }
  /** update_mob(): whoever holds it drops it */
  updateMob() {
    if (this.loc instanceof Mob) this.loc.dropItem(this);
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.active) return super.attackBy(W, user, params);
    if (W.isTool("multitool")) {
      void (async () => {
        const text = await prompts.text(user, this.name, "Please enter a new detonation time", 32);
        const newtime = text === null ? null : Number(text);
        if (newtime === null || !Number.isFinite(newtime) || user.incapacitated() || !user.adjacent(this)) return;
        this.changeDetTime(newtime);
        user.toChat(`<span class='notice'>You modify the time delay. It's set for ${displayTimeText(this.detTime)}.</span>`);
        if (Math.round(newtime * 10) !== this.detTime) user.toChat("<span class='warning'>The new value is out of bounds. The lowest possible time is 3 seconds and highest is 5 seconds. Instant detonations are also possible.</span>");
      })();
      return true;
    }
    if (W.isTool("screwdriver")) {
      this.changeDetTime();
      user.toChat(`<span class='notice'>You modify the time delay. It's set for ${displayTimeText(this.detTime)}.</span>`);
    }
    return true;
  }
  /** change_det_time(): a time in seconds (at least three, at most five), or cycle instant, three and five */
  changeDetTime(time?: number) {
    if (time !== undefined && time !== null) {
      if (time < 3) time = 3;
      this.detTime = Math.round(Math.max(0, Math.min(50, time * 10)));
      return;
    }
    const previous = this.detTime;
    switch (this.detTime) {
      case 0:
        this.detTime = 30;
        break;
      case 30:
        this.detTime = 50;
        break;
      case 50:
        this.detTime = 0;
        break;
    }
    if (this.detTime === previous) this.detTime = 50;
  }
  override attackPaw(user: Mob) {
    return this.attackHand(user);
  }
  /** hit_reaction(): a bullet has a chance of hitting the grenade instead, which sets it off */
  override hitReaction(owner: Mob, hitby: Atom, attackText: string, _finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    const P = hitby as Atom & { damageType?: string };
    if (damage && attackType === "projectile" && P.damageType !== "stamina" && prob(15)) {
      owner.visibleMessage(`<span class='danger'>${attackText} hits ${escapeHtml(owner.name)}'s ${escapeHtml(this.name)}, setting it off! What a shot!</span>`);
      this.prime();
      return true;
    }
    return false;
  }
  /** afterattack(): a primed grenade gets thrown at what you clicked */
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (this.active) user.throwItem(target);
  }
}

registerType("/obj/item/projectile", Projectile);
registerType("/obj/item/projectile/temp", TempProjectile);
registerType("/obj/item/projectile/temp/cryo", CryoProjectile);
registerType("/obj/item/gun", Gun);
registerType("/obj/item/gun/energy", EnergyGun);
registerType("/obj/item/gun/ballistic", BallisticGun);

/** /obj/item/gun/ballistic/rocketlauncher */
export class RocketLauncher extends BallisticGun {
  override type = "/obj/item/gun/ballistic/rocketlauncher";
  /** suicide_act(): a rocket jump. Loaded, up they go, then down onto the rocket; empty, they choke on the tube */
  override async suicideAct(user: Mob): Promise<SuicideDamage> {
    const wait = (ds: number) => new Promise<void>((r) => this.addTimer(r, ds));
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} aims ${escapeHtml(this.name)} at the ground! It looks like ${pTheyre(user)} performing a sick rocket jump!</span>`, `<span class='userdanger'>You aim ${escapeHtml(this.name)} at the ground to perform a bisnasty rocket jump...</span>`);
    if (this.chambered) {
      user.notransform = true;
      this.playSound("sound/vehicles/rocketlaunch.ogg", 80, true, 5);
      // Up for three seconds, hanging there until the seventh, and down in half a second
      world.fx({ kind: "animate", id: user.id, offsets: [{ px: 0, py: 300, ms: 3000 }, { px: 0, py: 300, ms: 4000 }, { px: 0, py: 0, ms: 500 }] }, user);
      await wait(75);
      user.notransform = false;
      if (user instanceof Living) this.shootPointBlank(user, user.zoneSelected);
      // If they weren't gibbed by the explosion, take care of them for good
      if (!user.destroyed && user instanceof Living) user.gib();
      return SuicideDamage.Manual;
    }
    await wait(5);
    this.playSound(this.dryFireSound, 30, true);
    user.toChat("<span class='danger'>*click*</span>");
    await wait(20);
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} looks about the room realizing ${pTheyre(user)} still there. ${pThey(user, true)} proceed to shove ${escapeHtml(this.name)} down their throat and choke ${pThem(user)}self with it!</span>`, `<span class='userdanger'>You look around after realizing you're still here, then proceed to choke yourself to death with ${escapeHtml(this.name)}!</span>`);
    await wait(20);
    return SuicideDamage.Oxy;
  }
}
registerType("/obj/item/gun/ballistic/rocketlauncher", RocketLauncher);
registerType("/obj/item/ammo_box", AmmoBox);
registerType("/obj/item/melee/baton", StunBaton);
registerType("/obj/item/melee/baton/cattleprod", Cattleprod);
registerType("/obj/item/melee/baton/cattleprod/teleprod", Teleprod);
registerType("/obj/item/restraints/handcuffs", Handcuffs);
registerType("/obj/item/restraints/legcuffs/bola", Bola);
registerType("/obj/item/restraints/legcuffs/bola/energy", EnergyBola);
registerType("/obj/item/grenade", Grenade);
void [dirTo, pick];
void ({} as Movable);
