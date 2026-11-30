// Gravity generator: breaker off -> discharges -> station floats -> back on
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("gravity generator", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const G = await import("../src/game/power/gravity");
  const { noGravity } = await import("../src/game/mobs/spacemove");
  await bootGame();
  const gen = [...world.atoms.values()].find((a) => a instanceof G.GravityGenerator) as any;
  assert.ok(gen, "map has a gravity generator");
  assert.equal(gen.parts.length, 8, "3x3 parts");
  const floor: any = [...world.level(gen.z)!.turfs].find((t: any) => t && t.isType("/turf/open/floor") && !t.area.type.startsWith("/area/space"));
  assert.ok(G.hasGravity(floor), "gravity on");
  const u = world.spawn<any>("/mob/living/carbon/human", gen.getTurf());
  gen.stat = 0;
  gen.uiAct(u, "toggle");
  for (let i = 0; i < 60; i++) gen.process(2);
  assert.equal(gen.on, false);
  assert.ok(!G.hasGravity(floor) && noGravity(floor), "station floats");
  gen.uiAct(u, "toggle");
  for (let i = 0; i < 60; i++) gen.process(2);
  assert.ok(gen.on && G.hasGravity(floor), "back on");
  gen.exAct(1);
  assert.ok(gen.stat & 1, "broken");
  assert.ok(!G.hasGravity(floor));
});
