// Lavaland tendrils (necropolis_tendril.dm, spawner.dm): they put out monsters of their own faction, and when
// destroyed leave a chest with loot and a collapsing tendril that turns the ground into a chasm
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_NO_LAVALAND = "0";

test("necropolis", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { tendrils: all, SSspawners } = await import("../src/game/mining/necropolis");
  await bootGame();
  const tendrils = [...all];
  // How many depends on the cave rolls (anywhere from one to a dozen), as in the original
  assert.ok(tendrils.length >= 1, `tendrils: ${tendrils.length}`);
  const t = tendrils[0] as any;
  t.spawner.spawnDelay = 0;
  SSspawners.fire();
  assert.ok(t.spawner.spawnedMobs.length >= 1, "spawned a mob");
  assert.ok(t.spawner.spawnedMobs[0].faction.includes("mining"), "of the mining faction");
  const turf = t.getTurf();
  t.takeDamage(99999);
  const chest = turf.contents.find((c: any) => c.isType("/obj/structure/closet/crate/necropolis/tendril")) as any;
  assert.ok(chest, "chest dropped");
  assert.ok(chest.contents.length >= 1, "chest has loot");
  const collapse = turf.contents.find((c: any) => c.isType("/obj/effect/collapse")) as any;
  assert.ok(collapse, "the tendril is collapsing");
  collapse.collapse();
  assert.ok(turf.isType("/turf/open/chasm") || world.turfAt(turf.x, turf.y, turf.z)!.isType("/turf/open/chasm"), "a chasm opens");
});
