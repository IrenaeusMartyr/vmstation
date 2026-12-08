// bear.dm, tree.dm, faithless.dm, cat_butcher.dm, nanotrasen.dm and mushroom.dm: armouring a bear, trees breathing
// carbon dioxide into oxygen, the cat butcherer taking tails, soldiers calling for backup, and mushrooms rolling their
// stats, devouring each other to level up, bruised by cheats, revived with a mushroom and harvested into slices
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("beasts", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { airOf } = await import("../src/game/atmos/air");
  const { getOrganByType } = await import("../src/game/medical/organs");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor") || t.isBlocked()) continue;
    const e = world.turfAt(t.x + 1, t.y, t.z) as any;
    if (e && !e.density && e.isType("/turf/open/floor") && !e.isBlocked()) { floor = t; break; }
  }
  const east = world.turfAt(floor.x + 1, floor.y, floor.z) as any;
  const user = world.spawn<any>("/mob/living/carbon/human", east);

  // Bear armour: once, and it's tougher for it
  const bear = world.spawn<any>("/mob/living/simple_animal/hostile/bear", floor);
  const armor = world.spawn<any>("/obj/item/bear_armor", east);
  const [hp, ap, lo] = [bear.maxHealth, bear.armourPenetration, bear.meleeDamageLower];
  armor.afterAttack(bear, user, true);
  assert.ok(bear.armored && armor.destroyed);
  assert.equal(bear.maxHealth, hp + 60);
  assert.equal(bear.armourPenetration, ap + 20);
  assert.equal(bear.meleeDamageLower, lo + 5);
  assert.ok(bear.buildOverlays().some((o: any) => o.state === "armor_bear"));
  bear.qdel();

  // The tree turns carbon dioxide into oxygen
  const tree = world.spawn<any>("/mob/living/simple_animal/hostile/tree", floor);
  const air = airOf(floor)!;
  air.set("co2", 20);
  const o2 = air.get("o2");
  for (let i = 0; i < 40 && air.get("co2") === 20; i++) tree.life(2);
  assert.equal(air.get("co2"), 11);
  assert.ok(Math.abs(air.get("o2") - (o2 + 9)) < 1e-6, "oxygen");
  air.set("co2", 0);
  tree.qdel();

  // The cat butcherer takes tails
  const butcher = world.spawn<any>("/mob/living/simple_animal/hostile/cat_butcherer", floor);
  const cat = world.spawn<any>("/mob/living/carbon/human", east);
  cat.hairColor = "#ff8800";
  const tail = world.spawn<any>("/obj/item/organ/tail/cat", null);
  tail.insert(cat);
  assert.ok(getOrganByType(cat, "/obj/item/organ/tail/cat"));
  for (let i = 0; i < 60 && getOrganByType(cat, "/obj/item/organ/tail/cat"); i++) { butcher.attackTarget(cat); cat.revive(true); }
  assert.ok(!getOrganByType(cat, "/obj/item/organ/tail/cat"), "severed");
  const dropped = east.contents.find((c: any) => c.isType("/obj/item/organ/tail/cat") && c !== tail);
  assert.equal(dropped?.color, "#ff8800");
  butcher.qdel();

  // Nanotrasen soldiers call for backup
  const nt = world.spawn<any>("/mob/living/simple_animal/hostile/nanotrasen", floor);
  const said: string[] = [];
  nt.say = (m: string) => said.push(m);
  nt.aggro();
  assert.deepEqual(said, ["411 in progress, requesting backup!"]);
  nt.qdel();

  // Mushrooms: rolled stats and a coloured cap
  const shroom = world.spawn<any>("/mob/living/simple_animal/hostile/mushroom", floor);
  assert.ok(shroom.maxHealth >= 50 && shroom.health === shroom.maxHealth, `${shroom.maxHealth}`);
  assert.ok(shroom.addedOverlays.some((o: any) => o.state === "mushroom_cap" && o.color === shroom.capColor));
  // Only the living of its own kind
  assert.equal(shroom.canAttack(user), false);
  const eater = world.spawn<any>("/mob/living/simple_animal/hostile/mushroom", east);
  assert.ok(shroom.canAttack(eater));
  // Dead, it's chewed twice and then devoured, and its eater levels up
  shroom.death();
  assert.ok(shroom.addedOverlays.some((o: any) => o.state === "mushroom_cap_dead" || o.state === "mushroom_cap"));
  const max = eater.maxHealth;
  shroom.attackAnimal(eater);
  shroom.attackAnimal(eater);
  assert.ok(!shroom.destroyed);
  shroom.attackAnimal(eater);
  assert.ok(shroom.destroyed, "devoured");
  assert.equal(eater.powerlevel, 1);
  assert.ok(eater.maxHealth > max && eater.health === eater.maxHealth);
  // Bruised by a beating, then dead ones aren't worth a level
  user.intent = "harm";
  eater.bruise();
  assert.equal(eater.bruised, 1);
  // A mushroom brings it back
  eater.death();
  assert.equal(eater.stat, Stat.Dead);
  const food = world.spawn<any>("/obj/item/reagent_containers/food/snacks/grown/mushroom", east);
  eater.attackBy(food, user);
  assert.notEqual(eater.stat, Stat.Dead, "recovered");
  assert.ok(food.destroyed && eater.recoveryCooldown === 1);
  // Harvested: a slice for every level and one more, dosed with its power
  eater.harvest(user);
  const slices = east.contents.filter((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/hugemushroomslice"));
  assert.equal(slices.length, 2);
  assert.ok(slices[0].reagents.amount("/datum/reagent/medicine/omnizine") >= 1);
  eater.qdel();

  // The zombie: a doctor's body in its outfit, no hand items, and its corpse left when it dies
  const zombie = world.spawn<any>("/mob/living/simple_animal/hostile/zombie", floor);
  assert.ok(zombie.addedOverlays.length > 0, "dressed");
  assert.ok(zombie.corpse && zombie.corpse.loc === zombie, "its corpse inside");
  assert.equal(zombie.corpse.outfitVars.lHand, null);
  zombie.infectionChance = 100;
  const bitten = world.spawn<any>("/mob/living/carbon/human", east);
  zombie.attackTarget(bitten);
  assert.ok(getOrganByType(bitten, "/obj/item/organ/zombie_infection"), "infected");
  zombie.death();
  assert.ok(zombie.destroyed, "deleted on death");
  const body = floor.contents.find((c: any) => c.isType("/mob/living/carbon/human") && c.speciesId === "zombie");
  assert.ok(body && body.stat === Stat.Dead, "a zombie corpse");
  assert.ok(body.slots.w_uniform, "in the doctor's uniform");
  assert.ok(!body.held.some((i: any) => i), "nothing in its hands");

  // The big legion peels legions off itself, three at most, sharing its faction
  const { SSspawners } = await import("../src/game/mining/necropolis");
  const big = world.spawn<any>("/mob/living/simple_animal/hostile/big_legion", floor);
  for (let i = 0; i < 5; i++) {
    big.spawner.spawnDelay = 0;
    SSspawners.fire();
  }
  assert.equal(big.spawner.spawnedMobs.length, 3);
  const legion = big.spawner.spawnedMobs[0];
  assert.ok(legion.isType("/mob/living/simple_animal/hostile/asteroid/hivelord/legion"));
  assert.equal(legion.faction, big.faction, "the same faction list");
  big.qdel();
  assert.equal(legion.nest, null, "no longer its own");
  for (const L of [...floor.contents]) if (L.isType("/mob/living/simple_animal/hostile/asteroid")) L.qdel();
});
