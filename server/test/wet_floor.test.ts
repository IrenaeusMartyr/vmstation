// Wet floors (datums/components/wet_floor.dm): kinds of wet, slipping by kind, freezing and melting, drying by the
// air's warmth, the floors that never get wet and the ice plating that always is
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("wet floor", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { TurfWet, SSwetFloors } = await import("../src/game/turfs/wet_floor");
  await bootGame();
  const lvl = world.loadSpaceLevel("wet test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  for (const t of lvl.turfs) if ((t as any)?.air) (t as any).air.temperature = 293.15;
  const human = (x: number, y: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(x, y));
    h.toChat = () => {};
    return h;
  };

  // Water: walking over it is safe, running isn't
  const water = at(3, 6);
  water.makeSlippery(TurfWet.Water, 10000, 5000);
  assert.equal(water.isWet(), TurfWet.Water);
  assert.equal(water.wetFloor.currentOverlay.state, "wet_floor_static");
  const walker = human(3, 5);
  walker.moveIntent = "walk";
  walker.forceMove(water);
  assert.ok(!(walker.knockdownUntil > world.time), "walking past the wet floor is safe");
  const runner = human(4, 5);
  runner.moveIntent = "run";
  runner.forceMove(water);
  assert.ok(runner.knockdownUntil > world.time, "running over it isn't");

  // A second call adds time, between the minimum and the maximum; the strongest kind decides
  water.makeSlippery(TurfWet.Lube, 1000, 0);
  assert.equal(water.isWet(), TurfWet.Water | TurfWet.Lube);
  assert.equal(water.wetFloor.highestStrength, TurfWet.Lube);
  const lubed = human(5, 5);
  lubed.forceMove(water);
  assert.ok(lubed.confused >= 8, "lube confuses who slips on it");

  // Permafrost slides you a tile and knocks you down briefly, galoshes or not
  const frost = at(8, 8);
  frost.makeSlippery(TurfWet.Permafrost, 5000);
  assert.equal(frost.wetFloor.currentOverlay.state, "ice_floor");
  const skater = human(8, 7);
  skater.moveIntent = "walk";
  skater.forceMove(frost);
  assert.ok(skater.knockdownUntil > world.time, "slid on the permafrost");

  // Cold air freezes water into ice. Warm air melts it, but the melting dries every kind up to ice, so the water it
  // turns into goes with it (dry(null, TURF_WET_ICE))
  const cold = at(12, 12);
  cold.makeSlippery(TurfWet.Water, 10000);
  cold.air.temperature = 200;
  cold.wetFloor.process();
  assert.ok(cold.isWet() & TurfWet.Ice, "frozen");
  assert.equal(cold.wetFloor.currentOverlay.state, "snowfloor");
  cold.air.temperature = 300;
  cold.wetFloor.process();
  assert.equal(cold.isWet(), TurfWet.Dry, "melted away");

  // Drying: hot air dries it at once; MakeDry takes time off
  const hot = at(14, 14);
  hot.makeSlippery(TurfWet.Water, 10000);
  hot.air.temperature = 400;
  hot.wetFloor.process();
  assert.equal(hot.isWet(), TurfWet.Dry, "dried by the heat");
  assert.equal(hot.wetFloor, null);
  const mopped = at(15, 14);
  mopped.makeSlippery(TurfWet.Water, 10000);
  mopped.makeDry(TurfWet.Water, true, 4000);
  assert.equal(mopped.isWet(), TurfWet.Water, "still damp");
  mopped.makeDry(TurfWet.Water, true);
  assert.equal(mopped.isWet(), TurfWet.Dry, "dried");
  assert.ok(!SSwetFloors.processing.has(mopped.wetFloor));

  // No-slip floors, space, lava and chasms never get wet
  for (const path of ["/turf/open/floor/noslip", "/turf/open/lava"]) {
    const T = world.changeTurf(at(2, 15), path) as any;
    T.makeSlippery(TurfWet.Lube, 10000);
    assert.equal(T.isWet(), TurfWet.Dry, path);
  }

  // Ice plating is permafrost forever, and doesn't process
  const ice = world.changeTurf(at(3, 15), "/turf/open/floor/plating/ice") as any;
  assert.equal(ice.isWet(), TurfWet.Permafrost);
  assert.ok(!SSwetFloors.processing.has(ice.wetFloor));
});
