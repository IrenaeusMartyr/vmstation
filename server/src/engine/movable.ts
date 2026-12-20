// /atom/movable - anything that can move around. Objs and mobs.
// Movement works like byond: you ask the destination turf "can i come in?", it asks
// everything on it "can this guy pass?", and if anyone says no you Bump() them.
import { dirOffset, dirTo, turnDir, NORTH, SOUTH, EAST, WEST, UP, DOWN, ALL_DIRS, type FxPacket } from "@vmstation/shared";
import { Atom, escapeHtml, INVISIBILITY_ABSTRACT, ON_BORDER_1 } from "./atom";
import { TICK_LAG } from "./datum";
import type { Item } from "./item";
import type { Mob } from "./mob";
import { getStepMultiz, type Turf } from "./turf";
import { initial } from "./typetree";
import { world } from "./world";
import type { Cell } from "../game/power/cell";
import { LanguageHolder, type LanguageHolderDef, type LanguageKnowledge } from "./language_holder";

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

/** COMSIG_MOVABLE_PRE_MOVE: told of a step about to be taken, past the point where it could be blocked */
export const preMoveSignal = new WeakMap<Movable, (newloc: Turf) => void>();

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
  /** speech_span: the span this always talks in */
  speechSpan: string | null = null;
  /** Milliseconds between steps. Mobs set this from their speed */
  moveDelay = 100;
  /** world.time (ms) we last moved, used for glide timing */
  lastMoveTime = 0;
  /** How long the client should take to slide us to the new tile (ms). 0 = teleport */
  glideMs = 0;
  /** Bumped every time we change position so the netcode can send a move */
  private _moveVersion = 0;
  get moveVersion() { return this._moveVersion; }
  set moveVersion(v: number) {
    this._moveVersion = v;
    this.viewChanged();
  }
  /** Being dragged around by someone */
  pulledBy: Movable | null = null;
  /** What we're pulling */
  pulling: Movable | null = null;
  /** can_be_z_moved: carried over a space transition (off while being brought along behind the one pulling it) */
  canBeZMoved = true;
  /** zfalling: dropping through to the level below right now */
  zfalling = false;
  /** throwing: the throw under way while airborne */
  throwing: ThrownThing | null = null;
  /** thrownby: whoever last threw it */
  thrownBy: Atom | null = null;
  /** throwforce: the damage it does when thrown into something */
  throwforce = 0;
  /** last_move: the direction of the last step */
  lastMove = 0;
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
  // drifted, whether it is drifting right now, and when it drifts next (every inertia_move_delay milliseconds)
  inertiaDir = 0;
  inertiaLastLoc: Atom | null = null;
  inertiaMoving = false;
  inertiaNextMove = 0;
  inertiaMoveDelay = 500;
  /** weight-ish for throwing, items override */
  throwSpeed = 2;
  throwRange = 7;
  /** a mob buckled to us (chairs, beds) */
  buckledMobs: Movable[] = [];
  /** Set if we're buckled to something */
  buckledTo: Movable | null = null;
  canBuckle = false;
  /** buckle_lying: the angle whoever is buckled here lies at, 0 sitting up, or -1 to leave them be */
  buckleLying = -1;
  /** buckle_requires_restraints: only the handcuffed can be buckled here */
  buckleRequiresRestraints = false;
  maxBuckledMobs = 1;
  /** buckle_prevents_pull: whoever is buckled here can't be pulled away */
  bucklePreventsPull = false;
  /** moving_diagonally: which half of a diagonal step is under way */
  movingDiagonally = DiagonalStep.None;

  // ---- buckling (buckling.dm) ----
  /** Filled in by game/input.ts: "Who do you wish to unbuckle?" */
  static chooseBuckled: (user: Mob, mobs: Mob[]) => Promise<Mob | null> = async (_user, mobs) => mobs[0] ?? null;
  /** Filled in by game/util.ts: p_them() */
  static pronounThem: (m: Mob) => string = () => "them";

  /** movable/attack_hand(): an empty hand lets go of whoever is buckled here */
  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    if (!this.canBuckle || !this.buckledMobs.length) return false;
    const mobs = this.buckledMobs as Mob[];
    if (mobs.length === 1) return !!this.userUnbuckleMob(mobs[0], user);
    void Movable.chooseBuckled(user, [...mobs]).then((M) => {
      if (M) this.userUnbuckleMob(M, user);
    });
    return true;
  }
  /** movable/MouseDrop_T(): dragging a mob here buckles them; both have to be next to the user */
  mouseDrop(dropped: Atom, user: Mob): boolean | Promise<boolean> {
    if (!dropped.adjacent(user) || !this.adjacent(user)) return false;
    return this.canBuckle && dropped.isType("/mob/living") && user.isType("/mob/living") && this.userBuckleMob(dropped as Mob, user);
  }
  hasBuckledMobs(): boolean {
    return this.buckledMobs.length > 0;
  }
  /** buckle_mob(): `checkLoc` wants them on the same tile already; `user` is who hears that it can't be done */
  buckleMob(M: Mob, force = false, checkLoc = true, user: Mob | null = null): boolean {
    if (!M.isType("/mob/living")) return false;
    if (checkLoc && M.loc !== this.loc) return false;
    if ((!this.canBuckle && !force) || M.buckledTo || this.buckledMobs.length >= this.maxBuckledMobs || (this.buckleRequiresRestraints && !M.restrained()) || M === (this as Movable)) return false;
    if (!M.canBeBuckled() && !force) {
      user?.toChat(`<span class='warning'>You are unable to buckle ${M === user ? "yourself" : escapeHtml(M.name)} to ${escapeHtml(this.name)}!</span>`);
      return false;
    }
    if (M.pulledBy) {
      if (this.bucklePreventsPull) M.pulledBy.stopPulling();
      else if (M.pulledBy.isType("/mob/living")) (M.pulledBy as Mob).resetPullOffsets(M, true);
    }
    if (!checkLoc && M.loc !== this.loc) M.forceMove(this.loc);
    M.buckledTo = this;
    M.dir = this.dir;
    this.buckledMobs.push(M);
    M.updateMobility();
    M.updateHud();
    this.postBuckleMob(M);
    world.events.emit("movableBuckle", this, M);
    return true;
  }
  /** unbuckle_mob(): who was let go, or null */
  unbuckleMob(M: Mob, force = false): Mob | null {
    if (M.buckledTo !== this || !(M.canBeUnbuckled() || force)) return null;
    M.buckledTo = null;
    M.anchored = !!initial(M.type, "anchored");
    this.buckledMobs = this.buckledMobs.filter((x) => x !== M);
    M.updateMobility();
    M.updateHud();
    world.events.emit("movableUnbuckle", this, M);
    this.postUnbuckleMob(M);
    return M;
  }
  unbuckleAllMobs(force = false) {
    for (const M of [...this.buckledMobs]) this.unbuckleMob(M as Mob, force);
  }
  /** post_buckle_mob() and post_unbuckle_mob(): any extras after either */
  postBuckleMob(_M: Mob): void {}
  postUnbuckleMob(_M: Mob): void {}
  /** user_buckle_mob(): the checks on who does it, and what everyone sees */
  userBuckleMob(M: Mob, user: Mob, checkLoc = true): boolean {
    if (distance(user, this) > 1 || !user.loc?.isTurf() || user.incapacitated() || M.anchored) return false;
    world.events.emit("touched", this, user, null);
    if (!this.buckleMob(M, false, checkLoc, user)) return false;
    const m = escapeHtml(M.name), u = escapeHtml(user.name), it = escapeHtml(this.name);
    const heard = "<span class='italics'>You hear metal clanking.</span>";
    if (M === user) M.visibleMessage(`<span class='notice'>${m} buckles ${Movable.pronounThem(M)}self to ${it}.</span>`, `<span class='notice'>You buckle yourself to ${it}.</span>`, heard);
    else M.visibleMessage(`<span class='warning'>${u} buckles ${m} to ${it}!</span>`, `<span class='warning'>${u} buckles you to ${it}!</span>`, heard);
    return true;
  }
  /** user_unbuckle_mob(): who was let go, or null; some take a while and say null until then */
  userUnbuckleMob(buckled: Mob, user: Mob): Mob | null {
    const M = this.unbuckleMob(buckled);
    if (!M) return null;
    const m = escapeHtml(M.name), u = escapeHtml(user.name), it = escapeHtml(this.name);
    const heard = "<span class='italics'>You hear metal clanking.</span>";
    if (M !== user) M.visibleMessage(`<span class='notice'>${u} unbuckles ${m} from ${it}.</span>`, `<span class='notice'>${u} unbuckles you from ${it}.</span>`, heard);
    else M.visibleMessage(`<span class='notice'>${m} unbuckles ${Movable.pronounThem(M)}self from ${it}.</span>`, `<span class='notice'>You unbuckle yourself from ${it}.</span>`, heard);
    world.events.emit("touched", this, user, null);
    const puller = M.pulledBy;
    if (puller?.isType("/mob/living")) (puller as Mob).setPullOffsets(M, (puller as Mob).grabState);
    return M;
  }

  // ---- languages (the original /datum/language_holder) ----
  /** Made from initial_language_holder the first time it's asked for */
  languageHolder: LanguageHolder | null = null;
  /** Filled in by game/languages.ts: holder data per type and language properties */
  static languageInfo: {
    holderFor(type: string): LanguageHolderDef | null;
    priority(id: string): number;
    flags(id: string): number;
    all(): string[];
  } | null = null;

  /** Try to take one step. Returns true if we actually moved */
  /** pipe_eject(): called as it leaves a disposal pipe or outlet; 0 for no direction in particular */
  pipeEject(_direction: number) {}
  /** step(): `ignoreAnchored` for BYOND's own step procs, which move anchored things too */
  step(dir: number, ignoreAnchored = false): boolean {
    if ((this.anchored && !ignoreAnchored) || !dir) return false;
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

  // ---- BYOND's walk procs: one movement loop per movable, a new walk replacing the last. Like BYOND's step procs,
  // they move anchored things too ----
  private walkToken = 0;
  /**
   * walk(Ref, Dir, Lag): a step in a direction every `lag` milliseconds (at least a tick); a Dir of 0 stops any walk.
   * The original's Lag counts ticks, so a Lag of 4 is a lag of 200 here
   */
  walk(dir: number, lag = 0) {
    this.walkLoop(dir ? () => void this.step(dir, true) : null, lag);
  }
  /** walk_to(Ref, Trg, Min, Lag): follow the target, stepping toward it whenever it's further than Min; null stops */
  walkTo(target: Atom | null, min = 0, lag = 0) {
    this.walkLoop(target ? () => (target.destroyed ? false : void this.stepTo(target, min)) : null, lag);
  }
  /** walk_away(Ref, Trg, Max, Lag): keep stepping away from the target while it's within Max; null stops */
  walkAway(target: Atom | null, max = 5, lag = 0) {
    this.walkLoop(target ? () => (target.destroyed ? false : void this.stepAway(target, max)) : null, lag);
  }
  /** walk_towards(Ref, Trg, Lag): straight at the target, obstacles or not; null stops */
  walkTowards(target: Atom | null, lag = 0) {
    this.walkLoop(target ? () => (target.destroyed ? false : void this.stepTowards(target)) : null, lag);
  }
  /** walk_rand(Ref, Lag): a random step every `lag` milliseconds */
  walkRand(lag = 0) {
    this.walkLoop(() => void this.stepRand(), lag);
  }
  /** The loop behind the walk procs: `move` runs every `lag` milliseconds until it returns false or another walk starts */
  private walkLoop(move: (() => boolean | void) | null, lag: number) {
    const token = ++this.walkToken;
    if (!move) return;
    const tick = () => {
      if (token !== this.walkToken || this.destroyed) return;
      // Gliding across the time until the next step, as BYOND does for walking movables
      this.glideMs = Math.max(TICK_LAG, lag);
      if (move() === false) return;
      this.addTimer(tick, lag);
    };
    this.addTimer(tick, lag);
  }
  /** step_to(Ref, Trg, Min): a step toward the target unless already within Min, around an obstacle if need be */
  stepTo(target: Atom, min = 0): boolean {
    const here = this.getTurf();
    const T = target.getTurf();
    if (!here || !T || T.z !== here.z) return false;
    if (Math.max(Math.abs(T.x - here.x), Math.abs(T.y - here.y)) <= min) return false;
    const dir = dirTo(here.x, here.y, T.x, T.y);
    if (!dir) return false;
    if (this.step(dir, true)) return true;
    for (const alt of [turnDir(dir, 45), turnDir(dir, -45)]) if (this.step(alt, true)) return true;
    return false;
  }
  /** step_away(Ref, Trg, Max): a step away from the target while it's within Max, around an obstacle if need be */
  stepAway(target: Atom, max = 5): boolean {
    const here = this.getTurf();
    const T = target.getTurf();
    if (!here || !T || T.z !== here.z) return false;
    if (Math.max(Math.abs(T.x - here.x), Math.abs(T.y - here.y)) > max) return false;
    const dir = dirTo(T.x, T.y, here.x, here.y) || dirTo(here.x, here.y, T.x, T.y);
    if (!dir) return false;
    if (this.step(dir, true)) return true;
    for (const alt of [turnDir(dir, 45), turnDir(dir, -45)]) if (this.step(alt, true)) return true;
    return false;
  }
  /** step_rand(Ref): a step in a random direction it can go */
  stepRand(): boolean {
    for (const dir of [...ALL_DIRS].sort(() => Math.random() - 0.5)) if (this.step(dir, true)) return true;
    return false;
  }
  /** step_towards(Ref, Trg): one straight step at the target */
  stepTowards(target: Atom): boolean {
    const here = this.getTurf();
    const T = target.getTurf();
    if (!here || !T || T.z !== here.z) return false;
    const dir = dirTo(here.x, here.y, T.x, T.y);
    return !!dir && this.step(dir, true);
  }

  private stepStraight(dir: number, faceDir: number, diagonal = DiagonalStep.None): boolean {
    this.movingDiagonally = diagonal;
    // The first half of a diagonal can take it off the map (a stack merging into one it crossed): BYOND's Move fails
    if (!this.loc?.isTurf()) return false;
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
    preMoveSignal.get(this)?.(dest);
    const oldLoc = this.loc;
    this.lastMove = faceDir;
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
    // Carry anyone buckled to you along, gliding as you do: BYOND draws two things that step together at one pace
    for (const m of this.buckledMobs) if (m.loc !== this.loc && this.loc) {
      m.glideMs = this.glideMs;
      m.setLoc(this.loc, true);
    }
    // COMSIG_MOVABLE_MOVED, for us and for whoever rode along
    if (world.events.listenerCount("movableMoved")) {
      world.events.emit("movableMoved", this, dir);
      for (const m of this.buckledMobs) world.events.emit("movableMoved", m, dir);
    }
    // Pull stuff behind us
    const pulled = this.pulling;
    if (pulled && oldLoc && oldLoc.isTurf()) {
      // Something wrenched or bolted down since is let go, not dragged along (Move(): if(pulling.anchored) stop_pulling())
      if (pulled.destroyed || pulled.anchored || pulled.getTurf()?.z !== this.getTurf()?.z) {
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
    if (!this.anchored && Atom.gravityCheck(this)) this.step(movedir);
  }

  /** random_step(): up to `steps` steps any which way, each less likely than the last */
  randomStep(steps: number, chance: number) {
    const initialChance = chance;
    for (; steps > 0; steps--) {
      if (Math.random() * 100 < chance) this.step(ALL_DIRS[Math.floor(Math.random() * ALL_DIRS.length)]);
      chance = Math.max(chance - initialChance / steps, 0);
    }
  }

  /** get_cell(): the power cell inside this, if it has one */
  getCell(): Cell | null {
    return null;
  }

  /** A looping animate() the client plays by itself (floating, orbiting). It is sent again to anyone who starts
   *  seeing this, as BYOND keeps an atom's animation with its appearance */
  loopAnimation: FxPacket | null = null;
  /** animate(src, ..., loop = -1) through these steps; null or none stops it and puts the sprite back */
  setLoopAnimation(offsets: NonNullable<FxPacket["offsets"]> | null) {
    this.loopAnimation = offsets?.length ? { kind: "animate", id: this.id, loop: true, offsets } : null;
    world.fx(this.loopAnimation ?? { kind: "animate", id: this.id, offsets: [] }, this);
  }

  /** float(): bobbing two pixels up and down, a second each way, while FLOATING */
  float(on: boolean) {
    if (this.throwing) return;
    if (on && !(this.movementType & MovementType.Floating)) {
      this.setLoopAnimation([{ px: 0, py: 2, ms: 1000 }, { px: 0, py: 0, ms: 1000 }]);
      this.setMovetype(this.movementType | MovementType.Floating);
    } else if (!on && this.movementType & MovementType.Floating) {
      this.setLoopAnimation(null);
      this.setMovetype(this.movementType & ~MovementType.Floating);
    }
  }
  /** setMovetype() */
  setMovetype(value: number) {
    this.movementType = value;
  }

  /** Bump(): we walked into something. Flying, it's a hit (and returns true); then it's told it was bumped */
  bump(thing: Atom): boolean {
    world.events.emit("movableBump", this, thing);
    let thrown = false;
    if (this.throwing) {
      this.throwing.hitAtom(thing);
      thrown = true;
      if (thing.destroyed) return thrown;
    }
    // COMSIG_ATOM_BUMPED
    world.events.emit("atomBumped", thing, this);
    thing.bumpedBy(this);
    return thrown;
  }

  /** Adjacent(): whatever holds us, or within touching range of our turf */
  override adjacent(neighbor: Atom): boolean {
    if (neighbor === this.loc) return true;
    const T = this.loc;
    if (!T?.isTurf()) return false;
    return (T as Turf).adjacent(neighbor, neighbor, this);
  }

  /** DirectAccess(): what is always in reach: ourselves and where we are */
  directAccess(): Atom[] {
    return this.loc ? [this, this.loc] : [this];
  }

  /** CanReach(): a backwards depth-limited breadth-first search for whether the target is logically in something
   *  next to us, or (with a long tool) reachable by walking a dummy toward it */
  canReach(ultimateTarget: Atom, tool: Item | null = null, viewOnly = false): boolean {
    const direct = this.directAccess();
    let depth = 1 + (viewOnly ? STORAGE_VIEW_DEPTH : INVENTORY_DEPTH);
    const closed = new Set<Atom>();
    let checking: Atom[] = [ultimateTarget];
    while (checking.length && depth > 0) {
      const next: Atom[] = [];
      depth--;
      for (const target of checking) {
        // Avoid infinite loops
        if (closed.has(target) || target.isType("/area")) continue;
        closed.add(target);
        // Directly accessible atoms
        if (target.isTurf() || target.loc?.isTurf() || direct.includes(target)) {
          if (this.adjacent(target) || (tool && checkToolReach(this, target, tool.reach))) return true;
        }
        target.loc?.canReachReact(next);
      }
      checking = next;
    }
    return false;
  }

  /** can_zFall(): not while flying, weightless or thrown */
  canZFall(source: Turf | null = null, _levels = 1, target: Turf | null = null, direction = DOWN): boolean {
    if (!source) {
      source = this.getTurf();
      if (!source) return false;
    }
    if (!target) {
      target = getStepMultiz(source, direction);
      if (!target) return false;
    }
    return !(this.movementType & MovementType.Flying) && Atom.gravityCheck(this) && !this.throwing;
  }

  /** onZImpact(): landing after a fall hits the tallest dense thing there, or the floor */
  onZImpact(T: Turf, _levels: number): boolean {
    let highest: Atom = T;
    for (const A of T.contents) {
      if (!A.density) continue;
      if ((A.isType("/obj") || A.isType("/mob")) && A.layer > highest.layer) highest = A;
    }
    // SpinAnimation(5, 2): two turns of half a second each
    world.fx({ kind: "animate", id: this.id, offsets: Array.from({ length: 6 }, (_, i) => ({ px: 0, py: 0, turn: 120 * (i + 1), ms: 167 })) }, this);
    this.throwImpact(highest, null);
    return true;
  }

  /** can_zTravel(): the physical constraints on going up or down */
  canZTravel(destination: Turf | null, direction = 0): boolean {
    const T = this.getTurf();
    if (!T) return false;
    if (!direction) {
      if (!destination) return false;
      // get_dir() counts going up or down a level too
      direction = dirTo(T.x, T.y, destination.x, destination.y) | (destination.z > T.z ? UP : destination.z < T.z ? DOWN : 0);
    }
    if (direction !== UP && direction !== DOWN) return false;
    if (!destination) {
      destination = getStepMultiz(this, direction);
      if (!destination) return false;
    }
    return T.zPassOut(this, direction, destination) && destination.zPassIn(this, direction, T);
  }

  /** Teleport somewhere. No checks, no bumping. Like forceMove() */
  forceMove(dest: Atom | null): boolean {
    this.glideMs = 0;
    this.setLoc(dest, false);
    // Moved(oldloc, NONE, TRUE): COMSIG_MOVABLE_MOVED, forced and without a direction
    if (world.events.listenerCount("movableMoved")) world.events.emit("movableMoved", this, 0);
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
    this.lastMoveTime = world.time;
    this.moveVersion++;
    // area/Exited() and area/Entered(), when the turf moved onto is in another area
    const oldArea = old?.isTurf() ? old.area : null;
    const newArea = dest?.isTurf() ? dest.area : null;
    if (old) {
      old.exited(this, dest);
      if (old.isTurf()) for (const c of [...old.contents]) c.uncrossed(this);
    }
    if (oldArea && oldArea !== newArea) oldArea.exited(this, dest);
    if (newArea && newArea !== oldArea) newArea.entered(this, old);
    if (dest) {
      dest.entered(this, old);
      // COMSIG_ATOM_ENTERED
      if (world.events.listenerCount("atomEntered")) world.events.emit("atomEntered", dest, this, old);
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

  /** move_to_top(): drawn over everything else on its layer here, as if it had just arrived */
  moveToTop() {
    const here = this.loc?.contents;
    if (!here) return;
    here.splice(here.indexOf(this), 1);
    here.push(this);
    this.glideMs = 0;
    this.moveVersion++;
  }

  /** onTransitZ(): this and everything inside it changed z-level (COMSIG_MOVABLE_Z_CHANGED) */
  onTransitZ(oldZ: number, newZ: number) {
    world.events.emit("movableZChanged", this, oldZ, newZ);
    for (const AM of this.contents) if (AM instanceof Movable) AM.onTransitZ(oldZ, newZ);
  }

  // ---- carried by a shuttle (shuttle/on_move.dm, shuttle_rotate.dm) ----
  /** beforeShuttleMove(): the shuttle under it is about to leave, and nothing has moved yet */
  beforeShuttleMove() {}

  /** afterShuttleMove(): everything aboard has moved, this from the given turf, and turned by this many degrees */
  afterShuttleMove(oldT: Turf, rotation: number) {
    const z = this.getTurf()?.z ?? 0;
    if (z !== oldT.z) this.onTransitZ(oldT.z, z);
    if (rotation) this.shuttleRotate(rotation);
  }

  /** shuttleRotate(): its direction and its pixel offsets turn with the shuttle. The shuttle smooths what's aboard */
  shuttleRotate(rotation: number) {
    this.dir = turnDir(this.dir, rotation);
    this.shuttleRotateOffset(rotation);
  }

  /** ROTATE_OFFSET: what hangs on a wall hangs on the same wall */
  protected shuttleRotateOffset(rotation: number) {
    for (let turns = (((rotation % 360) + 360) % 360) / 90; turns > 0; turns--) [this.pixelX, this.pixelY] = [this.pixelY, -this.pixelX];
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

  /** newtonian_move(): drift on in that direction if nothing holds it (game/mobs/spacemove.ts) */
  newtonianMove(direction: number) {
    world.events.emit("newtonianMove", this, direction);
  }

  /** safe_throw_at(): only with enough force to move it, and never what can't be moved at all */
  safeThrowAt(target: Atom | null, range: number, speed: number, thrower: Atom | null = null, spin = true, diagonalsFirst = false, callback: (() => void) | null = null, force = MOVE_FORCE_STRONG): boolean {
    if (force < this.moveResist * MOVE_FORCE_THROW_RATIO || this.moveResist === Infinity) return false;
    return this.throwAt(target, range, speed, thrower, spin, diagonalsFirst, callback, force);
  }

  /**
   * throw_at(): send it flying at the target. A thrower still walking adds their momentum. Returns false when it
   * didn't go, in which case the callback won't run
   */
  throwAt(target: Atom | null, range: number, speed: number, thrower: Atom | null = null, _spin = true, diagonalsFirst = false, callback: (() => void) | null = null, force = MOVE_FORCE_STRONG): boolean {
    if (!target || speed <= 0) return false;
    const pre = { cancel: false };
    world.events.emit("movablePreThrow", this, target, pre);
    if (pre.cancel) return false;
    this.pulledBy?.stopPulling();
    // They are moving! Their momentum goes into the throw
    const T = thrower as (Atom & { lastMove?: number; client?: unknown; nextStep?: number; movementDelay?(): number }) | null;
    if (T?.lastMove && T.client && (T.nextStep ?? 0) >= world.time + TICK_LAG * 2) {
      let userMomentum = T.movementDelay?.() || TICK_LAG;
      // From milliseconds per tile to the throw speed's tiles per THROW_SPEED_MS
      userMomentum = THROW_SPEED_MS / userMomentum;
      if (dirTo(T.x, T.y, target.x, target.y) & this.lastMove) {
        // Moving towards the target: the full momentum
      } else if (dirTo(target.x, target.y, T.x, T.y) & this.lastMove) {
        userMomentum = -userMomentum;
      } else {
        userMomentum = 0;
      }
      if (userMomentum) {
        range *= userMomentum / speed + 1;
        speed += userMomentum;
        // The thrower was moving away too fast
        if (speed <= 0) return false;
      }
    }
    const TT = new ThrownThing(this, target, range, speed, thrower, diagonalsFirst, force, callback);
    this.pulledBy?.stopPulling();
    this.throwing = TT;
    world.events.emit("movablePostThrow", this, TT);
    world.flying.add(this);
    TT.tick();
    return true;
  }

  /** throw_impact(): it hit something (or the floor) at the end of its flight; true if the hit was caught or blocked */
  throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    world.events.emit("movableImpact", this, hitAtom, TT);
    return hitAtom.hitby(this, false, true, false, TT);
  }

  /** hitby(): something heavy enough knocks it a step along */
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    if (!this.anchored && hitpush && (!TT || TT.force >= this.moveResist * MOVE_FORCE_PUSH_RATIO)) this.step(AM.dir);
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }

  /** IsVocal(): can its voice carry over a radio */
  isVocal(): boolean {
    return true;
  }
  /** GetJob(): the job a virtual speaker carries */
  getJob(): string | null {
    return null;
  }
  /** GetSource(): who a virtual speaker speaks for */
  getSource(): Atom | null {
    return null;
  }
  /** GetRadio() */
  getRadio(): Atom | null {
    return null;
  }

  /** get_language_holder(): this atom's own, made on first use. Living mobs with a mind are asked through the mind */
  getLanguageHolder(_shadow = true): LanguageHolder {
    this.languageHolder ??= new LanguageHolder(this, Movable.languageInfo?.holderFor(this.type));
    return this.languageHolder;
  }

  /** grant_language(): `body` puts it in the body's shadow languages instead */
  grantLanguage(id: string, body = false) {
    this.getLanguageHolder(!body).grantLanguage(id, body);
  }

  grantAllLanguages(omnitongue = false) {
    this.getLanguageHolder().grantAllLanguages(omnitongue);
  }

  /** get_random_understood_language() */
  randomUnderstoodLanguage(): string | null {
    return this.getLanguageHolder().randomUnderstoodLanguage();
  }

  removeLanguage(id: string, body = false) {
    this.getLanguageHolder(!body).removeLanguage(id, body);
  }

  /** remove_all_languages(): forgets every spoken language; shadow languages stay */
  removeAllLanguages() {
    this.getLanguageHolder().removeAllLanguages();
  }

  /** has_language(): known, shadowed by the body, or not at all */
  hasLanguage(id: string): LanguageKnowledge | false {
    return this.getLanguageHolder().hasLanguage(id);
  }

  /** copy_known_languages_from(): learns everything another knows, optionally forgetting its own first */
  copyKnownLanguagesFrom(thing: LanguageHolder | Movable | { getLanguageHolder(): LanguageHolder }, replace = false) {
    this.getLanguageHolder().copyKnownLanguagesFrom(thing, replace);
  }

  /** could_speak_in_language(): whether the body could produce it at all, known or not (tongues, soul vessels) */
  couldSpeakLanguage(_id: string): boolean {
    return true;
  }

  /** can_speak_in_language() */
  canSpeakLanguage(id: string): boolean {
    const H = this.getLanguageHolder();
    if (!H.hasLanguage(id)) return false;
    if (H.omnitongue) return true;
    return this.couldSpeakLanguage(id) && (!H.onlySpeaksLanguage || H.onlySpeaksLanguage === id);
  }

  /**
   * get_default_language(): the selected one if it can still be spoken, otherwise the highest priority it can speak.
   * A priority of 0 counts as none picked yet, so the next speakable one replaces it, and the selection is left
   * cleared, as in the original
   */
  defaultLanguage(): string | null {
    const H = this.getLanguageHolder();
    if (H.selectedDefaultLanguage) {
      if (this.canSpeakLanguage(H.selectedDefaultLanguage)) return H.selectedDefaultLanguage;
      H.selectedDefaultLanguage = null;
    }
    let chosen: string | null = null;
    let highest = 0;
    for (const id of H.languages) {
      if (!this.canSpeakLanguage(id)) continue;
      const pri = Movable.languageInfo?.priority(id) ?? 0;
      if (!highest || pri > highest) {
        chosen = id;
        highest = pri;
      }
    }
    H.selectedDefaultLanguage = null;
    return chosen;
  }

  /** Destroy(): lets the air through again where it was in the way. Set by game/atmos/air.ts */
  static restoreAirFlow: (M: Movable, T: Turf) => void = () => {};

  override destroy() {
    this.languageHolder = null;
    this.unbuckleAllMobs(true);
    this.stopPulling();
    this.pulledBy?.stopPulling();
    const here = this.loc;
    if (here?.isTurf()) Movable.restoreAirFlow(this, here as Turf);
    here?.handleAtomDel(this);
    if (this.loc) this.setLoc(null, false);
    super.destroy();
  }
}

/** SSthrowing's wait, in ticks */
const THROWING_WAIT = 1;
/**
 * A throw speed counts tiles per this many milliseconds: the original's throw_speed is tiles per decisecond, and the
 * game's throw speeds keep their numbers
 */
export const THROW_SPEED_MS = 100;
/** MAX_THROWING_DIST: five z-levels on the default width */
const MAX_THROWING_DIST = 1280;
/** MAX_TICKS_TO_MAKE_UP: how many missed ticks a throw catches up on at once */
const MAX_TICKS_TO_MAKE_UP = 3;

/** /datum/thrownthing: one throw in flight, stepped by SSthrowing (controllers/subsystems.ts) */
export class ThrownThing {
  thrownthing: Movable | null;
  target: Atom | null;
  targetTurf: Turf | null;
  /** The thrower's selected zone when it was thrown */
  targetZone: string | null = null;
  initDir: number;
  maxrange: number;
  speed: number;
  thrower: Atom | null;
  diagonalsFirst: boolean;
  distTravelled = 0;
  startTime: number;
  distX: number;
  distY: number;
  dx: number;
  dy: number;
  force: number;
  pureDiagonal = false;
  diagonalError: number;
  callback: (() => void) | null;
  /** Frozen mid-air (a timestop) */
  paused = false;
  delayedTime = 0;
  lastMove = 0;

  constructor(AM: Movable, target: Atom, range: number, speed: number, thrower: Atom | null, diagonalsFirst: boolean, force: number, callback: (() => void) | null) {
    this.thrownthing = AM;
    this.target = target;
    this.targetTurf = target.getTurf();
    this.initDir = dirTo(AM.x, AM.y, target.x, target.y);
    this.maxrange = range;
    this.speed = speed;
    this.thrower = thrower;
    this.diagonalsFirst = diagonalsFirst;
    this.force = force;
    this.callback = callback;
    if (thrower && !thrower.destroyed) this.targetZone = (thrower as Atom & { zoneSelected?: string }).zoneSelected ?? null;
    // Bresenham along the longer axis
    let distX = Math.abs(target.x - AM.x);
    let distY = Math.abs(target.y - AM.y);
    let dx = target.x > AM.x ? EAST : WEST;
    let dy = target.y > AM.y ? NORTH : SOUTH;
    if (distX === distY) {
      this.pureDiagonal = true;
    } else if (distX <= distY) {
      [distX, distY] = [distY, distX];
      [dx, dy] = [dy, dx];
    }
    this.distX = distX;
    this.distY = distY;
    this.dx = dx;
    this.dy = dy;
    this.diagonalError = distX / 2 - distY;
    this.startTime = world.time;
  }

  /** tick(): fly on, making up for missed ticks, until it lands, hits something or runs out of range */
  tick() {
    const AM = this.thrownthing;
    if (!AM) return;
    if (!AM.loc?.isTurf() || !AM.throwing) return void this.finalize();
    if (this.paused) {
      this.delayedTime += world.time - this.lastMove;
      return;
    }
    // Catches anything that moved onto its tile while it waited
    if (this.distTravelled && this.hitcheck()) return void this.finalize();
    this.lastMove = world.time;
    let tilesToMove = Math.ceil(Math.min(((world.time + TICK_LAG - this.startTime + this.delayedTime) / THROW_SPEED_MS) * this.speed - (this.distTravelled ? this.distTravelled : -1), this.speed * MAX_TICKS_TO_MAKE_UP) * ((TICK_LAG * THROWING_WAIT) / THROW_SPEED_MS));
    while (tilesToMove-- > 0) {
      const here = AM.loc as Turf;
      if ((this.distTravelled >= this.maxrange || here === this.targetTurf) && Atom.gravityCheck(AM)) return void this.finalize();
      // Homing in until it reaches the target, then on in the first direction
      const t = this.targetTurf;
      let step: Turf | null = this.distTravelled <= Math.max(this.distX, this.distY) ? (t ? here.getStep(dirTo(here.x, here.y, t.x, t.y)) : null) : here.getStep(this.initDir);
      if (!this.pureDiagonal && !this.diagonalsFirst) {
        // A step forward unless it's right before the target
        if (this.diagonalError >= 0 && Math.max(this.distX, this.distY) - this.distTravelled !== 1) step = here.getStep(this.dx);
        this.diagonalError += this.diagonalError < 0 ? this.distX / 2 : -this.distY;
      }
      // Off the edge of the map
      if (!step) return void this.finalize();
      AM.step(dirTo(here.x, here.y, step.x, step.y));
      // It hit something on the way
      if (!AM.throwing) return void this.finalize(true);
      // Or it stopped being on a turf at all (merged into a stack, picked up, deleted)
      if (!AM.loc?.isTurf()) return void this.finalize();
      this.distTravelled++;
      if (this.distTravelled > MAX_THROWING_DIST) return void this.finalize();
    }
  }

  /** finalize(): it's down. It hits the target if it landed on its tile, otherwise the floor, and the callback runs */
  finalize(hit = false, target: Atom | null = null) {
    const AM = this.thrownthing;
    if (!AM) return;
    AM.throwing = null;
    world.flying.delete(AM);
    if (!hit) {
      const T = AM.getTurf();
      for (const A of T?.contents ?? []) {
        if (A !== this.target) continue;
        hit = true;
        AM.throwImpact(A, this);
        break;
      }
      if (!hit && T) {
        // Nothing to hit, so it hits the ground
        AM.throwImpact(T, this);
        AM.newtonianMove(this.initDir);
      }
    } else {
      AM.newtonianMove(this.initDir);
    }
    if (target) AM.throwImpact(target, this);
    this.callback?.();
    this.thrownthing = null;
    this.target = null;
    this.thrower = null;
    this.callback = null;
  }

  /** hit_atom() */
  hitAtom(A: Atom) {
    this.finalize(true, A);
  }

  /** hitcheck(): something solid on its tile that it can't fly past */
  hitcheck(): boolean {
    const AM = this.thrownthing!;
    for (const thing of AM.getTurf()?.contents ?? []) {
      if (thing === AM || (thing === this.thrower && !AM.isType("/mob"))) continue;
      if (thing.density && !((thing as Movable).passFlags & LETPASSTHROW) && !(thing.flags1 & ON_BORDER_1)) {
        this.finalize(true, thing);
        return true;
      }
    }
    return false;
  }
}

export function distance(a: Atom, b: Atom): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

/** INVENTORY_DEPTH: how many containers deep a click reaches into what we carry */
export const INVENTORY_DEPTH = 3;
/** STORAGE_VIEW_DEPTH: how many containers deep we can look */
export const STORAGE_VIEW_DEPTH = 2;

/** CheckToolReach(): a tool with reach over 1 walks an invisible table-passing dummy up to that many steps toward
 *  the target, succeeding as soon as the dummy can reach it */
function checkToolReach(here: Movable, there: Atom, reach: number): boolean {
  if (reach < 2) return false;
  const start = here.getTurf();
  if (!start) return false;
  const dummy = world.spawn<Movable>("/obj", start, { passFlags: PASSTABLE, invisibility: INVISIBILITY_ABSTRACT });
  try {
    for (let i = 1; i <= reach; i++) {
      if (dummy.canReach(there)) return true;
      // Blocked
      if (!dummy.step(dirTo(dummy.x, dummy.y, there.x, there.y))) return false;
    }
    return false;
  } finally {
    dummy.qdel();
  }
}

export function adjacentTurfs(a: Turf | null, b: Turf | null): boolean {
  if (!a || !b || a.z !== b.z) return false;
  return Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;
}
