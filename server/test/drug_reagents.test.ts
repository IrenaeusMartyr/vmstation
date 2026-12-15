// The drugs (drug_reagents.dm): space drugs making you high and their overdose, nicotine shortening stuns, meth's
// speed coming and going, bath salts' stun immunity and violent psychosis, happiness keeping you calm and fearless,
// aranesp's stamina, and the last stage of a krokodil addiction
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("drug reagents", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  const { traumasOf } = await import("../src/game/medical/traumas");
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

  // Space drugs get you high; too much and you trip hard
  const tripper = human();
  tripper.reagents.add("/datum/reagent/drug/space_drugs", 10);
  tick(tripper);
  assert.ok(tripper.druggy >= 15, "high");
  const overdosed = human();
  overdosed.reagents.add("/datum/reagent/drug/space_drugs", 40);
  tick(overdosed);
  assert.ok(said(overdosed, "You start tripping hard!"), "tripping hard");

  // Nicotine shortens stuns
  const smoker = human();
  smoker.stun(100);
  const stunned = smoker.stunnedUntil;
  smoker.reagents.add("/datum/reagent/drug/nicotine", 5);
  tick(smoker);
  assert.ok(smoker.stunnedUntil < stunned, "shorter stun");

  // Meth speeds you up only while it's in you
  const tweaker = human();
  tweaker.reagents.add("/datum/reagent/drug/methamphetamine", 5);
  tick(tweaker);
  assert.equal(tweaker.movespeedModifiers.get("/datum/reagent/drug/methamphetamine")?.slowdown, -2, "faster");
  tweaker.reagents.delReagent("/datum/reagent/drug/methamphetamine");
  assert.ok(!tweaker.movespeedModifiers.has("/datum/reagent/drug/methamphetamine"), "back to normal");

  // Bath salts: no stuns, no sleep, and a violent psychosis, all gone with it
  const salted = human();
  // A martial art is taught to a mind
  const { mindInitialize } = await import("../src/game/mind");
  mindInitialize(salted);
  salted.reagents.add("/datum/reagent/drug/bath_salts", 5);
  tick(salted);
  assert.ok(salted.hasTrait(Trait.StunImmune) && salted.hasTrait(Trait.SleepImmune), "stun and sleep immune");
  const psychosis = (h: any) => traumasOf(h).some((t: any) => t.type === "/datum/brain_trauma/special/psychotic_brawling/bath_salts");
  assert.ok(psychosis(salted), "psychotic");
  salted.reagents.delReagent("/datum/reagent/drug/bath_salts");
  assert.ok(!salted.hasTrait(Trait.StunImmune) && !psychosis(salted), "comes down");

  // Happiness: no jitters, no fear
  const happy = human();
  happy.jitteriness = 50;
  happy.reagents.add("/datum/reagent/drug/happiness", 5);
  tick(happy);
  assert.equal(happy.jitteriness, 0, "calm");
  assert.ok(happy.hasTrait(Trait.Fearless), "fearless");

  // Aranesp restores stamina
  const runner = human();
  runner.adjustStaminaLoss(50);
  runner.reagents.add("/datum/reagent/drug/aranesp", 5);
  tick(runner);
  assert.ok(runner.getStaminaLoss() < 50, "rested");

  // The last stage of a krokodil addiction: your skin falls off
  const addict = human();
  const kroko = addict.reagents.addAddiction("/datum/reagent/drug/krokodil");
  kroko.addictionActStage4(addict);
  assert.equal(addict.species.id, "goofzombies", "skin fell off");
  assert.ok(addict.getBruteLoss() > 0, "and it hurt");
});
