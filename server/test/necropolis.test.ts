// lavaland gets tendrils + megafauna, tendrils drop chests with loot
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_NO_LAVALAND = "0";

test("necropolis", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSnecropolis } = await import("../src/game/mining/necropolis");
  await bootGame();
  const tendrils = [...SSnecropolis.tendrils];
  assert.ok(tendrils.length >= 3, `tendrils: ${tendrils.length}`);
  const t = tendrils[0] as any;
  SSnecropolis.fire();
  assert.ok(t.spawned.length >= 1, "spawned a mob");
  const turf = t.getTurf();
  t.takeDamage(99999);
  const chest = turf.contents.find((c: any) => c.isType("/obj/structure/closet/crate/necropolis/tendril")) as any;
  assert.ok(chest, "chest dropped");
  assert.ok(chest.contents.length >= 1, "chest has loot");
});
