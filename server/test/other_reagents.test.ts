// The everything-else reagents (other_reagents.dm): water putting you out and growing monkey cubes, lube and drying
// agent, holy water freeing a cultist, space cleaner washing off colourful reagent, a mutation toxin, gases coming out
// of the beaker, growth serum's size undone at the end, pax, nitryl and copper making bronze
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("other reagents", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  const { ReagentMethod, createReagent } = await import("../src/game/reagents/reagent");
  const { TurfWet } = await import("../src/game/turfs/wet_floor");
  const { isCultist, makeCultist } = await import("../src/game/antag/cult");
  await bootGame();

  const floors: any[] = [];
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isType("/obj/effect/decal/cleanable")) && (t as any).air) {
      floors.push(t);
      if (floors.length >= 6) break;
    }
  }
  assert.ok(floors.length >= 6, "open floors");
  const [floor, wetFloor, colourFloor, gasFloor, bronzeFloor, cubeFloor] = floors;
  const human = () => world.spawn<any>("/mob/living/carbon/human", floor);
  const tick = (h: any, n = 1) => {
    for (let i = 0; i < n; i++) h.reagents.metabolize(h, true);
  };
  const splash = (path: string, target: any, volume: number, method = ReagentMethod.Touch) => {
    const R = createReagent(path);
    if (target.isTurf?.()) R.reactionTurf(target, volume);
    else if (target.isType("/mob")) R.reactionMob(target, method, volume);
    else R.reactionObj(target, volume);
  };

  // Water puts you out, wets the floor, and grows monkey cubes
  const burning = human();
  burning.fireStacks = 5;
  splash("/datum/reagent/water", burning, 30);
  assert.ok(burning.fireStacks < 5, "less on fire");
  splash("/datum/reagent/water", wetFloor, 10);
  assert.equal(wetFloor.isWet(), TurfWet.Water, "wet");
  const cube = world.spawn<any>("/obj/item/reagent_containers/food/snacks/monkeycube", cubeFloor);
  splash("/datum/reagent/water", cube, 5);
  assert.ok(cube.destroyed, "the cube expanded");
  assert.ok(cubeFloor.contents.some((c: any) => c.isType("/mob/living")), "into something living");

  // Lube is slipperier, and drying agent dries it all away
  splash("/datum/reagent/lube", wetFloor, 10);
  assert.equal(wetFloor.wetFloor.highestStrength, TurfWet.Lube, "lubed");
  splash("/datum/reagent/drying_agent", wetFloor, 100);
  assert.equal(wetFloor.isWet(), TurfWet.Dry, "dried");

  // Colourful reagent paints you; space cleaner washes it off
  const painted = human();
  splash("/datum/reagent/colorful_reagent", painted, 5);
  assert.ok(painted.color && painted.color !== "#FFFFFF", "painted");
  splash("/datum/reagent/space_cleaner", painted, 5);
  assert.ok(!painted.color || painted.color === "#FFFFFF" || painted.color === null, "washed");
  // On a floor it cleans up the mess too
  const dirt = world.spawn<any>("/obj/effect/decal/cleanable/dirt", colourFloor);
  splash("/datum/reagent/space_cleaner", colourFloor, 5);
  assert.ok(dirt.destroyed, "clean floor");

  // Holy water, kept down long enough, frees a cultist
  const cultist = human();
  // Only the minded can be converted
  cultist.client = new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  makeCultist(cultist);
  assert.ok(isCultist(cultist), "a cultist");
  cultist.reagents.add("/datum/reagent/water/holywater", 30);
  tick(cultist, 30);
  assert.ok(isCultist(cultist), "still a cultist halfway through");
  assert.ok(cultist.hasTrait(Trait.Holy), "holy while it lasts");
  tick(cultist, 40);
  assert.ok(!isCultist(cultist), "deconverted");
  assert.ok(!cultist.reagents.has("/datum/reagent/water/holywater"), "all used up");

  // A mutation toxin changes your species a few seconds after the convulsions
  const mutant = human();
  mutant.addTimer = (fn: () => void) => fn();
  mutant.reagents.add("/datum/reagent/mutationtoxin/lizard", 1);
  tick(mutant);
  assert.equal(mutant.speciesId, "lizard", "a lizard now");

  // Gases come out of the beaker as air
  const before = gasFloor.air.get("n2o") ?? 0;
  splash("/datum/reagent/nitrous_oxide", gasFloor, 50);
  assert.ok((gasFloor.air.get("n2o") ?? 0) > before, "nitrous oxide in the air");

  // Growth serum makes you bigger, and puts you back afterwards
  const giant = human();
  giant.reagents.add("/datum/reagent/growthserum", 60);
  tick(giant, 2);
  assert.equal(giant.resize, 2, "twice the size");
  giant.reagents.delReagent("/datum/reagent/growthserum");
  assert.equal(giant.resize, 1, "back to normal");

  // Pax and nitryl last while they are in you
  const calm = human();
  calm.reagents.add("/datum/reagent/pax", 5);
  calm.reagents.add("/datum/reagent/nitryl", 5);
  tick(calm);
  assert.ok(calm.hasTrait(Trait.Pacifism), "pacified");
  assert.ok(calm.movespeedModifiers.has("/datum/reagent/nitryl"), "faster");
  calm.reagents.delReagent("/datum/reagent/pax");
  calm.reagents.delReagent("/datum/reagent/nitryl");
  assert.ok(!calm.hasTrait(Trait.Pacifism), "not any more");
  assert.ok(!calm.movespeedModifiers.has("/datum/reagent/nitryl"), "normal speed");

  // Copper turns metal sheets into bronze tiles
  const metal = world.spawn<any>("/obj/item/stack/sheet/metal", bronzeFloor, { amount: 10 });
  splash("/datum/reagent/copper", metal, 4);
  assert.equal(metal.amount, 6, "four sheets used");
  const bronze = bronzeFloor.contents.find((c: any) => c.isType("/obj/item/stack/tile/bronze"));
  assert.ok(bronze && bronze.amount === 4, "four bronze tiles");

  // Crayon powder describes its colour
  const powder = createReagent("/datum/reagent/colorful_reagent/crayonpowder/red");
  assert.ok(powder.description.includes("red powder"), "a red powder");
});
