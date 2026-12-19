// Fulltile and directional windows hold air (MiniStation's windows were leaking it all into space)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("windows block air", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { atmosCanPass } = await import("../src/game/atmos/air");
  await bootGame();
  const floors = [...world.level(world.stationZ)!.turfs].filter((t: any) => t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked() && t.getStep(4) && !t.getStep(4)!.density && !t.getStep(4)!.isBlocked()) as any[];
  const [a, b] = [floors[0], floors[0].getStep(4)];
  assert.ok(atmosCanPass(a, b), "open floor passes air");
  const w = world.spawn<any>("/obj/structure/window/reinforced/fulltile", b);
  assert.equal(atmosCanPass(a, b), false, "fulltile window blocks");
  w.anchored = false;
  assert.ok(atmosCanPass(a, b), "an unanchored window doesn't");
  w.qdel();
  const d = world.spawn<any>("/obj/structure/window/reinforced", a);
  d.dir = 4;
  assert.equal(atmosCanPass(a, b), false, "directional window blocks its own edge");
  d.dir = 1;
  assert.ok(atmosCanPass(a, b), "but not the others");
});
