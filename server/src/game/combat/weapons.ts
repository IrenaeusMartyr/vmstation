// Guns, projectiles, batons, cuffs, flashes, flashbangs and power cells.
// Ported from modules/projectiles, game/objects/items/weapons/stunbaton.dm, restraints.dm, assembly/flash.dm
import { dirTo } from "@vmstation/shared";
import { Item } from "../../engine/item";
import { Obj } from "../../engine/obj";

import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import { escapeHtml } from "../../engine/atom";
import { registerType, create } from "../../engine/registry";
import { world } from "../../engine/world";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { Subsystem, Master } from "../../controllers/master";
import { Living, type DamageKind } from "../mobs/living";
import { combatHooks } from "../mobs/simple";
import { Carbon, Human } from "../mobs/human";
import { log, LogCategory } from "../../log";
import { prob, rand, pick } from "../util";
import { doSparks } from "../effects/effects";
import { Stat, Intent, Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";

// Power cells live in power/cell.ts
export { Cell } from "../power/cell";
import { Cell } from "../power/cell";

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
  armourPenetration = 0;
  /** /obj/item/projectile/temp: pulls the target's body temperature towards this */
  temperature = 0;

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

  fire(from: Turf, target: Atom, firer: Mob | null) {
    const t = target.getTurf();
    if (!t) return;
    this.firer = firer;
    this.original = target;
    this.defZone = firer?.zoneSelected ?? "chest";
    const dx = t.x - from.x;
    const dy = t.y - from.y;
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
    // What blocks us: walls, dense objects (except tables/grilles we fly over), mobs standing up
    if (next.density) {
      this.hit(next);
      return false;
    }
    for (const c of next.contents) {
      if (c === this || c === this.firer) continue;
      if (!this.canHitTarget(c)) continue;
      if (c instanceof Living) {
        // Incorporeal things (an unrevealed revenant) let shots straight through
        if ((c as Living & { projectilesPassThrough?(): boolean }).projectilesPassThrough?.()) continue;
        // lying people only get hit if you aimed right at them, like the original
        if (c.lying && this.original !== c) continue;
        if (c.stat === Stat.Dead && this.original !== c) continue;
        this.glideMs = 40;
        this.setLoc(next, true);
        // true = deflected (sleeping carp and friends), keep flying
        return this.hit(c);
      }
      if (c.density && !(c as any).isType?.("/obj/structure/table") && !(c as any).isType?.("/obj/structure/grille") && !c.canPass(this as any, next, here)) {
        // Reflectors send us on our way in a new direction
        if (this.hit(c)) {
          this.glideMs = 40;
          this.setLoc(next, true);
          return true;
        }
        return false;
      }
    }
    this.glideMs = 40;
    this.setLoc(next, true);
    this.onStep();
    if (this.destroyed) return false;
    if (this.original && next === this.original.getTurf() && this.original.isTurf()) return false;
    return true;
  }

  /** Returns true if the projectile carries on (deflected) */
  hit(target: Atom): boolean {
    this.prehit(target);
    if (target instanceof Living) {
      if (target.checkShields(this, this.damage, `the ${escapeHtml(this.name)}`, "projectile", this.armourPenetration)) return false;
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
      // temperature.dm: the body temperature moves (100 - blocked)% of the way to the bolt's
      if (this.isType("/obj/item/projectile/temp")) {
        const blocked = Math.max(0, Math.min(100, target.getArmor(this.defZone, this.flag)));
        target.bodytemperature += ((100 - blocked) / 100) * (this.temperature - target.bodytemperature);
      }
      world.events.emit("projectileHitMob", this, target);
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
  /** trigger_guard: 1 = normal (no chunky fingers), -1 = anyone, 0 = none at all */
  triggerGuard = 1;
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
    if (user instanceof Living && user.hasTrait(Trait.ChunkyFingers) && this.triggerGuard === 1 && !(this as Gun & { triggerGuardAll?: boolean }).triggerGuardAll) {
      user.toChat("<span class='warning'>Your fingers don't fit in the trigger guard!</span>");
      return false;
    }
    // TRAIT_NOGUNS (highlanders)
    if (user instanceof Living && user.hasTrait("noguns" as Trait)) {
      user.toChat("<span class='warning'>You can't bring yourself to use a ranged weapon!</span>");
      return false;
    }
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
      this.shootOwnLeg(user, pick(["l_leg", "r_leg"]));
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
        setTimeout(() => !g.destroyed && user.held.includes(g) && g.shoot(target, user, spread, true), n * 100);
      }
      bonusSpread += extra;
    }
    this.lastFire = now;
    user.changeNextMove(4);
    this.processFire(target, user, from, bonusSpread);
  }
  /** process_fire() at the shooter's own leg: no flight, the shot lands where it's aimed */
  shootOwnLeg(user: Living, zone: string) {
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
        const poorAim = user instanceof Living && user.hasTrait("poor_aim" as never) ? 2 : 0;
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
export class StunBaton extends Item {
  override type = "/obj/item/melee/baton";
  stunforce = 140;
  status = 0;
  hitcost = 1000;
  cell: Cell | null = null;
  preloadCellType = "/obj/item/stock_parts/cell/high";
  override initialize() {
    super.initialize();
    if (typeExists(this.preloadCellType) && !this.isType("/obj/item/melee/baton/cattleprod")) {
      this.cell = create<Cell>(this.preloadCellType);
      world.register(this.cell);
      this.cell.forceMove(this);
      this.cell.initialize();
    }
    this.updateIcon();
  }
  override updateIconState() {
    const base = this.iconState.replace(/_(active|nocell)$/, "");
    this.iconState = this.status ? `${base}_active` : !this.cell ? `${base}_nocell` : base;
    this.lightRange = this.status ? 2 : 0;
    this.lightColor = "#FFFF55";
  }
  override attackSelf(user: Mob) {
    if (this.cell && this.cell.charge >= this.hitcost) {
      this.status = this.status ? 0 : 1;
      user.toChat(`<span class='notice'>${escapeHtml(this.name)} is now ${this.status ? "on" : "off"}.</span>`);
      this.playSound("sparks", 75, true, -1);
    } else {
      this.status = 0;
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} ${this.cell ? "is out of charge" : "does not have a power source"}!</span>`);
    }
    this.updateIcon();
    user.updateInhands();
  }
  override attack(target: Mob, user: Mob) {
    if (!(target instanceof Living)) return super.attack(target, user);
    if (this.status && user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(50)) {
      user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} accidentally hits themself with ${escapeHtml(this.name)}!</span>`);
      this.stun(user, user);
      return;
    }
    if (user.intent === Intent.Harm) {
      super.attack(target, user);
      if (this.status) this.stun(target, user);
      return;
    }
    if (!this.status) {
      target.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} has prodded ${escapeHtml(target.name)} with ${escapeHtml(this.name)}. Luckily it was off.</span>`);
      return;
    }
    this.stun(target, user);
  }
  stun(target: Living, user: Mob) {
    if (!this.cell?.use(this.hitcost)) {
      this.status = 0;
      this.updateIcon();
      return;
    }
    user.doAttackAnimation(target, this);
    user.changeNextMove(8);
    target.knockdown(this.stunforce);
    target.adjustStaminaLoss(this.stunforce * 0.5);
    target.stuttering += 20;
    target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} has stunned ${escapeHtml(target.name)} with ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} has stunned you with ${escapeHtml(this.name)}!</span>`, undefined, target);
    this.playSound("sound/weapons/egloves.ogg", 50, true, -1);
    log(LogCategory.Attack, `${user.ckey}/${user.name} stunned ${target.ckey ?? "npc"}/${target.name} with ${this.name}`);
    if (this.cell.charge < this.hitcost) {
      this.status = 0;
      this.updateIcon();
    }
  }
}

