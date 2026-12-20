// datums/forced_movement.dm: just new and forget. Drags a movable towards a target a few steps a tick, working round
// corners, until it gets there or can't move; a climber goes over climbable structures in the way
import { Datum } from "../engine/datum";
import { world } from "../engine/world";
import type { Atom } from "../engine/atom";
import { Mob } from "../engine/mob";
import type { Movable } from "../engine/movable";
import { EAST, WEST, NORTH, SOUTH } from "@vmstation/shared";
import { SSfastprocess } from "../controllers/subsystems";
import { Structure } from "./objects/structures";

/** victim.force_moving */
const forceMoving = new WeakMap<Movable, ForcedMovement>();

export class ForcedMovement extends Datum {
  victim: Movable | null;
  target: Atom | null;
  lastProcessed = 0;
  movedAtAll = false;

  /** if you want to overwrite the current forced movement, qdel() the victim's first */
  constructor(victim: Movable | null, target: Atom | null, readonly stepsPerTick = 0.5, readonly allowClimbing = false, private readonly onStep: (() => void) | null = null) {
    super();
    this.victim = victim;
    this.target = target;
    if (victim && target && stepsPerTick && !forceMoving.has(victim)) {
      this.lastProcessed = world.time;
      forceMoving.set(victim, this);
      SSfastprocess.processing.add(this);
    } else this.qdel();
  }

  override destroy() {
    const victim = this.victim;
    if (victim && forceMoving.get(victim) === this) {
      forceMoving.delete(victim);
      // get the side effects of moving here that require us to currently not be force_moving aka reslipping on ice
      if (this.movedAtAll) victim.forceMove(victim.loc);
      SSfastprocess.processing.delete(this);
    }
    this.victim = null;
    this.target = null;
    super.destroy();
  }

  process() {
    const victim = this.victim;
    const target = this.target;
    if (!victim || victim.destroyed || !victim.loc || !target || target.destroyed || !target.loc) {
      this.qdel();
      return;
    }
    // steps_per_tick counts steps a tenth of a second
    const stepsToTake = Math.floor(this.stepsPerTick * ((world.time - this.lastProcessed) / 100));
    if (stepsToTake) {
      for (let i = 1; i <= stepsToTake; i++) {
        if (this.tryMove()) {
          this.movedAtAll = true;
          if (this.onStep) queueMicrotask(this.onStep);
        } else {
          this.qdel();
          return;
        }
      }
      this.lastProcessed = world.time;
    }
  }

  /** TryMove() */
  private tryMove(recursive = false): boolean {
    // Our previous step caused deletion of this datum
    if (this.destroyed) return false;
    const vic = this.victim!;
    const tar = this.target!;
    let moved = false;
    if (!recursive) moved = vic.stepTowards(tar);
    // shit way for getting around corners
    if (!moved) {
      if (tar.x > vic.x) {
        if (vic.step(EAST, true)) moved = true;
      } else if (tar.x < vic.x) {
        if (vic.step(WEST, true)) moved = true;
      }
      if (!moved) {
        if (tar.y > vic.y) {
          if (vic.step(NORTH, true)) moved = true;
        } else if (tar.y < vic.y) {
          if (vic.step(SOUTH, true)) moved = true;
        }
        if (!moved) {
          if (recursive) return false;
          moved = this.tryMove(true);
        }
      }
    }
    return moved && vic.loc !== tar.loc;
  }
}

// mob/Bump(): a climber goes over what's in the way
world.events.on("movableBump", (M: Movable, A: Atom) => {
  if (!(M instanceof Mob)) return;
  const fm = forceMoving.get(M);
  if (fm && fm.allowClimbing && A instanceof Structure && A.climbable) A.doClimb(M);
});
