// Moving game time on in a test without waiting for it: what would have happened over that many deciseconds happens now.
// The game is loaded on first use, so a test can import this before it sets its environment

/** world.time moves on by `deciseconds`, tick by tick, the timers due at each tick fired as SStimer would */
export async function passTime(deciseconds: number): Promise<void> {
  const { fireTimers, TICK_LAG } = await import("../../src/engine/datum");
  const { world } = await import("../../src/engine/world");
  const until = world.time + deciseconds;
  while (world.time < until) {
    world.tick++;
    world.time = Math.min(until, world.time + TICK_LAG);
    fireTimers(world.time);
    // what the timers started (a sleep() resuming, a callback's promise) runs before the next tick
    await new Promise((resolve) => setImmediate(resolve));
  }
}
