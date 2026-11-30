// Backpack water tanks (tanks/watertank.dm): the mister comes out of the tank on your back and snaps back
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("backpack water tank", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  const jan = world.spawn<any>("/mob/living/carbon/human", floor);
  const tank = world.spawn<any>("/obj/item/watertank/janitor", floor);
  assert.ok(tank.reagents.total >= 500, "full of cleaner");
  jan.equipToSlot(tank, "back", true);
  tank.toggleMister(jan);
  const mister = jan.held.find((h: any) => h?.isType("/obj/item/reagent_containers/spray/mister"));
  assert.ok(mister, "mister in hand");
  const before = tank.reagents.total;
  mister.afterAttack(world.turfAt(floor.x + 1, floor.y, floor.z) ?? floor, jan, true);
  assert.ok(tank.reagents.total < before, "sprayed from the tank");
  tank.toggleMister(jan);
  assert.equal(mister.loc, tank, "back on the tank");
});
