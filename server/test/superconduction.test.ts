// Superconductivity (LINDA_turf_tile.dm): heat through windows, floors soaking it up, losing it to space
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("superconduction", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSair, airOf, solidTemperature, atmosCanPass } = await import("../src/game/atmos/air");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  // two floor tiles side by side in a hallway, with a full-tile window between them
  const a: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && free(world.turfAt(t.x + 1, t.y, t.z)) && free(world.turfAt(t.x + 2, t.y, t.z)));
  const wall: any = world.turfAt(a.x + 1, a.y, a.z);
  const b: any = world.turfAt(a.x + 2, a.y, a.z);
  // b is cut off from a by a wall tile with a window: put the window on the tile between them
  world.spawn("/obj/structure/window/reinforced/fulltile", wall);
  SSair.update(wall);
  SSair.fire();
  assert.ok(!atmosCanPass(a, wall), "the window blocks the air");
  // A hot room
  const air = airOf(a)!;
  air.temperature = 1500;
  const coldBefore = airOf(wall)?.temperature ?? airOf(b)!.temperature;
  SSair.considerSuperconductivity(a, true);
  assert.ok(SSair.superconductivity.has(a), "hot enough to conduct");
  for (let i = 0; i < 10; i++) {
    air.temperature = 1500;
    SSair.superConduct(a);
  }
  // the window's tile has no air (it's a fulltile window on a floor: the floor keeps its air) or the floor heats
  const heated = airOf(wall) ? airOf(wall)!.temperature > coldBefore : solidTemperature(wall) > 293.15;
  assert.ok(heated, "heat got through the window");
  assert.ok(solidTemperature(a) > 293.15, "the floor soaked up some heat");
  // It stops once things cool off
  const { setSolidTemperature } = await import("../src/game/atmos/air");
  air.temperature = 293;
  setSolidTemperature(a, 293);
  for (const d of [1, 2, 4, 8]) {
    const n = a.getStep(d);
    if (airOf(n)) airOf(n)!.temperature = 293;
    if (n) setSolidTemperature(n, 293);
  }
  SSair.superConduct(a);
  assert.ok(!SSair.superconductivity.has(a), "cooled down, stopped conducting");
});
