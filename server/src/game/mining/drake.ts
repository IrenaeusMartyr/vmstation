// The ash drake (megafauna/drake.dm): cones of fire and fire raining from the sky, lava pooling under its target,
// swooping into the sky to slam down on them (invulnerable at the top of the flight), the lava arena it encases
// them in when badly hurt and its enraged mass fire if they escape it; the lesser drake players turn into, swooping
// on alt-click; and the space dragon's fire stream. Fire lines run on after the drake is gone
import { ALL_DIRS, dirTo } from "@vmstation/shared";
import { ColourPriority, escapeHtml as e, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { hotspotExpose } from "../atmos/air";
import { TempVisual } from "../effects/effects";
import { EXPLODE_LIGHT } from "../explosion";
import { Mecha } from "../mecha/mecha";
import { Living } from "../mobs/living";
import { Lava, Mineral } from "../turfs/turfs";
import { getLine, pick, prob } from "../util";
import { Megafauna } from "./megafauna";
import { addSpell, createSpell } from "../spells/spell";

/** How high up drakes go, in pixels */
const DRAKE_SWOOP_HEIGHT = 270;
/** The range its x has to be within to not change the direction it slams from */
const DRAKE_SWOOP_DIRECTION_CHANGE_RANGE = 5;

const enum Swoop {
  Damageable = 1,
  Invulnerable = 2,
}

const DRAGON = "/mob/living/simple_animal/hostile/megafauna/dragon";
const LAVA_WARNING = "/obj/effect/temp_visual/lava_warning";

/** RANGE_TURFS() */
function rangeTurfs(r: number, center: Atom): Turf[] {
  const T = center.getTurf();
  return T ? [...world.turfsInRange(T, r)] : [];
}

/** dragon_fire_line(): fire down the line a tile at a time until a wall, once per mob or mech, even after the drake is gone */
export async function dragonFireLine(source: Atom, turfs: Turf[]) {
  const hitList = new Set<Atom>();
  for (const T of turfs) {
    if (T.isType("/turf/closed")) break;
    world.spawn("/obj/effect/hotspot", T);
    hotspotExpose(T, 700, 50, true);
    for (const L of [...T.contents]) {
      if (!(L instanceof Living) || hitList.has(L) || L === source) continue;
      hitList.add(L);
      L.adjustFireLoss(20);
      L.toChat(`<span class='userdanger'>You're hit by ${e(source.name)}'s fire breath!</span>`);
    }
    // Deals damage to mechs
    for (const M of [...T.contents]) {
      if (!(M instanceof Mecha) || hitList.has(M)) continue;
      hitList.add(M);
      M.takeDamage(45, "brute", "melee", true);
    }
    await sleep(1.5);
  }
}

/** sleep(): deciseconds of world time */
function sleep(ds: number) {
  return new Promise<void>((r) => setTimeout(r, ds * 100));
}

/** get_edge_target_turf(): the turf at the edge of the level in a direction */
function edgeTargetTurf(A: Atom, direction: number): Turf | null {
  const T = A.getTurf();
  const L = T ? world.level(T.z) : null;
  if (!T || !L) return null;
  const x = direction & 4 ? L.width : direction & 8 ? 1 : T.x;
  const y = direction & 1 ? L.height : direction & 2 ? 1 : T.y;
  return world.turfAt(x, y, T.z);
}

/** /mob/living/simple_animal/hostile/megafauna/dragon */
export class AshDrake extends Megafauna {
  override type = DRAGON;
  swooping = 0;
  playerCooldown = 0;

  /** SLEEP_CHECK_DEATH(): sleeps, and whether it's still alive after */
  protected async sleepCheckDeath(ds: number): Promise<boolean> {
    await sleep(ds);
    return !this.destroyed && this.stat !== Stat.Dead;
  }

  override openFire(_t: Atom) {
    if (this.swooping) return;
    this.angerModifier = Math.max(0, Math.min(20, (this.maxHealth - this.health) / 50));
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    if (this.client) {
      switch (this.chosenAttack) {
        case 1:
          void this.fireCone(this.target, false);
          break;
        case 2:
          void this.fireCone();
          break;
        case 3:
          void this.massFire();
          break;
        case 4:
          void this.lavaSwoop();
          break;
      }
      return;
    }
    if (prob(15 + this.angerModifier)) void this.lavaSwoop();
    else if (prob(10 + this.angerModifier)) this.shootFireAttack();
    else void this.fireCone();
  }

  /** shoot_fire_attack() */
  shootFireAttack() {
    if (this.health < this.maxHealth * 0.5) void this.massFire();
    else void this.fireCone();
  }

  /** fire_rain(): fireballs on one turf in nine around the target */
  fireRain() {
    const target = this.target;
    if (!target) return;
    target.visibleMessage("<span class='boldwarning'>Fire rains from the sky!</span>");
    for (const turf of rangeTurfs(9, target)) if (prob(11)) world.spawn("/obj/effect/temp_visual/target", turf);
  }

  /** lava_pools(): lava welling up around the target, a pool at a time */
  async lavaPools(amount: number, delay = 0.8) {
    if (!this.target) return;
    this.target.visibleMessage("<span class='boldwarning'>Lava starts to pool up around you!</span>");
    while (amount > 0) {
      const target = this.target;
      if (!target || target.destroyed) break;
      // Longer reset time for the lava
      world.spawn(LAVA_WARNING, pick(rangeTurfs(1, target)), { resetTime: 60 });
      amount--;
      if (!(await this.sleepCheckDeath(delay))) return;
    }
  }

  /** lava_swoop(): pools and a swoop, then fire, or when badly hurt, a swoop into a lava arena */
  async lavaSwoop(amount = 30) {
    if (this.health < this.maxHealth * 0.5) return this.swoopAttack(true, null, 60);
    void this.lavaPools(amount);
    // A longer cooldown until it gets reset below
    await this.swoopAttack(false, this.target as Movable | null, 1000);
    if (!(await this.sleepCheckDeath(0))) return;
    await this.fireCone();
    if (this.health < this.maxHealth * 0.5) {
      if (!(await this.sleepCheckDeath(10))) return;
      await this.fireCone();
      if (!(await this.sleepCheckDeath(10))) return;
      await this.fireCone();
    }
    this.setRecoveryTime(40);
  }

  /** mass_fire(): spirals of fire lines all around it */
  async massFire(spiralCount = 12, range = 15, times = 3) {
    if (!(await this.sleepCheckDeath(0))) return;
    for (let i = 1; i <= times; i++) {
      this.setRecoveryTime(50);
      this.playSound("sound/magic/fireball.ogg", 200, true);
      const increment = 360 / spiralCount;
      for (let j = 1; j <= spiralCount; j++) void this.fireLine(this.lineTarget(j * increment + (i * increment) / 2, range, this));
      if (!(await this.sleepCheckDeath(25))) return;
    }
    this.setRecoveryTime(30);
  }

  /** lava_arena(): fire walls around the target, the inside basalt, then three waves of lava with a safe spot near each player */
  async lavaArena(): Promise<boolean> {
    const target = this.target;
    if (!target) return false;
    target.visibleMessage(`<span class='boldwarning'>${e(this.name)} encases you in an arena of fire!</span>`);
    let amount = 3;
    const center = target.getTurf();
    if (!center) return false;
    const inner = new Set(rangeTurfs(2, center));
    const walled = rangeTurfs(3, center).filter((T) => !inner.has(T));
    // No people with lava immunity can just run away from the attack for free
    const drakewalls = walled.map((T) => world.spawn("/obj/effect/temp_visual/drakewall", T));
    const indestructibleTurfs: Turf[] = [];
    for (const T of inner) {
      if (T.isType("/turf/open/indestructible")) continue;
      if (!T.isType("/turf/closed/indestructible")) T.changeTurf("/turf/open/floor/plating/asteroid/basalt/lava_land_surface");
      else indestructibleTurfs.push(T);
    }
    // Give them a bit of time to realize what attack is actually happening
    if (!(await this.sleepCheckDeath(10))) return false;
    const turfs = rangeTurfs(2, center);
    const turfSet = new Set(turfs);
    while (amount > 0) {
      // Safe turfs can't go on turfs that weren't changed to be open
      const empty = [...indestructibleTurfs];
      let anyAttack = false;
      const safeSpot = (A: Atom) => {
        const near = new Set(rangeTurfs(1, A));
        const options = rangeTurfs(2, A).filter((T) => !near.has(T) && turfSet.has(T) && !empty.includes(T));
        // pick() from an empty list is a runtime error, which ends the arena
        if (!options.length) throw new Error("no safe spot");
        empty.push(pick(options));
        anyAttack = true;
      };
      try {
        for (const T of turfs) {
          for (const L of [...T.contents]) if (L instanceof Living && L.client) safeSpot(L);
          for (const M of [...T.contents]) if (M instanceof Mecha) safeSpot(M);
        }
      } catch {
        return false;
      }
      if (!anyAttack) {
        for (const D of drakewalls) D.qdel();
        // Nothing to attack in the arena: time for the enraged attack if there's still a target
        return false;
      }
      for (const T of turfs) {
        if (!empty.includes(T)) world.spawn(LAVA_WARNING, T);
        else if (!T.isType("/turf/closed/indestructible")) world.spawn("/obj/effect/temp_visual/lava_safe", T);
      }
      amount--;
      if (!(await this.sleepCheckDeath(24))) return false;
    }
    // The attack finished completely
    return true;
  }

  /** arena_escape_enrage(): run from its arena, and it heals, glows, speeds up and lets loose */
  async arenaEscapeEnrage() {
    if (!(await this.sleepCheckDeath(0))) return;
    this.setRecoveryTime(80);
    this.visibleMessage(`<span class='boldwarning'>${e(this.name)} starts to glow vibrantly as its wounds close up!</span>`);
    this.adjustBruteLoss(-250);
    this.addAtomColour("#ffff00", ColourPriority.Temporary);
    this.moveToDelay = this.moveToDelay / 2;
    this.lightRange = 10;
    // Run.
    if (!(await this.sleepCheckDeath(10))) return;
    await this.massFire(20, 15, 3);
    const initial = resolvedVars(this.type);
    this.moveToDelay = Number(initial.moveToDelay ?? 3);
    this.removeAtomColour(ColourPriority.Temporary);
    this.lightRange = Number(initial.lightRange ?? 0);
  }

  /** fire_cone(): three lines of fire at the target, forty degrees apart, and half the time fire rains too */
  async fireCone(at: Atom | null = this.target, meteors = true) {
    this.playSound("sound/magic/fireball.ogg", 200, true);
    if (!(await this.sleepCheckDeath(0))) return;
    if (prob(50) && meteors) this.fireRain();
    const range = 15;
    void this.fireLine(this.lineTarget(-40, range, at));
    void this.fireLine(this.lineTarget(0, range, at));
    void this.fireLine(this.lineTarget(40, range, at));
  }

  /** line_target(): the line from it out toward something, turned by an offset */
  lineTarget(offset: number, range: number, at: Atom | null = this.target): Turf[] {
    if (!at) return [];
    const dx = at.x - this.x;
    const dy = at.y - this.y;
    const angle = (dx || dy ? (Math.atan2(dy, dx) * 180) / Math.PI : 0) + offset;
    const own = this.getTurf();
    if (!own) return [];
    let T: Turf = own;
    const rad = (angle * Math.PI) / 180;
    for (let i = 1; i <= range; i++) {
      const check = world.turfAt(Math.trunc(this.x + Math.cos(rad) * i), Math.trunc(this.y + Math.sin(rad) * i), this.z);
      if (!check) break;
      T = check;
    }
    return getLine(own, T).filter((t) => t !== own);
  }

  /** fire_line() */
  async fireLine(turfs: Turf[]) {
    if (!(await this.sleepCheckDeath(0))) return;
    await dragonFireLine(this, turfs);
  }

  /** swoop_attack(): up into the sky, chasing its target as a shadow, then down on them, crushing the helpless and throwing the rest clear */
  async swoopAttack(lavaArena = false, manualTarget: Movable | null = null, swoopCooldown = 30) {
    if (this.stat || this.swooping) return;
    if (manualTarget) this.target = manualTarget;
    if (!this.target) return;
    this.stopAutomatedMovement = 1;
    this.swooping |= Swoop.Damageable;
    this.density = false;
    this.iconState = "shadow";
    this.visibleMessage(`<span class='boldwarning'>${e(this.name)} swoops up high!</span>`);

    const initialX = this.x;
    let negative: boolean;
    // Swoop to the left if the target's to the left, the right if to the right, or either if level
    if (this.target.x < initialX) negative = true;
    else if (this.target.x > initialX) negative = false;
    else negative = prob(50);
    const F = world.spawn("/obj/effect/temp_visual/dragon_flight", this.loc, { negative });
    // Invert it for the swoop down later
    negative = !negative;

    const oldResize = this.resize;
    this.alpha = 204;
    this.resize = oldResize * 0.9;
    for (let i = 0; i < 3; i++) {
      await sleep(1);
      // Hit and killed on the way up (the narrowing from the check above doesn't survive the sleep)
      const stat = this.stat as Stat;
      if (this.destroyed || stat === Stat.Dead) {
        F.qdel();
        if (stat === Stat.Dead) {
          this.swooping &= ~Swoop.Damageable;
          this.alpha = 255;
          this.resize = oldResize;
        }
        return;
      }
    }
    this.alpha = 100;
    this.resize = oldResize * 0.7;
    this.swooping |= Swoop.Invulnerable;
    const oldMouseOpacity = this.mouseOpacity;
    this.mouseOpacity = 0;
    if (!(await this.sleepCheckDeath(7))) return;

    while (this.target && this.loc !== this.target.getTurf()) {
      const step = this.getTurf()?.getStep(dirTo(this.x, this.y, this.target.x, this.target.y));
      if (step) this.forceMove(step);
      if (!(await this.sleepCheckDeath(0.5))) return;
    }

    // It flies onto its target and rains fire down upon them
    const descentTime = 10;
    let lavaSuccess = true;
    if (lavaArena) lavaSuccess = await this.lavaArena();

    // Swoop direction continuity
    if (negative) {
      if (this.x >= initialX + 1 && this.x <= initialX + DRAKE_SWOOP_DIRECTION_CHANGE_RANGE) negative = false;
    } else if (this.x >= initialX - DRAKE_SWOOP_DIRECTION_CHANGE_RANGE && this.x <= initialX - 1) negative = true;
    world.spawn("/obj/effect/temp_visual/dragon_flight/end", this.loc, { negative });
    world.spawn("/obj/effect/temp_visual/dragon_swoop", this.loc);
    this.alpha = 255;
    this.resize = oldResize;
    if (!(await this.sleepCheckDeath(descentTime))) return;
    this.swooping &= ~Swoop.Invulnerable;
    this.mouseOpacity = oldMouseOpacity;
    this.iconState = "dragon";
    this.playSound("sound/effects/meteorimpact.ogg", 200, true);
    const here = this.getTurf();
    for (const T of rangeTurfs(1, this)) {
      for (const L of [...T.contents]) {
        if (!(L instanceof Living) || L === this) continue;
        if (L.stat) {
          this.visibleMessage(`<span class='warning'>${e(this.name)} slams down on ${e(L.name)}, crushing them!</span>`);
          L.gib();
          continue;
        }
        L.adjustBruteLoss(75);
        // Some mobs are deleted on death
        if (L.destroyed) continue;
        let throwDir = dirTo(this.x, this.y, L.x, L.y);
        if (L.loc === here) throwDir = pick(ALL_DIRS);
        L.throwAt(edgeTargetTurf(this, throwDir), 3, 1);
        this.visibleMessage(`<span class='warning'>${e(L.name)} is thrown clear of ${e(this.name)}!</span>`);
      }
      for (const M of [...T.contents]) if (M instanceof Mecha) M.takeDamage(75, "brute", "melee", true);
    }
    for (const M of world.mobsInView(this, 7)) world.fx({ kind: "shake", duration: 1500 }, M);

    this.density = true;
    if (!(await this.sleepCheckDeath(1))) return;
    this.swooping &= ~Swoop.Damageable;
    this.setRecoveryTime(swoopCooldown);
    if (!lavaSuccess) void this.arenaEscapeEnrage();
  }

  override exAct(severity: number) {
    if (severity === EXPLODE_LIGHT) return;
    super.exAct(severity);
  }

  override adjustHealth(amount: number, update = true, forced = false): number {
    if (!forced && this.swooping & Swoop.Invulnerable) return 0;
    return super.adjustHealth(amount, update, forced);
  }

  /** visible_message(): silent at the top of its swoop, which keeps every "was hit" message quiet */
  override visibleMessage(msg: string, selfMsg?: string, blindMsg?: string, self?: Mob | null, range = 7) {
    if (this.swooping & Swoop.Invulnerable) return;
    super.visibleMessage(msg, selfMsg, blindMsg, self, range);
  }

  override attackTarget(t: Atom): boolean {
    if (this.swooping) return false;
    return super.attackTarget(t);
  }

  override destroySurroundings() {
    if (!this.swooping) super.destroySurroundings();
  }

  /** Move() */
  override step(dir: number, ignoreAnchored = false): boolean {
    if (this.swooping) return false;
    return super.step(dir, ignoreAnchored);
  }

  override goto(target: Atom, delay: number, minimumDistance: number) {
    if (!this.swooping) super.goto(target, delay, minimumDistance);
  }
}

/** /mob/living/simple_animal/hostile/megafauna/dragon/lesser: the drake players become, swooping where they alt-click */
export class LesserDrake extends AshDrake {
  override type = `${DRAGON}/lesser`;
  override altClickOn(A: Atom) {
    if (!("throwing" in A)) return;
    if (this.playerCooldown >= world.time) {
      this.toChat(`<span class='warning'>You need to wait ${(this.playerCooldown - world.time) / 10} seconds before swooping again!</span>`);
      return;
    }
    void this.swoopAttack(false, A as Movable);
    // Fewer pools, but a longer delay between them
    void this.lavaPools(10, 2);
    // A separate cooldown, or it couldn't use its fire attacks
    this.playerCooldown = world.time + 200;
  }
}

/** /mob/living/simple_animal/hostile/megafauna/dragon/space_dragon: a single stream of fire, no swooping, and a tail sweep */
export class SpaceDragon extends AshDrake {
  override type = `${DRAGON}/space_dragon`;

  override initialize() {
    addSpell(this, createSpell("/obj/effect/proc_holder/spell/aoe_turf/repulse/spacedragon"));
    super.initialize();
  }

  /** fire_stream() */
  async fireStream(at: Atom | null = this.target) {
    this.playSound("sound/magic/fireball.ogg", 200, true);
    if (!(await this.sleepCheckDeath(0))) return;
    void this.fireLine(this.lineTarget(0, 20, at));
  }

  override openFire(_t: Atom) {
    if (this.swooping) return;
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    void this.fireStream();
  }

  override altClickOn(_A: Atom) {}
}

// ---- the drake's effects ----

/** /obj/effect/temp_visual/lava_warning: the ground glows, then turns to lava for a while */
export class LavaWarningEffect extends TempVisual {
  override type = LAVA_WARNING;
  resetTime = 10;
  override exAct() {}
  override initialize() {
    super.initialize();
    void this.fall(this.resetTime);
  }
  /** fall() */
  async fall(resetTime: number) {
    const T = this.getTurf();
    if (!T) return;
    this.playSound("sound/magic/fleshtostone.ogg", 80, true);
    await sleep(this.duration);
    world.playSound(T, "sound/magic/fireball.ogg", 200, true);
    for (const L of [...T.contents]) {
      if (!(L instanceof Living) || L.isType(DRAGON)) continue;
      L.adjustFireLoss(10);
      L.toChat("<span class='userdanger'>You fall directly into the pool of lava!</span>");
    }
    // Deals damage to mechs
    for (const M of [...T.contents]) if (M instanceof Mecha) M.takeDamage(45, "brute", "melee", true);
    // Lava for a while
    if (T.isType("/turf/closed") || T instanceof Lava) return;
    const resetTurf = T.type;
    const lava = T.changeTurf("/turf/open/lava/smooth");
    await sleep(resetTime);
    lava.changeTurf(resetTurf);
  }
}

/** /obj/effect/temp_visual/target: where a fireball is about to land */
export class FireballTarget extends TempVisual {
  override type = "/obj/effect/temp_visual/target";
  /** flame_hit: those already burnt by this volley, who take less */
  flameHit: Map<Living, boolean> | null = null;
  override exAct() {}
  override initialize() {
    super.initialize();
    void this.fall(this.flameHit);
  }
  /** fall() */
  async fall(flameHit: Map<Living, boolean> | null) {
    const T = this.getTurf();
    if (!T) return;
    this.playSound("sound/magic/fleshtostone.ogg", 80, true);
    world.spawn("/obj/effect/temp_visual/fireball", T);
    await sleep(this.duration);
    if (T instanceof Mineral) T.getsDrilled(null);
    world.playSound(T, "explosion", 80, true);
    world.spawn("/obj/effect/hotspot", T);
    hotspotExpose(T, 700, 50, true);
    for (const L of [...T.contents]) {
      if (!(L instanceof Living) || L.isType(DRAGON)) continue;
      if (flameHit && !flameHit.get(L)) {
        L.adjustFireLoss(40);
        L.toChat("<span class='userdanger'>You're hit by the drake's fire breath!</span>");
        flameHit.set(L, true);
      }
      // Already hit: far less
      else L.adjustFireLoss(10);
    }
  }
}

/** /obj/effect/temp_visual/fireball: falling from on high */
export class FallingFireball extends TempVisual {
  override type = "/obj/effect/temp_visual/fireball";
  override initialize() {
    super.initialize();
    // The animation holds its height
    this.pixelZ = 0;
    world.fx({ kind: "animate", id: this.id, offsets: [{ px: 0, py: 270, ms: 0 }, { px: 0, py: 0, ms: this.duration * 100 }] }, this);
  }
}

/** /obj/effect/temp_visual/dragon_flight: the drake rising off to one side */
export class DragonFlight extends TempVisual {
  override type = "/obj/effect/temp_visual/dragon_flight";
  negative = false;
  override initialize() {
    super.initialize();
    void this.flight(this.negative);
  }
  /** flight() */
  async flight(negative: boolean) {
    // Animated offsets are from its own pixel_x; pixel_z is the height
    const side = negative ? -1 : 1;
    world.fx({ kind: "animate", id: this.id, offsets: [{ px: side * DRAKE_SWOOP_HEIGHT * 0.1 - this.pixelX, py: DRAKE_SWOOP_HEIGHT * 0.15, ms: 300 }] }, this);
    await sleep(3);
    if (this.destroyed) return;
    this.iconState = "swoop";
    world.fx({ kind: "animate", id: this.id, offsets: [{ px: side * DRAKE_SWOOP_HEIGHT - this.pixelX, py: DRAKE_SWOOP_HEIGHT, ms: 700 }] }, this);
  }
}

/** /obj/effect/temp_visual/dragon_flight/end: the drake coming back down from one side */
export class DragonFlightEnd extends DragonFlight {
  override type = "/obj/effect/temp_visual/dragon_flight/end";
  override async flight(negative: boolean) {
    if (negative) this.pixelX = -DRAKE_SWOOP_HEIGHT;
    this.pixelZ = 0;
    // Starting DRAKE_SWOOP_HEIGHT up (its pixel_z), down to the ground
    world.fx({ kind: "animate", id: this.id, offsets: [{ px: 0, py: DRAKE_SWOOP_HEIGHT, ms: 0 }, { px: -16 - this.pixelX, py: 0, ms: 500 }] }, this);
  }
}

registerType(DRAGON, AshDrake);
registerType(`${DRAGON}/lesser`, LesserDrake);
registerType(`${DRAGON}/space_dragon`, SpaceDragon);
registerType(LAVA_WARNING, LavaWarningEffect);
registerType("/obj/effect/temp_visual/target", FireballTarget);
registerType("/obj/effect/temp_visual/fireball", FallingFireball);
registerType("/obj/effect/temp_visual/dragon_flight", DragonFlight);
registerType("/obj/effect/temp_visual/dragon_flight/end", DragonFlightEnd);
