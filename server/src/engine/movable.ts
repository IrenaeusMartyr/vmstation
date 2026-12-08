// /atom/movable - anything that can move around. Objs and mobs.
// Movement works like byond: you ask the destination turf "can i come in?", it asks
// everything on it "can this guy pass?", and if anyone says no you Bump() them.
import { dirOffset, NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { Atom, escapeHtml } from "./atom";
import type { Turf } from "./turf";
import { world } from "./world";

// move_force.dm: how hard things push, pull and resist being moved, and the ratios each kind of shove needs
export const MOVE_FORCE_DEFAULT = 1000;
export const MOVE_RESIST_DEFAULT = 1000;
export const PULL_FORCE_DEFAULT = 1000;
export const MOVE_FORCE_PULL_RATIO = 1;
export const MOVE_FORCE_PUSH_RATIO = 1;
export const MOVE_FORCE_FORCEPUSH_RATIO = 2;
export const MOVE_FORCE_CRUSH_RATIO = 3;
export const MOVE_FORCE_THROW_RATIO = 1;
export const MOVE_FORCE_OVERPOWERING = MOVE_FORCE_DEFAULT * MOVE_FORCE_CRUSH_RATIO * 10;
export const MOVE_FORCE_EXTREMELY_STRONG = MOVE_FORCE_DEFAULT * MOVE_FORCE_CRUSH_RATIO * 3;
export const MOVE_FORCE_VERY_STRONG = MOVE_FORCE_DEFAULT * MOVE_FORCE_CRUSH_RATIO - 1;
export const MOVE_FORCE_STRONG = MOVE_FORCE_DEFAULT * 2;
export const MOVE_FORCE_NORMAL = MOVE_FORCE_DEFAULT;
export const MOVE_FORCE_WEAK = MOVE_FORCE_DEFAULT / 2;
export const MOVE_FORCE_VERY_WEAK = MOVE_FORCE_DEFAULT / MOVE_FORCE_CRUSH_RATIO + 1;
export const MOVE_FORCE_EXTREMELY_WEAK = MOVE_FORCE_DEFAULT / (MOVE_FORCE_CRUSH_RATIO * 3);

// pass_flags: what a mover slips through
export const PASSTABLE = 1;
export const PASSGLASS = 2;
export const PASSGRILLE = 4;
export const PASSBLOB = 8;
export const PASSMOB = 16;
export const PASSCLOSEDTURF = 32;
export const LETPASSTHROW = 64;

/** moving_diagonally: FIRST_DIAG_STEP and SECOND_DIAG_STEP */
export enum DiagonalStep {
  None = 0,
  First = 1,
  Second = 2,
}

/** movement_type flags: how something gets about, for whatever cares (chasms, lava, mines, slips) */
export enum MovementType {
  Ground = 1 << 0,
  Flying = 1 << 1,
  Ventcrawling = 1 << 2,
  Floating = 1 << 3,
  /** Bumps, crosses and uncrosses everything without being stopped */
  Unstoppable = 1 << 4,
}

export class Movable extends Atom {
  override type = "/atom/movable";

  anchored = false;
  /** Deciseconds between steps. Mobs set this from their speed */
  moveDelay = 1;
  /** Last time (ms) we moved, used for glide timing */
  lastMoveTime = 0;
  /** How long the client should take to slide us to the new tile (ms). 0 = teleport */
  glideMs = 0;
  /** Bumped every time we change position so the netcode can send a move */
  moveVersion = 0;
  /** Being dragged around by someone */
  pulledBy: Movable | null = null;
  /** What we're pulling */
  pulling: Movable | null = null;
  /** Thrown things fly. this is set while airborne */
  throwing: { target: Turf; speed: number; range: number; thrower: Atom | null; paused?: boolean; callback?: () => void } | null = null;
  /** thrownby: whoever last threw it */
  thrownBy: Atom | null = null;
  /** acted_explosions: the explosions this has already been caught in */
  actedExplosions: number[] | null = null;
  /** ex_check(): false if this was already caught in that explosion */
  exCheck(exId: number): boolean {
    if (!exId) return true;
    this.actedExplosions ??= [];
    if (this.actedExplosions.includes(exId)) return false;
    this.actedExplosions.push(exId);
    return true;
  }
  /** move_resist: how hard it is to shove, pull or crush this */
  moveResist = MOVE_RESIST_DEFAULT;
  /** move_force: how hard this pushes what it walks into */
  moveForce = MOVE_FORCE_DEFAULT;
  /** pull_force: how hard this pulls */
  pullForce = PULL_FORCE_DEFAULT;
  /** pressure_resistance: how much of a pressure difference it takes to blow this about */
  pressureResistance = 10;
  /** The air cycle this last got pushed by a pressure difference */
  lastHighPressureMovementAirCycle = 0;
  /** movement_type */
  movementType: number = MovementType.Ground;
  /** pass_flags: what kind of stuff we can slip through (tables, glass, grilles) */
  passFlags = 0;
  // Space drift (atoms_movable.dm inertia vars): the direction it keeps moving in, where it was when it last
  // drifted, whether it is drifting right now, and when it drifts next (every inertia_move_delay deciseconds)
  inertiaDir = 0;
  inertiaLastLoc: Atom | null = null;
  inertiaMoving = false;
  inertiaNextMove = 0;
  inertiaMoveDelay = 5;
  /** weight-ish for throwing, items override */
  throwSpeed = 2;
  throwRange = 7;
  /** a mob buckled to us (chairs, beds) */
  buckledMobs: Movable[] = [];
  /** Set if we're buckled to something */
  buckledTo: Movable | null = null;
  canBuckle = false;
  /** buckle_prevents_pull: whoever is buckled here can't be pulled away */
  bucklePreventsPull = false;
  /** moving_diagonally: which half of a diagonal step is under way */
  movingDiagonally = DiagonalStep.None;

  // ---- languages (the original /datum/language_holder) ----
  /** languages this knows */
  languages: string[] = ["galactic_common"];
  /** languages understood through the body but not spoken (synthetic shadow languages) */
  shadowLanguages: string[] = [];
  /** if set, the only language this can speak (slimes, drones, clockwork mobs) */
  onlySpeaksLanguage: string | null = null;
  /** The default language picked in the Language Menu */
  selectedLanguage: string | null = null;
  /** Can speak every language it knows, whatever its tongue says */
  omnitongue = false;
  /** Filled in by game/languages.ts: holder data per type and language properties */
  static languageInfo: {
    holderFor(type: string): { languages: string[]; shadow: string[]; onlySpeaks: string | null; all: boolean } | null;
    priority(id: string): number;
    flags(id: string): number;
    all(): string[];
  } | null = null;
  /** Set by the gravity generators (game/power/gravity.ts): whether this has gravity where it stands */
  static gravityCheck: (AM: Movable) => boolean = () => true;

  /** Try to take one step. Returns true if we actually moved */
  step(dir: number): boolean {
    if (this.anchored || !dir) return false;
    const here = this.loc;
    if (!here || !here.isTurf()) return false;
    const [dx, dy] = dirOffset(dir);
    // Diagonals: try both ways round like byond does. Vertical first
    if (dx && dy) {
      const vert = dy > 0 ? NORTH : SOUTH;
      const horz = dx > 0 ? EAST : WEST;
      // Same as tg: vertical first, then horizontal. if vertical is blocked try the other way round
      let second = horz;
      let moved = this.stepStraight(vert, dir, DiagonalStep.First);
      if (!moved) {
        moved = this.stepStraight(horz, dir, DiagonalStep.First);
        second = vert;
      }
      if (moved) this.stepStraight(second, dir, DiagonalStep.Second);
      this.movingDiagonally = DiagonalStep.None;
      return moved;
    }
    return this.stepStraight(dir, dir);
  }

  private stepStraight(dir: number, faceDir: number, diagonal = DiagonalStep.None): boolean {
    this.movingDiagonally = diagonal;
    const here = this.loc as Turf;
    const dest = here.getStep(dir);
    this.dir = faceDir;
    if (!dest) return false;
    // Movables with their own rules about where they go (the sliding puzzle's pillars)
    if (!this.canStepTo(dest)) return false;
    // Can we leave? (border objects on our own tile, like a windoor facing that way)
    for (const thing of here.contents) {
      if (thing !== this && !thing.checkExit(this, dest)) {
        this.bump(thing);
        return false;
      }
    }
    // Can we enter?
    const blocker = dest.blockerFor(this, here);
    if (blocker) {
      this.bump(blocker);
      return false;
    }
    const oldLoc = this.loc;
    this.setLoc(dest, true);
    this.afterMove(oldLoc, dir);
    return true;
  }

  /** Hook for after a successful step. pulling, buckled mobs, footstep sounds etc */
  afterMove(oldLoc: Atom | null, dir: number) {
    // Moved(): a step under no gravity keeps going (newtonian_move, game/mobs/spacemove.ts)
    if (!this.inertiaMoving) {
      this.inertiaNextMove = world.time + this.inertiaMoveDelay;
      world.events.emit("newtonianMove", this, dir);
    }
    // Drag anyone buckled to you along
    for (const m of this.buckledMobs) if (m.loc !== this.loc && this.loc) m.setLoc(this.loc, true);
    // Pull stuff behind us
    const pulled = this.pulling;
    if (pulled && oldLoc && oldLoc.isTurf()) {
      if (pulled.destroyed || pulled.getTurf()?.z !== this.getTurf()?.z) {
        this.stopPulling();
      } else if (!adjacentTurfs(pulled.getTurf(), this.getTurf())) {
        pulled.glideMs = this.glideMs;
        if (pulled.loc !== oldLoc) {
          const t = pulled.getTurf();
          if (t && oldLoc.isTurf() && distance(t, oldLoc) <= 1 && !oldLoc.blockerFor(pulled, t)) pulled.setLoc(oldLoc, true);
          else this.stopPulling();
        }
      }
    }
  }

  stopPulling() {
    if (this.pulling) this.pulling.pulledBy = null;
    this.pulling = null;
  }

  /** can_be_pulled(): not by itself, not off a turf, not anchored or mid-flight, and only by enough force */
  canBePulled(user: Atom, _grabState: number, force: number): boolean {
    if (this === user || !this.loc?.isTurf()) return false;
    if (this.anchored || this.throwing) return false;
    return force >= this.moveResist * MOVE_FORCE_PULL_RATIO;
  }

  /** force_pushed(): whether a forceful push gets past this; only objs give way */
  forcePushed(_pusher: Movable, _force: number, _direction: number): boolean {
    return false;
  }

  /** force_push() */
  forcePush(AM: Movable, force = this.moveForce, direction = 0, silent = false): boolean {
    const pushed = AM.forcePushed(this, force, direction);
    if (!silent && pushed) this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} forcefully pushes against ${escapeHtml(AM.name)}!</span>`, `<span class='warning'>You forcefully push against ${escapeHtml(AM.name)}!</span>`);
    return pushed;
  }

  /** move_crush() */
  moveCrush(AM: Movable, force = this.moveForce, direction = 0, silent = false): boolean {
    const crushed = AM.moveCrushed(this, force, direction);
    if (!silent && crushed) this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} crushes past ${escapeHtml(AM.name)}!</span>`, `<span class='danger'>You crush ${escapeHtml(AM.name)}!</span>`);
    return crushed;
  }

  /** move_crushed(): whether being crushed lets the pusher past; only objs give way */
  moveCrushed(_pusher: Movable, _force: number, _direction: number): boolean {
    return false;
  }

  /** ConveyorMove(): a running belt steps loose things along, under gravity */
  conveyorMove(movedir: number) {
    if (!this.anchored && Movable.gravityCheck(this)) this.step(movedir);
  }

  /** setMovetype() */
  setMovetype(value: number) {
    this.movementType = value;
  }

  /** We walked into something */
  bump(thing: Atom) {
    world.events.emit("movableBump", this, thing);
    thing.bumpedBy(this);
  }

  /** Teleport somewhere. No checks, no bumping. Like forceMove() */
  forceMove(dest: Atom | null): boolean {
    this.glideMs = 0;
    this.setLoc(dest, false);
    return true;
  }

  /** The actual loc changing guts. Updates contents lists and calls entered/exited */
  setLoc(dest: Atom | null, glide: boolean) {
    const old = this.loc;
    if (old === dest) return;
    const oldZ = old?.getTurf()?.z ?? 0;
    if (old) {
      const i = old.contents.indexOf(this);
      if (i >= 0) old.contents.splice(i, 1);
    }
    this.loc = dest;
    if (dest) dest.contents.push(this);
    // A carried light shines from whoever carries it now
    if (this.lightRange > 0) {
      if (old && !old.isTurf()) old.changed();
      if (dest && !dest.isTurf()) dest.changed();
    }
    if (!glide) this.glideMs = 0;
    this.lastMoveTime = Date.now();
    this.moveVersion++;
    if (old) {
      old.exited(this, dest);
      if (old.isTurf()) for (const c of [...old.contents]) c.uncrossed(this);
    }
    if (dest) {
      dest.entered(this, old);
      if (dest.isTurf())
        for (const c of [...dest.contents])
          if (c !== this) {
            c.crossed(this, old);
            world.events.emit("movableCrossed", c, this);
          }
    }
    // Going into something (a locker, a gibber, a bag) or too far away breaks the pull
    if (this.pulledBy && (!dest?.isTurf() || (this.pulledBy.getTurf() && this.getTurf() && distance(this.pulledBy.getTurf()!, this.getTurf()!) > 1))) {
      this.pulledBy.stopPulling();
    }
    this.onLocChanged(old);
    // Being created somewhere (out of nullspace) isn't a move between levels, as New() isn't in the original
    const newZ = this.getTurf()?.z ?? 0;
    if (old && oldZ !== newZ) this.onTransitZ(oldZ, newZ);
  }

  /** onTransitZ(): this and everything inside it changed z-level (COMSIG_MOVABLE_Z_CHANGED) */
  onTransitZ(oldZ: number, newZ: number) {
    world.events.emit("movableZChanged", this, oldZ, newZ);
    for (const AM of this.contents) if (AM instanceof Movable) AM.onTransitZ(oldZ, newZ);
  }

  /** override to react to being moved (lights, view updates) */
  onLocChanged(old: Atom | null) {}

  /** Something stepped onto our tile */
  crossed(thing: Movable, oldLoc: Atom | null) {}
  /** experience_pressure_difference(): spacewind pushing on this. The shared implementation is installed by SSair */
  experiencePressureDifference(_pressureDifference: number, _direction: number, _pressureResistanceProbDelta = 0): void {}
  /** Move() vetoes: can this step onto `dest` at all */
  canStepTo(_dest: Turf): boolean {
    return true;
  }
  /** Something left our tile */
  uncrossed(thing: Movable) {}

  /** yeet. Handled by the throwing subsystem */
  throwAt(target: Turf, range: number, speed: number, thrower: Atom | null, callback?: () => void) {
    if (this.anchored) return false;
    this.throwing = { target, range, speed, thrower, callback };
    this.thrownBy = thrower;
    world.flying.add(this);
    return true;
  }

  override initialize() {
    super.initialize();
    // initial_language_holder from the typetree
    const h = Movable.languageInfo?.holderFor(this.type);
    if (h) {
      this.languages = [...h.languages];
      this.shadowLanguages = [...h.shadow];
      this.onlySpeaksLanguage = h.onlySpeaks;
      if (h.all) this.grantAllLanguages(true);
    }
  }

  /** "known", "shadowed" or false, like language_holder/has_language */
  hasLanguage(id: string): "known" | "shadowed" | false {
    if (this.languages.includes(id)) return "known";
    if (this.shadowLanguages.includes(id)) return "shadowed";
    return false;
  }

  /** Could our body produce this language at all (tongues, soul vessels). See Carbon */
  couldSpeakLanguage(_id: string): boolean {
    return true;
  }

  /** atom/movable/can_speak_in_language */
  canSpeakLanguage(id: string): boolean {
    if (!this.hasLanguage(id)) return false;
    if (this.omnitongue) return true;
    return this.couldSpeakLanguage(id) && (!this.onlySpeaksLanguage || this.onlySpeaksLanguage === id);
  }

  /** atom/movable/get_default_language: the selected one, otherwise the highest priority we can speak */
  defaultLanguage(): string | null {
    if (this.selectedLanguage) {
      if (this.canSpeakLanguage(this.selectedLanguage)) return this.selectedLanguage;
      this.selectedLanguage = null;
    }
    let best: string | null = null;
    let bestPri = -Infinity;
    for (const id of this.languages) {
      if (!this.canSpeakLanguage(id)) continue;
      const pri = Movable.languageInfo?.priority(id) ?? 0;
      if (best === null || pri > bestPri) {
        best = id;
        bestPri = pri;
      }
    }
    return best;
  }

  grantLanguage(id: string, shadow = false) {
    const list = shadow ? this.shadowLanguages : this.languages;
    if (!list.includes(id)) list.push(id);
  }

  removeLanguage(id: string, shadow = false) {
    if (shadow) this.shadowLanguages = this.shadowLanguages.filter((x) => x !== id);
    else this.languages = this.languages.filter((x) => x !== id);
  }

  grantAllLanguages(omnitongue = false) {
    for (const id of Movable.languageInfo?.all() ?? []) this.grantLanguage(id);
    if (omnitongue) this.omnitongue = true;
  }

  /** get_random_understood_language() */
  randomUnderstoodLanguage(): string | null {
    return this.languages.length ? this.languages[Math.floor(Math.random() * this.languages.length)] : null;
  }

  /** remove_all_languages(): forgets every spoken language; shadow languages stay */
  removeAllLanguages() {
    this.languages = [];
  }

  /** copy_known_languages_from(): learns everything another knows, optionally forgetting its own first */
  copyKnownLanguagesFrom(other: { languages: readonly string[] }, replace = false) {
    if (replace) this.removeAllLanguages();
    for (const l of other.languages) this.grantLanguage(l);
  }

  override destroy() {
    this.stopPulling();
    this.pulledBy?.stopPulling();
    if (this.loc) this.setLoc(null, false);
    super.destroy();
  }
}

export function distance(a: Atom, b: Atom): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

export function adjacentTurfs(a: Turf | null, b: Turf | null): boolean {
  if (!a || !b || a.z !== b.z) return false;
  return Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;
}
