// Gibber makes meat and the fryer fries (the biogenerator is covered in hydroponics.test.ts)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("gibber, fryer", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const cook = world.spawn<any>("/mob/living/carbon/human", floor);
  cook.doAfter = async () => true;
  const timers: (() => void)[] = [];
  const fast = (m: any) => (m.addTimer = (fn: () => void) => timers.push(fn));
  // Gibber
  const gib = world.spawn<any>("/obj/machinery/gibber", floor);
  gib.stat = 0;
  fast(gib);
  const corpse = world.spawn<any>("/mob/living/carbon/human", floor);
  corpse.death();
  await gib.mouseDrop(corpse, cook);
  assert.equal(gib.occupant, corpse);
  gib.attackHand(cook);
  timers.splice(0).forEach((f) => f());
  assert.ok(floor.contents.filter((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/meat")).length >= 3, "meat");
  // fryer
  const fryer = world.spawn<any>("/obj/machinery/deepfryer", floor);
  fryer.stat = 0;
  fast(fryer);
  const bread = world.spawn<any>("/obj/item/reagent_containers/food/snacks/store/bread/plain", floor);
  cook.putInHand(bread, cook.activeHand);
  fryer.attackBy(bread, cook);
  timers.splice(0).forEach((f) => f());
  assert.ok(bread.name.startsWith("deep fried"), bread.name);
});
