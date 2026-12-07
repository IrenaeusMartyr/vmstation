// The booze (alcohol_reagents.dm): vodka purging rads, screwdrivers for engineers, the security drinks, Bloody Mary
// topping up blood, Brave Bull's toughness coming and going, Tequila Sunrise's glow, green beer's colour, Beepsky
// Smash's imaginary securitron for everyone but security, Alexander polishing a shield, neurotoxin's paralysed
// limbs wearing off with it, and fruit wine naming itself after its fruit
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("alcohol reagents", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  const { mindOf } = await import("../src/game/mind");
  const { traumasOf } = await import("../src/game/medical/traumas");
  const { Reagents } = await import("../src/game/reagents/holder");
  await bootGame();

  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
      floor = t;
      break;
    }
  }
  assert.ok(floor, "an open floor");
  const human = () => world.spawn<any>("/mob/living/carbon/human", floor);
  const tick = (h: any, n = 1) => {
    for (let i = 0; i < n; i++) h.reagents.metabolize(h, true);
  };

  // Vodka purges radiation; a screwdriver purges a lot more, for engineers
  const drinker = human();
  drinker.radiation = 100;
  drinker.reagents.add("/datum/reagent/consumable/ethanol/vodka", 5);
  tick(drinker);
  assert.equal(drinker.radiation, 98, "less irradiated");
  const engineer = human();
  mindOf(engineer).assignedRole = "Station Engineer";
  engineer.radiation = 100;
  engineer.reagents.add("/datum/reagent/consumable/ethanol/screwdrivercocktail", 5);
  tick(engineer);
  assert.equal(engineer.radiation, 75, "engineers purge rads");

  // Quadruple sec heals security, whose minds have the metabolism for it
  const officer = human();
  mindOf(officer).traits.add(Trait.LawEnforcementMetabolism);
  officer.adjustBruteLoss(20);
  officer.reagents.add("/datum/reagent/consumable/ethanol/quadruple_sec", 5);
  tick(officer);
  assert.ok(officer.getBruteLoss() < 20, "security heals");

  // Bloody Mary tops up lost blood
  const bled = human();
  bled.bloodVolume = 300;
  bled.reagents.add("/datum/reagent/consumable/ethanol/bloody_mary", 5);
  tick(bled);
  assert.equal(bled.bloodVolume, 303, "more blood");

  // Brave Bull makes you tougher while it lasts
  const tough = human();
  tough.reagents.add("/datum/reagent/consumable/ethanol/brave_bull", 5);
  tick(tough);
  assert.equal(tough.maxHealth, 110, "tougher");
  tough.reagents.delReagent("/datum/reagent/consumable/ethanol/brave_bull");
  assert.equal(tough.maxHealth, 100, "back to normal");

  // Tequila Sunrise makes you glow
  const glowing = human();
  glowing.reagents.add("/datum/reagent/consumable/ethanol/tequila_sunrise", 5);
  tick(glowing);
  const light = glowing.contents.find((c: any) => c.isType("/obj/effect/dummy/lighting_obj"));
  assert.ok(light && light.lightRange === 3 && light.lightColor === "#FFCC00", "glowing");
  glowing.reagents.delReagent("/datum/reagent/consumable/ethanol/tequila_sunrise");
  assert.ok(light.destroyed, "the glow fades");

  // Green beer turns you green until it's gone
  const green = human();
  green.reagents.add("/datum/reagent/consumable/ethanol/beer/green", 5);
  tick(green);
  const greenColour = green.reagents.get("/datum/reagent/consumable/ethanol/beer/green").color;
  assert.equal(green.color, greenColour, "green");
  green.reagents.delReagent("/datum/reagent/consumable/ethanol/beer/green");
  assert.equal(green.color, null, "not green");

  // Beepsky Smash: an imaginary securitron for anyone who isn't security
  const civilian = human();
  civilian.reagents.add("/datum/reagent/consumable/ethanol/beepsky_smash", 5);
  tick(civilian);
  const beepsky = (h: any) => traumasOf(h).some((t: any) => t.path === "/datum/brain_trauma/special/beepsky");
  assert.ok(beepsky(civilian), "chased");
  civilian.reagents.delReagent("/datum/reagent/consumable/ethanol/beepsky_smash");
  assert.ok(!beepsky(civilian), "the securitron gives up");
  const warden = human();
  mindOf(warden).traits.add(Trait.LawEnforcementMetabolism);
  warden.reagents.add("/datum/reagent/consumable/ethanol/beepsky_smash", 5);
  tick(warden);
  assert.ok(!beepsky(warden), "security is used to it");

  // Alexander polishes the drinker's shield
  const knight = human();
  const shield = world.spawn<any>("/obj/item/shield/riot", floor);
  knight.putInHands(shield);
  const block = shield.blockChance;
  knight.reagents.add("/datum/reagent/consumable/ethanol/alexander", 5);
  tick(knight);
  assert.equal(shield.blockChance, block + 10, "polished");
  knight.reagents.delReagent("/datum/reagent/consumable/ethanol/alexander");
  assert.equal(shield.blockChance, block, "worn again");

  // Neurotoxin's paralysis wears off with it
  const numb = human();
  numb.reagents.add("/datum/reagent/consumable/ethanol/neurotoxin", 50);
  tick(numb);
  const neuro = numb.reagents.get("/datum/reagent/consumable/ethanol/neurotoxin");
  numb.traits.add(Trait.ParalysisLArm, neuro.type);
  numb.reagents.delReagent("/datum/reagent/consumable/ethanol/neurotoxin");
  assert.ok(!numb.hasTrait(Trait.ParalysisLArm), "feeling comes back");

  // Fruit wine names itself after its fruit, and blends when mixed
  const barrel = new Reagents(100);
  barrel.add("/datum/reagent/consumable/ethanol/fruit_wine", 10, { names: { apple: 1 }, tastes: { apples: 1 }, boozepwr: 30, color: "#ff0000" });
  const wine = barrel.get("/datum/reagent/consumable/ethanol/fruit_wine") as any;
  assert.equal(wine.name, "apple wine", "named");
  assert.equal(wine.description, "A mild wine brewed from apple.", "described");
  barrel.add("/datum/reagent/consumable/ethanol/fruit_wine", 30, { names: { banana: 1 }, tastes: { bananas: 1 }, boozepwr: 30, color: "#ffff00" });
  assert.equal(wine.name, "banana wine", "mostly banana now");
  assert.ok(wine.tasteDescription.includes("bananas"), "tastes of bananas");
});
