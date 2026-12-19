// Reagents as classes (reagents.dm and the category files): each type gets its category's class, toxins poison, food
// feeds and pleases, booze gets you drunk, hurts the liver, sterilises surgery and washes ink off paper, medicine
// lasts longer with a better metabolism, nutriment keeps its taste data, swallowing something tastes it, addictions
// live in the holder, and the effects not yet ported keep working on top of the category classes
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("reagent classes", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Reagents } = await import("../src/game/reagents/holder");
  const { createReagent, ReagentMethod } = await import("../src/game/reagents/reagent");
  const { ToxinReagent } = await import("../src/game/reagents/toxin_reagents");
  const { EthanolReagent } = await import("../src/game/reagents/alcohol_reagents");
  const { ConsumableReagent, NutrimentReagent } = await import("../src/game/reagents/food_reagents");
  const { MedicineReagent } = await import("../src/game/reagents/medicine_reagents");
  const { DrugReagent } = await import("../src/game/reagents/drug_reagents");
  const { BloodReagent } = await import("../src/game/disease/virology");
  const O = await import("../src/game/medical/organs");
  await bootGame();

  // Each type gets the nearest registered class, with its own vars
  const amatoxin = createReagent("/datum/reagent/toxin/amatoxin");
  assert.ok(amatoxin instanceof ToxinReagent && amatoxin.toxpwr === 2.5, "a toxin with its toxpwr");
  const vodka = createReagent("/datum/reagent/consumable/ethanol/vodka") as InstanceType<typeof EthanolReagent>;
  assert.ok(vodka instanceof EthanolReagent && vodka instanceof ConsumableReagent && vodka.boozepwr === 65, "booze is food too");
  assert.ok(createReagent("/datum/reagent/medicine/bicaridine") instanceof MedicineReagent, "a medicine");
  assert.ok(createReagent("/datum/reagent/drug/space_drugs") instanceof DrugReagent, "a drug");
  assert.ok(createReagent("/datum/reagent/blood") instanceof BloodReagent, "blood");

  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
      floor = t;
      break;
    }
  }
  assert.ok(floor, "an open floor");
  const chat = new Map<any, string[]>();
  const human = () => {
    const h = world.spawn<any>("/mob/living/carbon/human", floor);
    chat.set(h, []);
    const toChat = h.toChat.bind(h);
    h.toChat = (msg: string, ...rest: unknown[]) => {
      chat.get(h)!.push(msg);
      toChat(msg, ...rest);
    };
    return h;
  };
  const said = (h: any, text: string) => chat.get(h)!.some((m) => m.includes(text));

  // A toxin does its toxpwr every tick, and wears off at its metabolization rate
  const poisoned = human();
  poisoned.reagents.add("/datum/reagent/toxin/amatoxin", 10);
  poisoned.reagents.metabolize(poisoned, true);
  assert.equal(poisoned.toxLoss, 2.5, "toxpwr damage");
  assert.ok(Math.abs(poisoned.reagents.amount("/datum/reagent/toxin/amatoxin") - 9.6) < 1e-6, "metabolized");

  // Food feeds
  const eater = human();
  eater.nutrition = 100;
  eater.reagents.add("/datum/reagent/consumable/nutriment", 10);
  eater.reagents.metabolize(eater, true);
  assert.ok(Math.abs(eater.nutrition - 106) < 1e-6, "nutriment feeds 15 * 0.4");

  // Booze: drunk, and the liver takes it
  const drinker = human();
  const liver = O.getOrgan(drinker, "liver") as any;
  drinker.reagents.add("/datum/reagent/consumable/ethanol/vodka", 30);
  drinker.reagents.metabolize(drinker, true);
  assert.ok(Math.abs(drinker.drunkenness - Math.sqrt(30) * 65 * 0.005) < 1e-6, "drunk");
  assert.ok(liver.damage > 0, "the liver is hurt");

  // Splashed booze washes the ink off paper, and sterilises surgery
  const paper = world.spawn<any>("/obj/item/paper", floor);
  paper.info = "Top secret";
  const splash = new Reagents(50);
  splash.add("/datum/reagent/consumable/ethanol/vodka", 10);
  splash.reaction(paper, ReagentMethod.Touch);
  assert.equal(paper.info, "", "the ink washes away");
  const { Surgery } = await import("../src/game/medical/surgery");
  const patient = human();
  const surgery = new Surgery({ successMultiplier: 0, steps: [], name: "test" } as any, patient, "chest", null);
  splash.reaction(patient, ReagentMethod.Touch);
  assert.ok(Math.abs(surgery.successMultiplier - 0.1) < 1e-6, "sterilised");
  assert.ok(patient.fireStacks > 0, "flammable");

  // Medicine lasts longer with a better metabolism
  const medicated = human();
  medicated.metabolismEfficiency = 2;
  medicated.reagents.add("/datum/reagent/medicine/spaceacillin", 10);
  const rate = medicated.reagents.get("/datum/reagent/medicine/spaceacillin")!.metabolizationRate;
  assert.ok(Math.abs(rate - 0.04) < 1e-9, "spaceacillin's own rate");
  medicated.reagents.metabolize(medicated, true);
  assert.ok(Math.abs(medicated.reagents.amount("/datum/reagent/medicine/spaceacillin") - (10 - rate / 2)) < 1e-6, "half the rate");

  // Nutriment's taste data is normalised and mixes by volume
  const bowl = new Reagents(100);
  bowl.add("/datum/reagent/consumable/nutriment", 10, { salt: 3, chips: 1 });
  const N = bowl.get("/datum/reagent/consumable/nutriment")!;
  assert.ok(N instanceof NutrimentReagent);
  assert.deepEqual(N.data, { salt: 0.75, chips: 0.25 }, "normalised");
  bowl.add("/datum/reagent/consumable/nutriment", 10, { cheese: 1 });
  assert.ok(Math.abs((N.data as any).cheese - 1 / 3) < 1e-6 && Math.abs((N.data as any).salt - 0.5) < 1e-6, "mixed by volume");

  // Swallowing something tastes it; a quality drink lifts the mood
  const taster = human();
  const drink = new Reagents(50);
  drink.add("/datum/reagent/consumable/nutriment", 10, { "pure joy": 1 });
  drink.reaction(taster, ReagentMethod.Ingest);
  assert.ok(said(taster, "You can taste pure joy."), "tasted");
  const moods: string[] = [];
  const onMood = (_m: unknown, category: string, type: string) => moods.push(`${category}:${type}`);
  world.events.on("moodEvent", onMood);
  const fancy = createReagent("/datum/reagent/consumable/nutriment") as InstanceType<typeof ConsumableReagent>;
  fancy.quality = 4;
  fancy.reactionMob(taster, ReagentMethod.Ingest, 5);
  world.events.off?.("moodEvent", onMood);
  assert.ok(moods.includes("quality_drink:quality_fantastic"), "a fantastic drink");

  // Addictions live in the holder and come on past the threshold
  const addict = human();
  addict.reagents.add("/datum/reagent/drug/nicotine", 30);
  addict.reagents.metabolize(addict, true);
  assert.ok(addict.reagents.addictionList.some((A: any) => A.type === "/datum/reagent/drug/nicotine"), "addicted");

  // An effect not yet in its own class still works on top of its category: bicaridine heals and is medicine
  const hurt = human();
  hurt.adjustBruteLoss(20);
  hurt.reagents.add("/datum/reagent/medicine/bicaridine", 10);
  hurt.reagents.metabolize(hurt, true);
  assert.ok(hurt.getBruteLoss() < 20, "bicaridine heals");
  assert.ok(Math.abs(hurt.reagents.amount("/datum/reagent/medicine/bicaridine") - 9.6) < 1e-6, "at the medicine rate");
});
