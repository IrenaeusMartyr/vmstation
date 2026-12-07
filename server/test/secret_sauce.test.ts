// The randomized secret sauce recipe (recipes/special.dm): rolled from food reagents in a bucket at a random
// temperature, mixable, written on the old recipe paper, hidden from ghosts, and saved with the other persistence
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("secret sauce", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const S = await import("../src/game/reagents/randomized");
  const { REAGENTS } = await import("../src/game/reagents/holder");
  await bootGame();

  const recipe = S.getRandomizedReaction("secretsauce")!;
  assert.ok(recipe, "rolled at boot");
  assert.equal(recipe.requiredContainer, "/obj/item/reagent_containers/glass/bucket");
  assert.deepEqual(recipe.results, { "/datum/reagent/consumable/secretsauce": 1 });
  const inputs = Object.keys(recipe.required);
  assert.ok(inputs.length >= 2 && inputs.length <= 5, `${inputs.length} inputs`);
  assert.ok(recipe.requiredTemp >= 1 && recipe.requiredTemp <= 600);
  for (const r of [...inputs, ...Object.keys(recipe.catalysts)]) assert.ok(REAGENTS.has(r), r);
  // No reagent is both an input and a catalyst
  for (const c of Object.keys(recipe.catalysts)) assert.ok(!inputs.includes(c));

  // Mixed in a bucket at the right temperature, it makes the sauce
  const floor: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const bucket: any = world.spawn("/obj/item/reagent_containers/glass/bucket", floor);
  bucket.reagents.maxVolume = 1000;
  const temp = recipe.isColdRecipe ? Math.max(1, recipe.requiredTemp - 1) : recipe.requiredTemp + 1;
  for (const [r, amount] of Object.entries(recipe.catalysts)) bucket.reagents.add(r, amount, null, temp, true);
  for (const [r, amount] of Object.entries(recipe.required)) bucket.reagents.add(r, amount, null, temp, true);
  bucket.reagents.chemTemp = temp;
  bucket.reagents.handleReactions();
  assert.ok(bucket.reagents.has("/datum/reagent/consumable/secretsauce"), "sauce made");

  // The old recipe paper writes it out, and ghosts can't read it
  const paper: any = world.spawn("/obj/item/paper/secretrecipe", floor);
  assert.ok(paper instanceof S.SecretRecipe);
  assert.ok(paper.info.includes("Mix slowly in bucket"));
  assert.ok(paper.info.includes(recipe.isColdRecipe ? `below ${recipe.requiredTemp} degrees` : `above ${recipe.requiredTemp} degrees`));
  const first = REAGENTS.get(inputs[0])!;
  assert.ok(paper.info.includes(`${recipe.required[inputs[0]]}u of ${first.name}`));
  const ghost: any = world.spawn("/mob/dead/observer", floor);
  assert.deepEqual(paper.examine(ghost), []);

  // Saved at round end with its round-time timestamp
  S.saveRandomizedRecipes();
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { DATA } = await import("../src/config");
  const saved = JSON.parse(fs.readFileSync(path.join(DATA, "runtime/RandomizedChemRecipes.json"), "utf8"));
  assert.deepEqual(saved.secretsauce.required_reagents, recipe.required);
  assert.equal(saved.secretsauce.required_container, "/obj/item/reagent_containers/glass/bucket");
});
