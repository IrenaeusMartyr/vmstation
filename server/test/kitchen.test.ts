// The gibber and the deep fryer (gibber.dm, deep_fryer.dm, snacks_bread.dm deepfryholder): a grabbed, stripped
// body goes in and comes out as its species' meat with its nutrition in it; the fryer fries what goes in, the
// longer the more fried, and dunks grabbed faces (the biogenerator is covered in hydroponics.test.ts)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("gibber, fryer", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("kitchen test", "space", 20, 20, []);
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  for (let x = 2; x <= 15; x++) for (let y = 2; y <= 15; y++) world.changeTurf(at(x, y), "/turf/open/floor/plasteel");
  const floor = at(8, 8);
  const cook = world.spawn<any>("/mob/living/carbon/human", at(7, 8));
  cook.doAfter = async () => true;
  cook.doMob = async () => true;
  cook.toChat = () => {};

  // The gibber needs an aggressive-enough grab on a carbon with nothing on
  const gib = world.spawn<any>("/obj/machinery/gibber", floor);
  gib.stat = 0;
  gib.anchored = true;
  gib.meatProduced = 3;
  const victim = world.spawn<any>("/mob/living/carbon/monkey", at(7, 9));
  cook.startPulling(victim);
  cook.intent = "grab";
  gib.attackHand(cook);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(gib.occupant, victim, "the monkey is in");
  gib.attackHand(cook);
  assert.ok(gib.operating && victim.destroyed, "gibbing");
  gib.makeMeat(null, [], 0, "/obj/effect/decal/cleanable/blood/gibs");
  const meatMade = [...world.instancesOf<any>((await import("../src/engine/item")).Item)].filter((i: any) => i.isType("/obj/item/reagent_containers/food/snacks/meat/slab/monkey") && i.name.includes("monkey"));
  assert.ok(meatMade.length >= 3, "monkey meat, one slab per matter bin rating");

  // The fryer
  const fryer = world.spawn<any>("/obj/machinery/deepfryer", at(6, 8));
  fryer.stat = 0;
  assert.ok(fryer.reagents.has("/datum/reagent/consumable/cooking_oil", 25), "starts with oil");
  const bread = world.spawn<any>("/obj/item/reagent_containers/food/snacks/store/bread/plain", at(7, 8));
  cook.putInHands(bread);
  fryer.attackBy(bread, cook);
  assert.ok(fryer.frying, "frying");
  for (let i = 0; i < 31; i++) fryer.process();
  fryer.attackHand(cook);
  const fried = cook.held.find((h: any) => h?.isType("/obj/item/reagent_containers/food/snacks/deepfryholder"));
  assert.ok(fried && fried.name.startsWith("fried "), `fried: ${fried?.name}`);
  // Tools don't go in
  const wrench = world.spawn<any>("/obj/item/wirecutters", at(7, 8));
  cook.putInHands(wrench);
  fryer.attackBy(wrench, cook);
  assert.ok(!fryer.frying, "no frying tools");
});
