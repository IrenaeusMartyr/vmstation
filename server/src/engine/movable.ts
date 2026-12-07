// /atom/movable - anything that can move around. Objs and mobs.
// Movement works like byond: you ask the destination turf "can i come in?", it asks
// everything on it "can this guy pass?", and if anyone says no you Bump() them.
import { dirOffset, NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { Atom } from "./atom";
import type { Turf } from "./turf";
import { world } from "./world";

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
  /** move_resist from tg, how hard it is to shove us */
  moveResist = 1000;
  /** pressure_resistance: how much of a pressure difference it takes to blow this about */
  pressureResistance = 10;
  /** The air cycle this last got pushed by a pressure difference */
  lastHighPressureMovementAirCycle = 0;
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
      if (this.stepStraight(vert, dir)) {
        this.stepStraight(horz, dir);
        return true;
      }
      if (this.stepStraight(horz, dir)) {
        this.stepStraight(vert, dir);
        return true;
      }
      return false;
    }
    return this.stepStraight(dir, dir);
  }

  private stepStraight(dir: number, faceDir: number): boolean {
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
  experiencePressureDifference(pressureDifference: number, direction: number, pressureResistanceProbDelta = 0): void {
    void pressureDifference;
    void direction;
    void pressureResistanceProbDelta;
  }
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
