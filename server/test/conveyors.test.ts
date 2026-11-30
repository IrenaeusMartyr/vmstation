// conveyor belts move stuff when their switch is on
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("conveyors", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
    const n = world.turfAt(t.x, t.y + 1, t.z);
    if (n && !n.density && !n.contents.some((c: any) => c.density)) { floor = t; break; }
  }
  const belt = world.spawn<any>("/obj/machinery/conveyor", floor);
  belt.mapId = "testbelt";
  belt.dir = 1;
  belt.stat = 0;
  const sw = world.spawn<any>("/obj/machinery/conveyor_switch", floor);
  sw.mapId = "testbelt";
  const u = world.spawn<any>("/mob/living/carbon/human", world.turfAt(floor.x + 1, floor.y, floor.z) ?? floor);
  sw.attackHand(u); // forward... or reverse first, the lever remembers
  const box = world.spawn<any>("/obj/item/storage/toolbox", floor);
  belt.process(1.2);
  assert.notEqual(box.loc, floor, "the belt moved the toolbox");
});
