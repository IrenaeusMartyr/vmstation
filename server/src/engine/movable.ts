// /atom/movable - anything that can move around. objs and mobs.
// movement works like byond: you ask the destination turf "can i come in?", it asks
// everything on it "can this guy pass?", and if anyone says no you Bump() them.
import { dirOffset, NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { Atom } from "./atom";
import type { Turf } from "./turf";
import { world } from "./world";

export class Movable extends Atom {
  override type = "/atom/movable";

  anchored = false;
  /** deciseconds between steps. mobs set this from their speed */
  moveDelay = 1;
  /** last time (ms) we moved, used for glide timing */
  lastMoveTime = 0;
  /** how long the client should take to slide us to the new tile (ms). 0 = teleport */
  glideMs = 0;
  /** bumped every time we change position so the netcode can send a move */
  moveVersion = 0;
  /** being dragged around by someone */
  pulledBy: Movable | null = null;
  /** what we're pulling */
  pulling: Movable | null = null;
  /** thrown things fly. this is set while airborne */
  throwing: { target: Turf; speed: number; range: number; thrower: Atom | null } | null = null;
  /** move_resist from tg, how hard it is to shove us */
  moveResist = 1000;
  /** pass_flags: what kind of stuff we can slip through (tables, glass, grilles) */
  passFlags = 0;
  /** weight-ish for throwing, items override */
  throwSpeed = 2;
  throwRange = 7;
  /** a mob buckled to us (chairs, beds) */
  buckledMobs: Movable[] = [];
  /** set if we're buckled to something */
  buckledTo: Movable | null = null;
  canBuckle = false;

  /** try to take one step. returns true if we actually moved */
  step(dir: number): boolean {
    if (this.anchored || !dir) return false;
    const here = this.loc;
    if (!here || !here.isTurf()) return false;
    const [dx, dy] = dirOffset(dir);
    // diagonals: try both ways round like byond does. vertical first
    if (dx && dy) {
      const vert = dy > 0 ? NORTH : SOUTH;
      const horz = dx > 0 ? EAST : WEST;
      // same as tg: vertical first, then horizontal. if vertical is blocked try the other way round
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
    // can we leave? (border objects on our own tile, like a windoor facing that way)
    for (const thing of here.contents) {
      if (thing !== this && !thing.checkExit(this, dest)) {
        this.bump(thing);
        return false;
      }
    }
    // can we enter?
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

  /** hook for after a successful step. pulling, buckled mobs, footstep sounds etc */
  afterMove(oldLoc: Atom | null, dir: number) {
    // drag anyone buckled to you along
    for (const m of this.buckledMobs) if (m.loc !== this.loc && this.loc) m.setLoc(this.loc, true);
    // pull stuff behind us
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

  /** we walked into something */
  bump(thing: Atom) {
    thing.bumpedBy(this);
  }

  /** teleport somewhere. no checks, no bumping. like forceMove() */
  forceMove(dest: Atom | null): boolean {
    this.glideMs = 0;
    this.setLoc(dest, false);
    return true;
  }

  /** the actual loc changing guts. updates contents lists and calls entered/exited */
  setLoc(dest: Atom | null, glide: boolean) {
    const old = this.loc;
    if (old === dest) return;
    if (old) {
      const i = old.contents.indexOf(this);
      if (i >= 0) old.contents.splice(i, 1);
    }
    this.loc = dest;
    if (dest) dest.contents.push(this);
    if (!glide) this.glideMs = 0;
    this.lastMoveTime = Date.now();
    this.moveVersion++;
    if (old) {
      old.exited(this, dest);
      if (old.isTurf()) for (const c of [...old.contents]) c.uncrossed(this);
    }
    if (dest) {
      dest.entered(this, old);
      if (dest.isTurf()) for (const c of [...dest.contents]) if (c !== this) c.crossed(this, old);
    }
    if (this.pulledBy && this.pulledBy.getTurf() && this.getTurf() && distance(this.pulledBy.getTurf()!, this.getTurf()!) > 1) {
      this.pulledBy.stopPulling();
    }
    this.onLocChanged(old);
  }

  /** override to react to being moved (lights, view updates) */
  onLocChanged(old: Atom | null) {}

  /** something stepped onto our tile */
  crossed(thing: Movable, oldLoc: Atom | null) {}
  /** something left our tile */
  uncrossed(thing: Movable) {}

  /** yeet. handled by the throwing subsystem */
  throwAt(target: Turf, range: number, speed: number, thrower: Atom | null) {
    if (this.anchored) return false;
    this.throwing = { target, range, speed, thrower };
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
