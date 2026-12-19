// Superconductivity (LINDA_turf_tile.dm): heat through windows, floors soaking it up, losing it to space
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("superconduction", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSair, airOf, atmosCanPass, airUpdate, considerSuperconductivity, superConduct } = await import("../src/game/atmos/air");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  // three floor tiles in a row in a hallway, with a full-tile window on the middle one
  const a: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && free(world.turfAt(t.x + 1, t.y, t.z)) && free(world.turfAt(t.x + 2, t.y, t.z)));
  const mid: any = world.turfAt(a.x + 1, a.y, a.z);
  const win = world.spawn("/obj/structure/window/reinforced/fulltile", mid);
  airUpdate(win);
  assert.ok(!atmosCanPass(a, mid), "the window blocks the air");
  assert.ok(!a.atmosAdjacentTurfs?.has(mid), "not atmos adjacent");
  // A hot room
  const air = airOf(a)!;
  const midBefore = airOf(mid)!.temperature;
  air.temperature = 1500;
  assert.ok(considerSuperconductivity(a, true), "hot enough to conduct");
  assert.ok(SSair.activeSuperConductivity.has(a));
  for (let i = 0; i < 10; i++) {
    air.temperature = 1500;
    air.archive();
    a.temperatureArchived = a.temperature;
    airOf(mid)!.archive();
    superConduct(a);
  }
  assert.ok(airOf(mid)!.temperature > midBefore, "heat got through the window");
  assert.ok(a.temperature > 293.15, "the floor soaked up some heat");
  // It stops once things cool off
  air.temperature = 293;
  air.archive();
  a.temperature = 293;
  airOf(mid)!.temperature = 293;
  airOf(mid)!.archive();
  superConduct(a);
  assert.ok(!SSair.activeSuperConductivity.has(a), "cooled down, stopped conducting");
});
