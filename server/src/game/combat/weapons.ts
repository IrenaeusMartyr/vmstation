// Guns, projectiles, batons, cuffs, flashes, flashbangs and power cells.
// Ported from modules/projectiles, game/objects/items/weapons/stunbaton.dm, restraints.dm, assembly/flash.dm
import { dirTo, turnDir } from "@vmstation/shared";
import { Item, SuicideDamage, TRIGGER_GUARD_NORMAL, type AttackType } from "../../engine/item";
import { Obj, CHECK_RICOCHET_1 } from "../../engine/obj";

import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { MovementType, type Movable, type ThrownThing } from "../../engine/movable";
import { escapeHtml } from "../../engine/atom";
import { registerType, create } from "../../engine/registry";
import { world } from "../../engine/world";
import { resolvedVars, typeExists, initial } from "../../engine/typetree";
import { Subsystem, Master } from "../../controllers/master";
import { Living, type DamageKind } from "../mobs/living";
import { combatHooks } from "../mobs/simple";
import { Carbon, Human } from "../mobs/human";
import { BulletAct } from "../mobs/species_defines";
import { log, LogCategory } from "../../log";
import { prob, rand, pick, pTheir, pThem, pThey, pTheyre, pS, displayTimeText } from "../util";
import type { Organ } from "../medical/organs";
import { getBodypart } from "../mobs/bodyparts";
import { rangedTarget } from "../effects/edge";
import { doSparks } from "../effects/effects";
import { Stat, Intent, Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { logBomber } from "../../admin/secrets_logs";
import { prompts } from "../input";

// Power cells live in power/cell.ts
export { Cell } from "../power/cell";
import { Cell } from "../power/cell";
import { addFingerprint } from "../forensics";
import { Igniter } from "../items/assembly";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { SSblackbox, FeedbackType } from "../blackbox";

/** reflectable flags: REFLECT_NORMAL turns back off reflectors, REFLECT_FAKEPROJECTILE is the beam rifle's aiming beam */
export const REFLECT_NORMAL = 1 << 0;
export const REFLECT_FAKEPROJECTILE = 1 << 1;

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
  range = 50;
  speed = 0.8;
  hitsound: string | null = "sound/weapons/pierce.ogg";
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

  /** prehit(): just before hitting something, while the damage can still change */
  prehit(_target: Atom) {}
  /** on_hit(): after the hit has landed */
  onHit(_target: Atom) {}
  /** on_range(): ran out of range without hitting anything */
  onRange() {}
  /** can_hit_target(): false lets it pass through */
  canHitTarget(_target: Atom): boolean {
    return true;
  }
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

  /** One step along the line. Returns false when done */
  stepOnce(): boolean {
    const here = this.getTurf();
    if (!here) return false;
    if (this.homingTarget) this.homeIn();
    this.fx += this.vx;
    this.fy += this.vy;
    const nx = Math.round(this.fx), ny = Math.round(this.fy);
    const next = world.turfAt(nx, ny, here.z);
    this.travelled++;
    if (!next || this.travelled > this.range) {
      this.onRange();
      return false;
    }
    // What blocks us: walls, dense objects (except tables/grilles we fly over), mobs standing up. UNSTOPPABLE
    // projectiles hit each of them once and carry on through
    const unstoppable = (this.movementType & MovementType.Unstoppable) !== 0;
    if (next.density && !this.permutated.has(next)) {
      this.permutated.add(next);
      this.hit(next);
      if (!unstoppable) return false;
    }
    for (const c of [...next.contents]) {
      if (c === this || (c === this.firer && !this.ignoreSourceCheck)) continue;
      if (this.permutated.has(c) || !this.canHitTarget(c)) continue;
      if (c instanceof Living) {
        // Incorporeal things (an unrevealed revenant) let shots straight through
        if ((c as Living & { projectilesPassThrough?(): boolean }).projectilesPassThrough?.()) continue;
        // lying people only get hit if you aimed right at them, like the original
        if (c.lying && this.original !== c) continue;
        if (c.stat === Stat.Dead && this.original !== c) continue;
        this.glideMs = 40;
        this.setLoc(next, true);
        this.permutated.add(c);
        // true = deflected (sleeping carp and friends), keep flying
        const deflected = this.hit(c);
        if (deflected || !unstoppable || this.destroyed) return deflected;
        continue;
      }
      if (c.density && !(c as any).isType?.("/obj/structure/table") && !(c as any).isType?.("/obj/structure/grille") && !c.canPass(this as any, next, here)) {
        this.permutated.add(c);
        // Reflectors send us on our way in a new direction
        if (this.hit(c)) {
          this.glideMs = 40;
          this.setLoc(next, true);
          return true;
        }
        if (!unstoppable || this.destroyed) return false;
      }
    }
    this.glideMs = 40;
    this.setLoc(next, true);
    this.onStep();
    if (this.destroyed) return false;
    if (this.original && next === this.original.getTurf() && this.original.isTurf()) return false;
    return true;
  }

  /** permutated: what it has already hit, never to be hit again */
  private readonly permutated = new Set<Atom>();

  /** bullet_act()'s reflection: back towards somewhere near where it came from, give or take, now the reflector's shot.
   *  Inside something (an open-canopy mech), that takes the hit instead. Returns true if it carries on */
  reflectOff(target: Living): boolean {
    target.visibleMessage(`<span class='danger'>The ${escapeHtml(this.name)} gets reflected by ${escapeHtml(target.name)}!</span>`, `<span class='userdanger'>The ${escapeHtml(this.name)} gets reflected by ${escapeHtml(target.name)}!</span>`);
    if (!target.loc?.isTurf()) {
      target.loc?.bulletAct(this);
      return false;
    }
    if (this.starting) {
      const offsets = [0, 0, 0, 0, 0, -1, 1, -2, 2];
      const newX = this.starting.x + pick(offsets);
      const newY = this.starting.y + pick(offsets);
      this.original = world.turfAt(newX, newY, this.z);
      this.starting = target.getTurf();
      this.firer = target;
      let newAngle = this.angle + rand(120, 240);
      while (newAngle > 180) newAngle -= 360;
      this.setAngle(newAngle);
    }
    return true;
  }

  /** Returns true if the projectile carries on (deflected) */
  hit(target: Atom): boolean {
    // Bump(): a chance to ricochet off things that allow it, with a fresh but shorter range
    if (this.checkRicochet() && this.checkRicochetFlag(target) && this.ricochets < this.ricochetsMax) {
      this.ricochets++;
      if (target.handleRicochet(this)) {
        this.onRicochet(target);
        this.ignoreSourceCheck = true;
        this.decayedRange = Math.max(0, this.decayedRange - this.reflectRangeDecrease);
        this.range = this.decayedRange;
        this.travelled = 0;
        return true;
      }
    }
    this.prehit(target);
    if (target instanceof Living) {
      // human/bullet_act(): the species first
      if (target instanceof Human) {
        const specReturn = target.species.bulletAct(this, target);
        if (specReturn === BulletAct.ForcePierce) return true;
        if (specReturn) return false;
      }
      // Nobody blocks or reflects their own shot at themselves
      if (!(this.original === target && this.firer === target)) {
        if (this.reflectable & REFLECT_NORMAL && target.checkReflect(this.defZone)) return this.reflectOff(target);
        if (target.checkShields(this, this.damage, `the ${escapeHtml(this.name)}`, "projectile", this.armourPenetration)) return false;
      }
      const out = { deflect: false, blocked: false, pierce: false };
      world.events.emit("mobProjectileHit", target, this, out);
      // Soaked up entirely (anti-magic against a magic bolt)
      if (out.blocked) return false;
      // BULLET_ACT_FORCE_PIERCE: it goes straight through them (a nightmare dodging in the dark)
      if (out.pierce) return true;
      if (out.deflect) {
        // SHING. off it goes at a random angle, and now it's their bullet
        const a = Math.random() * Math.PI * 2;
        this.vx = Math.cos(a);
        this.vy = Math.sin(a);
        this.firer = target;
        this.turn = Math.round((Math.atan2(this.vx, this.vy) * 180) / Math.PI);
        return true;
      }
      this.playSound(this.hitsound, 50, true);
      if (!this.nodamage) {
        const armor = target.getArmor(this.defZone, this.flag) - this.armourPenetration;
        target.applyDamage(this.damage, this.damageType, this.defZone, Math.max(0, armor));
      }
      if (this.stun) target.stun(this.stun);
      if (this.knockdown) target.knockdown(this.knockdown);
      if (this.paralyze) target.paralyze(this.paralyze);
      if (this.stamina) target.adjustStaminaLoss(this.stamina);
      if (this.stutter) target.stuttering += this.stutter;
      if (this.jitter) target.jitteriness += this.jitter;
      if (this.eyeblur) target.eyeBlurry += this.eyeblur;
      // check_projectile_dismemberment(): a limb already within the round's bonus of its limit comes off
      if (!this.nodamage && this.dismemberment && target instanceof Carbon && this.defZone) {
        const affecting = target.getBodypart(this.defZone);
        if (affecting?.dismemberable && affecting.getDamage() >= affecting.maxDamage - this.dismemberment) affecting.dismember(this.damageType);
      }
      // temperature.dm: the body temperature moves (100 - blocked)% of the way to the bolt's
      if (this.isType("/obj/item/projectile/temp")) {
        const blocked = Math.max(0, Math.min(100, target.getArmor(this.defZone, this.flag)));
        target.bodytemperature += ((100 - blocked) / 100) * (this.temperature - target.bodytemperature);
      }
      world.events.emit("projectileHitMob", this, target);
      // human/on_hit()
      if (target instanceof Human) target.species.onHit(this, target);
      target.visibleMessage(`<span class='danger'>${escapeHtml(target.name)} is hit by ${escapeHtml(this.name)}${this.defZone ? ` in the ${this.defZone.replace("_", " ")}` : ""}!</span>`, `<span class='userdanger'>You're hit by ${escapeHtml(this.name)}!</span>`, undefined, target);
      log(LogCategory.Attack, `${this.firer?.ckey ?? "?"}/${this.firer?.name ?? "?"} shot ${target.ckey ?? "npc"}/${target.name} with ${this.name} (${this.damage} ${this.damageType})`);
      target.bulletAct(this);
    } else {
      if ((target as Atom & { reflect?(p: Projectile): boolean }).reflect?.(this)) return true;
      if (target.bulletAct(this) !== false && this.damageType !== "stamina") {
        (target as any).takeDamage?.(this.damage, this.damageType === "fire" ? "burn" : "brute", this.flag);
      }
      if (target.isTurf()) this.playSound(this.flag === "bullet" ? "ricochet" : "sound/weapons/effects/searwall.ogg", 30, true);
    }
    this.onHit(target);
    return false;
  }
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
    p.hit(user);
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
        if (proj) this.modifyProjectile(proj);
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
    if (!(await user.doAfter(30, target)) || target.handcuffed || !(target instanceof Human)) return;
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
