// smoke test: does the station even boot. if this fails nothing else matters
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("game boots and loads a map", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const t = Date.now();
  await bootGame();
  const s = world.stats();
  console.log(`boot took ${Date.now() - t}ms`, s);
  assert.ok(s.levels >= 2, "should have centcom + station");
  assert.ok(s.atoms > 10000, "should have loads of atoms");
  const st = world.levelsWithTrait("station")[0];
  assert.ok(st, "station level exists");
});
