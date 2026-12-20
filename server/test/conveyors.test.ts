// Conveyor belts (conveyor2.dm): a switch sets every belt with its id running, the belt carries loose things along,
// and a switch assembly links belt assemblies before they're laid down
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("conveyors", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  const clear = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  for (const t of world.level(world.stationZ)!.turfs as any[]) if (clear(t) && clear(world.turfAt(t.x, t.y + 1, t.z)) && clear(world.turfAt(t.x + 1, t.y, t.z))) { floor = t; break; }
  const belt = world.spawn<any>("/obj/machinery/conveyor", floor, { dir: 1, id: "testbelt" });
  belt.stat = 0;
  const sw = world.spawn<any>("/obj/machinery/conveyor_switch", floor, { id: "testbelt" });
  const u = world.spawn<any>("/mob/living/carbon/human", world.turfAt(floor.x + 1, floor.y, floor.z));
  sw.attackHand(u);
  assert.equal(sw.position, 1, "the first pull goes forward");
  sw.process();
  assert.equal(belt.operating, 1, "the belt follows its switch");
  assert.equal(belt.movedir, 1, "running north");
  const box = world.spawn<any>("/obj/item/storage/toolbox", floor);
  belt.process();
  await passTime(200);
  assert.equal(box.loc, world.turfAt(floor.x, floor.y + 1, floor.z), "the belt moved the toolbox along");
  // Off, then reverse
  sw.attackHand(u);
  sw.attackHand(u);
  sw.process();
  assert.equal(belt.operating, -1, "reverse");
  assert.equal(belt.movedir, 2);
  // Assemblies: the switch assembly links the belt assembly
  const swa = world.spawn<any>("/obj/item/conveyor_switch_construct", u.getTurf());
  const ba = world.spawn<any>("/obj/item/conveyor_construct", u.getTurf());
  ba.attackBy(swa, u);
  assert.equal(ba.mapId, swa.mapId, "linked");
});
