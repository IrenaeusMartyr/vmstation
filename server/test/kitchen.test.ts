// gibber makes meat, the fryer fries, the biogenerator turns plants into stuff
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("gibber, fryer, biogenerator", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const cook = world.spawn<any>("/mob/living/carbon/human", floor);
  cook.doAfter = async () => true;
  const timers: (() => void)[] = [];
  const fast = (m: any) => (m.addTimer = (fn: () => void) => timers.push(fn));
  // gibber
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
  // biogenerator
  const bio = world.spawn<any>("/obj/machinery/biogenerator", floor);
  bio.stat = 0;
  for (let i = 0; i < 10; i++) {
    const plant = world.spawn<any>("/obj/item/reagent_containers/food/snacks/grown/wheat", floor);
    cook.putInHand(plant, cook.activeHand);
    bio.attackBy(plant, cook);
  }
  assert.ok(bio.points > 0, `biomass ${bio.points}`);
  bio.points = 1000;
  bio.make("/datum/design/cloth", cook);
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/item/stack/sheet/cloth")), "cloth");
});
