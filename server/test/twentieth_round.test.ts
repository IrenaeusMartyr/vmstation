// The twentieth round's list: numbers. What tools cost and how long they take, what rounds down, what parts and
// radiation do, and the mood, research and radiation that reactions and species bring
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("twentieth round", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { moodOf } = await import("../src/game/mood");
  const { speciesHooks } = await import("../src/game/mobs/species");
  const { gasHooks } = await import("../src/game/atmos/gas");
  const { gorillize } = await import("../src/game/mobs/gorillize");
  const { IncorporealMove } = await import("../src/game/mobs/living");
  const { diseasesOf, makeDisease } = (await import("../src/game/disease/disease")) as any;
  const { SSresearch, TECHWEB_POINT_TYPE_DEFAULT } = await import("../src/game/research/techweb");
  const { componentParts } = await import("../src/game/machinery/construction");
  await bootGame();

  const clear = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => clear(t) && [1, 2, 4, 8].every((d) => clear(t.getStep(d))));
  const human = () => world.spawn<any>("/mob/living/carbon/human", here);

  // ---- hooks: nothing the species or the gases ask for goes unanswered ----
  const H = human();
  assert.equal(speciesHooks.sanity(H), moodOf(H)!.sanity, "the species code reads sanity");
  H.species.handleEnvironment(Object.assign(here.air.copy?.() ?? here.air, { temperature: 293 }), H);
  H.bodytemperature = 400;
  H.species.handleEnvironment(here.air, H);
  assert.ok(moodOf(H)!.events.has("hot"), "too hot is unpleasant");
  H.traits.add("resist_heat" as any, "test");
  H.bodytemperature = 310;
  H.species.handleEnvironment(here.air, H);
  assert.ok(!moodOf(H)!.events.has("hot"), "and passes");

  // Fire, then putting it out
  speciesHooks.addMoodEvent(H, "on_fire", "/datum/mood_event/on_fire");
  H.onFire = true;
  H.extinguish();
  assert.ok(!moodOf(H)!.events.has("on_fire"), "no longer burning");

  // Cuffs, at once
  const cuffs = world.spawn<any>("/obj/item/restraints/handcuffs", here);
  H.cuffHands(cuffs);
  assert.ok(moodOf(H)!.events.has("handcuffed"));
  H.unequip(cuffs, true);
  assert.ok(!moodOf(H)!.events.has("handcuffed"));

  // A species viruses can't touch is rid of them
  const cold = makeDisease("/datum/disease/cold");
  cold.infect?.(H, false);
  assert.ok(diseasesOf(H).length > 0, "caught a cold");
  H.setSpecies("/datum/species/abductor");
  assert.equal(diseasesOf(H).length, 0, "abductors have no colds");

  // Reactions teach science something, uncapped, and fusion radiates
  const points = SSresearch.scienceTech.researchPoints[TECHWEB_POINT_TYPE_DEFAULT] ?? 0;
  gasHooks.researchPoints!(1000);
  assert.equal(SSresearch.scienceTech.researchPoints[TECHWEB_POINT_TYPE_DEFAULT], points + 1000);
  const M = world.spawn<any>("/mob/living/carbon/monkey", here);
  const rads = M.radiation;
  gasHooks.radiationPulse!(here, 500);
  assert.ok(M.radiation > rads, "a pulse reaches whoever is there");

  // ---- a monkey with far too many rads becomes a gorilla, and drops what it wore ----
  const hat = world.spawn<any>("/obj/item/clothing/head/fedora", here);
  M.equipToSlot(hat, "head", true);
  const gorilla = gorillize(M)!;
  assert.ok(gorilla.isType("/mob/living/simple_animal/hostile/gorilla"));
  assert.ok(M.destroyed);
  assert.equal(hat.loc, here, "its hat is on the floor");
  gorilla.qdel();

  // ---- the limb grower's parts ----
  const grower = world.spawn<any>("/obj/machinery/limbgrower", here.getStep(4));
  const beakers = componentParts(grower).filter((p: any) => p.isType("/obj/item/reagent_containers/glass"));
  assert.ok(beakers.length > 0);
  assert.equal(grower.reagents.maxVolume, beakers.reduce((a: number, b: any) => a + b.volume, 0), "it holds what its beakers do");
  assert.ok(Math.abs(grower.prodCoeff - 1) < 1e-9, "basic manipulators save nothing");
  grower.reagents.add("/datum/reagent/medicine/synthflesh", 20);
  grower.onDeconstruction();
  assert.equal(grower.reagents.total, 0);
  assert.equal(beakers.reduce((a: number, b: any) => a + b.reagents.total, 0), 20, "taken apart, the flesh is in the beakers");

  // ---- the spooky ghost ----
  const G = human();
  const { name, realName } = G;
  const sheet = world.spawn<any>("/obj/item/clothing/suit/spookyghost", here);
  G.equipToSlot(sheet, "wear_suit", true);
  assert.equal(G.realName, "Spooky Ghost");
  assert.equal(G.incorporealMove, IncorporealMove.Basic);
  assert.equal(G.alpha, 150);
  G.alpha = 90;
  G.unequip(sheet);
  assert.equal(G.realName, realName);
  assert.equal(G.name, name);
  assert.equal(G.incorporealMove, IncorporealMove.None);
  assert.equal(G.alpha, 90, "something else changed it, so it stays");

  // ---- fire ----
  const F = human();
  F.fireAct(300, 100);
  assert.ok(F.onFire && F.fireStacks >= 3, "any fire sets you alight");

  // ---- tools: silent and free unless told otherwise ----
  const welder = world.spawn<any>("/obj/item/weldingtool/largetank", here);
  const W = human();
  W.putInActiveHand(welder);
  welder.attackSelf(W);
  const fuel = () => welder.reagents.amount("/datum/reagent/fuel");
  const before = fuel();
  await welder.useTool(here, W, 0, 0, 5);
  assert.ok(Math.abs(before - fuel() - 5) < 1.1, "five units for a five unit job");

  // ---- the immovable rod ----
  const { spawnRod } = await import("../src/game/effects/immovable_rod");
  const victim = human();
  const rod = spawnRod<any>("/obj/effect/immovablerod", here, here.getStep(4));
  rod.penetrate(victim);
  assert.ok(victim.getBruteLoss() >= 160 || victim.stat === Stat.Dead || victim.destroyed, "run through");
  rod.qdel();
});
