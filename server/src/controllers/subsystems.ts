// The always-on subsystems. Game specific ones (ticker, air, jobs) live in game/
import { Master, ProcessingSubsystem, Subsystem } from "./master";
import { world } from "../engine/world";
import type { Movable } from "../engine/movable";
import { dirTo } from "@vmstation/shared";
import type { Turf } from "../engine/turf";

/** Moves mobs while their player holds a direction key. No prediction, server says where you are */
class InputSubsystem extends Subsystem {
  override name = "input";
  override wait = 0.5;
  override priority = 1;
  override fire() {
    const now = Date.now();
    for (const p of world.players) {
      const mob = p.mob;
      if (!mob || !mob.heldDir || mob.destroyed) continue;
      // Steps happen on server ticks, so let one through up to half a tick early instead of making it wait
      // a whole extra tick (that made 100ms steps take 150ms and stutter)
      if (now < mob.nextStep - Master.tickMs / 2) continue;
      mob.relayMove(mob.heldDir);
    }
  }
}

class DoAfterSubsystem extends Subsystem {
  override name = "do_after";
  override wait = 0.5;
  override priority = 2;
  override fire() {
    const now = Date.now();
    for (const m of [...world.doAfters]) m.tickDoAfters(now);
  }
}

/** Yeet physics. Things fly one tile per (1/speed) ticks until they hit something or run out of range */
class ThrowingSubsystem extends Subsystem {
  override name = "throwing";
  override wait = 0.5;
  override priority = 25;
  get flying() {
    return world.flying;
  }
  override fire() {
    for (const thing of [...this.flying]) {
      const t = thing.throwing;
      if (!t || thing.destroyed || !thing.loc?.isTurf()) {
        this.flying.delete(thing);
        thing.throwing = null;
        continue;
      }
      const steps = Math.max(1, Math.round(t.speed / 2));
      for (let i = 0; i < steps && thing.throwing; i++) this.stepThrow(thing);
    }
  }
  stepThrow(thing: Movable) {
    const t = thing.throwing!;
    const here = thing.loc as Turf;
    if (here === t.target || t.range <= 0) return this.land(thing, null);
    const dir = dirTo(here.x, here.y, t.target.x, t.target.y);
    const next = here.getStep(dir);
    if (!next) return this.land(thing, null);
    const blocker = next.blockerFor(thing, here);
    if (blocker) return this.land(thing, blocker);
    // hit any mob standing in the way that isn't the thrower
    thing.glideMs = 50;
    const oldLoc = thing.loc;
    thing.setLoc(next, true);
    void oldLoc;
    t.range--;
    for (const c of next.contents) {
      if (c !== thing && c !== t.thrower && (c as any).isMob?.() && c.density) return this.land(thing, c);
    }
  }
  land(thing: Movable, hit: import("../engine/atom").Atom | null) {
    const t = thing.throwing;
    thing.throwing = null;
    this.flying.delete(thing);
    if (hit) {
      hit.hitByThrown(thing, t?.speed ?? 1);
      (thing as any).throwImpact?.(hit, t?.thrower ?? null);
    }
    (thing as any).landed?.();
  }
}

export const SSinput = Master.add(new InputSubsystem());
export const SSdoAfter = Master.add(new DoAfterSubsystem());
export const SSthrowing = Master.add(new ThrowingSubsystem());
/** Machines: process() every 2 seconds like tg */
export const SSmachines = Master.add(new ProcessingSubsystem("machines", 20, 40));
/** Fast stuff: process() every 1s (welders, cigs, burning things) */
export const SSobj = Master.add(new ProcessingSubsystem("objects", 10, 41));
/** Really fast stuff every 0.2s (beams, conveyor belts) */
export const SSfastprocess = Master.add(new ProcessingSubsystem("fastprocess", 2, 42));

/** mobs Life() every 2 seconds */
class MobsSubsystem extends Subsystem {
  override name = "mobs";
  override wait = 20;
  override priority = 30;
  override fire() {
    for (const m of [...world.mobs]) {
      if (m.destroyed) {
        world.mobs.delete(m);
        continue;
      }
      try {
        // IS_IN_STASIS(): the body is held still, only fire keeps burning
        const frozen = m as typeof m & { stasisFrom?: unknown; stasisLife?(s: number): void };
        if (frozen.stasisFrom) frozen.stasisLife?.(2);
        else m.life(2);
      } catch (e) {
        console.warn(`life() threw an error on ${m}: ${(e as Error).stack}`);
      }
    }
  }
}
export const SSmobs = Master.add(new MobsSubsystem());

/** Sends everyone their frame at the end of every tick. Runs LAST */
class NetworkSubsystem extends Subsystem {
  override name = "network";
  override wait = 0.5;
  override priority = 1000;
  override fire() {
    for (const p of world.players) p.flush();
  }
}
export const SSnetwork = Master.add(new NetworkSubsystem());

