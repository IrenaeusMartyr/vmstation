// Grenades do their own thing instead of all exploding
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("grenades", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const cell = world.spawn<any>("/obj/item/stock_parts/cell/high", floor);
  const full = cell.charge;
  world.spawn<any>("/obj/item/grenade/empgrenade", floor).detonate();
  assert.ok(cell.charge < full, "emp drained the cell");
  world.spawn<any>("/obj/item/grenade/spawnergrenade/spesscarp", floor).detonate();
  assert.ok([...world.mobs].filter((m: any) => m.isType("/mob/living/simple_animal/hostile/carp")).length >= 8, "carp delivered");
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  world.spawn<any>("/obj/item/grenade/chem_grenade/cleaner", floor).detonate();
  assert.equal(h.getBruteLoss(), 0, "cleaner grenade doesn't explode");
});
