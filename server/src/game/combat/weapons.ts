// Guns, projectiles, batons, cuffs, flashes, flashbangs and power cells.
// Ported from modules/projectiles, game/objects/items/weapons/stunbaton.dm, restraints.dm, assembly/flash.dm
import { REFLECT_NORMAL, ON_BORDER_1, COMBAT_MESSAGE_RANGE, BulletAct } from "../../engine/atom";
import { dirTo, turnDir } from "@vmstation/shared";
import { Item, SuicideDamage, TRIGGER_GUARD_NORMAL, SLOT_BACK, SLOT_BELT, type AttackType } from "../../engine/item";
import { Obj, CHECK_RICOCHET_1 } from "../../engine/obj";

import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { MovementType, PASSMOB, Movable, type ThrownThing } from "../../engine/movable";
import { escapeHtml } from "../../engine/atom";
import { registerType, create } from "../../engine/registry";
import { world } from "../../engine/world";
import { resolvedVars, typeExists, initial, pathOf } from "../../engine/typetree";
import { Subsystem, Master } from "../../controllers/master";
import { Point, PointVector, angleBetweenPoints, atan2Byond, modulus, generateTracerBetweenPoints } from "./projectile_points";
import { Living, type DamageKind } from "../mobs/living";
import { combatHooks } from "../mobs/simple";
import { Carbon, Human } from "../mobs/human";
import { log, LogCategory, logCombat, warn } from "../../log";
import { prob, rand, pick, getAngle, pTheir, pThem, pThey, pTheyre, pS, displayTimeText, aAn, shakeCamera, theName, capitalize } from "../util";
import type { Organ } from "../medical/organs";
import { getBodypart, ranZone, parseZone } from "../mobs/bodyparts";
import { rangedTarget } from "../effects/edge";
import { doSparks, TempVisual } from "../effects/effects";
import { Stat, Intent, Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { logBomber } from "../../admin/secrets_logs";
import { prompts } from "../input";
import { gasHooks } from "../atmos/gas";
import type { Reagents } from "../reagents/holder";
import type { Flashlight } from "../items/items";
import { ItemAction, ActionCheck } from "../action";
import { hasIconState } from "../../engine/iconpaths";
import { VIEW_HALF_W } from "../../net/player";
import { isStationLevel } from "../levels";
import { SSobj } from "../../controllers/subsystems";
import { EMAGGED } from "../../engine/obj";
import type { Overlay } from "@vmstation/shared";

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
  firer: Movable | null = null;
  /** ignore_source_check: it can hit whoever fired it (it came back through a portal) */
  ignoreSourceCheck = false;
  /** yo/xo: tiles to the target when it was aimed, for resolving an angle when none was given */
  yo: number | null = null;
  xo: number | null = null;
  defZone = "chest";
  /** fired: has it been fired yet */
  fired = false;
  /** paused: suspended midair (a timestop) */
  paused = false;
  lastProjectileMove = 0;
  lastProcess = 0;
  timeOffset = 0;
  trajectory: PointVector | null = null;
  /** trajectory_ignore_forcemove: instructs forceMove to NOT reset our trajectory to the new location */
  trajectoryIgnoreForcemove = false;
  /** Angle: the BYOND angle it flies at, north 0 and clockwise */
  angle = 0;
  /** original_angle: the angle at firing */
  originalAngle = 0;
  /** nondirectional_sprite: its sprite isn't rotated by the firing angle */
  nondirectionalSprite = false;
  /** spread: degrees of projectile spread */
  spread = 0;
  /** beam_segments: start point to end point, for generating the hitscan effects */
  beamSegments = new Map<Point, Point | null>();
  beamIndex: Point | null = null;
  /** hitscan_last: the last turf touched during hitscanning */
  hitscanLast: Turf | null = null;
  tracerType: unknown = null;
  muzzleType: unknown = null;
  impactType: unknown = null;
  // Fancy hitscan lighting effects!
  hitscanLightIntensity = 1.5;
  hitscanLightRange = 0.75;
  hitscanLightColorOverride: string | null = null;
  muzzleFlashIntensity = 3;
  muzzleFlashRange = 1.5;
  muzzleFlashColorOverride: string | null = null;
  impactLightIntensity = 3;
  impactLightRange = 2;
  impactLightColorOverride: string | null = null;
  // Homing
  homing = false;
  homingTarget: Atom | null = null;
  /** Angle per tick */
  homingTurnSpeed = 10;
  /** in pixels for these. offsets are set once when setting target */
  homingInaccuracyMin = 0;
  homingInaccuracyMax = 0;
  homingOffsetX = 0;
  homingOffsetY = 0;
  /** log_override: is this type spammed enough to not log? (KAs) */
  logOverride = false;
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

  /** fire(): off along an angle (or the one prepared), or straight into a target on our own turf */
  fire(angle: number | null = null, directTarget: Atom | null = null) {
    if (this.firedFrom) world.events.emit("projectileBeforeFire", this.firedFrom, this, this.original);
    // If no angle needs to resolve it from xo/yo!
    if (!this.logOverride && this.firer && this.original) logCombat(this.firer, this.original, "fired at", this, `from ${this.getTurf()?.area?.name ?? ""}`);
    if (directTarget) {
      if (this.prehit(directTarget)) {
        directTarget.bulletAct(this, this.defZone);
        this.qdel();
        return;
      }
    }
    if (angle !== null) this.setAngle(angle);
    if (this.spread) this.setAngle(this.angle + (Math.random() - 0.5) * this.spread);
    const starting = this.getTurf();
    if (!starting) {
      this.qdel();
      return;
    }
    this.originalAngle = this.angle;
    if (!this.nondirectionalSprite) this.turn = this.angle;
    this.trajectoryIgnoreForcemove = true;
    this.forceMove(starting);
    this.trajectoryIgnoreForcemove = false;
    this.trajectory = new PointVector(starting.x, starting.y, starting.z, this.pixelX, this.pixelY, this.angle, SSprojectiles.globalPixelSpeed);
    this.lastProjectileMove = world.time;
    this.fired = true;
    if (this.hitscan) this.processHitscan();
    if (this.destroyed) return;
    SSprojectiles.processing.add(this);
    // move it now!
    this.pixelMove(1, false);
  }

  /** setAngle(): wrapper for overrides */
  setAngle(newAngle: number) {
    this.angle = newAngle;
    if (!this.nondirectionalSprite) this.turn = this.angle;
    this.trajectory?.setAngle(newAngle);
    return true;
  }

  /** forceMove(): a jump to another turf starts the trajectory over from there (and a new hitscan segment) */
  override forceMove(target: Atom | null): boolean {
    if (!target || !this.loc || !this.z) return super.forceMove(target);
    const r = super.forceMove(target);
    if (this.trajectory && !this.trajectoryIgnoreForcemove && target.isTurf()) {
      if (this.hitscan) this.finalizeHitscanAndGenerateTracers(false);
      this.trajectory.initializeLocation(target.x, target.y, target.z, 0, 0);
      if (this.hitscan) this.recordHitscanStart(Point.of(this));
    }
    return r;
  }

  /** set_pixel_speed() */
  setPixelSpeed(newSpeed: number) {
    if (!this.trajectory) return false;
    this.trajectory.setSpeed(newSpeed);
    return true;
  }

  /** process(): as many pixel moves as the time since the last one owes, at one per `speed` deciseconds */
  process(): boolean {
    this.lastProcess = world.time;
    if (!this.loc || !this.fired || !this.trajectory) {
      this.fired = false;
      return false;
    }
    if (this.paused || !this.loc.isTurf()) {
      // Compensates for pausing, so it doesn't become a hitscan projectile when unpaused from charged up ticks
      this.lastProjectileMove += world.time - this.lastProcess;
      return true;
    }
    const elapsedTimeDeciseconds = world.time - this.lastProjectileMove + this.timeOffset;
    this.timeOffset = 0;
    // Would be better if a 0 speed made hitscan but everyone hates those so I can't make it a universal system :<
    let requiredMoves = this.speed > 0 ? Math.floor(elapsedTimeDeciseconds / this.speed) : MOVES_HITSCAN;
    if (requiredMoves === MOVES_HITSCAN) requiredMoves = SSprojectiles.globalMaxTickMoves;
    else {
      if (requiredMoves > SSprojectiles.globalMaxTickMoves) {
        const overrun = requiredMoves - SSprojectiles.globalMaxTickMoves;
        requiredMoves = SSprojectiles.globalMaxTickMoves;
        this.timeOffset += overrun * this.speed;
      }
      this.timeOffset += modulus(elapsedTimeDeciseconds, this.speed);
    }
    for (let i = 0; i < requiredMoves; i++) this.pixelMove(1, false);
    return true;
  }

  /** record_hitscan_start() */
  recordHitscanStart(pcache: Point | null) {
    if (!pcache) return;
    this.beamSegments = new Map();
    this.beamIndex = pcache;
    // record start
    this.beamSegments.set(pcache, null);
  }

  /** process_hitscan(): the whole flight at once, a pixel move at a time; stoplag() while paused, the rest of fire()
   *  carrying on meanwhile */
  processHitscan() {
    let safety = this.range * 3;
    this.recordHitscanStart(PointVector.fromAtom(this, this.angle, MUZZLE_EFFECT_PIXEL_INCREMENT, 1));
    const run = () => {
      while (this.loc && !this.destroyed) {
        if (this.paused) {
          this.addTimer(run, 1);
          return;
        }
        if (safety-- <= 0) {
          if (this.loc) this.bump(this.loc);
          if (!this.destroyed) this.qdel();
          // Kill!
          return;
        }
        this.pixelMove(1, true);
      }
    };
    run();
  }

  /** pixel_move(): a tile's worth of pixels along the trajectory, stepping into each turf it crosses, then Range() */
  pixelMove(trajectoryMultiplier: number, hitscanning = false) {
    if (!this.loc || !this.trajectory) return;
    this.lastProjectileMove = world.time;
    if (!this.nondirectionalSprite && !hitscanning) this.turn = this.angle;
    if (this.homing) this.processHoming();
    let forcemoved = false;
    for (let i = 0; i < SSprojectiles.globalIterationsPerMove; i++) {
      if (this.destroyed || !this.trajectory) return;
      this.trajectory.increment(trajectoryMultiplier);
      const T = this.trajectory.returnTurf();
      if (!T) {
        this.qdel();
        return;
      }
      const here = this.loc as Atom | null;
      if (!here) return;
      if (T.z !== here.z) {
        this.trajectoryIgnoreForcemove = true;
        this.forceMove(T);
        this.trajectoryIgnoreForcemove = false;
        if (!hitscanning) {
          this.pixelX = this.trajectory.returnPx();
          this.pixelY = this.trajectory.returnPy();
        }
        forcemoved = true;
        this.hitscanLast = this.loc?.isTurf() ? (this.loc as Turf) : null;
      } else if (T !== here) {
        // step_towards()
        const step = here.isTurf() ? (here as Turf).getStep(dirTo(here.x, here.y, T.x, T.y)) : null;
        if (step) {
          this.projectileMove(step, here as Turf);
          if (!this.destroyed) this.afterStepTowards();
        }
        if (this.loc?.isTurf()) this.hitscanLast = this.loc as Turf;
      }
    }
    if (this.destroyed || !this.trajectory) return;
    if (!hitscanning && !forcemoved) {
      // animate(src, pixel_x = trajectory.return_px(), pixel_y = trajectory.return_py(), time = 1)
      this.pixelX = this.trajectory.returnPx();
      this.pixelY = this.trajectory.returnPy();
    }
    this.rangeStep();
  }

  /** process_homing(): may need speeding up in the future performance wise */
  processHoming() {
    const target = this.homingTarget;
    if (!target) return false;
    const PT = Point.of(target);
    // world.maxx and world.maxy
    PT.x += Math.max(1, Math.min(this.homingOffsetX, Math.max(...world.levels.map((l) => l.width))));
    PT.y += Math.max(1, Math.min(this.homingOffsetY, Math.max(...world.levels.map((l) => l.height))));
    const angle = closerAngleDifference(this.angle, angleBetweenPoints(Point.of(this), PT));
    this.setAngle(this.angle + Math.max(-this.homingTurnSpeed, Math.min(this.homingTurnSpeed, angle)));
    return true;
  }

  /** set_homing_target() */
  setHomingTarget(A: Atom | null) {
    if (!A || (!A.isTurf() && !A.loc?.isTurf())) return false;
    this.homing = true;
    this.homingTarget = A;
    this.homingOffsetX = rand(this.homingInaccuracyMin, this.homingInaccuracyMax);
    this.homingOffsetY = rand(this.homingInaccuracyMin, this.homingInaccuracyMax);
    if (prob(50)) this.homingOffsetX = -this.homingOffsetX;
    if (prob(50)) this.homingOffsetY = -this.homingOffsetY;
    return true;
  }

  /** preparePixelProjectile(): aimed from the source's turf at the target, or by the mouse when a living thing clicked.
   *  Spread is FORCED! */
  preparePixelProjectile(target: Atom, source: Atom, params: ClickParamsLike | null = null, spread = 0) {
    const curloc = source.getTurf();
    const targloc = target.getTurf();
    this.trajectoryIgnoreForcemove = true;
    this.forceMove(curloc);
    this.trajectoryIgnoreForcemove = false;
    this.starting = curloc;
    this.original = target;
    if (targloc && curloc) {
      this.yo = targloc.y - curloc.y;
      this.xo = targloc.x - curloc.x;
      this.setAngle(getAngle(this, targloc) + spread);
    }
    if (source instanceof Living && params) {
      const [angle, pX, pY] = calculateProjectileAngleAndPixelOffsets(source, target, params);
      this.pX = pX;
      this.pY = pY;
      this.setAngle(angle + spread);
    } else if (targloc && curloc) {
      this.yo = targloc.y - curloc.y;
      this.xo = targloc.x - curloc.x;
      this.setAngle(getAngle(this, targloc) + spread);
    } else {
      warn(`Projectile ${this.type} fired without either mouse parameters, or a target atom to aim at!`);
      this.qdel();
    }
  }

  override destroy() {
    if (this.hitscan) this.finalizeHitscanAndGenerateTracers();
    SSprojectiles.processing.delete(this);
    this.cleanupBeamSegments();
    this.trajectory = null;
    super.destroy();
  }

  /** cleanup_beam_segments() */
  cleanupBeamSegments() {
    this.beamSegments = new Map();
    this.beamIndex = null;
  }

  /** store_hitscan_collision() */
  storeHitscanCollision(pcache: Point) {
    if (this.beamIndex) this.beamSegments.set(this.beamIndex, pcache);
    this.beamIndex = pcache;
    this.beamSegments.set(pcache, null);
  }

  /** finalize_hitscan_and_generate_tracers() */
  finalizeHitscanAndGenerateTracers(impacting = true) {
    if (this.trajectory && this.beamIndex) this.beamSegments.set(this.beamIndex, this.trajectory.copyTo());
    this.generateHitscanTracers(true, 3, impacting);
  }

  /** generate_hitscan_tracers(): the beam between every pair of points, the muzzle flash at the start and the impact at
   *  the end */
  generateHitscanTracers(cleanup = true, duration = 3, impacting = true) {
    if (!this.beamSegments.size) return;
    const tracer = pathOf(this.tracerType);
    if (tracer) {
      const tempref = `${this.id}`;
      for (const [p, end] of this.beamSegments) {
        if (end) generateTracerBetweenPoints(p, end, tracer, this.color || null, duration, this.hitscanLightRange, this.hitscanLightColorOverride, this.hitscanLightIntensity, tempref);
      }
    }
    const muzzle = pathOf(this.muzzleType);
    if (muzzle && duration > 0) {
      const p = this.beamSegments.keys().next().value as Point;
      const thing = world.spawn<Movable>(muzzle, null);
      p.moveAtomToSrc(thing);
      thing.turn = this.originalAngle;
      thing.color = this.color;
      thing.lightRange = this.muzzleFlashRange;
      thing.lightPower = this.muzzleFlashIntensity;
      const lc = this.muzzleFlashColorOverride ?? this.color;
      if (lc) thing.lightColor = lc;
      thing.addTimer(() => thing.qdel(), duration);
    }
    const impact = pathOf(this.impactType);
    if (impacting && impact && duration > 0) {
      // beam_segments[beam_segments[beam_segments.len]]: the end of the last segment
      const keys = [...this.beamSegments.keys()];
      const p = this.beamSegments.get(keys[keys.length - 1]);
      if (p) {
        const thing = world.spawn<Movable>(impact, null);
        p.moveAtomToSrc(thing);
        thing.turn = this.angle;
        thing.color = this.color;
        thing.lightRange = this.impactLightRange;
        thing.lightPower = this.impactLightIntensity;
        const lc = this.impactLightColorOverride ?? this.color;
        if (lc) thing.lightColor = lc;
        thing.addTimer(() => thing.qdel(), duration);
      }
    }
    if (cleanup) this.cleanupBeamSegments();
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
    if (this.firer instanceof Mob) log(LogCategory.Attack, `${this.firer.userkey ?? "npc"}/${this.firer.name} shot ${L.userkey ?? "npc"}/${L.name} with ${this.name}${reagentNote}`);
    else log(LogCategory.Attack, `${L.userkey ?? "npc"}/${L.name} has been shot by ${(this.firer as Atom | null)?.name ?? "nothing"} with ${this.name}`);
    return BulletAct.Hit;
  }

  /** vol_by_damage(): the hit sound gets louder with the damage */
  volByDamage() {
    // if the projectile doesn't do damage, play its hitsound at 50% volume
    return this.damage ? Math.max(30, Math.min(100, this.damage * 0.67)) : 50;
  }

  /** on_range(): if we want there to be effects when they reach the end of their range */
  onRange() {
    world.events.emit("projectileRangeOut", this);
    this.qdel();
  }
  /** Moved(): after each step */
  onStep() {}
  /** The rest of a Move() override: after every step_towards, whether it moved or bumped */
  afterStepTowards() {}
  /** Bump(): a ricochet if it can, otherwise a hit on the turf it ran into, the less accurately the further it came */
  override bump(A: Atom): boolean {
    const pcache = this.trajectory?.copyTo() ?? null;
    const T = A.getTurf();
    if (this.checkRicochet() && this.checkRicochetFlag(A) && this.ricochets < this.ricochetsMax) {
      this.ricochets++;
      if (A.handleRicochet(this)) {
        this.onRicochet(A);
        this.ignoreSourceCheck = true;
        this.decayedRange = Math.max(0, this.decayedRange - this.reflectRangeDecrease);
        this.range = this.decayedRange;
        if (this.hitscan && pcache) this.storeHitscanCollision(pcache);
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
    // COMSIG_PROJECTILE_PREHIT: a listener can swap the target out of the args (the Durand's shield)
    world.events.emit("projectilePrehit", target, this);
    target = (target as Atom & { projectilePrehit?(): Atom | null }).projectilePrehit?.() ?? target;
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

/** Not actually hitscan but close as we get without actual hitscan */
const MOVES_HITSCAN = -1;
/** How many pixels to move the muzzle flash up so your character doesn't look like they're shitting out lasers */
const MUZZLE_EFFECT_PIXEL_INCREMENT = 17;
/** The click's params as the click chain hands them on: px/py are icon-x/icon-y */
export type ClickParamsLike = Record<string, unknown>;

/** calculate_projectile_angle_and_pixel_offsets(): the angle from the middle of the user's screen to the mouse, and
 *  where in the clicked icon the click was. The mouse's place on the screen is the clicked atom's tile, its pixel
 *  offset and icon-x/icon-y */
export function calculateProjectileAngleAndPixelOffsets(user: Mob, target: Atom, params: ClickParamsLike): [number, number, number] {
  const iconX = Number(params.px);
  const iconY = Number(params.py);
  const pX = iconX || 0;
  const pY = iconY || 0;
  const T = target.getTurf();
  const U = user.getTurf();
  let angle = 0;
  if (T && U && Number.isFinite(iconX) && Number.isFinite(iconY)) {
    const x = (T.x - U.x) * 32 + target.pixelX + iconX;
    const y = (T.y - U.y) * 32 + target.pixelY + iconY;
    // "origin": the middle of the screen, the user's own tile
    angle = atan2Byond(y - 16, x - 16);
  }
  return [angle, pX, pY];
}

/** closer_angle_difference(): the shortest turn from a to b, in degrees */
export function closerAngleDifference(a: number, b: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  a = modulus(a, 360);
  b = modulus(b, 360);
  let inc = b - a;
  if (inc < 0) inc += 360;
  let dec = a - b;
  if (dec < 0) dec += 360;
  return inc > dec ? -dec : inc;
}

/** SSprojectiles: every fired projectile processed each tick */
class ProjectileSubsystem extends Subsystem {
  override name = "projectiles";
  override wait = 0.5;
  override priority = 24;
  globalMaxTickMoves = 10;
  globalPixelSpeed = 2;
  globalIterationsPerMove = 16;
  readonly processing = new Set<Projectile>();
  /** set_pixel_speed() */
  setPixelSpeed(newSpeed: number) {
    this.globalPixelSpeed = newSpeed;
    for (const P of this.processing) P.setPixelSpeed(newSpeed);
  }
  override fire() {
    for (const p of [...this.processing]) {
      if (p.destroyed) {
        this.processing.delete(p);
        continue;
      }
      // PROCESS_KILL
      if (!p.process()) this.processing.delete(p);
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
  p.preparePixelProjectile(tgt, from);
  p.firer = firer;
  if (!p.destroyed) p.fire();
  return p;
}

// ---- guns: modules/projectiles (gun.dm, ballistic.dm, energy.dm, _ammunition.dm, _firing.dm, _box_magazine.dm) ----
/** How far and fast a brain blown out flies */
const BRAINS_BLOWN_THROW_RANGE = 3;
const BRAINS_BLOWN_THROW_SPEED = 1;
/** DUALWIELD_PENALTY_EXTRA_MULTIPLIER */
const DUALWIELD_PENALTY_EXTRA_MULTIPLIER = 1.4;
const SAWN_OFF_ACC_PENALTY = 25;
const SAWN_OFF_RECOIL = 1;
const CLICK_CD_MELEE = 8;
const CLICK_CD_RANGE = 4;
const EMP_PROTECT_CONTENTS = 1 << 1;
const ALL_DIRS = [1, 2, 4, 8, 5, 6, 9, 10];

/** weapon_weight */
export const enum WeaponWeight {
  Light = 1,
  Medium = 2,
  Heavy = 3,
}
/** BOLT_TYPE_* */
export const enum BoltType {
  /** Gun has a bolt, it stays closed while not cycling. The gun must be racked to have a bullet chambered when a mag is inserted */
  Standard = 1,
  /** Gun has a bolt, it is open when ready to fire. The gun can never have a chambered bullet with no magazine, but the bolt stays ready when a mag is removed */
  Open = 2,
  /** Gun has no moving bolt mechanism, it cannot be racked. Also dumps the entire contents when emptied instead of a magazine */
  NoBolt = 3,
  /** Gun has a bolt, it locks back when empty. It can be released to chamber a round if a magazine is in */
  Locking = 4,
}
/** AMMO_BOX_* */
export const enum AmmoBoxSprites {
  OneSprite = 0,
  PerBullet = 1,
  FullEmpty = 2,
}

/** A casing's BB: the projectile it fires */
export function projectilePathOf(casing: string): string | null {
  const path = pathOf(resolvedVars(casing).projectileType);
  return path && typeExists(path) ? path : null;
}

/** get_dist() */
const distBetween = (a: Atom, b: Atom) => {
  const A = a.getTurf();
  const B = b.getTurf();
  if (!A || !B) return Infinity;
  return Math.max(Math.abs(A.x - B.x), Math.abs(A.y - B.y));
};

/** /obj/effect/temp_visual/dir_setting/firing_effect: the muzzle flash, placed by the way it faces */
class FiringEffect extends TempVisual {
  override type = "/obj/effect/temp_visual/dir_setting/firing_effect";
  override initialize() {
    super.initialize();
    switch (this.dir) {
      case 1:
        this.layer = 3.9;
        this.pixelX = rand(-3, 3);
        this.pixelY = rand(4, 6);
        break;
      case 2:
        this.pixelX = rand(-3, 3);
        this.pixelY = rand(-1, 1);
        break;
      default:
        this.pixelX = rand(-1, 1);
        this.pixelY = rand(-1, 1);
    }
  }
}

/** /obj/item/ammo_casing */
export class AmmoCasing extends Item {
  override type = "/obj/item/ammo_casing";
  /** What sound should play when this ammo is fired */
  fireSound: string | null = null;
  /** Which kind of guns it can be loaded into */
  caliber: string | null = null;
  /** The bullet type to create when New() is called */
  projectileType: string | null = null;
  /** The loaded bullet */
  BB: Projectile | null = null;
  /** Pellets for spreadshot */
  pellets = 1;
  /** Variance for inaccuracy fundamental to the casing */
  variance = 0;
  /** Randomspread for automatics */
  randomspread = 0;
  /** Delay for energy weapons */
  delay = 0;
  /** A faster fire rate, in tenths of a second. 4 is the default gun cooldown */
  clickCooldownOverride = 0;
  /** the visual effect appearing when the ammo is fired */
  firingEffectType: string | null = "/obj/effect/temp_visual/dir_setting/firing_effect";
  heavyMetal = true;
  /** pacifism check for boolet, set to FALSE if bullet is non-lethal */
  harmful = true;

  override initialize() {
    super.initialize();
    this.BB = null;
    if (this.projectileType) this.BB = world.spawn<Projectile>(this.projectileType, this);
    this.pixelX = rand(-10, 10);
    this.pixelY = rand(-10, 10);
    this.dir = pick(ALL_DIRS);
    this.updateIcon();
  }
  override destroy() {
    super.destroy();
    const T = this.getTurf();
    if (T && !this.BB && isStationLevel(T.z)) SSblackbox.recordFeedback(FeedbackType.Tally, "station_mess_destroyed", 1, this.name);
  }
  override handleAtomDel(A: Atom) {
    if (A === this.BB) this.BB = null;
    super.handleAtomDel(A);
  }
  override updateIconState() {
    this.iconState = `${initial(this.type, "iconState")}${this.BB ? "-live" : ""}`;
    this.desc = `${initial(this.type, "desc")}${this.BB ? "" : " This one is spent."}`;
  }
  /** newshot(): magically refill a casing with a new projectile. For energy weapons, syringe gun, shotgun shells and wands (!) */
  newshot() {
    if (!this.BB && this.projectileType) this.BB = world.spawn<Projectile>(this.projectileType, this);
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I instanceof AmmoBox) {
      const box = I;
      if (this.loc?.isTurf()) {
        let boolets = 0;
        for (const bullet of [...this.loc.contents]) {
          if (!(bullet instanceof AmmoCasing)) continue;
          if (box.storedAmmo.length >= box.maxAmmo) break;
          if (bullet.BB) {
            if (box.giveRound(bullet, false)) boolets++;
          }
        }
        if (boolets > 0) {
          box.updateIcon();
          user.toChat(`<span class='notice'>You collect ${boolets} shell${boolets === 1 ? "" : "s"}. ${escapeHtml(box.name)} now contains ${box.storedAmmo.length} shell${box.storedAmmo.length === 1 ? "" : "s"}.</span>`);
        } else user.toChat("<span class='warning'>You fail to collect anything!</span>");
      }
      return true;
    }
    return super.attackBy(I, user, params);
  }
  override throwImpact(hitAtom: Atom, TT: ThrownThing | null) {
    this.bounceAway(false, 0);
    return super.throwImpact(hitAtom, TT);
  }
  /** bounce_away() */
  bounceAway(stillWarm = false, bounceDelay = 3) {
    if (!this.heavyMetal) return;
    this.updateIcon();
    // SpinAnimation(10, 1): one turn in a second
    world.fx({ kind: "animate", id: this.id, offsets: [1, 2, 3].map((i) => ({ px: this.pixelX, py: this.pixelY, turn: 120 * i, ms: 333 })) }, this);
    const T = this.getTurf();
    // If the turf is made of water and the shell casing is still hot, make a sizzling sound when it's ejected
    if (stillWarm && T?.bulletSizzle) this.addTimer(() => this.playSound("sound/items/welder.ogg", 20, true), bounceDelay);
    // Soft / non-solid turfs that shouldn't make a sound when a shell casing is ejected over them
    else if (T?.bulletBounceSound) this.addTimer(() => this.playSound(T.bulletBounceSound, 60, true), bounceDelay);
  }

  /** fire_casing() */
  fireCasing(target: Atom, user: Mob, params: Record<string, unknown> | null, distro: number, quiet: boolean, zoneOverride: string, spread: number, firedFrom: Atom | null): boolean {
    distro += this.variance;
    for (let i = Math.max(1, this.pellets); i > 0; i--) {
      const targloc = target.getTurf();
      this.readyProj(target, user, quiet, zoneOverride, firedFrom);
      // We have to spread a pixel-precision bullet. throw_proj was called before so angles should exist by now...
      if (distro) {
        if (this.randomspread) spread = Math.round((Math.random() - 0.5) * distro);
        // Smart spread
        else spread = Math.round((i / this.pellets - 0.5) * distro);
      }
      if (!this.throwProj(target, targloc, user, params, spread)) return false;
      if (i > 1) this.newshot();
    }
    if (this.clickCooldownOverride) user.changeNextMove(this.clickCooldownOverride);
    else user.changeNextMove(CLICK_CD_RANGE);
    user.newtonianMove(dirTo(target.x, target.y, user.x, user.y));
    this.updateIcon();
    return true;
  }
  /** ready_proj() */
  readyProj(target: Atom, user: Mob, quiet: boolean, zoneOverride = "", firedFrom: Atom | null = null) {
    const BB = this.BB;
    if (!BB) return;
    BB.original = target;
    BB.firer = user;
    BB.firedFrom = firedFrom;
    if (zoneOverride) BB.defZone = zoneOverride;
    else BB.defZone = user.zoneSelected;
    BB.suppressed = quiet;
    // For chemical darts/bullets
    const self = this as { reagents?: Reagents | null };
    const into = (BB as { reagents?: Reagents | null }).reagents;
    if (self.reagents && into) {
      self.reagents.transferTo(into, self.reagents.total, 1, true, false, null, true, false, user);
      self.reagents = null;
    }
  }
  /** throw_proj() */
  throwProj(target: Atom, targloc: Turf | null, user: Mob, params: ClickParamsLike | null, spread: number): boolean {
    const curloc = user.getTurf();
    const BB = this.BB;
    if (!targloc || !curloc || !BB) return false;
    let firingDir = 0;
    if (BB.firer) firingDir = BB.firer.dir;
    if (!BB.suppressed && this.firingEffectType) world.spawn(this.firingEffectType, this.getTurf(), { dir: firingDir });
    let directTarget: Atom | null = null;
    // if the target is right on our location we'll skip the travelling code in the proj's fire()
    if (targloc === curloc && target) directTarget = target;
    if (!directTarget) BB.preparePixelProjectile(target, user, params, spread);
    if (!BB.destroyed) BB.fire(null, directTarget);
    this.BB = null;
    return true;
  }
}

/** /obj/item/ammo_casing/energy */
export class EnergyCasing extends AmmoCasing {
  override type = "/obj/item/ammo_casing/energy";
  /** The amount of energy a cell needs to expend to create this shot */
  eCost = 100;
  selectName = "energy";
}

/** /obj/item/ammo_casing/caseless: nothing left behind */
export class CaselessCasing extends AmmoCasing {
  override type = "/obj/item/ammo_casing/caseless";
  override fireCasing(target: Atom, user: Mob, params: Record<string, unknown> | null, distro: number, quiet: boolean, zoneOverride: string, spread: number, firedFrom: Atom | null) {
    // successfully firing
    if (super.fireCasing(target, user, params, distro, quiet, zoneOverride, spread, firedFrom)) {
      this.forceMove(null);
      this.qdel();
      return true;
    }
    return false;
  }
  override updateIconState() {
    super.updateIconState();
    this.iconState = String(initial(this.type, "iconState") ?? "");
  }
}

/** /obj/item/ammo_box: boxes of ammo, and magazines */
export class AmmoBox extends Item {
  override type = "/obj/item/ammo_box";
  /** the actual ammo within the magazine */
  storedAmmo: (AmmoCasing | null)[] = [];
  /** type that the magazine will be searching for, rejects if not a subtype of */
  ammoType = "/obj/item/ammo_casing";
  /** maximum amount of ammo in the magazine */
  maxAmmo = 7;
  /** how sprites are updated for the ammo box */
  multipleSprites = AmmoBoxSprites.OneSprite;
  /** used for checking if ammo of different types but still fits can fit inside it; generally used for magazines */
  caliber: string | null = null;
  /** Allows multiple bullets to be loaded in from one click of another box/magazine */
  multiload = true;
  /** Whether the magazine should start with nothing in it */
  startEmpty = false;
  /** cost of all the bullets in the magazine/box */
  bulletCost: Record<string, number> | null = null;
  /** cost of the materials in the magazine/box itself */
  baseCost: Record<string, number> | null = null;

  override initialize() {
    super.initialize();
    this.storedAmmo = [];
    if (!this.bulletCost && this.materials) {
      this.baseCost = {};
      this.bulletCost = {};
      for (const [material, amount] of Object.entries(this.materials)) {
        this.baseCost[material] = amount * 0.1;
        // 10% for the container
        this.bulletCost[material] = (amount * 0.9) / this.maxAmmo;
      }
    }
    if (!this.startEmpty && typeExists(this.ammoType)) for (let i = 1; i <= this.maxAmmo; i++) this.storedAmmo.push(world.spawn<AmmoCasing>(this.ammoType, this));
    this.updateIcon();
  }
  /** get_round(): the last round, kept at the front if keep */
  getRound(keep = false): AmmoCasing | null {
    if (!this.storedAmmo.length) return null;
    const b = this.storedAmmo.pop()!;
    if (keep) this.storedAmmo.unshift(b);
    return b;
  }
  /** give_round(): puts a round into the magazine */
  giveRound(R: AmmoCasing | null, replaceSpent: boolean | number = false): boolean {
    // Boxes don't have a caliber type, magazines do. Not sure if it's intended or not, but if we fail to find a caliber, then we fall back to ammo_type.
    if (!R || (this.caliber && R.caliber !== this.caliber) || (!this.caliber && R.type !== this.ammoType)) return false;
    if (this.storedAmmo.length < this.maxAmmo) {
      this.storedAmmo.push(R);
      R.forceMove(this);
      return true;
    }
    // for accessibles magazines (e.g internal ones) when full, start replacing spent ammo
    if (replaceSpent) {
      for (const AC of this.storedAmmo) {
        // found a spent ammo
        if (AC && !AC.BB) {
          this.storedAmmo.splice(this.storedAmmo.indexOf(AC), 1);
          AC.forceMove(this.loc?.getTurf() ?? null);
          this.storedAmmo.push(R);
          R.forceMove(this);
          return true;
        }
      }
    }
    return false;
  }
  /** can_load(): whether or not the box can be loaded, used in overrides */
  canLoad(_user: Mob) {
    return true;
  }
  override attackBy(A: Item, user: Mob, _params?: Record<string, unknown>) {
    this.loadFrom(A, user, false, false);
    return true;
  }
  /** attackby(A, user, params, silent, replace_spent): the rounds loaded */
  loadFrom(A: Item, user: Mob, silent: boolean, replaceSpent: boolean | number): number {
    let numLoaded = 0;
    if (!this.canLoad(user)) return 0;
    if (A instanceof AmmoBox) {
      for (const AC of [...A.storedAmmo]) {
        if (!AC) continue;
        const didLoad = this.giveRound(AC, replaceSpent);
        if (didLoad) {
          A.storedAmmo.splice(A.storedAmmo.indexOf(AC), 1);
          numLoaded++;
        }
        if (!didLoad || !this.multiload) break;
      }
    }
    if (A instanceof AmmoCasing) {
      if (this.giveRound(A, replaceSpent)) {
        user.transferItemTo(A, this);
        numLoaded++;
      }
    }
    if (numLoaded) {
      if (!silent) {
        user.toChat(`<span class='notice'>You load ${numLoaded} shell${numLoaded === 1 ? "" : "s"} into ${escapeHtml(theName(this.name))}!</span>`);
        this.playSound("sound/weapons/bulletinsert.ogg", 60, true);
      }
      A.updateIcon();
      this.updateIcon();
    }
    return numLoaded;
  }
  override attackSelf(user: Mob) {
    const A = this.getRound();
    if (!A) return;
    A.forceMove(this.dropLocation());
    // incase they're using TK
    if (!user.isHolding(this) || !user.putInHands(A)) A.bounceAway(false, 0);
    this.playSound("sound/weapons/bulletinsert.ogg", 60, true);
    user.toChat(`<span class='notice'>You remove a round from ${escapeHtml(this.name)}!</span>`);
    this.updateIcon();
  }
  override updateIconState() {
    const shellsLeft = this.storedAmmo.length;
    const base = String(initial(this.type, "iconState") ?? "");
    switch (this.multipleSprites) {
      case AmmoBoxSprites.PerBullet:
        this.iconState = `${base}-${shellsLeft}`;
        break;
      case AmmoBoxSprites.FullEmpty:
        this.iconState = `${base}-${shellsLeft ? `${this.maxAmmo}` : "0"}`;
        break;
    }
    this.desc = `${initial(this.type, "desc")} There ${shellsLeft === 1 ? "is" : "are"} ${shellsLeft} shell${shellsLeft === 1 ? "" : "s"} left!`;
    if (this.bulletCost && this.baseCost && this.materials) {
      for (const [material, cost] of Object.entries(this.bulletCost)) this.materials[material] = cost * this.storedAmmo.length + (this.baseCost[material] ?? 0);
    }
  }
  /** ammo_count() */
  ammoCount(countempties = true) {
    let boolets = 0;
    for (const bullet of this.storedAmmo) if (bullet && (bullet.BB || countempties)) boolets++;
    return boolets;
  }
  /** ammo_list(): every bullet in the magazine */
  ammoList(dropList = false): AmmoCasing[] {
    const L = this.storedAmmo.filter((b): b is AmmoCasing => !!b);
    if (dropList) this.storedAmmo = [];
    return L;
  }
  /** empty_magazine(): the entire contents on the floor */
  emptyMagazine() {
    const turfMag = this.getTurf();
    for (const ammo of [...this.storedAmmo]) {
      if (!ammo) continue;
      ammo.forceMove(turfMag);
      this.storedAmmo.splice(this.storedAmmo.indexOf(ammo), 1);
    }
  }
  override handleAtomDel(A: Atom) {
    const i = this.storedAmmo.indexOf(A as AmmoCasing);
    if (i >= 0) {
      this.storedAmmo.splice(i, 1);
      this.updateIcon();
    }
    super.handleAtomDel(A);
  }
}

/** /obj/item/ammo_box/magazine/internal: accessible, so a live round replaces a spent one when it's full */
export class InternalMagazine extends AmmoBox {
  override type = "/obj/item/ammo_box/magazine/internal";
  override giveRound(R: AmmoCasing | null, _replaceSpent: boolean | number = false) {
    return super.giveRound(R, 1);
  }
}

/** /obj/item/ammo_box/magazine/internal/cylinder: the revolver's, which keeps its empty chambers */
export class Cylinder extends InternalMagazine {
  override type = "/obj/item/ammo_box/magazine/internal/cylinder";
  override getRound(keep = false) {
    this.rotate();
    const b = this.storedAmmo[0] ?? null;
    if (!keep) this.storedAmmo[0] = null;
    return b;
  }
  /** rotate() */
  rotate() {
    const b = this.storedAmmo.shift();
    this.storedAmmo.push(b ?? null);
  }
  /** spin() */
  spin() {
    const turns = rand(0, this.maxAmmo * 2);
    for (let i = 1; i <= turns; i++) this.rotate();
  }
  override ammoList(dropList = false) {
    const L: AmmoCasing[] = [];
    for (let i = 0; i < this.storedAmmo.length; i++) {
      const bullet = this.storedAmmo[i];
      if (bullet) {
        L.push(bullet);
        // We have to maintain the list size, to emulate a cylinder
        if (dropList) this.storedAmmo[i] = null;
      }
    }
    return L;
  }
  override giveRound(R: AmmoCasing | null, _replaceSpent: boolean | number = false) {
    if (!R || (this.caliber && R.caliber !== this.caliber) || (!this.caliber && R.type !== this.ammoType)) return false;
    for (let i = 0; i < this.storedAmmo.length; i++) {
      const bullet = this.storedAmmo[i];
      // found a spent ammo
      if (!bullet || !bullet.BB) {
        this.storedAmmo[i] = R;
        R.forceMove(this);
        if (bullet) bullet.forceMove(this.dropLocation());
        return true;
      }
    }
    return false;
  }
}

/** The firing pin's face, as the gun sees it */
type FiringPinLike = Item & { pinAuth(u: Mob): boolean; authFail(u: Mob): void };

/** /datum/action/item_action/toggle_gunlight */
class ToggleGunlightAction extends ItemAction {
  override name = "Toggle Gunlight";
}
/** /datum/action/toggle_scope_zoom */
class ToggleScopeZoomAction extends ItemAction {
  override name = "Toggle Scope";
  override checkFlags: number = ActionCheck.Conscious | ActionCheck.Restrained | ActionCheck.Stun | ActionCheck.Lying;
  constructor(readonly gun: Gun) {
    super(gun);
    this.iconIcon = "icons/mob/actions/actions_items";
    this.buttonIconState = "sniper_zoom";
  }
  override trigger() {
    if (!this.isAvailable()) return false;
    if (this.owner) this.gun.zoom(this.owner);
    return true;
  }
  override isAvailable() {
    const ok = super.isAvailable();
    if (!ok && this.owner) this.gun.zoom(this.owner, false);
    return ok;
  }
  override remove(L: Mob) {
    this.gun.zoom(L, false);
    super.remove(L);
  }
}

/** GLOB.gun_saw_types */
const GUN_SAW_TYPES = ["/obj/item/circular_saw", "/obj/item/gun/energy/plasmacutter", "/obj/item/melee/transforming/energy", "/obj/item/twohanded/required/chainsaw", "/obj/item/nullrod/claymore/chainsaw_sword", "/obj/item/nullrod/chainsaw", "/obj/item/mounted_chainsaw"];

/** /obj/item/gun */
export class Gun extends Item {
  override type = "/obj/item/gun";
  fireSound: string | null = "gunshot";
  varyFireSound = true;
  fireSoundVolume = 50;
  dryFireSound = "sound/weapons/gun_dry_fire.ogg";
  /** whether or not a message is displayed when fired */
  suppressed: Item | null = null;
  canSuppress = false;
  suppressedSound = "sound/weapons/gunshot_silenced.ogg";
  suppressedVolume = 10;
  canUnsuppress = true;
  /** boom boom shake the room */
  recoil = 0;
  clumsyCheck = true;
  chambered: AmmoCasing | null = null;
  override triggerGuard = TRIGGER_GUARD_NORMAL;
  /** description change if weapon is sawn-off */
  sawnDesc: string | null = null;
  sawnOff = false;
  /** how large a burst is */
  burstSize = 1;
  /** rate of fire for burst firing and semi auto */
  fireDelay = 0;
  /** Prevent the weapon from firing again while already firing */
  firingBurst = false;
  /** cooldown handler */
  semicd = false;
  weaponWeight = WeaponWeight.Light;
  /** Spread induced by the gun itself */
  spread = 0;
  /** Set to 0 for shotguns. This is used for weapons that don't fire all their bullets at once */
  randomspread = 1;
  /** standard firing pin for most guns; the type path until initialize makes it */
  pin: FiringPinLike | null = null;
  /** if a flashlight can be added or removed if it already has one */
  canFlashlight = false;
  gunLight: Flashlight | null = null;
  private flashlightOverlay: Overlay | null = null;
  private alight: ToggleGunlightAction | null = null;
  /** actions: its item actions, granted while it's equipped */
  protected readonly itemActions: ItemAction[] = [];
  /** if a bayonet can be added or removed if it already has one */
  canBayonet = false;
  bayonet: Item | null = null;
  private knifeOverlay: Overlay | null = null;
  knifeXOffset = 0;
  knifeYOffset = 0;
  /** used for positioning ammo count overlay on sprite */
  ammoXOffset = 0;
  ammoYOffset = 0;
  flightXOffset = 0;
  flightYOffset = 0;
  /** whether the gun generates a Zoom action on creation */
  zoomable = false;
  zoomed = false;
  /** Distance in TURFs to move the user's screen forward (the "zoom" effect) */
  zoomAmt = 3;
  zoomOutAmt = 0;
  private azoom: ToggleScopeZoomAction | null = null;

  override initialize() {
    super.initialize();
    // pin = new pin(src)
    const pinPath = pathOf(this.pin as unknown);
    this.pin = pinPath && typeExists(pinPath) ? world.spawn<FiringPinLike>(pinPath, this) : null;
    // the mapped attachments are paths until made
    if (!(this.gunLight instanceof Item)) {
      const lightPath = pathOf(this.gunLight as unknown);
      this.gunLight = lightPath && typeExists(lightPath) ? world.spawn<Flashlight>(lightPath, this) : null;
    }
    const bayonetPath = pathOf(this.bayonet as unknown);
    this.bayonet = bayonetPath && typeExists(bayonetPath) ? world.spawn<Item>(bayonetPath, this) : null;
    const chamberedPath = pathOf(this.chambered as unknown);
    this.chambered = chamberedPath && typeExists(chamberedPath) ? world.spawn<AmmoCasing>(chamberedPath, this) : null;
    const suppressorPath = pathOf(this.suppressed as unknown);
    this.suppressed = suppressorPath && typeExists(suppressorPath) ? world.spawn<Item>(suppressorPath, this) : null;
    if (this.gunLight) this.itemActions.push((this.alight = new ToggleGunlightAction(this)));
    this.buildZooming();
  }
  override destroy() {
    // Can still be the initial path, then we skip
    if (this.pin instanceof Item) this.pin.qdel();
    this.pin = null;
    this.gunLight?.qdel();
    this.gunLight = null;
    this.bayonet?.qdel();
    this.bayonet = null;
    // Not all guns are chambered (EMP'ed energy guns etc)
    this.chambered?.qdel();
    this.chambered = null;
    this.azoom?.qdel();
    this.azoom = null;
    super.destroy();
  }
  override handleAtomDel(A: Atom) {
    if (A === this.pin) this.pin = null;
    if (A === this.chambered) {
      this.chambered = null;
      this.updateIcon();
    }
    if (A === this.bayonet) this.clearBayonet();
    if (A === this.gunLight) this.clearGunlight();
    super.handleAtomDel(A);
  }
  /** CheckParts(): a gun crafted around another gun frees it, minus its pin */
  override checkParts(parts: Atom[], recipe?: unknown) {
    super.checkParts(parts, recipe);
    const G = this.contents.find((c) => c instanceof Gun) as Gun | undefined;
    if (G) {
      G.forceMove(this.loc);
      G.pin?.qdel();
      G.pin = null;
      this.visibleMessage(`${escapeHtml(G.name)} can now fit a new pin, but the old one was destroyed in the process.`, undefined, undefined, null, 3);
      this.qdel();
    }
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.pin) out.push(`It has ${aAn(this.pin.name)} installed.`);
    else out.push("It doesn't have a <b>firing pin</b> installed, and won't fire.");
    if (this.gunLight) {
      out.push(`It has ${aAn(this.gunLight.name)} ${this.canFlashlight ? "" : "permanently "}mounted on it.`);
      // if it has a light and this is false, the light is permanent.
      if (this.canFlashlight) out.push(`<span class='info'>${escapeHtml(this.gunLight.name)} looks like it can be <b>unscrewed</b> from ${escapeHtml(this.name)}.</span>`);
    } else if (this.canFlashlight) out.push("It has a mounting point for a <b>seclite</b>.");
    if (this.bayonet) {
      out.push(`It has ${aAn(this.bayonet.name)} ${this.canBayonet ? "" : "permanently "}affixed to it.`);
      // if it has a bayonet and this is false, the bayonet is permanent.
      if (this.canBayonet) out.push(`<span class='info'>${escapeHtml(this.bayonet.name)} looks like it can be <b>unscrewed</b> from ${escapeHtml(this.name)}.</span>`);
    } else if (this.canBayonet) out.push("It has a <b>bayonet</b> lug on it.");
    return out;
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    for (const A of this.itemActions) A.grant(user);
    // we can only stay zoomed in if it's in our hands
    if (this.zoomed && user.getActiveHeld() !== this) this.zoom(user, false);
  }

  /** process_chamber(): called after the gun has successfully fired its chambered ammo */
  processChamber(_emptyChamber = true, _fromFiring = true, _chamberNextRound = true) {}
  /** can_shoot(): enough ammo/energy/whatever to shoot one time */
  canShoot(): boolean {
    return true;
  }
  /** shoot_with_empty_chamber() */
  shootWithEmptyChamber(user: Mob | null) {
    user?.toChat("<span class='danger'>*click*</span>");
    this.playSound(this.dryFireSound, 30, true);
  }
  /** shoot_live_shot() */
  shootLiveShot(user: Mob, pointblank = false, pbtarget: Atom | null = null, message = true) {
    if (this.recoil) shakeCamera(user, this.recoil + 1, this.recoil);
    if (this.suppressed) user.playSound(this.suppressedSound, this.suppressedVolume, this.varyFireSound);
    else {
      user.playSound(this.fireSound, this.fireSoundVolume, this.varyFireSound);
      if (message) {
        if (pointblank) user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} fires ${escapeHtml(this.name)} point blank at ${escapeHtml(pbtarget?.name ?? "")}!</span>`, undefined, undefined, null, COMBAT_MESSAGE_RANGE);
        else user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} fires ${escapeHtml(this.name)}!</span>`, undefined, undefined, null, COMBAT_MESSAGE_RANGE);
      }
    }
  }
  override empAct(severity: number): void {
    const protection = (super.empAct(severity) as unknown as number) || 0;
    if (!(protection & EMP_PROTECT_CONTENTS)) for (const O of [...this.contents]) if (O instanceof Obj) O.empAct(severity);
    return protection as unknown as void;
  }

  override afterAttack(target: Atom, user: Mob, flag: boolean, params?: Record<string, unknown>) {
    if (!target) return;
    if (this.firingBurst) return;
    // It's adjacent, is the user, or is on the user's person
    if (flag) {
      // can't shoot stuff inside us.
      if (user.contents.includes(target as Movable)) return;
      // melee attack
      if (!(target instanceof Mob) || user.intent === Intent.Harm) return;
      // so we can't shoot ourselves (unless mouth selected)
      if (target === user && user.zoneSelected !== "mouth") return;
    }
    // Check if the user can use the gun, if the user isn't alive(turrets) assume it can.
    if (user instanceof Living && !this.canTriggerGun(user)) return;
    if (flag && user.zoneSelected === "mouth") {
      void this.handleSuicide(user, target, params ?? null);
      return;
    }
    // Just because you can pull the trigger doesn't mean it can shoot.
    if (!this.canShoot()) {
      this.shootWithEmptyChamber(user);
      return;
    }
    // Exclude lasertag guns from the TRAIT_CLUMSY check.
    if (this.clumsyCheck && user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(40)) {
      user.toChat(`<span class='userdanger'>You shoot yourself in the foot with ${escapeHtml(this.name)}!</span>`);
      const shotLeg = pick(["l_leg", "r_leg"]);
      this.processFire(user, user, false, params ?? null, shotLeg);
      user.dropItemToGround(this);
      return;
    }
    if (this.weaponWeight === WeaponWeight.Heavy && user.getInactiveHeld()) {
      user.toChat(`<span class='warning'>You need both hands free to fire ${escapeHtml(theName(this.name))}!</span>`);
      return;
    }
    // DUAL (or more!) WIELDING
    let bonusSpread = 0;
    let loopCounter = 0;
    if (user instanceof Human && user.intent === Intent.Harm) {
      for (const G of user.held) {
        if (!(G instanceof Gun) || G === this || G.weaponWeight >= WeaponWeight.Medium) continue;
        if (G.canTriggerGun(user)) {
          bonusSpread += 24 * G.weaponWeight;
          loopCounter++;
          const spreadNow = bonusSpread;
          G.addTimer(() => G.processFire(target, user, true, params ?? null, null, spreadNow), loopCounter);
        }
      }
    }
    this.processFire(target, user, true, params ?? null, null, bonusSpread);
  }

  /** automatic: the deciseconds between the shots of a held press, 0 for one shot a click */
  automatic = 0;
  override canItemAutoclick(): number {
    return this.automatic;
  }

  /** can_trigger_gun(): fingers that fit, then the pin's say */
  canTriggerGun(user: Mob): boolean {
    if (user instanceof Living && !user.canUseGuns(this)) return false;
    return this.handlePins(user);
  }
  /** handle_pins() */
  handlePins(user: Mob): boolean {
    if (this.pin) {
      if (this.pin.pinAuth(user) || this.pin.objFlags & EMAGGED) return true;
      this.pin.authFail(user);
      return false;
    }
    user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s trigger is locked. This weapon doesn't have a firing pin installed!</span>`);
    return false;
  }
  /** recharge_newshot() */
  rechargeNewshot(_noCyborgDrain = false) {}

  /** process_burst(): one shot of a burst */
  processBurst(user: Mob | null, target: Atom, message = true, params: Record<string, unknown> | null = null, zoneOverride = "", sprd = 0, randomizedGunSpread = 0, randomizedBonusSpread = 0, randSpr = 0, iteration = 0): boolean {
    if (!user || !this.firingBurst) {
      this.firingBurst = false;
      return false;
    }
    // for burst firing
    if (!user.isType("/mob/living/silicon") && iteration > 1 && !user.isHolding(this)) {
      this.firingBurst = false;
      return false;
    }
    if (this.chambered?.BB) {
      // If the user has the pacifist trait, then they won't be able to fire [src] if the round chambered inside of [src] is lethal.
      if (user instanceof Living && user.hasTrait(Trait.Pacifism) && this.chambered.harmful) {
        user.toChat(`<span class='warning'> ${escapeHtml(this.name)} is lethally chambered! You don't want to risk harming anyone...</span>`);
        return false;
      }
      if (this.randomspread) sprd = Math.round((Math.random() - 0.5) * DUALWIELD_PENALTY_EXTRA_MULTIPLIER * (randomizedGunSpread + randomizedBonusSpread));
      // Smart spread
      else sprd = Math.round(((randSpr / this.burstSize) * iteration - (0.5 + randSpr * 0.25)) * (randomizedGunSpread + randomizedBonusSpread));
      this.beforeFiring(target, user);
      if (!this.chambered.fireCasing(target, user, params, 0, !!this.suppressed, zoneOverride, sprd, this)) {
        this.shootWithEmptyChamber(user);
        this.firingBurst = false;
        return false;
      }
      // Making sure whether the target is in vicinity for the pointblank shot
      this.shootLiveShot(user, distBetween(user, target) <= 1, target, message);
      if (iteration >= this.burstSize) this.firingBurst = false;
    } else {
      this.shootWithEmptyChamber(user);
      this.firingBurst = false;
      return false;
    }
    this.processChamber();
    this.updateIcon();
    return true;
  }

  /** process_fire() */
  processFire(target: Atom, user: Mob, message = true, params: Record<string, unknown> | null = null, zoneOverride: string | null = "", bonusSpread = 0): boolean | void {
    // COMSIG_MOB_FIRED_GUN, from the newer /tg/station (the honorbound read it)
    if (user) world.events.emit("mobFiredGun", user, this, target);
    addFingerprint(this, user);
    if (this.semicd) return;
    let sprd = 0;
    let randomizedGunSpread = 0;
    const randSpr = Math.random();
    if (this.spread) randomizedGunSpread = rand(0, this.spread);
    // nice shootin' tex
    if (user instanceof Living && user.hasTrait(Trait.PoorAim)) bonusSpread += 25;
    const randomizedBonusSpread = rand(0, bonusSpread);
    const zone = zoneOverride ?? "";
    if (this.burstSize > 1) {
      this.firingBurst = true;
      for (let i = 1; i <= this.burstSize; i++) {
        const iteration = i;
        const fire = () => this.processBurst(user, target, message, params, zone, sprd, randomizedGunSpread, randomizedBonusSpread, randSpr, iteration);
        if (this.fireDelay * (i - 1) > 0) this.addTimer(fire, this.fireDelay * (i - 1));
        else fire();
      }
    } else {
      if (this.chambered) {
        // If the user has the pacifist trait, then they won't be able to fire [src] if the round chambered inside of [src] is lethal.
        if (user instanceof Living && user.hasTrait(Trait.Pacifism) && this.chambered.harmful) {
          user.toChat(`<span class='warning'> ${escapeHtml(this.name)} is lethally chambered! You don't want to risk harming anyone...</span>`);
          return;
        }
        sprd = Math.round((Math.random() - 0.5) * DUALWIELD_PENALTY_EXTRA_MULTIPLIER * (randomizedGunSpread + randomizedBonusSpread));
        this.beforeFiring(target, user);
        if (!this.chambered.fireCasing(target, user, params, 0, !!this.suppressed, zone, sprd, this)) {
          this.shootWithEmptyChamber(user);
          return;
        }
        // Making sure whether the target is in vicinity for the pointblank shot
        this.shootLiveShot(user, distBetween(user, target) <= 1, target, message);
      } else {
        this.shootWithEmptyChamber(user);
        return;
      }
      this.processChamber();
      this.updateIcon();
      this.semicd = true;
      this.addTimer(() => this.resetSemicd(), this.fireDelay);
    }
    user?.updateInhands();
    SSblackbox.recordFeedback(FeedbackType.Tally, "gun_fired", 1, this.type);
    return true;
  }
  /** reset_semicd() */
  resetSemicd() {
    this.semicd = false;
  }

  override attack(M: Mob, user: Mob) {
    // Flogging
    if (user.intent === Intent.Harm) {
      if (this.bayonet) {
        M.attackBy(this.bayonet, user);
        return;
      }
      return super.attack(M, user);
    }
  }
  /** attack_obj(): a bayonet does the hitting */
  override attackObj(O: Obj, user: Mob): boolean {
    if (user.intent === Intent.Harm && this.bayonet) {
      O.attackBy(this.bayonet, user);
      return false;
    }
    return super.attackObj(O, user);
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (user.intent === Intent.Harm) return super.attackBy(I, user, params);
    if (I.isType("/obj/item/flashlight/seclite")) {
      if (!this.canFlashlight) return super.attackBy(I, user, params);
      const S = I as Flashlight;
      if (!this.gunLight) {
        if (!user.transferItemTo(I, this)) return true;
        user.toChat(`<span class='notice'>You click ${escapeHtml(S.name)} into place on ${escapeHtml(this.name)}.</span>`);
        if (S.on) S.lightRange = 0;
        this.gunLight = S;
        this.updateGunlight();
        this.itemActions.push((this.alight = new ToggleGunlightAction(this)));
        if (this.loc === user) this.alight.grant(user);
      }
      return true;
    }
    if (I.isType("/obj/item/kitchen/knife")) {
      // ensure the gun has an attachment point available, and that the knife is compatible with it.
      if (!this.canBayonet || !resolvedVars(I.type).bayonet || this.bayonet) return super.attackBy(I, user, params);
      if (!user.transferItemTo(I, this)) return true;
      user.toChat(`<span class='notice'>You attach ${escapeHtml(I.name)} to ${escapeHtml(this.name)}'s bayonet lug.</span>`);
      this.bayonet = I;
      // Generic state, or a snowflake one
      let state = "bayonet";
      if (hasIconState("icons/obj/guns/bayonets", I.iconState)) state = I.iconState;
      this.knifeOverlay = { icon: "icons/obj/guns/bayonets", state, px: this.knifeXOffset, py: this.knifeYOffset, layer: 0.5 };
      this.updateIcon();
      return true;
    }
    return super.attackBy(I, user, params);
  }
  override async screwdriverAct(user: Mob, I: Item) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true, false, true)) return false;
    // give them a choice instead of removing both
    if (this.canFlashlight && this.gunLight && this.canBayonet && this.bayonet) {
      const possible = [this.gunLight, this.bayonet];
      const names = possible.map((x) => x.name);
      const choice = await prompts.choose(user, "Select an attachment to remove", names);
      const itemToRemove = choice === null ? null : possible[names.indexOf(choice)];
      if (!itemToRemove || !user.canUseTopic(this, true, false, true)) return true;
      return this.removeGunAttachment(user, I, itemToRemove);
    } else if (this.gunLight && this.canFlashlight) return this.removeGunAttachment(user, I, this.gunLight, "unscrewed");
    else if (this.bayonet && this.canBayonet) return this.removeGunAttachment(user, I, this.bayonet, "unfix");
    return false;
  }
  /** remove_gun_attachment() */
  removeGunAttachment(user: Mob, toolItem: Item | null, itemToRemove: Item, removalVerb: string | null = null): boolean {
    toolItem?.playToolSound(this);
    user.toChat(`<span class='notice'>You ${removalVerb ? removalVerb : "remove"} ${escapeHtml(itemToRemove.name)} from ${escapeHtml(this.name)}.</span>`);
    itemToRemove.forceMove(this.dropLocation());
    if (this.adjacent(user) && !user.isType("/mob/living/silicon")) user.putInHands(itemToRemove);
    if (itemToRemove === this.bayonet) return this.clearBayonet();
    if (itemToRemove === this.gunLight) return this.clearGunlight();
    return false;
  }
  /** clear_bayonet() */
  clearBayonet(): boolean {
    if (!this.bayonet) return false;
    this.bayonet = null;
    if (this.knifeOverlay) {
      this.knifeOverlay = null;
      this.updateIcon();
    }
    return true;
  }
  /** clear_gunlight() */
  clearGunlight(): boolean {
    if (!this.gunLight) return false;
    const removedLight = this.gunLight;
    this.gunLight = null;
    this.updateGunlight();
    removedLight.updateBrightness();
    if (this.alight) this.itemActions.splice(this.itemActions.indexOf(this.alight), 1);
    this.alight?.qdel();
    this.alight = null;
    return true;
  }
  /** ui_action_click() */
  uiActionClick(user: Mob, action: ItemAction) {
    if (action === this.alight) this.toggleGunlight(user);
  }
  /** toggle_gunlight() */
  toggleGunlight(user: Mob) {
    if (!this.gunLight) return;
    this.gunLight.on = !this.gunLight.on;
    user.toChat(`<span class='notice'>You toggle the gunlight ${this.gunLight.on ? "on" : "off"}.</span>`);
    user.playSound("sound/weapons/empty.ogg", 100, true);
    this.updateGunlight();
  }
  /** update_gunlight() */
  updateGunlight() {
    if (this.gunLight) {
      this.lightRange = this.gunLight.on ? this.gunLight.brightnessOn : 0;
      // Generic state, or a snowflake one
      let state = `flight${this.gunLight.on ? "_on" : ""}`;
      if (hasIconState("icons/obj/guns/flashlights", this.gunLight.iconState)) state = this.gunLight.iconState;
      this.flashlightOverlay = { icon: "icons/obj/guns/flashlights", state, px: this.flightXOffset, py: this.flightYOffset, layer: 0.5 };
    } else {
      this.lightRange = 0;
      this.flashlightOverlay = null;
    }
    this.changed();
    this.updateIcon();
    this.alight?.updateButtonIcon();
  }
  /** The attachments drawn on top of whatever the gun draws */
  protected attachmentOverlays(): Overlay[] {
    const out: Overlay[] = [];
    if (this.flashlightOverlay) out.push(this.flashlightOverlay);
    if (this.knifeOverlay) out.push(this.knifeOverlay);
    return out;
  }
  override buildOverlays(): Overlay[] {
    return [...super.buildOverlays(), ...this.attachmentOverlays()];
  }
  override pickup(user: Mob) {
    super.pickup(user);
    this.azoom?.grant(user);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    for (const A of this.itemActions) A.remove(user);
    this.azoom?.remove(user);
    if (this.zoomed) this.zoom(user, false);
  }

  /** handle_suicide(): the gun in the mouth, or at someone's head */
  async handleSuicide(user: Mob, target: Atom, params: Record<string, unknown> | null, bypassTimer = false) {
    if (!(user instanceof Human) || !(target instanceof Human)) return;
    if (this.semicd) return;
    if (user === target) target.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} sticks ${escapeHtml(this.name)} in ${pTheir(user)} mouth, ready to pull the trigger...</span>`, `<span class='userdanger'>You stick ${escapeHtml(this.name)} in your mouth, ready to pull the trigger...</span>`);
    else target.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} points ${escapeHtml(this.name)} at ${escapeHtml(target.name)}'s head, ready to pull the trigger...</span>`, `<span class='userdanger'>${escapeHtml(user.name)} points ${escapeHtml(this.name)} at your head, ready to pull the trigger...</span>`);
    this.semicd = true;
    if (!bypassTimer && (!(await user.doMob(target, 120)) || user.zoneSelected !== "mouth")) {
      if (user === target) user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} decided not to shoot.</span>`);
      else if (target.adjacent(user)) target.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} has decided to spare ${escapeHtml(target.name)}</span>`, `<span class='notice'>${escapeHtml(user.name)} has decided to spare your life!</span>`);
      this.semicd = false;
      return;
    }
    this.semicd = false;
    target.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} pulls the trigger!</span>`, `<span class='userdanger'>${user === target ? "You pull" : `${escapeHtml(user.name)} pulls`} the trigger!</span>`);
    if (this.chambered?.BB) this.chambered.BB.damage *= 5;
    this.processFire(target, user, true, params);
  }
  /** unlock(): used in summon guns and as a convience for admins */
  unlock() {
    this.pin?.qdel();
    this.pin = world.spawn<FiringPinLike>("/obj/item/firing_pin", this);
  }
  /** before_firing(): happens before the actual projectile creation */
  beforeFiring(_target: Atom, _user: Mob) {}

  /** zoom() */
  zoom(user: Mob, forcedZoom: boolean | null = null) {
    const C = user?.client;
    if (!C) return;
    if (forcedZoom === false) this.zoomed = false;
    else if (forcedZoom === true) this.zoomed = true;
    else this.zoomed = !this.zoomed;
    if (this.zoomed) {
      let x = 0;
      let y = 0;
      switch (user.dir) {
        case 1:
          y = this.zoomAmt;
          break;
        case 4:
          x = this.zoomAmt;
          break;
        case 2:
          y = -this.zoomAmt;
          break;
        case 8:
          x = -this.zoomAmt;
          break;
      }
      C.setViewRange(this.zoomOutAmt);
      C.pixelX = 32 * x;
      C.pixelY = 32 * y;
    } else {
      C.setViewRange(VIEW_HALF_W);
      C.pixelX = 0;
      C.pixelY = 0;
    }
    return this.zoomed;
  }
  /** build_zooming(): so that gun accessories/scopes/etc. can easily add zooming */
  buildZooming() {
    if (this.azoom) return;
    if (this.zoomable) this.azoom = new ToggleScopeZoomAction(this);
  }
}

/** /obj/item/suppressor */
export class Suppressor extends Item {
  override type = "/obj/item/suppressor";
}

/** /obj/item/gun/ballistic */
export class BallisticGun extends Gun {
  override type = "/obj/item/gun/ballistic";
  /** sound when inserting magazine */
  loadSound = "gun_insert_full_magazine";
  /** sound when inserting an empty magazine */
  loadEmptySound = "gun_insert_empty_magazine";
  loadSoundVolume = 40;
  loadSoundVary = true;
  /** sound of racking */
  rackSound = "gun_slide_lock";
  rackSoundVolume = 60;
  rackSoundVary = true;
  /** sound of when the bolt is locked back manually */
  lockBackSound = "sound/weapons/pistollock.ogg";
  lockBackSoundVolume = 60;
  lockBackSoundVary = true;
  /** Sound of ejecting a magazine */
  ejectSound = "gun_remove_empty_magazine";
  /** sound of ejecting an empty magazine */
  ejectEmptySound = "gun_remove_full_magazine";
  ejectSoundVolume = 40;
  ejectSoundVary = true;
  /** sound of dropping the bolt or releasing a slide */
  boltDropSound = "sound/weapons/gun_chamber_round.ogg";
  boltDropSoundVolume = 60;
  emptyAlarmSound = "sound/weapons/smg_empty_alarm.ogg";
  emptyAlarmVolume = 70;
  emptyAlarmVary = true;
  /** Whether the gun will spawn loaded with a magazine */
  spawnwithmagazine = true;
  /** Compatible magazines with the gun */
  magType = "/obj/item/ammo_box/magazine/m10mm";
  /** Whether the sprite has a visible magazine or not */
  magDisplay = false;
  magDisplayAmmo = false;
  /** Whether the sprite has a visible indicator for being empty or not */
  emptyIndicator = false;
  /** Whether the gun alarms when empty or not */
  emptyAlarm = false;
  /** Whether the gun supports multiple special mag types */
  specialMags = false;
  /** Whether the gun is currently alarmed to prevent it from spamming sounds */
  alarmed = false;
  boltType = BoltType.Standard;
  /** Used for locking bolt and open bolt guns. Set a bit differently for the two but prevents firing when true for both */
  boltLocked = false;
  /** Whether the gun has to be racked each shot or not */
  semiAuto = true;
  /** Actual magazine currently contained within the gun */
  magazine: AmmoBox | null = null;
  /** whether the gun ejects the chambered casing */
  casingEjector = true;
  /** Whether the gun has an internal magazine or a detatchable one. Overridden by BOLT_TYPE_NO_BOLT */
  internalMagazine = false;
  /** ex: bolt, slide, etc. */
  boltWording = "bolt";
  /** ex: magazine, box, etx */
  magazineWording = "magazine";
  /** ex: bullet, shell, dart, etc. */
  cartridgeWording = "bullet";
  /** length between individual racks */
  rackDelay = 5;
  /** time of the most recent rack, used for cooldown purposes */
  recentRack = 0;
  /** Whether the gun can be tacloaded by slapping a fresh magazine directly on it */
  tacReloads = true;
  canBeSawnOff = false;

  override initialize() {
    super.initialize();
    if (!(this.magazine instanceof AmmoBox)) {
      const magPath = pathOf(this.magazine as unknown);
      this.magazine = magPath && typeExists(magPath) ? world.spawn<AmmoBox>(magPath, this) : null;
    }
    if (!this.spawnwithmagazine) {
      this.boltLocked = true;
      this.updateIcon();
      return;
    }
    if (!this.magazine && typeExists(this.magType)) this.magazine = world.spawn<AmmoBox>(this.magType, this);
    this.chamberRound();
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = `${initial(this.type, "iconState")}${this.sawnOff ? "_sawn" : ""}`;
  }
  override buildOverlays(): Overlay[] {
    const icon = this.icon;
    const s = this.iconState;
    const out: Overlay[] = [];
    const add = (state: string) => out.push({ icon, state, layer: 0.1 + out.length * 0.01 });
    if (this.boltType === BoltType.Locking) add(`${s}_bolt${this.boltLocked ? "_locked" : ""}`);
    if (this.boltType === BoltType.Open && this.boltLocked) add(`${s}_bolt`);
    if (this.suppressed) add(`${s}_suppressor`);
    if (!this.chambered && this.emptyIndicator) add(`${s}_empty`);
    if (this.magazine) {
      if (this.specialMags) {
        add(`${s}_mag_${initial(this.magazine.type, "iconState")}`);
        if (!this.magazine.ammoCount()) add(`${s}_mag_empty`);
      } else {
        add(`${s}_mag`);
        let capacityNumber = 0;
        const fraction = this.getAmmo() / this.magazine.maxAmmo;
        if (fraction >= 0.2 && fraction <= 0.39) capacityNumber = 20;
        else if (fraction >= 0.4 && fraction <= 0.59) capacityNumber = 40;
        else if (fraction >= 0.6 && fraction <= 0.79) capacityNumber = 60;
        else if (fraction >= 0.8 && fraction <= 0.99) capacityNumber = 80;
        else if (fraction === 1) capacityNumber = 100;
        if (capacityNumber) add(`${s}_mag_${capacityNumber}`);
      }
    }
    return [...out, ...this.attachmentOverlays()];
  }

  override processChamber(emptyChamber = true, fromFiring = true, chamberNextRound = true) {
    if (!this.semiAuto && fromFiring) return;
    // Find chambered round
    const AC = this.chambered;
    if (AC) {
      if (this.casingEjector || !fromFiring) {
        // Eject casing onto ground.
        AC.forceMove(this.dropLocation());
        AC.bounceAway(true);
        this.chambered = null;
      } else if (emptyChamber) this.chambered = null;
    }
    if (chamberNextRound && (this.magazine?.maxAmmo ?? 0) > 1) this.chamberRound();
  }
  /** chamber_round(): chamber a new round */
  chamberRound(keepBullet = false) {
    if (this.chambered || !this.magazine) return;
    if (this.magazine.ammoCount()) {
      this.chambered = this.magazine.getRound(keepBullet || this.boltType === BoltType.NoBolt);
      if (this.boltType !== BoltType.Open) this.chambered?.forceMove(this);
    }
  }
  /** rack() */
  rack(user: Mob | null = null) {
    // If there's no bolt, nothing to rack
    if (this.boltType === BoltType.NoBolt) return;
    if (this.boltType === BoltType.Open) {
      // If it's an open bolt, racking again would do nothing
      if (!this.boltLocked) {
        user?.toChat(`<span class='notice'>${escapeHtml(capitalize(theName(this.name)))}'s ${this.boltWording} is already cocked!</span>`);
        return;
      }
      this.boltLocked = false;
    }
    user?.toChat(`<span class='notice'>You rack the ${this.boltWording} of ${escapeHtml(theName(this.name))}.</span>`);
    this.processChamber(!this.chambered, false);
    if (this.boltType === BoltType.Locking && !this.chambered) {
      this.boltLocked = true;
      this.playSound(this.lockBackSound, this.lockBackSoundVolume, this.lockBackSoundVary);
    } else this.playSound(this.rackSound, this.rackSoundVolume, this.rackSoundVary);
    this.updateIcon();
  }
  /** drop_bolt(): drops the bolt from a locked position */
  dropBolt(user: Mob | null = null) {
    this.playSound(this.boltDropSound, this.boltDropSoundVolume, false);
    user?.toChat(`<span class='notice'>You drop the ${this.boltWording} of ${escapeHtml(theName(this.name))}.</span>`);
    this.chamberRound();
    this.boltLocked = false;
    this.updateIcon();
  }
  /** insert_magazine() */
  insertMagazine(user: Mob, AM: AmmoBox, displayMessage = true): boolean {
    if (!AM.isType(this.magType)) {
      user.toChat(`<span class='warning'>${escapeHtml(capitalize(theName(AM.name)))} doesn't seem to fit into ${escapeHtml(theName(this.name))}...</span>`);
      return false;
    }
    if (user.transferItemTo(AM, this)) {
      this.magazine = AM;
      if (displayMessage) user.toChat(`<span class='notice'>You load a new ${this.magazineWording} into ${escapeHtml(theName(this.name))}.</span>`);
      this.playSound(this.loadEmptySound, this.loadSoundVolume, this.loadSoundVary);
      if (this.boltType === BoltType.Open && !this.boltLocked) this.chamberRound(true);
      this.updateIcon();
      return true;
    }
    user.toChat(`<span class='warning'>You cannot seem to get ${escapeHtml(theName(this.name))} out of your hands!</span>`);
    return false;
  }
  /** eject_magazine(): with tac_load, that magazine goes in in the old one's place */
  ejectMagazine(user: Mob, displayMessage = true, tacLoad: AmmoBox | null = null) {
    const mag = this.magazine!;
    if (this.boltType === BoltType.Open) this.chambered = null;
    if (mag.ammoCount()) this.playSound(this.loadSound, this.loadSoundVolume, this.loadSoundVary);
    else this.playSound(this.loadEmptySound, this.loadSoundVolume, this.loadSoundVary);
    mag.forceMove(this.dropLocation());
    const oldMag = mag;
    if (tacLoad) {
      if (this.insertMagazine(user, tacLoad, false)) user.toChat(`<span class='notice'>You perform a tactical reload on ${escapeHtml(theName(this.name))}.</span>`);
      else {
        user.toChat(`<span class='warning'>You dropped the old ${this.magazineWording}, but the new one doesn't fit. How embarassing.</span>`);
        this.magazine = null;
      }
    } else this.magazine = null;
    user.putInHands(oldMag);
    oldMag.updateIcon();
    if (displayMessage) user.toChat(`<span class='notice'>You pull the ${this.magazineWording} out of ${escapeHtml(theName(this.name))}.</span>`);
    this.updateIcon();
  }
  override canShoot() {
    return !!this.chambered;
  }
  override attackBy(A: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const parent = super.attackBy(A, user, params);
    if (parent instanceof Promise || parent) return parent;
    if (!this.internalMagazine && A.isType("/obj/item/ammo_box/magazine")) {
      const AM = A as AmmoBox;
      if (!this.magazine) this.insertMagazine(user, AM);
      else if (this.tacReloads) this.ejectMagazine(user, false, AM);
      else user.toChat(`<span class='notice'>There's already a ${this.magazineWording} in ${escapeHtml(theName(this.name))}.</span>`);
      return true;
    }
    if (A instanceof AmmoCasing || A instanceof AmmoBox) {
      if (this.boltType === BoltType.NoBolt || this.internalMagazine) {
        if (this.chambered && !this.chambered.BB) {
          this.chambered.forceMove(this.dropLocation());
          this.chambered = null;
        }
        const numLoaded = this.magazine!.loadFrom(A, user, true, false);
        if (numLoaded) {
          user.toChat(`<span class='notice'>You load ${numLoaded} ${this.cartridgeWording}${numLoaded === 1 ? "" : "s"} into ${escapeHtml(theName(this.name))}.</span>`);
          this.playSound(this.loadSound, this.loadSoundVolume, this.loadSoundVary);
          if (this.chambered === null && this.boltType === BoltType.NoBolt) this.chamberRound();
          A.updateIcon();
          this.updateIcon();
        }
        return true;
      }
    }
    if (A instanceof Suppressor) {
      if (!this.canSuppress) {
        user.toChat(`<span class='warning'>You can't seem to figure out how to fit ${escapeHtml(A.name)} on ${escapeHtml(this.name)}!</span>`);
        return true;
      }
      if (!user.isHolding(this)) {
        user.toChat(`<span class='warning'>You need be holding ${escapeHtml(this.name)} to fit ${escapeHtml(A.name)} to it!</span>`);
        return true;
      }
      if (this.suppressed) {
        user.toChat(`<span class='warning'>${escapeHtml(this.name)} already has a suppressor!</span>`);
        return true;
      }
      if (user.transferItemTo(A, this)) {
        user.toChat(`<span class='notice'>You screw ${escapeHtml(theName(A.name))} onto ${escapeHtml(theName(this.name))}.</span>`);
        this.installSuppressor(A);
        return true;
      }
    }
    if (this.canBeSawnOff) {
      const sawing = this.sawoff(user, A);
      if (sawing) return sawing.then((r) => !!r || true);
    }
    return false;
  }
  override processFire(target: Atom, user: Mob, message = true, params: Record<string, unknown> | null = null, zoneOverride: string | null = "", bonusSpread = 0) {
    if (this.sawnOff) bonusSpread += SAWN_OFF_ACC_PENALTY;
    return super.processFire(target, user, message, params, zoneOverride, bonusSpread);
  }
  /** install_suppressor(): assumes that the suppressor is already in the contents of src */
  installSuppressor(S: Item) {
    this.suppressed = S;
    // so pistols do not fit in pockets when suppressed
    this.wClass += S.wClass;
    this.updateIcon();
  }
  override altClick(user: Mob) {
    if (this.loc === user && this.suppressed && this.canUnsuppress) {
      const S = this.suppressed;
      if (!user.isHolding(this)) return super.altClick(user);
      user.toChat(`<span class='notice'>You unscrew ${escapeHtml(theName(S.name))} from ${escapeHtml(theName(this.name))}.</span>`);
      user.putInHands(S);
      this.wClass -= S.wClass;
      this.suppressed = null;
      this.updateIcon();
      return true;
    }
    return super.altClick(user);
  }
  /** prefire_empty_checks(): the open bolt drops on an empty gun */
  prefireEmptyChecks() {
    if (!this.chambered && !this.getAmmo() && this.boltType === BoltType.Open && !this.boltLocked) {
      this.boltLocked = true;
      this.playSound(this.boltDropSound, this.boltDropSoundVolume);
      this.updateIcon();
    }
  }
  /** postfire_empty_checks(): bolt locking and sound alarms */
  postfireEmptyChecks() {
    if (!this.chambered && !this.getAmmo()) {
      if (!this.alarmed && this.emptyAlarm) {
        this.playSound(this.emptyAlarmSound, this.emptyAlarmVolume, this.emptyAlarmVary);
        this.alarmed = true;
        this.updateIcon();
      }
      if (this.boltType === BoltType.Locking) {
        this.boltLocked = true;
        this.updateIcon();
      }
    }
  }
  override afterAttack(target: Atom, user: Mob, flag: boolean, params?: Record<string, unknown>) {
    this.prefireEmptyChecks();
    // The gun actually firing
    super.afterAttack(target, user, flag, params);
    this.postfireEmptyChecks();
  }
  /** attack_hand(), ignoring the parent's return */
  override attackHand(user: Mob) {
    if (!this.internalMagazine && this.loc === user && user.isHolding(this) && this.magazine) {
      this.ejectMagazine(user);
      return true;
    }
    return super.attackHand(user);
  }
  override attackSelf(user: Mob) {
    if (!this.internalMagazine && this.magazine && !this.magazine.ammoCount()) {
      this.ejectMagazine(user);
      return;
    }
    if (this.boltType === BoltType.NoBolt) {
      this.chambered = null;
      let numUnloaded = 0;
      for (const CB of this.getAmmoList(false, true)) {
        CB.forceMove(this.dropLocation());
        CB.bounceAway(false, 0);
        numUnloaded++;
        const T = this.dropLocation()?.getTurf();
        if (T && isStationLevel(T.z)) SSblackbox.recordFeedback(FeedbackType.Tally, "station_mess_created", 1, CB.name);
      }
      if (numUnloaded) {
        user.toChat(`<span class='notice'>You unload ${numUnloaded} ${this.cartridgeWording}${numUnloaded === 1 ? "" : "s"} from ${escapeHtml(this.name)}.</span>`);
        user.playSound(this.ejectSound, this.ejectSoundVolume, this.ejectSoundVary);
        this.updateIcon();
      } else user.toChat(`<span class='warning'>${escapeHtml(this.name)} is empty!</span>`);
      return;
    }
    if (this.boltType === BoltType.Locking && this.boltLocked) {
      this.dropBolt(user);
      return;
    }
    if (this.recentRack > world.time) return;
    this.recentRack = world.time + this.rackDelay;
    this.rack(user);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    const countChambered = !(this.boltType === BoltType.NoBolt || this.boltType === BoltType.Open);
    const n = this.getAmmo(countChambered);
    out.push(`It has ${n} round${n === 1 ? "" : "s"} remaining.`);
    if (!this.chambered) out.push("It does not seem to have a round chambered.");
    if (this.boltLocked) out.push(`The ${this.boltWording} is locked back and needs to be released before firing.`);
    if (this.suppressed) out.push("It has a suppressor attached that can be removed with <b>alt+click</b>.");
    return out;
  }
  /** get_ammo(): the number of bullets in the gun */
  getAmmo(countchambered = true) {
    // mature var names for mature people
    let boolets = 0;
    if (this.chambered && countchambered) boolets++;
    if (this.magazine) boolets += this.magazine.ammoCount();
    return boolets;
  }
  /** get_ammo_list(): every bullet in the gun */
  getAmmoList(countchambered = true, dropAll = false): AmmoCasing[] {
    const rounds: AmmoCasing[] = [];
    if (this.chambered && countchambered) {
      rounds.push(this.chambered);
      if (dropAll) this.chambered = null;
    }
    rounds.push(...this.magazine!.ammoList(dropAll));
    return rounds;
  }
  /** suicide_act(): a live round in the mouth blows the brain out across the room; without one they pretend */
  override async suicideAct(user: Mob): Promise<SuicideDamage> {
    const B = user instanceof Carbon ? (user.contents.find((c) => c.isType("/obj/item/organ/brain") && (c as Organ).owner === user) as Organ | undefined) : undefined;
    if (B && this.chambered?.BB && this.canTriggerGun(user) && !this.chambered.BB.nodamage) {
      user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} is putting the barrel of ${escapeHtml(this.name)} in ${pTheir(user)} mouth.  It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
      await new Promise<void>((r) => this.addTimer(r, 25));
      if (user.isHolding(this)) {
        const T = user.getTurf();
        this.processFire(user, user, false, null, "head");
        user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} blows ${pTheir(user)} brain${pS(user)} out with ${escapeHtml(this.name)}!</span>`);
        const target = rangedTarget(user, turnDir(user.dir, 180), BRAINS_BLOWN_THROW_RANGE);
        B.remove(user as Carbon);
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
  /** sawoff(): null when the tool won't saw at all */
  sawoff(user: Mob, saw: Item): Promise<boolean> | null {
    // needs to be sharp. Otherwise turned off eswords can cut this.
    if (!saw.sharpness || !GUN_SAW_TYPES.some((p) => saw.isType(p))) return null;
    return (async () => {
      if (this.sawnOff) {
        user.toChat(`<span class='warning'>${escapeHtml(capitalize(theName(this.name)))} is already shortened!</span>`);
        return false;
      }
      if (this.bayonet) {
        user.toChat(`<span class='warning'>You cannot saw-off ${escapeHtml(theName(this.name))} with ${escapeHtml(theName(this.bayonet.name))} attached!</span>`);
        return false;
      }
      user.changeNextMove(CLICK_CD_MELEE);
      user.visibleMessage(`${escapeHtml(user.name)} begins to shorten ${escapeHtml(theName(this.name))}.`, `<span class='notice'>You begin to shorten ${escapeHtml(theName(this.name))}...</span>`);
      // if there's any live ammo inside the gun, makes it go off
      if (this.blowUp(user)) {
        user.visibleMessage(`<span class='danger'>${escapeHtml(capitalize(theName(this.name)))} goes off!</span>`, `<span class='danger'>${escapeHtml(capitalize(theName(this.name)))} goes off in your face!</span>`);
        return false;
      }
      if (await user.doAfter(30, this)) {
        if (this.sawnOff) return false;
        user.visibleMessage(`${escapeHtml(user.name)} shortens ${escapeHtml(theName(this.name))}!`, `<span class='notice'>You shorten ${escapeHtml(theName(this.name))}.</span>`);
        this.name = `sawn-off ${this.name}`;
        this.desc = this.sawnDesc ?? "";
        this.wClass = 3;
        this.itemState = "gun";
        // you can't sling it on your back, but you can wear it on your belt (poorly concealed under a trenchcoat, ideally)
        this.slotFlags &= ~SLOT_BACK;
        this.slotFlags |= SLOT_BELT;
        this.recoil = SAWN_OFF_RECOIL;
        this.sawnOff = true;
        this.updateIcon();
        return true;
      }
      return false;
    })();
  }
  /** blow_up(): the gun fires without the input of the user */
  blowUp(user: Mob) {
    let out = false;
    for (const AC of this.magazine!.storedAmmo) {
      if (AC?.BB) {
        this.processFire(user, user, false);
        out = true;
      }
    }
    return out;
  }
}

/** /obj/item/gun/energy */
export class EnergyGun extends Gun {
  override type = "/obj/item/gun/energy";
  /** What type of power cell this uses */
  cell: Cell | null = null;
  cellType: string | null = "/obj/item/stock_parts/cell";
  modifystate = 0;
  /** paths until update_ammo_types() makes them */
  ammoType: (EnergyCasing | string)[] = ["/obj/item/ammo_casing/energy"];
  /** The state of the select fire switch. Determines from the ammo_type list what kind of shot is fired next */
  select = 1;
  /** Can it be charged in a recharger? */
  canCharge = true;
  /** Do we handle overlays with base update_icon()? */
  automaticChargeOverlays = true;
  chargeSections = 4;
  override ammoXOffset = 2;
  /** if this gun uses a stateful charge bar for more detail */
  shadedCharge = false;
  /** stores the gun's previous ammo "ratio" to see if it needs an updated icon */
  oldRatio = 0;
  selfcharge = 0;
  chargeTick = 0;
  chargeDelay = 4;
  /** whether the gun's cell drains the cyborg user's cell to recharge */
  useCyborgCell = false;
  /** set to true so the gun is given an empty cell */
  deadCell = false;
  private chargeOverlays: Overlay[] = [];

  override empAct(severity: number): void {
    const protection = (super.empAct(severity) as unknown as number) || 0;
    if (!(protection & EMP_PROTECT_CONTENTS) && this.cell) {
      this.cell.use(Math.round(this.cell.charge / severity));
      // we empty the chamber
      this.chambered = null;
      // and try to charge a new shot
      this.rechargeNewshot();
      this.updateIcon();
    }
    return protection as unknown as void;
  }
  getCell(): Cell | null {
    return this.cell;
  }
  override initialize() {
    super.initialize();
    this.cell = world.spawn<Cell>(this.cellType && typeExists(this.cellType) ? this.cellType : "/obj/item/stock_parts/cell", this);
    if (!this.deadCell) this.cell.give(this.cell.maxcharge);
    this.updateAmmoTypes();
    this.rechargeNewshot(true);
    if (this.selfcharge) SSobj.processing.add(this);
    this.updateIcon();
  }
  /** update_ammo_types() */
  updateAmmoTypes() {
    for (let i = 0; i < this.ammoType.length; i++) {
      const shottype = this.ammoType[i];
      if (typeof shottype === "string") this.ammoType[i] = world.spawn<EnergyCasing>(shottype, this);
    }
    const shot = this.shot();
    if (shot) {
      this.fireSound = shot.fireSound;
      this.fireDelay = shot.delay;
    }
  }
  /** ammo_type[select] */
  shot(): EnergyCasing | null {
    const s = this.ammoType[this.select - 1];
    return s instanceof EnergyCasing ? s : null;
  }
  override destroy() {
    this.cell?.qdel();
    this.cell = null;
    SSobj.processing.delete(this);
    super.destroy();
  }
  process() {
    if (this.selfcharge && this.cell && this.cell.percent() < 100) {
      this.chargeTick++;
      if (this.chargeTick < this.chargeDelay) return;
      this.chargeTick = 0;
      this.cell.give(100);
      // if empty chamber we try to charge a new shot
      if (!this.chambered) this.rechargeNewshot(true);
      this.updateIcon();
    }
  }
  override attackSelf(user: Mob) {
    if (this.ammoType.length > 1) {
      this.selectFire(user);
      this.updateIcon();
    }
  }
  override canShoot() {
    const shot = this.shot();
    return !!this.cell && !this.cell.destroyed && !!shot && this.cell.charge >= shot.eCost;
  }
  override rechargeNewshot(noCyborgDrain = false) {
    if (!this.ammoType.length || !this.cell) return;
    if (this.useCyborgCell && !noCyborgDrain && this.loc?.isType("/mob/living/silicon/robot")) {
      const R = this.loc as Atom & { cell?: Cell | null };
      const shot = this.shot();
      // Take power from the borg... to recharge the shot
      if (R.cell && shot && R.cell.use(shot.eCost)) this.cell.give(shot.eCost);
    }
    if (!this.chambered) {
      const AC = this.shot();
      // if there's enough power in the cell cell... prepare a new shot based on the current ammo type selected
      if (AC && this.cell.charge >= AC.eCost) {
        this.chambered = AC;
        if (!this.chambered.BB) this.chambered.newshot();
      }
    }
  }
  override processChamber() {
    // if BB is null, i.e the shot has been fired... drain the cell cell
    if (this.chambered && !this.chambered.BB) this.cell?.use((this.chambered as EnergyCasing).eCost);
    // either way, released the prepared shot
    this.chambered = null;
    // try to charge a new shot
    this.rechargeNewshot();
  }
  override processFire(target: Atom, user: Mob, message = true, params: Record<string, unknown> | null = null, zoneOverride: string | null = "", bonusSpread = 0) {
    // If the gun was drained and then recharged, load a new shot.
    if (!this.chambered && this.canShoot()) this.processChamber();
    return super.processFire(target, user, message, params, zoneOverride, bonusSpread);
  }
  override processBurst(user: Mob | null, target: Atom, message = true, params: Record<string, unknown> | null = null, zoneOverride = "", sprd = 0, randomizedGunSpread = 0, randomizedBonusSpread = 0, randSpr = 0, iteration = 0) {
    // Ditto.
    if (!this.chambered && this.canShoot()) this.processChamber();
    return super.processBurst(user, target, message, params, zoneOverride, sprd, randomizedGunSpread, randomizedBonusSpread, randSpr, iteration);
  }
  /** select_fire() */
  selectFire(user: Mob) {
    this.select++;
    if (this.select > this.ammoType.length) this.select = 1;
    const shot = this.shot();
    if (shot) {
      this.fireSound = shot.fireSound;
      this.fireDelay = shot.delay;
      if (shot.selectName) user.toChat(`<span class='notice'>${escapeHtml(this.name)} is now set to ${escapeHtml(shot.selectName)}.</span>`);
    }
    this.chambered = null;
    this.rechargeNewshot(true);
    this.updateIcon(true);
  }
  override updateIcon(forceUpdate = false) {
    if (this.destroyed) return;
    if (this.automaticChargeOverlays && this.cell) {
      const ratio = Math.ceil(Math.min(Math.max(this.cell.charge / this.cell.maxcharge, 0), 1) * this.chargeSections);
      if (ratio !== this.oldRatio || forceUpdate) {
        this.oldRatio = ratio;
        this.chargeOverlays = [];
        const shot = this.shot();
        const s = this.iconState;
        let iconState = `${s}_charge`;
        let itemState: string | null = null;
        if (!initial(this.type, "itemState")) itemState = s;
        if (this.modifystate && shot) {
          this.chargeOverlays.push({ icon: this.icon, state: `${s}_${shot.selectName}`, layer: 0.1 });
          iconState += `_${shot.selectName}`;
          if (itemState) itemState += `${shot.selectName}`;
        }
        if (!shot || this.cell.charge < shot.eCost) this.chargeOverlays.push({ icon: this.icon, state: `${s}_empty`, layer: 0.2 });
        else if (!this.shadedCharge) {
          for (let i = ratio; i >= 1; i--) this.chargeOverlays.push({ icon: this.icon, state: iconState, px: this.ammoXOffset * (i - 1), py: this.ammoYOffset * (i - 1), layer: 0.2 + i * 0.01 });
        } else this.chargeOverlays.push({ icon: this.icon, state: `${s}_charge${ratio}`, layer: 0.2 });
        if (itemState) this.itemState = `${itemState}${ratio}`;
      }
    }
    super.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return [...this.chargeOverlays, ...this.attachmentOverlays()];
  }
  override examine(user: Mob) {
    return super.examine(user);
  }
  /** suicide_act(): in the mouth, the face melts off; let go of it on the way and they choke */
  override async suicideAct(user: Mob): Promise<SuicideDamage> {
    if (user instanceof Living && this.canShoot() && this.canTriggerGun(user) && user instanceof Carbon && getBodypart(user, "head")) {
      user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} is putting the barrel of ${escapeHtml(this.name)} in ${pTheir(user)} mouth.  It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
      await new Promise<void>((r) => this.addTimer(r, 25));
      if (user.isHolding(this)) {
        user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} melts ${pTheir(user)} face off with ${escapeHtml(this.name)}!</span>`);
        this.loc?.playSound(this.fireSound, 50, true, -1);
        const shot = this.shot();
        if (shot) this.cell?.use(shot.eCost);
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
  /** ignition_effect(): a burning shot lights it; a harmless one does nothing, and any other destroys it */
  override ignitionEffect(A: Atom, user: Mob): string {
    const E = this.shot();
    if (!this.canShoot() || !E) {
      this.shootWithEmptyChamber(null);
      return "";
    }
    const BB = E.BB;
    if (!BB) return "";
    if (BB.nodamage || !BB.damage || BB.damageType === "stamina") {
      user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} tries to light ${pTheir(user)} ${escapeHtml(A.name)} with ${escapeHtml(this.name)}, but it doesn't do anything. Dumbass.</span>`);
      user.playSound(E.fireSound, 50, true);
      user.playSound(BB.hitsound, 50, true);
      this.cell?.use(E.eCost);
      return "";
    }
    if (BB.damageType !== "fire") {
      user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} tries to light ${pTheir(user)} ${escapeHtml(A.name)} with ${escapeHtml(this.name)}, but only succeeds in utterly destroying it. Dumbass.</span>`);
      user.playSound(E.fireSound, 50, true);
      user.playSound(BB.hitsound, 50, true);
      this.cell?.use(E.eCost);
      A.qdel();
      return "";
    }
    user.playSound(E.fireSound, 50, true);
    user.playSound(BB.hitsound, 50, true);
    this.cell?.use(E.eCost);
    return `<span class='danger'>${escapeHtml(user.name)} casually lights their ${escapeHtml(A.name)} with ${escapeHtml(this.name)}. Damn.</span>`;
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
      L.lastAttacker = user.userkey;
      L.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} has stunned ${escapeHtml(L.name)} with ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} has stunned you with ${escapeHtml(this.name)}!</span>`, undefined, L);
      log(LogCategory.Attack, `${user.userkey}/${user.name} stunned ${L.userkey ?? "npc"}/${L.name} with ${this.name}`);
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
    log(LogCategory.Attack, `${user.userkey}/${user.name} handcuffed ${target.userkey ?? "npc"}/${target.name}`);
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
    logBomber(`${user?.userkey ?? "*null*"} has primed a ${this.name} for detonation at ${T ? `${T.area?.name ?? ""} (${T.x}, ${T.y}, ${T.z})` : "nowhere"}`);
    log(LogCategory.Attack, `${user?.userkey ?? "*null*"} has primed a ${this.name} for detonation`);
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
  /** Hack to clear the mag after it's fired */
  override afterAttack(target: Atom, user: Mob, flag: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, flag, params);
    this.magazine!.getRound(false);
  }
  /** too difficult to remove the rocket with TK */
  override attackSelfTk(_user: Mob) {}
  /** suicide_act(): a rocket jump. Loaded, up they go, then down onto the rocket; empty, they choke on the tube */
  override async suicideAct(user: Mob): Promise<SuicideDamage> {
    const wait = (ds: number) => new Promise<void>((r) => this.addTimer(r, ds));
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} aims ${escapeHtml(this.name)} at the ground! It looks like ${pTheyre(user)} performing a sick rocket jump!</span>`, `<span class='userdanger'>You aim ${escapeHtml(this.name)} at the ground to perform a bisnasty rocket jump...</span>`);
    if (this.canShoot()) {
      user.notransform = true;
      this.playSound("sound/vehicles/rocketlaunch.ogg", 80, true, 5);
      world.fx({ kind: "animate", id: user.id, offsets: [{ px: 0, py: 300, ms: 3000 }] }, user);
      await wait(70);
      world.fx({ kind: "animate", id: user.id, offsets: [{ px: 0, py: 0, ms: 500 }] }, user);
      await wait(5);
      user.notransform = false;
      this.processFire(user, user, true);
      // if they weren't gibbed by the explosion, take care of them for good.
      if (!user.destroyed && user instanceof Living) user.gib();
      return SuicideDamage.Manual;
    }
    await wait(5);
    this.shootWithEmptyChamber(user);
    await wait(20);
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} looks about the room realizing ${pTheyre(user)} still there. ${pThey(user, true)} proceed to shove ${escapeHtml(this.name)} down their throat and choke ${pThem(user)}self with it!</span>`, `<span class='userdanger'>You look around after realizing you're still here, then proceed to choke yourself to death with ${escapeHtml(this.name)}!</span>`);
    await wait(20);
    return SuicideDamage.Oxy;
  }
}
registerType("/obj/item/gun/ballistic/rocketlauncher", RocketLauncher);
registerType("/obj/item/ammo_box", AmmoBox);
registerType("/obj/item/ammo_box/magazine/internal", InternalMagazine);
registerType("/obj/item/ammo_box/magazine/internal/cylinder", Cylinder);
registerType("/obj/item/ammo_casing", AmmoCasing);
registerType("/obj/item/ammo_casing/energy", EnergyCasing);
registerType("/obj/item/ammo_casing/caseless", CaselessCasing);
registerType("/obj/item/suppressor", Suppressor);
registerType("/obj/effect/temp_visual/dir_setting/firing_effect", FiringEffect);
registerType("/obj/item/melee/baton", StunBaton);
registerType("/obj/item/melee/baton/cattleprod", Cattleprod);
registerType("/obj/item/melee/baton/cattleprod/teleprod", Teleprod);
registerType("/obj/item/restraints/handcuffs", Handcuffs);
registerType("/obj/item/restraints/legcuffs/bola", Bola);
registerType("/obj/item/restraints/legcuffs/bola/energy", EnergyBola);
registerType("/obj/item/grenade", Grenade);
void [dirTo, pick];
void ({} as Movable);
