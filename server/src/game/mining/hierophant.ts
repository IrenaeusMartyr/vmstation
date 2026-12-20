// The Hierophant (megafauna/hierophant.dm) and its club (necropolis_chests.dm): a floating club that makes you dance
// to its beat. Vortex blasts go off a moment after they appear, searing whoever is on them; it blinks about, fires
// walls of blasts in crosses, sends chasers that leave a trail of blasts after their targets, walls anyone it hunts
// outside its home into an arena, and releases expanding bursts. Without a target it returns to its beacon and heals.
// Its club, once it dies, does the same on a smaller scale and teleports its wielder and friends to a beacon
import { CARDINALS, ALL_DIRS } from "@vmstation/shared";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Mob, Stat } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { ItemAction } from "../action";
import { Projectile } from "../combat/weapons";
import { Effect, TempVisual } from "../effects/effects";
import { spiralRangeTurfs } from "../explosion";
import { keyName } from "../investigate";
import { Mecha } from "../mecha/mecha";
import { Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { AIStatus, HostileAnimal } from "../mobs/simple";
import { Mineral } from "../turfs/turfs";
import { pick, prob, pTheir } from "../util";
import { Megafauna } from "./megafauna";
import { sleep } from "../../engine/datum";

const e = escapeHtml;
const HIEROPHANT = "/mob/living/simple_animal/hostile/megafauna/hierophant";
const BLAST = "/obj/effect/temp_visual/hierophant/blast";
const TELEGRAPH = "/obj/effect/temp_visual/hierophant/telegraph";
const SQUARES = "/obj/effect/temp_visual/hierophant/squares";
/** GLOB.diagonals */
const DIAGONALS = [5, 9, 6, 10] as const;
/** HIEROPHANT_CLUB_CARDINAL_DAMAGE */
const HIEROPHANT_CLUB_CARDINAL_DAMAGE = 30;
const CLICK_CD_MELEE = 800;
/** The flash a vortex blast puts over its victim's screen: client.color #660099 */
const VORTEX_FLASH = [0x66 / 255, 0, 0, 0, 0, 0, 0, 0, 0x99 / 255, 0, 0, 0];

const dist = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
/** RANGE_TURFS() */
const rangeTurfs = (range: number, center: Atom) => [...world.turfsInRange(center, range)];

/** is_blocked_turf(T, exclude_mobs = TRUE) */
function isBlockedExcludingMobs(T: Turf): boolean {
  if (T.density) return true;
  return T.contents.some((A) => A.density && !(A instanceof Mob));
}

/** get_cardinal_dir() */
function getCardinalDir(A: Atom, B: Atom): number {
  const dx = Math.abs(B.x - A.x);
  const dy = Math.abs(B.y - A.y);
  const sx = Math.sign(B.x - A.x);
  const sy = Math.sign(B.y - A.y);
  const dir = (sy > 0 ? 1 : sy < 0 ? 2 : 0) | (sx > 0 ? 4 : sx < 0 ? 8 : 0);
  return dir & (Math.random() * (dx + dy) < dy ? 3 : 12);
}

/** get_dir() */
function getDir(A: Atom, B: Atom): number {
  const sx = Math.sign(B.x - A.x);
  const sy = Math.sign(B.y - A.y);
  return (sy > 0 ? 1 : sy < 0 ? 2 : 0) | (sx > 0 ? 4 : sx < 0 ? 8 : 0);
}

/** A vortex blast, made by `caster` */
function spawnBlast(T: Turf | null, caster: Mob | null, friendlyFire: boolean, vars: Partial<Pick<HierophantBlast, "damage" | "monsterDamageBoost">> = {}): HierophantBlast | null {
  if (!T) return null;
  return world.spawn<HierophantBlast>(BLAST, T, { caster, friendlyFireCheck: friendlyFire, ...vars });
}

/** hierophant_burst(): an expanding square of blasts, quicker the further it gets */
export async function hierophantBurst(caster: Mob | null, original: Turf | null, burstRange: number, spreadSpeed = 0.5) {
  if (!original) return;
  original.playSound("sound/machines/airlockopen.ogg", 200, true);
  let lastDist = 0;
  for (const T of spiralRangeTurfs(burstRange, original)) {
    const d = dist(original, T);
    if (d > lastDist) {
      lastDist = d;
      await sleep(100 + Math.min(burstRange - lastDist, 12) * spreadSpeed);
    }
    spawnBlast(T, caster, false);
  }
}

// ---- the effects ----

/** /obj/effect/temp_visual/hierophant: vortex energy, made by someone */
export class HierophantEffect extends TempVisual {
  override type = "/obj/effect/temp_visual/hierophant";
  caster: Mob | null = null;
}

/** /obj/effect/temp_visual/hierophant/squares: the trail it leaves as it moves, drilling rock */
export class HierophantSquares extends HierophantEffect {
  override type = SQUARES;
  override initialize() {
    super.initialize();
    if (this.loc instanceof Mineral) this.loc.getsDrilled(this.caster);
  }
}

/** /obj/effect/temp_visual/hierophant/wall: an arena wall. Only its caster, whatever is pulling it, and the
 * caster's projectiles get through */
export class HierophantWall extends HierophantEffect {
  override type = "/obj/effect/temp_visual/hierophant/wall";
  override density = true;
  override anchored = true;
  override initialize() {
    super.initialize();
    world.queueSmoothNeighbors(this);
    world.queueSmooth(this);
  }
  override destroy() {
    world.queueSmoothNeighbors(this);
    super.destroy();
  }
  override canPass(mover: Movable) {
    const c = this.caster;
    if (!c || c.destroyed) return false;
    if (mover === c.pulledBy) return true;
    if (mover instanceof Projectile && mover.firer === c) return true;
    return mover === c;
  }
}

/** /obj/effect/temp_visual/hierophant/blast: goes off 0.6 seconds after it appears, searing everyone on it (and
 * anyone crossing it in the moment it bursts) once each */
export class HierophantBlast extends HierophantEffect {
  override type = BLAST;
  damage = 10;
  /** Extra brute to megafauna and lavaland's fauna */
  monsterDamageBoost = true;
  /** Already hit, so ignored */
  private readonly hitThings = new Set<Atom>();
  /** Spares the caster's faction */
  friendlyFireCheck = false;
  /** Bursting, and hitting whoever crosses it */
  bursting = false;

  override initialize() {
    super.initialize();
    if (this.caster) this.hitThings.add(this.caster);
    if (this.loc instanceof Mineral) this.loc.getsDrilled(this.caster);
    void this.blast();
  }

  /** blast() */
  async blast() {
    const T = this.getTurf();
    if (!T) return;
    T.playSound("sound/magic/blind.ogg", 125, true, -5);
    await sleep(600);
    if (this.destroyed) return;
    this.bursting = true;
    this.doDamage(T);
    // Slightly forgiving; the burst animation is 150 ms
    await sleep(130);
    this.bursting = false;
  }

  override crossed(thing: Movable, oldLoc: Atom | null) {
    super.crossed(thing, oldLoc);
    if (this.bursting) this.doDamage(this.getTurf());
  }

  /** do_damage(): each living thing and mech on the turf, once */
  doDamage(T: Turf | null) {
    if (!this.damage || !T) return;
    const caster = this.caster;
    for (const L of [...T.contents]) {
      if (!(L instanceof Living) || this.hitThings.has(L)) continue;
      this.hitThings.add(L);
      if ((this.friendlyFireCheck && caster && caster.factionCheckMob(L)) || L.stat === Stat.Dead) continue;
      // flash_color()
      L.client?.sendFx({ kind: "color", colorSteps: [{ matrix: VORTEX_FLASH, ms: 0 }, { matrix: null, ms: 100 }] });
      L.playSound("sound/weapons/sear.ogg", 50, true, -4);
      L.toChat(`<span class='userdanger'>You're struck by a ${e(this.name)}!</span>`);
      const zone = pick(["head", "chest", "r_arm", "l_arm", "r_leg", "l_leg"]);
      const limbToHit = L instanceof Carbon && L.getBodypart(zone) ? zone : null;
      const armor = L.runArmorCheck(limbToHit, "melee", `Your armor absorbs ${e(this.name)}!`, `Your armor blocks part of ${e(this.name)}!`, 50, `Your armor was penetrated by ${e(this.name)}!`);
      L.applyDamage(this.damage, "burn", limbToHit, armor);
      // Mobs find and damage you
      if (L instanceof HostileAnimal && L.stat === Stat.Conscious && !L.target && L.aiStatus !== AIStatus.Off && !L.client && caster && !caster.destroyed) {
        if (dist(L, caster) <= L.aggroVisionRange) L.findTarget([caster], true);
        else {
          const CT = caster.getTurf();
          if (CT) L.goto(CT, L.moveToDelay, 3);
        }
      }
      if (this.monsterDamageBoost && (L instanceof Megafauna || L.isType("/mob/living/simple_animal/hostile/asteroid"))) L.adjustBruteLoss(this.damage);
      if (caster) log(LogCategory.Attack, `${keyName(caster)} struck ${keyName(L)} with a ${this.name}`);
    }
    for (const M of [...T.contents]) {
      if (!(M instanceof Mecha) || this.hitThings.has(M)) continue;
      this.hitThings.add(M);
      if (M.occupant) {
        if (this.friendlyFireCheck && caster && caster.factionCheckMob(M.occupant)) continue;
        M.occupant.toChat(`<span class='userdanger'>Your ${e(M.name)} is struck by a ${e(this.name)}!</span>`);
      }
      M.playSound("sound/weapons/sear.ogg", 50, true, -4);
      M.takeDamage(this.damage, "burn", null, false);
    }
  }
}

/** /obj/effect/temp_visual/hierophant/chaser: follows its target in short straight runs, leaving a blast on every
 * step, for just under ten seconds */
export class HierophantChaser extends HierophantEffect {
  override type = "/obj/effect/temp_visual/hierophant/chaser";
  target: Atom | null = null;
  /** The turf the target is actually on */
  targetturf: Turf | null = null;
  movingDir = 0;
  previousMovingDir = 0;
  morePreviouserMovingDir = 0;
  /** Steps left before recalculating */
  moving = 0;
  standardMovingBeforeRecalc = 4;
  tilesPerStep = 1;
  /** Milliseconds between steps */
  speed = 300;
  currentlySeeking = false;
  /** Whether its blasts spare the caster's faction */
  friendlyFireCheck = false;
  monsterDamageBoost = true;
  damage = 10;

  override initialize() {
    super.initialize();
    this.addTimer(() => void this.seekTarget(), 100);
  }

  /** get_target_dir(): towards the target, unless that would undo its last turn */
  getTargetDir(): number {
    let d = this.targetturf ? getCardinalDir(this, this.targetturf) : 0;
    if ((d !== this.previousMovingDir && d === this.morePreviouserMovingDir) || d === 0) {
      // Alternating, so recalculate
      d = pick(CARDINALS.filter((c) => c !== this.morePreviouserMovingDir));
    }
    return d;
  }

  /** seek_target() */
  async seekTarget() {
    if (this.currentlySeeking) return;
    this.currentlySeeking = true;
    this.targetturf = this.target?.getTurf() ?? null;
    while (this.target && !this.destroyed && this.currentlySeeking && this.x && this.y && this.targetturf) {
      if (!this.moving) {
        // Out of tiles to move: find more, and where the target is
        this.morePreviouserMovingDir = this.previousMovingDir;
        this.previousMovingDir = this.movingDir;
        this.movingDir = this.getTargetDir();
        const standardTargetDir = getCardinalDir(this, this.targetturf);
        // Would be repeating, so only a tile before checking
        if ((standardTargetDir !== this.previousMovingDir && standardTargetDir === this.morePreviouserMovingDir) || standardTargetDir === 0) this.moving = 1;
        else this.moving = this.standardMovingBeforeRecalc;
      }
      if (this.moving) {
        let T = this.getTurf();
        for (let i = 0; i < this.tilesPerStep && T; i++) {
          const next = T.getStep(this.movingDir);
          if (!next) break;
          T = next;
        }
        this.forceMove(T);
        this.makeBlast();
        this.moving--;
        await sleep(this.speed);
      }
      this.targetturf = this.target?.getTurf() ?? null;
    }
  }

  /** make_blast() */
  makeBlast() {
    spawnBlast(this.getTurf(), this.caster, this.friendlyFireCheck, { damage: this.damage, monsterDamageBoost: this.monsterDamageBoost });
  }
}

/** /obj/effect/hierophant: the beacon it, or its club's wielder, teleports back to */
export class HierophantBeacon extends Effect {
  override type = "/obj/effect/hierophant";
  override exAct() {}

  /** attackby(): its own club takes it back, after five seconds */
  override attackBy(I: Item, user: Mob): boolean | Promise<boolean> {
    if (!(I instanceof HierophantClub)) return super.attackBy(I, user);
    const H = I;
    if (H.timer > world.time) return true;
    if (H.beacon !== this) {
      user.toChat("<span class='hierophant_warning'>You touch the beacon with the club, but nothing happens.</span>");
      return true;
    }
    user.toChat("<span class='notice'>You start removing your hierophant beacon...</span>");
    H.timer = world.time + 5100;
    void H.prepareIconUpdate();
    void user.doAfter(5000, this).then((ok) => {
      if (ok) {
        this.playSound("sound/magic/blind.ogg", 200, true, -4);
        world.spawn(`${TELEGRAPH}/teleport`, this.getTurf(), { caster: user });
        user.toChat(`<span class='hierophant_warning'>You collect ${e(this.name)}, reattaching it to the club!</span>`);
        H.beacon = null;
        H.updateActionButtons();
        this.qdel();
      } else {
        H.timer = world.time;
        void H.prepareIconUpdate();
      }
    });
    return true;
  }
}

// ---- the boss ----

/** /mob/living/simple_animal/hostile/megafauna/hierophant */
export class Hierophant extends Megafauna {
  override type = HIEROPHANT;
  /** Range of its burst */
  burstRange = 3;
  /** Range of its cross blasts' walls */
  beamRange = 5;
  /** How fast its chasers are now */
  chaserSpeed = 300;
  /** The world.time its chasers come off cooldown (initially its base cooldown) */
  chaserCooldown = 10100;
  /** Base cooldown for major attacks */
  majorAttackCooldown = 6000;
  /** The world.time it may next make an arena (initially its base cooldown) */
  arenaCooldown = 20000;
  /** Doing something that means standing still and not attacking */
  blinking = false;
  /** The beacon it returns to */
  spawnedBeacon: HierophantBeacon | null = null;
  /** Life() ticks without a target before it returns to its beacon */
  timeoutTime = 15;
  /** It timed out, returned to its beacon and healed */
  didReset = true;
  killPhrases: string[] = [];
  targetPhrases: string[] = [];
  /** Who was nearby when it started dying */
  storedNearby: Living[] = [];

  override initialize() {
    super.initialize();
    this.spawnedBeacon = world.spawn<HierophantBeacon>("/obj/effect/hierophant", this.loc);
  }

  /** SLEEP_CHECK_DEATH() */
  private async sleepCheckDeath(ms: number): Promise<boolean> {
    await sleep(ms);
    return this.alive();
  }

  /** animate(src, color = "#660099", time = 6): purple while it winds up a major attack */
  private purple(): string | null {
    const oldcolor = this.color;
    this.color = "#660099";
    return oldcolor;
  }

  /** Back to its old colour, then its atom colours */
  private unpurple(oldcolor: string | null) {
    this.color = oldcolor;
    this.addTimer(() => this.updateAtomColour(), 800);
  }

  override openFire(_t: Atom) {
    if (this.blinking) return;
    const target = this.target;
    if (!target) return;
    this.calculateRage();
    const blinkCounter = 1 + Math.floor(this.angerModifier * 0.08);
    const crossCounter = 1 + Math.floor(this.angerModifier * 0.12);

    this.arenaTrap(target);
    // Lower cooldowns with more anger
    this.rangedCooldown = world.time + Math.max(500, this.rangedCooldownTime - this.angerModifier * 75);

    let targetSlowness = 0;
    const L = target instanceof Living ? target : null;
    if (L) targetSlowness += L.movementDelay();
    if (this.client) targetSlowness += 100;
    targetSlowness = Math.max(targetSlowness, 100);
    this.chaserSpeed = Math.max(100, 300 - this.angerModifier * 4 + (targetSlowness - 100) * 0.5);

    if (this.client) {
      switch (this.chosenAttack) {
        case 1:
          void this.blink(target);
          break;
        case 2:
          void this.chaserSwarm(blinkCounter, targetSlowness, crossCounter);
          break;
        case 3:
          void this.crossBlastSpam(blinkCounter, targetSlowness, crossCounter);
          break;
        case 4:
          void this.blinkSpam(blinkCounter, targetSlowness, crossCounter);
          break;
      }
      return;
    }

    if (L?.stat === Stat.Dead && !this.blinking && dist(this, L) > 2) {
      void this.blink(L);
      return;
    }

    // A major ranged attack
    if (prob(this.angerModifier * 0.75)) {
      let possibilities: string[] = [];
      if (crossCounter > 1) possibilities.push("cross_blast_spam");
      if (dist(this, target) > 2) possibilities.push("blink_spam");
      if (this.chaserCooldown < world.time) {
        if (prob(this.angerModifier * 2)) possibilities = ["chaser_swarm"];
        else possibilities.push("chaser_swarm");
      }
      if (possibilities.length) {
        switch (pick(possibilities)) {
          case "blink_spam":
            void this.blinkSpam(blinkCounter, targetSlowness, crossCounter);
            break;
          case "cross_blast_spam":
            void this.crossBlastSpam(blinkCounter, targetSlowness, crossCounter);
            break;
          case "chaser_swarm":
            void this.chaserSwarm(blinkCounter, targetSlowness, crossCounter);
            break;
        }
        return;
      }
    }

    if (this.chaserCooldown < world.time) {
      // Chasers off cooldown: fire some
      const C = this.spawnChaser(target, this.chaserSpeed);
      this.chaserCooldown = world.time + 10100;
      if ((prob(this.angerModifier) || target.adjacent(this)) && target !== this) {
        const OC = this.spawnChaser(target, this.chaserSpeed * 1.5);
        OC.moving = 4;
        OC.movingDir = pick(CARDINALS.filter((d) => d !== C.movingDir));
      }
    } else if (prob(10 + this.angerModifier * 0.5) && dist(this, target) > 2) void this.blink(target);
    else if (prob(70 - this.angerModifier)) {
      // A cross blast of some kind; all ways when it's furious
      if (prob(this.angerModifier * (2 / targetSlowness)) && this.health < this.maxHealth * 0.5) void this.blasts(target, ALL_DIRS);
      else if (prob(60)) void this.blasts(target, CARDINALS);
      else void this.blasts(target, DIAGONALS);
    } else void this.burst(this.getTurf()); // just release a burst of power
  }

  private spawnChaser(target: Atom, speed: number): HierophantChaser {
    return world.spawn<HierophantChaser>("/obj/effect/temp_visual/hierophant/chaser", this.loc, { caster: this, target, friendlyFireCheck: false, ...(speed && { speed }) });
  }

  /** blink_spam(): below half health, blinking at the target again and again; otherwise once */
  async blinkSpam(blinkCounter: number, targetSlowness: number, _crossCounter: number) {
    this.rangedCooldown = world.time + Math.max(500, this.majorAttackCooldown - this.angerModifier * 75);
    if (this.health < this.maxHealth * 0.5 && blinkCounter > 1) {
      this.visibleMessage("<span class='hierophant'>\"Mx ampp rsx iwgeti.\"</span>");
      const oldcolor = this.purple();
      if (!(await this.sleepCheckDeath(600))) return;
      while (this.target && !this.target.destroyed && blinkCounter) {
        // On the same tile as them after about a second, so it can stop
        if (this.loc === this.target.loc || this.loc === this.target) break;
        blinkCounter--;
        this.blinking = false;
        void this.blink(this.target);
        this.blinking = true;
        if (!(await this.sleepCheckDeath(400 + targetSlowness))) return;
      }
      this.unpurple(oldcolor);
      if (!(await this.sleepCheckDeath(800))) return;
      this.blinking = false;
    } else if (this.target) void this.blink(this.target);
  }

  /** cross_blast_spam(): cross after cross under the target */
  async crossBlastSpam(_blinkCounter: number, targetSlowness: number, crossCounter: number) {
    this.rangedCooldown = world.time + Math.max(500, this.majorAttackCooldown - this.angerModifier * 75);
    this.visibleMessage("<span class='hierophant'>\"Piezi mx rsalivi xs vyr.\"</span>");
    this.blinking = true;
    const oldcolor = this.purple();
    if (!(await this.sleepCheckDeath(600))) return;
    while (this.target && !this.target.destroyed && crossCounter) {
      crossCounter--;
      void this.blasts(this.target, prob(60) ? CARDINALS : DIAGONALS);
      if (!(await this.sleepCheckDeath(600 + targetSlowness))) return;
    }
    this.unpurple(oldcolor);
    if (!(await this.sleepCheckDeath(800))) return;
    this.blinking = false;
  }

  /** chaser_swarm(): a chaser each way after its targets, the main target last */
  async chaserSwarm(_blinkCounter: number, targetSlowness: number, _crossCounter: number) {
    this.rangedCooldown = world.time + Math.max(500, this.majorAttackCooldown - this.angerModifier * 75);
    this.visibleMessage("<span class='hierophant'>\"Mx gerrsx lmhi.\"</span>");
    this.blinking = true;
    const oldcolor = this.purple();
    if (!(await this.sleepCheckDeath(600))) return;
    const targets = this.listTargets();
    const cardinalCopy: number[] = [...CARDINALS];
    while (targets.length && cardinalCopy.length) {
      let pickedtarget: Atom | null = pick(targets);
      if (targets.length >= cardinalCopy.length) {
        pickedtarget = pick(targets);
        targets.splice(targets.indexOf(pickedtarget), 1);
      }
      if (!(pickedtarget instanceof Living) || pickedtarget.stat === Stat.Dead) {
        pickedtarget = this.target;
        // The main target is dead and it's out of living targets
        if (!pickedtarget || pickedtarget.destroyed || (pickedtarget instanceof Living && pickedtarget.stat === Stat.Dead)) break;
      }
      const C = this.spawnChaser(pickedtarget, this.chaserSpeed);
      C.moving = 3;
      C.movingDir = cardinalCopy.splice(Math.floor(Math.random() * cardinalCopy.length), 1)[0];
      if (!(await this.sleepCheckDeath(800 + targetSlowness))) return;
    }
    this.chaserCooldown = world.time + 10100;
    this.unpurple(oldcolor);
    if (!(await this.sleepCheckDeath(800))) return;
    this.blinking = false;
  }

  /** blasts(): a telegraph under the victim, then a blast there with walls of them running out each way */
  async blasts(victim: Atom | null, directions: readonly number[] = CARDINALS) {
    const T = victim?.getTurf();
    if (!T) return;
    if (directions === CARDINALS) world.spawn(`${TELEGRAPH}/cardinal`, T, { caster: this });
    else if (directions === DIAGONALS) world.spawn(`${TELEGRAPH}/diagonal`, T, { caster: this });
    else world.spawn(TELEGRAPH, T, { caster: this });
    T.playSound("sound/effects/bin_close.ogg", 200, true);
    if (!(await this.sleepCheckDeath(200))) return;
    spawnBlast(T, this, false);
    for (const d of directions) this.blastWall(T, d);
  }

  /** blast_wall(): blasts beam_range tiles out */
  blastWall(T: Turf, setDir: number) {
    let J = T.getStep(setDir);
    for (let i = 0; i < this.beamRange; i++) {
      spawnBlast(J, this, false);
      J = J?.getStep(setDir) ?? null;
    }
  }

  /** arena_trap(): walls eleven tiles out around a living victim outside its home, blinking in if it's too far */
  arenaTrap(victim: Atom | null) {
    const T = victim?.getTurf();
    if (!(victim instanceof Mob) || victim.stat === Stat.Dead || !T || this.arenaCooldown > world.time) return;
    if ((T.area.isType("/area/ruin/unpowered/hierophant") || this.getTurf()?.area.isType("/area/ruin/unpowered/hierophant")) && victim !== this) return;
    this.arenaCooldown = world.time + 20000;
    for (const d of CARDINALS) void this.arenaSquares(T, d);
    for (const t of rangeTurfs(11, T)) {
      if (dist(t, T) !== 11) continue;
      world.spawn("/obj/effect/temp_visual/hierophant/wall", t, { caster: this });
      spawnBlast(t, this, false);
    }
    // Out of range: it needs to get closer
    if (dist(this, T) >= 11) void this.blink(T);
  }

  /** arena_squares(): the effect running out from the arena's middle */
  async arenaSquares(T: Turf, setDir: number) {
    let J = T.getStep(setDir);
    for (let i = 0; i < 10; i++) {
      const HS = world.spawn(SQUARES, J);
      HS.dir = setDir;
      J = J?.getStep(setDir) ?? null;
      if (!(await this.sleepCheckDeath(50))) return;
    }
  }

  /** blink(): fading out amid blasts at both ends, and back in on the victim's turf */
  async blink(victim: Atom | null) {
    if (this.blinking || !victim) return;
    const T = victim.getTurf();
    const source = this.getTurf();
    if (!T || !source) return;
    world.spawn(TELEGRAPH, T, { caster: this });
    world.spawn(TELEGRAPH, source, { caster: this });
    T.playSound("sound/magic/wand_teleport.ogg", 200, true);
    source.playSound("sound/machines/airlockopen.ogg", 200, true);
    this.blinking = true;
    // A short delay before it starts
    if (!(await this.sleepCheckDeath(200))) return;
    world.spawn(`${TELEGRAPH}/teleport`, T, { caster: this });
    world.spawn(`${TELEGRAPH}/teleport`, source, { caster: this });
    for (const t of rangeTurfs(1, T)) spawnBlast(t, this, false, { damage: 30 });
    for (const t of rangeTurfs(1, source)) spawnBlast(t, this, false, { damage: 30 });
    this.alpha = 0;
    world.fx({ kind: "animate", id: this.id, offsets: [{ px: 0, py: 0, alpha: 0, ms: 200 }] }, this);
    if (!(await this.sleepCheckDeath(100))) return;
    this.visibleMessage(`<span class='hierophant_warning'>${e(this.name)} fades out!</span>`);
    this.density = false;
    if (!(await this.sleepCheckDeath(200))) return;
    this.forceMove(T);
    if (!(await this.sleepCheckDeath(100))) return;
    this.alpha = 255;
    world.fx({ kind: "animate", id: this.id, offsets: [{ px: 0, py: 0, alpha: 0, ms: 0 }, { px: 0, py: 0, alpha: 255, ms: 200 }] }, this);
    if (!(await this.sleepCheckDeath(100))) return;
    this.density = true;
    this.visibleMessage(`<span class='hierophant_warning'>${e(this.name)} fades in!</span>`);
    // The blasts it made go off about now
    if (!(await this.sleepCheckDeath(100))) return;
    this.blinking = false;
  }

  /** melee_blast(): a 3x3 of blasts around the victim */
  async meleeBlast(victim: Atom | null) {
    const T = victim?.getTurf();
    if (!T) return;
    world.spawn(TELEGRAPH, T, { caster: this });
    T.playSound("sound/effects/bin_close.ogg", 200, true);
    if (!(await this.sleepCheckDeath(200))) return;
    for (const t of rangeTurfs(1, T)) spawnBlast(t, this, false);
  }

  /** burst() */
  burst(original: Turf | null, spreadSpeed?: number) {
    return hierophantBurst(this, original, this.burstRange, spreadSpeed);
  }

  /** Life(): with no target for fifteen ticks, it returns to its beacon and repairs itself */
  override life(seconds: number) {
    super.life(seconds);
    if (!this.alive() || !this.spawnedBeacon || this.spawnedBeacon.destroyed || this.client) return;
    if (this.target || this.loc === this.spawnedBeacon.loc) this.timeoutTime = 15;
    else this.timeoutTime--;
    if (this.timeoutTime <= 0 && !this.didReset) {
      this.didReset = true;
      this.visibleMessage("<span class='hierophant_warning'>\"Vixyvrmrk xs fewi...\"</span>");
      void this.blink(this.spawnedBeacon);
      // Half its missing health back, and at least a tenth of its maximum
      this.adjustHealth(Math.min((this.health - this.maxHealth) * 0.5, -250));
      this.wander = 0;
      if (this.health > this.maxHealth * 0.9) this.visibleMessage("<span class='hierophant'>\"Vitemvw gsqtpixi. Stivexmrk ex qebmqyq ijjmgmirgc.\"</span>");
      else this.visibleMessage("<span class='hierophant'>\"Vitemvw gsqtpixi. Stivexmsrep ijjmgmirgc gsqtvsqmwih.\"</span>");
    }
  }

  /** death(): shrinking with a ten-tile burst, and only then dying (and leaving its club) */
  override death(gibbed = false) {
    if (this.health > 0 || this.stat === Stat.Dead) return;
    this.stat = Stat.Dead;
    // A fancy animation, a huge burst, and its staff left behind
    this.blinking = true;
    this.visibleMessage("<span class='hierophant'>\"Mrmxmexmrk wipj-hiwxvygx wiuyirgi...\"</span>");
    this.visibleMessage(`<span class='hierophant_warning'>${e(this.name)} shrinks, releasing a massive burst of energy!</span>`);
    for (const M of world.mobsInView(this, 7)) if (M instanceof Living) this.storedNearby.push(M);
    void hierophantBurst(null, this.getTurf(), 10).then(() => {
      if (this.destroyed) return;
      // The deathgasp won't run while it's dead
      this.stat = Stat.Conscious;
      super.death(gibbed);
    });
  }

  override destroy() {
    this.spawnedBeacon?.qdel();
    this.spawnedBeacon = null;
    super.destroy();
  }

  /** devour(): the body dusted, its things dropped */
  override devour(L: Living) {
    for (const W of [...L.contents]) {
      if (!(W instanceof Item) || W.isType("/obj/item/organ") || W.isType("/obj/item/bodypart")) continue;
      if (!L.dropItem(W)) W.qdel();
    }
    this.visibleMessage(`<span class='hierophant_warning'>"${e(pick(this.killPhrases))}"</span>`);
    this.visibleMessage(`<span class='hierophant_warning'>${e(this.name)} annihilates ${e(L.name)}!</span>`, `<span class='userdanger'>You annihilate ${e(L.name)}, restoring your health!</span>`);
    this.adjustHealth(-L.maxHealth * 0.5);
    L.dust();
    return true;
  }

  /** CanAttack(): legion brood are passing distractions */
  override canAttack(theTarget: Atom | null): boolean {
    const r = super.canAttack(theTarget);
    if (theTarget?.isType("/mob/living/simple_animal/hostile/asteroid/hivelordbrood")) return false;
    return r;
  }

  override giveTarget(newTarget: Atom | null) {
    const same = newTarget === this.target;
    const r = super.giveTarget(newTarget);
    if (r && this.target && !same) {
      this.visibleMessage(`<span class='hierophant_warning'>"${e(pick(this.targetPhrases))}"</span>`);
      if (this.spawnedBeacon && this.loc === this.spawnedBeacon.loc && this.didReset) this.arenaTrap(this);
    }
    return r;
  }

  override adjustHealth(amount: number, update = true, forced = false): number {
    const r = super.adjustHealth(amount, update, forced);
    if (r && !this.blinking) {
      this.wander = 1;
      this.didReset = false;
    }
    return r;
  }

  /** AttackingTarget(): a burst at the living, a fast one if it's on cooldown; the dead are devoured */
  override attackTarget(t: Atom): boolean {
    if (this.blinking) return false;
    const target = this.target;
    if (!(target instanceof Living)) return super.attackTarget(t);
    if (target.stat !== Stat.Dead) {
      if (this.rangedCooldown <= world.time) {
        this.calculateRage();
        this.rangedCooldown = world.time + Math.max(500, this.rangedCooldownTime - this.angerModifier * 75);
        void this.burst(this.getTurf());
      } else {
        this.burstRange = 3;
        void this.burst(this.getTurf(), 0.25);
      }
    } else this.devour(target);
    return false;
  }

  override destroySurroundings() {
    if (!this.blinking) super.destroySurroundings();
  }

  override step(dir: number, ignoreAnchored = false): boolean {
    if (this.blinking) return false;
    return super.step(dir, ignoreAnchored);
  }

  /** Moved(): squares left behind, a clank, and an arena for its target */
  override afterMove(oldLoc: Atom | null, dir: number) {
    const here = this.loc;
    super.afterMove(oldLoc, dir);
    if (this.loc === here) this.movedEffects(oldLoc, dir);
  }

  /** forceMove() calls Moved() too */
  override forceMove(dest: Atom | null): boolean {
    const oldLoc = this.loc;
    const r = super.forceMove(dest);
    if (r && oldLoc !== dest) this.movedEffects(oldLoc, 0);
    return r;
  }

  private movedEffects(oldLoc: Atom | null, dir: number) {
    if (this.stat !== Stat.Conscious) return;
    const HS = world.spawn(SQUARES, oldLoc);
    HS.dir = dir;
    this.playSound("sound/mecha/mechmove04.ogg", 150, true, -4);
    if (this.target) this.arenaTrap(this.target);
  }

  override goto(target: Atom, delay: number, minimumDistance: number) {
    this.wander = 1;
    if (!this.blinking) super.goto(target, delay, minimumDistance);
  }

  /** calculate_rage(): how angry it is overall */
  calculateRage() {
    // It's doing something, so it may need to heal if it recalls
    this.didReset = false;
    this.angerModifier = Math.max(0, Math.min(50, (this.maxHealth - this.health) / 42));
    this.burstRange = 3 + Math.floor(this.angerModifier * 0.08);
    this.beamRange = 5 + Math.floor(this.angerModifier * 0.12);
  }
}

// ---- the club ----

/** /datum/action/item_action/vortex_recall */
class VortexRecallAction extends ItemAction {
  override name = "Vortex Recall";
  override desc = "Recall yourself, and anyone nearby, to an attuned hierophant beacon at any time.<br>If the beacon is still attached, will detach it.";
  constructor(readonly club: HierophantClub) {
    super(club);
    this.iconIcon = "icons/mob/actions/actions_items";
    this.buttonIconState = "vortex_recall";
  }
  override isAvailable(): boolean {
    if (this.club.teleporting) return false;
    return super.isAvailable();
  }
}

/** /datum/action/item_action/toggle_unfriendly_fire */
class ToggleUnfriendlyFireAction extends ItemAction {
  override name = "Toggle Friendly Fire [ON]";
  override desc = "Toggles if the club's blasts cause friendly fire.";
  constructor(readonly club: HierophantClub) {
    super(club);
    this.iconIcon = "icons/mob/actions/actions_items";
    this.buttonIconState = "vortex_ff_on";
  }
  override trigger(): boolean {
    if (!super.trigger()) return false;
    this.updateButtonIcon();
    return true;
  }
  override updateButtonIcon() {
    if (this.club.friendlyFireCheck) {
      this.buttonIconState = "vortex_ff_off";
      this.name = "Toggle Friendly Fire [OFF]";
    } else {
      this.buttonIconState = "vortex_ff_on";
      this.name = "Toggle Friendly Fire [ON]";
    }
    super.updateButtonIcon();
  }
}

/** /obj/item/hierophant_club */
export class HierophantClub extends Item {
  override type = "/obj/item/hierophant_club";
  /** The cooldown between its ranged attacks */
  cooldownTime = 2000;
  /** The cooldown between chasers */
  chaserCooldown = 8100;
  /** The world.time its chasers come off cooldown */
  chaserTimer = 0;
  chaserSpeed = 80;
  /** The world.time its cooldown ends */
  timer = 0;
  /** How long the cardinal blast's walls are */
  blastRange = 13;
  beacon: HierophantBeacon | null = null;
  teleporting = false;
  /** Whether its blasts spare its wielder's faction */
  friendlyFireCheck = false;
  readonly actions: ItemAction[] = [];

  override initialize() {
    super.initialize();
    this.actions.push(new VortexRecallAction(this), new ToggleUnfriendlyFireAction(this));
  }

  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    for (const A of this.actions) A.grant(user);
  }

  override dropped(user: Mob) {
    for (const A of this.actions) A.remove(user);
    super.dropped(user);
  }

  override destroy() {
    for (const A of this.actions.splice(0)) A.qdel();
    super.destroy();
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='hierophant_warning'>The${this.beacon ? " beacon is not currently" : "re is a beacon"} attached.</span>`);
    return out;
  }

  /** update_action_buttons_icon() */
  updateActionButtons() {
    for (const A of this.actions) A.updateButtonIcon();
  }

  /** afterattack(): a 3x3 of blasts up close; at range a chaser at the living, cross blasts at anything else in
   * view, and rock within five tiles even unseen */
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    const T = target.getTurf();
    if (!T || this.timer > world.time) return;
    this.calculateAngerMod(user);
    // Melee attacks only cause melee blasts, with an accordingly short cooldown
    this.timer = world.time + CLICK_CD_MELEE;
    if (proximity) {
      void this.aoeBurst(T, user);
      log(LogCategory.Attack, `${keyName(user)} fired 3x3 blast at ${keyName(target)} with ${this.name}`);
    } else if (target instanceof Mineral && dist(user, target) < 6) {
      void this.cardinalBlasts(T, user);
      this.timer = world.time + this.cooldownTime;
    } else if (user.getTurf() && world.inView(user.getTurf()!, target, 5)) {
      this.timer = world.time + this.cooldownTime;
      if (target instanceof Living && this.chaserTimer <= world.time) {
        this.chaserTimer = world.time + this.chaserCooldown;
        world.spawn<HierophantChaser>("/obj/effect/temp_visual/hierophant/chaser", user.getTurf(), {
          caster: user,
          target,
          friendlyFireCheck: this.friendlyFireCheck,
          ...(this.chaserSpeed && { speed: this.chaserSpeed }),
          damage: 30,
          monsterDamageBoost: false,
        });
        log(LogCategory.Attack, `${keyName(user)} fired a chaser at ${keyName(target)} with ${this.name}`);
      } else {
        void this.cardinalBlasts(T, user);
        log(LogCategory.Attack, `${keyName(user)} fired cardinal blast at ${keyName(target)} with ${this.name}`);
      }
    } else {
      user.toChat("<span class='warning'>That target is out of range!</span>");
      this.timer = world.time;
    }
    void this.prepareIconUpdate();
  }

  /** calculate_anger_mod(): stronger as the wielder is hurt */
  calculateAngerMod(user: Mob) {
    this.chaserCooldown = 8100;
    this.cooldownTime = 2000;
    this.chaserSpeed = 80;
    this.blastRange = 13;
    if (user instanceof Living) {
      const healthPercent = user.health / user.maxHealth;
      // Two tenths of a second for each missing 10% of health
      this.chaserCooldown += Math.floor(healthPercent * 20) * 100;
      // One tenth of a second for each missing 10% of health
      this.cooldownTime += Math.floor(healthPercent * 10) * 100;
      // One tenth of a second faster for each missing 10% of health
      this.chaserSpeed = Math.max(this.chaserSpeed + healthPercent * 100, 50);
      // One more tile for each missing 10% of health
      this.blastRange -= Math.floor(healthPercent * 10);
    }
  }

  override updateIcon() {
    this.iconState = `hierophant_club${this.timer <= world.time ? "_ready" : ""}${this.beacon && !this.beacon.destroyed ? "" : "_beacon"}`;
    this.itemState = this.iconState;
    super.updateIcon();
    if (this.loc instanceof Mob) this.loc.updateInhands();
  }

  /** prepare_icon_update(): now, and again when the cooldown is up */
  async prepareIconUpdate() {
    this.updateIcon();
    await sleep(this.timer - world.time);
    if (!this.destroyed) this.updateIcon();
  }

  /** ui_action_click(): toggling friendly fire; placing the beacon; or teleporting to it with everyone nearby */
  uiActionClick(user: Mob, action: ItemAction) {
    if (action instanceof ToggleUnfriendlyFireAction) {
      this.friendlyFireCheck = !this.friendlyFireCheck;
      user.toChat(`<span class='warning'>You toggle friendly fire ${this.friendlyFireCheck ? "off" : "on"}!</span>`);
      return;
    }
    if (this.timer > world.time) return;
    // The staff has to be held to teleport
    if (!user.isHolding(this)) {
      user.toChat(`<span class='warning'>You need to hold the club in your hands to ${this.beacon ? "teleport with it" : "detach the beacon"}!</span>`);
      return;
    }
    if (!this.beacon || this.beacon.destroyed) {
      void this.detachBeacon(user);
      return;
    }
    void this.recall(user, this.beacon);
  }

  private async detachBeacon(user: Mob) {
    if (!user.loc?.isTurf()) {
      user.toChat("<span class='warning'>You need to be on solid ground to detach the beacon!</span>");
      return;
    }
    user.visibleMessage(`<span class='hierophant_warning'>${e(user.name)} starts fiddling with ${e(this.name)}'s pommel...</span>`, "<span class='notice'>You start detaching the hierophant beacon...</span>");
    this.timer = world.time + 5100;
    void this.prepareIconUpdate();
    if ((await user.doAfter(5000, user)) && !this.beacon) {
      const T = user.getTurf();
      T?.playSound("sound/magic/blind.ogg", 200, true, -4);
      world.spawn(`${TELEGRAPH}/teleport`, T, { caster: user });
      this.beacon = world.spawn<HierophantBeacon>("/obj/effect/hierophant", T);
      this.updateActionButtons();
      user.visibleMessage(
        `<span class='hierophant_warning'>${e(user.name)} places a strange machine beneath ${pTheir(user)} feet!</span>`,
        "<span class='hierophant'>You detach the hierophant beacon, allowing you to teleport yourself and any allies to it at any time!</span>\n<span class='notice'>You can remove the beacon to place it again by striking it with the club.</span>",
      );
    } else {
      this.timer = world.time;
      void this.prepareIconUpdate();
    }
  }

  /** Abandoning a teleport: the cooldown and beacon reset */
  private cancelTeleport(user: Mob | null) {
    this.teleporting = false;
    if (user) this.updateActionButtons();
    this.timer = world.time;
    void this.prepareIconUpdate();
    if (this.beacon) this.beacon.iconState = "hierophant_tele_off";
  }

  private async recall(user: Mob, beacon: HierophantBeacon) {
    // Too close to the beacon
    if (dist(user, beacon) <= 2) {
      user.toChat("<span class='warning'>You are too close to the beacon to teleport to it!</span>");
      return;
    }
    const BT = beacon.getTurf();
    if (!BT || isBlockedExcludingMobs(BT)) {
      user.toChat("<span class='warning'>The beacon is blocked by something, preventing teleportation!</span>");
      return;
    }
    if (!user.loc?.isTurf()) {
      user.toChat("<span class='warning'>You don't have enough space to teleport from here!</span>");
      return;
    }
    // Start channelling
    this.teleporting = true;
    this.updateActionButtons();
    user.visibleMessage(`<span class='hierophant_warning'>${e(user.name)} starts to glow faintly...</span>`);
    this.timer = world.time + 5000;
    void this.prepareIconUpdate();
    beacon.iconState = "hierophant_tele_on";
    const TE1 = world.spawn(`${TELEGRAPH}/edge`, user.loc);
    const TE2 = world.spawn(`${TELEGRAPH}/edge`, beacon.loc);
    if ((await user.doAfter(4000, user)) && !user.destroyed && this.beacon) {
      const T = this.beacon.getTurf();
      const source = user.getTurf();
      if (!T || !source || isBlockedExcludingMobs(T)) {
        user.toChat("<span class='warning'>The beacon is blocked by something, preventing teleportation!</span>");
        this.cancelTeleport(user);
        return;
      }
      world.spawn(TELEGRAPH, T, { caster: user });
      world.spawn(TELEGRAPH, source, { caster: user });
      T.playSound("sound/magic/wand_teleport.ogg", 200, true);
      source.playSound("sound/machines/airlockopen.ogg", 200, true);
      // No walking away
      if (!(await user.doAfter(300, user)) || user.destroyed || !this.beacon || this.beacon.destroyed) {
        this.cancelTeleport(user.destroyed ? null : user);
        return;
      }
      if (isBlockedExcludingMobs(T)) {
        user.toChat("<span class='warning'>The beacon is blocked by something, preventing teleportation!</span>");
        this.cancelTeleport(user);
        return;
      }
      log(LogCategory.Game, `${keyName(user)} teleported self from (${source.x},${source.y},${source.z}) to ${this.beacon.name}`);
      world.spawn(`${TELEGRAPH}/teleport`, T, { caster: user });
      world.spawn(`${TELEGRAPH}/teleport`, source, { caster: user });
      // Blasts that spare allies at the beacon, but absolutely hurt enemies left behind
      for (const t of rangeTurfs(1, T)) spawnBlast(t, user, true, { damage: 30 });
      for (const t of rangeTurfs(1, source)) spawnBlast(t, user, true, { damage: 30 });
      // Everyone nearby comes along regardless
      for (const t of rangeTurfs(1, source)) for (const L of [...t.contents]) if (L instanceof Living) void this.teleportMob(source, L, T, user);
      // The blasts detonate about now
      await sleep(600);
      if (this.beacon) this.beacon.iconState = "hierophant_tele_off";
    } else {
      TE1.qdel();
      TE2.qdel();
      this.timer = world.time;
      void this.prepareIconUpdate();
    }
    if (this.beacon) this.beacon.iconState = "hierophant_tele_off";
    this.teleporting = false;
    if (!user.destroyed) this.updateActionButtons();
  }

  /** teleport_mob(): to the same place relative to the beacon as they were to the wielder */
  async teleportMob(source: Turf, M: Living, target: Turf, user: Mob) {
    const turfToTeleportTo = target.getStep(getDir(source, M));
    if (!turfToTeleportTo || isBlockedExcludingMobs(turfToTeleportTo)) return;
    world.fx({ kind: "animate", id: M.id, offsets: [{ px: 0, py: 0, alpha: 0, ms: 200 }] }, M);
    M.alpha = 0;
    await sleep(100);
    if (M.destroyed) return;
    M.visibleMessage(`<span class='hierophant_warning'>${e(M.name)} fades out!</span>`);
    await sleep(200);
    if (M.destroyed) return;
    M.forceMove(turfToTeleportTo);
    await sleep(100);
    if (M.destroyed) return;
    M.alpha = 255;
    world.fx({ kind: "animate", id: M.id, offsets: [{ px: 0, py: 0, alpha: 0, ms: 0 }, { px: 0, py: 0, alpha: 255, ms: 200 }] }, M);
    await sleep(100);
    if (M.destroyed) return;
    M.visibleMessage(`<span class='hierophant_warning'>${e(M.name)} fades in!</span>`);
    if (user !== M) log(LogCategory.Attack, `${keyName(user)} teleported ${keyName(M)} from (${source.x},${source.y},${source.z})`);
  }

  /** cardinal_blasts(): a telegraphed cross of blasts */
  async cardinalBlasts(T: Turf | null, user: Mob) {
    if (!T) return;
    world.spawn(`${TELEGRAPH}/cardinal`, T, { caster: user });
    T.playSound("sound/effects/bin_close.ogg", 200, true);
    await sleep(200);
    spawnBlast(T, user, this.friendlyFireCheck, { damage: HIEROPHANT_CLUB_CARDINAL_DAMAGE, monsterDamageBoost: false });
    for (const d of CARDINALS) this.blastWall(T, d, user);
  }

  /** blast_wall(): blast_range tiles of blasts */
  blastWall(T: Turf, dir: number, user: Mob) {
    let J = T.getStep(dir);
    for (let i = 0; i < this.blastRange; i++) {
      if (!J) return;
      spawnBlast(J, user, this.friendlyFireCheck, { damage: HIEROPHANT_CLUB_CARDINAL_DAMAGE, monsterDamageBoost: false });
      J = J.getStep(dir);
    }
  }

  /** aoe_burst(): a telegraphed 3x3 of blasts, keeping the monster damage boost for its lower damage */
  async aoeBurst(T: Turf | null, user: Mob) {
    if (!T) return;
    world.spawn(TELEGRAPH, T, { caster: user });
    T.playSound("sound/effects/bin_close.ogg", 200, true);
    await sleep(200);
    for (const t of rangeTurfs(1, T)) spawnBlast(t, user, this.friendlyFireCheck, { damage: 15 });
  }
}

registerType(HIEROPHANT, Hierophant);
registerType("/obj/effect/temp_visual/hierophant", HierophantEffect);
registerType(SQUARES, HierophantSquares);
registerType("/obj/effect/temp_visual/hierophant/wall", HierophantWall);
registerType(BLAST, HierophantBlast);
registerType("/obj/effect/temp_visual/hierophant/chaser", HierophantChaser);
registerType("/obj/effect/hierophant", HierophantBeacon);
registerType("/obj/item/hierophant_club", HierophantClub);
