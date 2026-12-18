// Moving game time on in a test without waiting for it: what would have happened over that many deciseconds happens now
import { fireTimers, TICK_LAG } from "../../src/engine/datum";
import { world } from "../../src/engine/world";

/** world.time moves on by `deciseconds`, tick by tick, the timers due at each tick fired as SStimer would */
export async function passTime(deciseconds: number): Promise<void> {
  const until = world.time + deciseconds;
  while (world.time < until) {
    world.tick++;
    world.time = Math.min(until, world.time + TICK_LAG);
    fireTimers(world.time);
    // what the timers started (a sleep() resuming, a callback's promise) runs before the next tick
    await new Promise((resolve) => setImmediate(resolve));
  }
}
