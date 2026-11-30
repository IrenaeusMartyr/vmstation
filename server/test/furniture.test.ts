// cabinets, tank dispensers, wooden doors
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("furniture", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const u = world.spawn<any>("/mob/living/carbon/human", floor);
  const cab = world.spawn<any>("/obj/structure/extinguisher_cabinet", floor);
  cab.attackHand(u);
  assert.ok(u.getActiveHeld()?.isType("/obj/item/extinguisher"), "took the extinguisher");
  u.unequip(u.getActiveHeld(), true);
  const disp = world.spawn<any>("/obj/structure/tank_dispenser", floor);
  assert.equal(disp.items().length, 20);
  const door = world.spawn<any>("/obj/structure/mineral_door/wood", floor);
  const dense = door.density;
  door.attackHand(u);
  assert.notEqual(door.density, dense, "door toggled");
});
