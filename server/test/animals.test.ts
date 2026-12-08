// Station and farm animals (friendly/{farm_animals,dog,cat,mouse,pet}.dm, retaliate.dm): milking, cow tipping,
// chickens laying when fed, retaliating goats, corgi hats changing who Ian is, petting, cats splatting mice,
// mice making more mice from cheese
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("animals", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat, Intent } = await import("../src/engine/mob");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const user = world.spawn<any>("/mob/living/carbon/human", floor);
  const hand = (p: string) => {
    const old = user.getActiveHeld();
    if (old) { user.unequip(old, true); old.forceMove(null); }
    const i = world.spawn<any>(p, floor);
    user.putInHand(i, user.activeHand);
    return i;
  };
  const realRandom = Math.random;

  // Milk a cow
  const cow = world.spawn<any>("/mob/living/simple_animal/cow", floor);
  const bucket = hand("/obj/item/reagent_containers/glass/beaker");
  cow.attackBy(bucket, user);
  assert.ok(bucket.reagents.get("/datum/reagent/consumable/milk")?.volume > 0, "milked the cow");
  // Tip it
  user.intent = Intent.Disarm;
  user.putInHand(null as any, user.activeHand);
  user.unequip(bucket, true);
  cow.attackHand(user);
  assert.ok(cow.incapacitated(), "cow tipped");
  user.intent = Intent.Help;

  // Feed a chicken, it lays
  const chicken = world.spawn<any>("/mob/living/simple_animal/chicken", floor);
  chicken.attackBy(hand("/obj/item/reagent_containers/food/snacks/grown/wheat"), user);
  assert.ok(chicken.eggsleft > 0, "fed");
  Math.random = () => 0;
  chicken.life(2);
  Math.random = realRandom;
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/egg")), "laid an egg");

  // A goat only fights once provoked
  const goat = world.spawn<any>("/mob/living/simple_animal/hostile/retaliate/goat", floor);
  assert.equal(goat.findTarget(), null, "peaceful");
  goat.adjustBruteLoss(5);
  assert.ok(goat.enemies.has(user), "provoked");

  // Corgis and hats
  const ian = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", floor);
  ian.realName = ian.name = "Ian";
  const hat = hand("/obj/item/clothing/head/helmet");
  ian.uiAct(user, "add_inv", { slot: "head" });
  assert.equal(ian.inventoryHead, hat);
  assert.equal(ian.name, "Sergeant Ian", "the helmet makes him a sergeant");
  ian.uiAct(user, "remove_inv", { slot: "head" });
  assert.equal(ian.name, "Ian");
  // Petting a dog cheers you up
  user.putInHand(null as any, user.activeHand);
  user.unequip(user.getActiveHeld(), true);
  ian.attackHand(user);

  // Cats splat mice
  const cat = world.spawn<any>("/mob/living/simple_animal/pet/cat", floor);
  const mouse = world.spawn<any>("/mob/living/simple_animal/mouse", floor);
  cat.resting = false;
  cat.life(2);
  assert.ok(mouse.destroyed, "splat");
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/deadmouse")), "a dead mouse left behind");

  // Mice and cheese
  const mouse2 = world.spawn<any>("/mob/living/simple_animal/mouse", floor);
  world.spawn("/obj/item/reagent_containers/food/snacks/cheesewedge", floor);
  const before = world.mobs.size;
  Math.random = () => 0;
  mouse2.chewProbability = 0;
  mouse2.handleAutomatedAction();
  Math.random = realRandom;
  assert.ok(world.mobs.size > before, "more mice");
  void Stat;
});
