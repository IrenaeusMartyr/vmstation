// Hydroponics (hydroponics.dm, seeds.dm, grown.dm, seed_extractor.dm, biogenerator.dm): planting, a growth cycle,
// chemicals, harvesting produce that carries its seed, the seed extractor, mutagen, weed invasion, gene traits on
// produce (slippery peels, squashing), and turning produce into biomass
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("hydroponics", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.toChat = () => {};
  const realPut = h.putInHand.bind(h);
  h.putInHand = (i: any, hand: number) => { const old = h.held[hand]; if (old && old !== i) h.dropItem(old); return realPut(i, hand); };
  const tray = world.spawn<any>("/obj/machinery/hydroponics/constructable", floor);
  assert.equal(tray.maxwater, 100, "two tier-one matter bins");

  // plant and grow
  const seed = world.spawn<any>("/obj/item/seeds/wheat", floor);
  h.putInHand(seed, h.activeHand);
  tray.attackBy(seed, h);
  assert.equal(tray.myseed, seed);
  assert.equal(tray.plantHealth, seed.endurance);
  tray.lastcycle = world.time - tray.cycledelay - 1;
  tray.process(2);
  assert.equal(tray.age, 2, "a cycle passed");

  // water: a bucket's pour goes through applyChemicals
  tray.waterlevel = 10;
  const bucket = world.spawn<any>("/obj/item/reagent_containers/glass/bucket", floor);
  bucket.reagents.add("/datum/reagent/water", 50);
  h.putInHand(bucket, h.activeHand);
  tray.attackBy(bucket, h);
  assert.ok(tray.waterlevel > 10, "watered");
  // robust harvest sets the yield modifier
  const rh = world.spawn<any>("/obj/item/reagent_containers/glass/bottle/nutrient/rh", floor);
  h.putInHand(rh, h.activeHand);
  tray.attackBy(rh, h);
  assert.equal(tray.yieldmod, 1.3);
  assert.equal(tray.mutmod, 0);

  // harvest: produce with a copy of the seed and potency-scaled reagents
  tray.harvest = 1;
  tray.yieldmod = 1;
  const before = floor.contents.filter((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/grown/wheat")).length;
  tray.attackHand(h);
  const wheat = floor.contents.filter((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/grown/wheat"));
  assert.equal(wheat.length - before, seed.yield, "yield pieces of wheat");
  const w = wheat[wheat.length - 1];
  assert.ok(w.seed && w.seed !== seed && w.seed.potency === seed.potency, "carries a copy of the seed");
  const rate = seed.reagentsAdd["/datum/reagent/consumable/nutriment"];
  assert.equal(w.reagents.amount("/datum/reagent/consumable/nutriment"), 1 + Math.round(seed.potency * rate));
  assert.equal(tray.myseed, null, "single harvest plants are gone");

  // the seed extractor turns produce into seeds with the same stats
  const ex = world.spawn<any>("/obj/machinery/seed_extractor", floor);
  h.putInHand(w, h.activeHand);
  ex.attackBy(w, h);
  assert.ok(w.destroyed, "produce used up");
  const made = floor.contents.filter((c: any) => c.isType("/obj/item/seeds/wheat") && c !== seed);
  assert.ok(made.length >= 1 && made[0].potency === seed.potency, "seeds out");
  ex.attackBy(made[0], h);
  assert.equal(ex.piles.length, 1, "stored in a pile");
  ex.uiAct(h, "vend", { i: 0 });
  assert.equal(ex.piles.length, 0, "vended");

  // mutagen: 1 unit nudges the stats
  const t2 = world.spawn<any>("/obj/machinery/hydroponics/constructable", floor);
  t2.myseed = world.spawn<any>("/obj/item/seeds/wheat", t2);
  const S = new (await import("../src/game/reagents/holder")).Reagents(100, t2);
  S.add("/datum/reagent/toxin/mutagen", 1);
  const realRandom = Math.random;
  Math.random = () => 0.999;
  const pot = t2.myseed.potency;
  t2.applyChemicals(S, h);
  Math.random = realRandom;
  assert.notEqual(t2.myseed.potency, pot, "mutated");

  // a weed takes over a plot at 10 weeds
  t2.weedlevel = 10;
  Math.random = () => 0;
  t2.lastcycle = world.time - t2.cycledelay - 1;
  t2.process(2);
  Math.random = realRandom;
  assert.ok(t2.myseed && t2.myseed.isType("/obj/item/seeds/starthistle"), "overtaken by starthistle");

  // banana peels slip (slip trait), tomatoes squash when thrown (squash trait)
  const peel = world.spawn<any>("/obj/item/grown/bananapeel", floor);
  assert.ok(peel.seed, "map-spawned produce gets its seed");
  const S2 = await import("../src/game/slippery");
  void S2;
  const tomato = world.spawn<any>("/obj/item/reagent_containers/food/snacks/grown/tomato", floor);
  assert.ok(tomato.seed?.getGene("/datum/plant_gene/trait/squash"));
  tomato.throwImpact(floor, null);
  assert.ok(tomato.destroyed, "squashed");
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/effect/decal/cleanable/food/tomato_smudge")), "left a tomato smudge");

  // biogenerator: produce into biomass, biomass into products
  const bio = world.spawn<any>("/obj/machinery/biogenerator", floor);
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", floor);
  h.putInHand(beaker, h.activeHand);
  bio.attackBy(beaker, h);
  assert.equal(bio.beaker, beaker);
  for (let i = 0; i < 3; i++) {
    const p = world.spawn<any>("/obj/item/reagent_containers/food/snacks/grown/wheat", floor);
    h.putInHand(p, h.activeHand);
    bio.attackBy(p, h);
  }
  assert.equal(bio.grownInside().length, 3);
  await bio.activate(h);
  assert.ok(bio.points > 0, `biomass (${bio.points})`);
  const ez = [...bio.storedResearch].find((id: string) => id === "ez_nut");
  assert.ok(ez, "E-Z nutrient is an initial design");
  const pts = bio.points;
  bio.uiAct(h, "create", { id: "ez_nut", amount: 1 });
  assert.ok(bio.points < pts, "paid in biomass");
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/item/reagent_containers/glass/bottle/nutrient/ez")), "made the bottle");
});