// ---- restraints ----
export class Handcuffs extends Item {
  override type = "/obj/item/restraints/handcuffs";
  breakouttime = 600;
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
    log(LogCategory.Attack, `${user.ckey}/${user.name} handcuffed ${target.ckey ?? "npc"}/${target.name}`);
  }
}

/** Bolas (handcuffs.dm): thrown at someone, they wrap around their legs */
export class Bola extends Item {
  override type = "/obj/item/restraints/legcuffs/bola";
  breakouttime = 35;
  knockdown = 0;
  override throwAt(target: Turf, range: number, speed: number, thrower: Atom | null) {
    const ok = super.throwAt(target, range, speed, thrower);
    if (ok) this.playSound("sound/weapons/bolathrow.ogg", 75, true);
    return ok;
  }
  throwImpact(hit: Atom, _thrower: Atom | null) {
    if (!(hit instanceof Human)) return;
    // The energy bola leaves a hard-light trap around their legs instead
    if (this.isType("/obj/item/restraints/legcuffs/bola/energy")) {
      const t = hit.getTurf();
      if (t && typeExists("/obj/item/restraints/legcuffs/beartrap/energy/cyborg")) {
        const trap = world.spawn<Item & { crossed?(m: Atom): void }>("/obj/item/restraints/legcuffs/beartrap/energy/cyborg", t);
        trap.crossed?.(hit);
      }
      this.qdel();
      return;
    }
    this.ensnare(hit);
  }
  ensnare(c: Human) {
    if (c.legcuffed) return;
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} ensnares ${escapeHtml(c.name)}!</span>`);
    if (this.loc instanceof Mob) this.loc.unequip(this, true);
    c.equipToSlot(this, "legcuffed", true);
    c.toChat(`<span class='userdanger'>${escapeHtml(this.name)} ensnares you!</span>`);
    if (this.knockdown) c.paralyze(this.knockdown);
    this.playSound("sound/effects/snap.ogg", 50, true);
  }
}

/** Resisting out of cuffs: Living.resist() calls this */
export async function resistRestraints(m: Human) {
  const cuffs = (m.handcuffed ?? m.legcuffed) as Handcuffs | null;
  if (!cuffs) return false;
  const time = Number((cuffs as any).breakouttime) || 600;
  m.visibleMessage(`<span class='warning'>${escapeHtml(m.name)} attempts to remove ${escapeHtml(cuffs.name)}!</span>`, `<span class='notice'>You attempt to remove ${escapeHtml(cuffs.name)}... (This will take around ${time < 600 ? `${Math.round(time / 10)} seconds` : `${Math.round(time / 600)} minute${time >= 1200 ? "s" : ""}`} and you need to stand still.)</span>`, undefined, m);
  if (!(await m.doAfter(time, null, { needHands: false }))) return true;
  if (m.handcuffed !== cuffs && m.legcuffed !== cuffs) return true;
  m.unequip(cuffs);
  if ((cuffs as any).trashtype || cuffs.isType("/obj/item/restraints/handcuffs/cable")) cuffs.qdel();
  else cuffs.forceMove(m.getTurf());
  m.visibleMessage(`<span class='danger'>${escapeHtml(m.name)} manages to remove ${escapeHtml(cuffs.name)}!</span>`);
  return true;
}

// ---- flashes ----
export class Flash extends Item {
  override type = "/obj/item/assembly/flash";
  times = 0;
  burnt = false;
  lastUsed = 0;
  override initialize() {
    super.initialize();
    if (!this.icon) this.icon = "icons/obj/assemblies/new_assemblies";
    if (!this.iconState) this.iconState = "flash";
  }
  tryUse(user: Mob): boolean {
    if (this.burnt) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} is burnt out!</span>`);
      return false;
    }
    if (Date.now() - this.lastUsed < 1000) return false;
    this.lastUsed = Date.now();
    this.times++;
    // Burnout chance, the original was prob(times*2) after 5 uses-ish
    if (this.times > 4 && prob(this.times * 2)) {
      this.burnt = true;
      this.iconState = "flashburnt";
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} burns out!</span>`);
    }
    this.addTimer(() => (this.times = Math.max(0, this.times - 1)), 100);
    this.playSound("sound/weapons/flash.ogg", 100, true);
    world.fx({ kind: "flick", target: this.id, state: "flash2", icon: this.icon, duration: 300 }, this);
    return true;
  }
  override attack(target: Mob, user: Mob) {
    if (!this.tryUse(user)) return;
    user.doAttackAnimation(target, this);
    if (target instanceof Living) flashMob(target, user, true);
    log(LogCategory.Attack, `${user.ckey}/${user.name} flashed ${target.ckey ?? "npc"}/${target.name}`);
  }
  override attackSelf(user: Mob) {
    if (!this.tryUse(user)) return;
    // Area flash: everyone around gets a weaker flash
    for (const m of world.mobsInView(user, 3)) if (m !== user && m instanceof Living) flashMob(m, user, false);
  }
}

/** Flash protection: sunglasses/welding helmets/hardsuit helmets (Living.flashProtection) */
export function flashProtection(m: Living): number {
  return m.flashProtection();
}

export function flashMob(m: Living, user: Mob | null, targeted: boolean) {
  if (m.stat === Stat.Dead || m.isBlind()) return;
  const prot = flashProtection(m);
  if (prot >= 1) {
    user?.toChat(`<span class='warning'>${escapeHtml(m.name)}'s eyes are protected!</span>`);
    return;
  }
  m.client?.sendFx({ kind: "flash", duration: 1500 });
  m.eyeBlurry = Math.max(m.eyeBlurry, 3);
  if (targeted) {
    m.knockdown(m instanceof Human ? 50 : 30);
    m.confused = Math.max(m.confused, 5);
    m.visibleMessage(`<span class='danger'>${escapeHtml(user?.name ?? "Something")} blinds ${escapeHtml(m.name)} with the flash!</span>`, "<span class='userdanger'>You are blinded by the flash!</span>", undefined, m);
  } else {
    m.confused = Math.max(m.confused, 3);
    m.toChat("<span class='warning'>The flash blinds you!</span>");
  }
  world.events.emit("flashed", m, user, targeted);
}

