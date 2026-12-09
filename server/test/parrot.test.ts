// Parrots (parrot.dm): learn what they hear, perch, steal small things, eat crackers, fight back. Poly remembers
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("parrots", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  const { ParrotState } = await import("../src/game/mobs/animals/parrot");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const human = world.spawn<any>("/mob/living/carbon/human", floor);
  const poly = world.spawn<any>("/mob/living/simple_animal/parrot/Poly", floor);
  assert.ok(poly.ears?.isType("/obj/item/radio/headset/headset_eng"), "Poly has an engineering headset");
  assert.deepEqual(poly.availableChannels, [":e"]);

  // Learning
  const realRandom = Math.random;
  Math.random = () => 0;
  human.say("the supermatter is fine");
  assert.ok(poly.speechBuffer.includes("The supermatter is fine"), `learned (${JSON.stringify(poly.speechBuffer)})`);
  poly.handleAutomatedSpeech();
  assert.ok(poly.speak.includes("The supermatter is fine"), "it's in the repertoire now");
  Math.random = realRandom;

  // Crackers
  poly.adjustBruteLoss(20);
  const cracker = world.spawn<any>("/obj/item/reagent_containers/food/snacks/cracker", floor);
  poly.attackBy(cracker, human);
  assert.equal(poly.getBruteLoss(), 10, "healed by the cracker");
  assert.ok(cracker.destroyed);

  // Stealing a small thing from a hand
  const pen = world.spawn<any>("/obj/item/pen", floor);
  human.putInHand(pen, human.activeHand);
  poly.stealFromMob();
  assert.equal(poly.heldItem, pen, "snagged the pen");
  poly.dropHeldItem(true);
  assert.ok(pen.loc?.isTurf(), "dropped it");

  // Provoked
  human.intent = Intent.Harm;
  poly.attackHand(human);
  assert.equal(poly.parrotState, ParrotState.Swoop | ParrotState.Attack);
  assert.equal(poly.parrotInterest, human);
  // Hurt, it flees instead and lets go of what it holds
  poly.heldItem = pen;
  pen.forceMove(poly);
  poly.adjustBruteLoss(poly.health - 20);
  poly.attackHand(human);
  assert.equal(poly.parrotState, ParrotState.Swoop | ParrotState.Flee);
  assert.ok(pen.loc?.isTurf() && !poly.heldItem, "dropped it fleeing");
  poly.adjustBruteLoss(-100);

  // Perched, it wakes after its sleep runs out and spots something small to take
  human.intent = Intent.Help;
  poly.parrotState = ParrotState.Perch;
  poly.parrotPerch = null;
  poly.parrotSleepDur = 1;
  poly.handleAutomatedMovement();
  assert.equal(poly.parrotState, ParrotState.Swoop | ParrotState.Steal);
  assert.equal(poly.parrotSleepDur, poly.parrotSleepMax);
  // An unknown state resets it to wandering
  poly.parrotState = ParrotState.Wander | ParrotState.Flee;
  poly.handleAutomatedMovement();
  assert.equal(poly.parrotState, ParrotState.Wander);

  // Radio learning: one in ten of the half it hears
  const r = Math.random;
  Math.random = () => 0.01;
  poly.speechBuffer = [];
  poly.heardSpeech(human, "Delam in five", null, 1459);
  assert.ok(poly.speechBuffer.includes("Delam in five"), "learned off the radio");
  Math.random = r;
  // The inventory: take the headset off and put one back
  poly.uiAct(human, "remove_inv");
  assert.equal(poly.ears, null);
  // The original never cleared its channels on taking the headset off
  assert.deepEqual(poly.availableChannels, [":e"]);
  for (const h of [...human.held]) if (h) human.dropItem(h);
  const sec = world.spawn<any>("/obj/item/radio/headset/headset_sec", human.getTurf());
  human.putInHands(sec);
  poly.uiAct(human, "add_inv");
  assert.equal(poly.ears, sec);
  assert.deepEqual(poly.availableChannels, [":s"]);
});
