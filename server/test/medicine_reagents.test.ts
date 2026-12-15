// The medicines (medicine_reagents.dm): healing per tick and overdoses, purging other reagents (all of them, or only
// toxins or drugs), the effects that come and go with metabolism (movespeed, ignoring slowdown, sleep immunity), the
// splash-on medicines, salglu topping up blood, oxalizid's muscle weakness, antihol and insulin
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("medicine reagents", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Reagents } = await import("../src/game/reagents/holder");
  const { ReagentMethod } = await import("../src/game/reagents/reagent");
  const { Trait } = await import("../src/engine/traits");
  const { traumasOf } = await import("../src/game/medical/traumas");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();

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
  const tick = (h: any, n = 1) => {
    for (let i = 0; i < n; i++) h.reagents.metabolize(h, true);
  };

  // Bicaridine heals 2 brute a tick; past its overdose it hurts instead
  const bruised = human();
  bruised.adjustBruteLoss(30);
  bruised.reagents.add("/datum/reagent/medicine/bicaridine", 10);
  tick(bruised);
  assert.equal(bruised.getBruteLoss(), 28, "healed");
  const overdosed = human();
  overdosed.reagents.add("/datum/reagent/medicine/bicaridine", 40);
  tick(overdosed);
  assert.ok(said(overdosed, "You feel like you took too much of Bicaridine!"), "overdosed");
  assert.ok(overdosed.getBruteLoss() > 0, "the overdose hurts");

  // Charcoal takes a unit of everything else out; antitoxin only toxins; haloperidol only drugs
  const purged = human();
  purged.reagents.add("/datum/reagent/medicine/charcoal", 10);
  purged.reagents.add("/datum/reagent/consumable/sugar", 10);
  tick(purged);
  assert.ok(purged.reagents.amount("/datum/reagent/consumable/sugar") <= 9, "charcoal purges");
  const antitox = human();
  antitox.reagents.add("/datum/reagent/medicine/antitoxin", 10);
  antitox.reagents.add("/datum/reagent/medicine/spaceacillin", 10);
  antitox.reagents.add("/datum/reagent/toxin/amatoxin", 10);
  tick(antitox);
  assert.ok(antitox.reagents.amount("/datum/reagent/toxin/amatoxin") < 9.5, "toxins purged");
  assert.ok(antitox.reagents.amount("/datum/reagent/medicine/spaceacillin") > 9.9, "medicine left alone");
  const calm = human();
  calm.reagents.add("/datum/reagent/medicine/haloperidol", 10);
  calm.reagents.add("/datum/reagent/drug/space_drugs", 10);
  calm.reagents.add("/datum/reagent/medicine/spaceacillin", 10);
  tick(calm);
  assert.ok(calm.reagents.amount("/datum/reagent/drug/space_drugs") <= 5, "drugs purged");
  assert.ok(calm.reagents.amount("/datum/reagent/medicine/spaceacillin") > 9, "other medicine left alone");

  // Ephedrine speeds you up while it's in you; muscle stimulant ignores slowdowns; modafinil keeps you awake
  const runner = human();
  runner.reagents.add("/datum/reagent/medicine/ephedrine", 5);
  tick(runner);
  assert.equal(runner.movespeedModifiers.get("/datum/reagent/medicine/ephedrine")?.slowdown, -0.85, "faster");
  runner.reagents.delReagent("/datum/reagent/medicine/ephedrine");
  assert.ok(!runner.movespeedModifiers.has("/datum/reagent/medicine/ephedrine"), "back to normal");
  const stim = human();
  stim.reagents.add("/datum/reagent/medicine/muscle_stimulant", 5);
  tick(stim);
  assert.ok(stim.hasTrait(Trait.IgnoreSlowdown), "ignores slowdown");
  stim.reagents.delReagent("/datum/reagent/medicine/muscle_stimulant");
  assert.ok(!stim.hasTrait(Trait.IgnoreSlowdown), "until it's gone");
  const awake = human();
  awake.reagents.add("/datum/reagent/medicine/modafinil", 5);
  tick(awake);
  assert.ok(awake.hasTrait(Trait.SleepImmune), "can't sleep");

  // Splashed on: styptic powder heals bruises; swallowed, it poisons
  const splashed = human();
  splashed.adjustBruteLoss(20);
  const styptic = new Reagents(50);
  styptic.add("/datum/reagent/medicine/styptic_powder", 10);
  styptic.reaction(splashed, ReagentMethod.Touch);
  assert.equal(splashed.getBruteLoss(), 10, "touch heals");
  assert.ok(said(splashed, "You feel your bruises healing!"), "it stings");
  const swallowed = human();
  styptic.reaction(swallowed, ReagentMethod.Ingest);
  assert.ok(swallowed.toxLoss > 0, "swallowed, it poisons");

  // Saline-glucose tops up lost blood
  const bled = human();
  bled.bloodVolume = 300;
  bled.reagents.add("/datum/reagent/medicine/salglu_solution", 10);
  tick(bled);
  assert.ok(bled.bloodVolume > 300, "more blood");

  // Oxalizid's overdose weakens the muscles until it's gone
  const weak = human();
  weak.reagents.add("/datum/reagent/medicine/oxalizid", 30);
  tick(weak);
  assert.ok(traumasOf(weak).some((t: any) => t.type === "/datum/brain_trauma/mild/muscle_weakness"), "muscle weakness");
  weak.reagents.delReagent("/datum/reagent/medicine/oxalizid");
  assert.ok(!traumasOf(weak).some((t: any) => t.type === "/datum/brain_trauma/mild/muscle_weakness"), "cured with it");

  // Antihol sobers you up and takes the booze out; insulin takes the sugar out
  const drunk = human();
  drunk.drunkenness = 50;
  drunk.reagents.add("/datum/reagent/medicine/antihol", 10);
  drunk.reagents.add("/datum/reagent/consumable/ethanol/vodka", 10);
  tick(drunk);
  assert.ok(drunk.drunkenness < 50, "sobered up");
  assert.ok(drunk.reagents.amount("/datum/reagent/consumable/ethanol/vodka") <= 7, "booze out");
  const diabetic = human();
  diabetic.reagents.add("/datum/reagent/medicine/insulin", 10);
  diabetic.reagents.add("/datum/reagent/consumable/sugar", 10);
  tick(diabetic);
  assert.ok(diabetic.reagents.amount("/datum/reagent/consumable/sugar") <= 7, "sugar out");

  // Strange reagent doesn't bring back the hopelessly dead
  const corpse = human();
  corpse.adjustBruteLoss(150);
  corpse.death();
  const strange = new Reagents(50);
  strange.add("/datum/reagent/medicine/strange_reagent", 10);
  strange.reaction(corpse, ReagentMethod.Touch);
  assert.equal(corpse.stat, Stat.Dead, "still dead");
});