/** Hypnotic flash (uplink, feature list). Puts the target in a trance: the next thing they hear
 * said nearby becomes an irresistible compulsion, like the original hypnosis brain trauma */
export class HypnoticFlash extends Flash {
  override type = "/obj/item/assembly/flash/hypnotic";
  override attack(target: Mob, user: Mob) {
    if (!this.tryUse(user)) return;
    user.doAttackAnimation(target, this);
    if (!(target instanceof Living) || target.flashProtection() > 0 || target.isBlind()) {
      user.toChat("<span class='warning'>It doesn't seem to work on them.</span>");
      return;
    }
    target.client?.sendFx({ kind: "flash", duration: 3000 });
    user.visibleMessage(`<span class='disarm'>${escapeHtml(user.name)} blinds ${escapeHtml(target.name)} with the flash!</span>`, `<span class='danger'>You hypno-flash ${escapeHtml(target.name)}!</span>`);
    log(LogCategory.Attack, `${user.ckey}/${user.name} hypno-flashed ${target.ckey ?? "npc"}/${target.name}`);
    // flash_carbon(): a vulnerable mind falls into a trance, anyone else just relaxes
    if (Living.hypnosisVulnerable?.(target)) {
      world.events.emit("applyStatus", target, "trance", 200, true);
    } else {
      target.toChat("<span class='notice'>The light makes you feel oddly relaxed...</span>");
      target.confused += Math.min(target.confused + 10, 20);
      target.dizziness += Math.min(target.dizziness + 10, 20);
      world.events.emit("applyStatus", target, "pacify", 100);
    }
  }
}

// ---- grenades ----
export class Grenade extends Item {
  override type = "/obj/item/grenade";
  active = false;
  detTime = 50;
  override attackSelf(user: Mob) {
    if (this.active) return;
    this.active = true;
    this.iconState = `${this.iconState}_active`;
    user.toChat(`<span class='warning'>You prime ${escapeHtml(this.name)}! ${this.detTime / 10} seconds!</span>`);
    this.playSound("sound/weapons/armbomb.ogg", 60, true);
    log(LogCategory.Game, `${user.ckey} primed ${this.name} at ${this.x},${this.y}`);
    user.throwMode = true;
    user.updateHud();
    this.addTimer(() => this.detonate(), this.detTime);
  }
  detonate() {
    if (this.isType("/obj/item/grenade/flashbang")) {
      // flashbang/prime()
      const T = this.getTurf();
      if (T) {
        doSparks(rand(5, 9), this);
        world.playSound(T, "sound/weapons/flashbang.ogg", 100, true, 8);
        // The flash of light: a lighting_obj for a moment
        const glow = world.spawn<Item>("/obj/effect/dummy/lighting_obj", T);
        glow.lightRange = 7 + 2;
        glow.lightPower = 4;
        glow.lightColor = "#ffffff";
        glow.addTimer(() => glow.qdel(), 2);
        for (const M of world.mobsInView(T, 7)) if (M instanceof Living) this.bang(M.getTurf(), M);
      }
    } else if (!this.detonateHooked()) {
      (world as any).explosion?.(this, 0, 1, 2, 3);
    }
    this.qdel();
  }
  /** flashbang/bang(): the flash, then the bang, both worse the closer they are */
  bang(T: Turf | null, M: Living) {
    // They're dead
    if (M.stat === Stat.Dead) return;
    M.toChat("<span class='warning'>BANG</span>");
    const here = this.getTurf();
    const distance = here && T ? Math.max(0, Math.max(Math.abs(here.x - T.x), Math.abs(here.y - T.y))) : 0;
    // Flash
    if (M.flashAct(1, false, true)) M.paralyze(Math.max(200 / Math.max(1, distance), 60));
    // Bang: no holding it in your hand to stun a whole room
    if (!distance || this.loc === M || this.loc === M.loc) {
      M.paralyze(200);
      M.soundbangAct(1, 200, 10, 15);
    } else {
      if (distance <= 1) M.paralyze(30);
      M.soundbangAct(1, Math.max(200 / Math.max(1, distance), 60), rand(0, 5));
    }
  }
  /** the other grenade kinds live in combat/grenades.ts */
  detonateHooked(): boolean {
    const r = { handled: false };
    world.events.emit("grenadeDetonate", this, r);
    return r.handled;
  }
}

registerType("/obj/item/projectile", Projectile);
registerType("/obj/item/gun", Gun);
registerType("/obj/item/gun/energy", EnergyGun);
registerType("/obj/item/gun/ballistic", BallisticGun);
registerType("/obj/item/ammo_box", AmmoBox);
registerType("/obj/item/melee/baton", StunBaton);
registerType("/obj/item/restraints/handcuffs", Handcuffs);
registerType("/obj/item/restraints/legcuffs/bola", Bola);
registerType("/obj/item/assembly/flash", Flash);
registerType("/obj/item/grenade", Grenade);
registerType("/obj/item/assembly/flash/hypnotic", HypnoticFlash);
void [dirTo, pick];
void ({} as Movable);
