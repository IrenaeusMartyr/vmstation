// Brains, MMIs, positronic brains and AI cores (brain.dm, brain_item.dm, MMI.dm, posibrain.dm, ai_core.dm, aicard.dm,
// aifixer.dm): taking a brain out moves the person into it, an MMI wakes them up, a positronic brain is filled by a
// ghost, a finished core turns the brain into an AI with the core's laws, and traumas travel with the brain
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("brains, MMIs and AI cores", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { getOrgan, removeOrgan, insertOrgan } = await import("../src/game/medical/organs");
  const { gainTrauma, traumasOf } = await import("../src/game/medical/traumas");
  const { BrainMob } = await import("../src/game/mobs/brain");
  const { AI_READY_CORE } = await import("../src/game/silicon/aicore");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  const lvl = world.loadSpaceLevel("brain test", "space", 30, 30, []);
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  for (let x = 2; x <= 20; x++) for (let y = 2; y <= 10; y++) world.changeTurf(at(x, y), "/turf/open/floor/plasteel");
  // A real player object without a connection
  const { Player } = await import("../src/net/player");
  const sent: string[] = [];
  const fakeClient = (userkey: string) => {
    const p = new Player(userkey, userkey, `id_${userkey}`, null, null) as any;
    p.send = () => {};
    p.inLobby = false;
    p.openWindow = () => {};
    p.toChat = (m: string) => sent.push(m);
    return p;
  };

  // Taking the brain out: the person goes with it, and so do their traumas
  const bob = world.spawn<any>("/mob/living/carbon/human", at(3, 3));
  bob.realName = bob.name = "Bob Brain";
  const p = fakeClient("bobkey");
  p.setMob(bob);
  const doc = world.spawn<any>("/mob/living/carbon/human", at(4, 3));
  doc.toChat = () => {};
  // Hand the doctor something, emptying their hands first
  const hand = (i: any) => {
    for (const h of [doc.getActiveHeld(), doc.getInactiveHeld()]) if (h && h !== i) doc.unequip(h, true);
    doc.putInHands(i);
    return i;
  };
  const brain = getOrgan(bob, "brain") as any;
  assert.ok(gainTrauma(bob, "/datum/brain_trauma/mild/hallucinations"), "a trauma");
  removeOrgan(bob, brain, doc);
  assert.equal(bob.stat, Stat.Dead, "losing the brain kills");
  assert.ok(brain.brainmob instanceof BrainMob, "a brain mob");
  assert.equal(p.mob, brain.brainmob, "the person is in the brain");
  assert.equal(brain.brainmob.name, "Bob Brain");
  assert.equal(brain.name, "Bob Brain's brain");
  assert.equal(brain.brainmob.stat, Stat.Dead, "dead while just a brain");
  assert.equal(traumasOf(bob).length, 0, "the body has no traumas without a brain");
  assert.equal(brain.traumas.length, 1, "the trauma went with the brain");

  // Into an MMI: awake, and able to talk
  const mmi = world.spawn<any>("/obj/item/mmi", at(4, 3));
  hand(brain);
  mmi.attackBy(brain, doc);
  assert.equal(mmi.brain, brain, "brain in");
  assert.equal(mmi.brainmob.container, mmi);
  assert.equal(mmi.brainmob.stat, Stat.Conscious, "awake");
  assert.ok(mmi.name.includes("Bob Brain"));
  assert.equal(p.mob, mmi.brainmob);
  // An MMI's laws
  assert.equal(mmi.laws.inherent.length, 3, "MMIs carry the starting laws");

  // Build a core and finish it with the MMI: Bob becomes the AI with the core's laws
  const core = world.spawn<any>("/obj/structure/AIcore", at(6, 3));
  core.anchored = true;
  const tool = (path: string) => {
    return hand(world.spawn<any>(path, at(5, 3)));
  };
  doc.doAfter = async () => true;
  doc.doMob = async () => true;
  await core.attackBy(tool("/obj/item/circuitboard/aicore"), doc);
  await core.attackBy(tool("/obj/item/screwdriver"), doc);
  const cable = world.spawn<any>("/obj/item/stack/cable_coil", at(5, 3), { amount: 10 });
  hand(cable);
  await core.attackBy(cable, doc);
  assert.equal(core.state, 3, "cabled");
  // A law board for the new AI
  const tyrant = tool("/obj/item/aiModule/core/full/tyrant");
  await core.attackBy(tyrant, doc);
  assert.equal(core.laws.inherent[0], "Respect authority figures as long as they have strength to rule over the weak.", "a board installed into the core");
  hand(mmi);
  await core.attackBy(mmi, doc);
  assert.equal(core.brain, mmi, "the MMI is in");
  const glass = world.spawn<any>("/obj/item/stack/sheet/rglass", at(5, 3), { amount: 5 });
  hand(glass);
  await core.attackBy(glass, doc);
  assert.equal(core.state, 4, "glassed");
  await core.attackBy(tool("/obj/item/screwdriver"), doc);
  const ai = p.mob;
  assert.ok(ai.isType("/mob/living/silicon/ai"), "Bob is the AI now");
  assert.equal(ai.laws.inherent[0], "Respect authority figures as long as they have strength to rule over the weak.", "with the core's laws");
  assert.ok(core.destroyed, "the core became the AI");

  // Carding it leaves a ready core; the integrity restorer revives a dead AI on the card
  const card = tool("/obj/item/aicard");
  await card.afterAttack(ai, doc, true);
  assert.equal(card.AI, ai, "carded");
  assert.ok(card.name.includes(ai.name), "the card is named for it");
  const empty = at(6, 3).contents.find((c: any) => c.isType("/obj/structure/AIcore/deactivated"));
  assert.ok(empty && empty.state === AI_READY_CORE, "an empty core is left");
  ai.adjustBruteLoss(300);
  assert.equal(ai.stat, Stat.Dead);
  const fixer = world.spawn<any>("/obj/machinery/computer/aifixer", at(8, 3));
  fixer.stat = 0;
  await card.afterAttack(fixer, doc, true);
  assert.equal(fixer.occupier, ai, "in the restorer");
  fixer.uiAct(doc, "fix");
  for (let i = 0; i < 500 && fixer.active; i++) fixer.tick();
  assert.notEqual(ai.stat, Stat.Dead, "restored");
  await card.afterAttack(fixer, doc, true);
  await card.afterAttack(empty, doc, true);
  assert.equal(ai.loc, at(6, 3), "back in a core");

  // A positronic brain is filled by a ghost who answers
  const posi = world.spawn<any>("/obj/item/mmi/posibrain", at(10, 3));
  assert.ok(posi.brainmob && /-\d{3}$/.test(posi.brainmob.name), "named on creation");
  const ghostP = fakeClient("ghostkey");
  const ghost = world.spawn<any>("/mob/dead/observer", at(10, 4));
  ghostP.setMob(ghost);
  const orig = prompts.alert;
  prompts.alert = async () => "Yes";
  await posi.activate(ghost);
  prompts.alert = orig;
  assert.equal(ghostP.mob, posi.brainmob, "the ghost is the positronic brain");
  assert.equal(posi.brainmob.stat, Stat.Conscious);
  assert.ok(posi.isOccupied());

  // Putting a brain back in a head brings the person back into the body
  const sue = world.spawn<any>("/mob/living/carbon/human", at(12, 3));
  sue.realName = sue.name = "Sue";
  const sp = fakeClient("suekey");
  sp.setMob(sue);
  const sbrain = getOrgan(sue, "brain") as any;
  removeOrgan(sue, sbrain, doc);
  assert.equal(sp.mob, sbrain.brainmob);
  insertOrgan(sue, sbrain, doc);
  assert.equal(sp.mob, sue, "back in the body");
  assert.equal(sbrain.brainmob, null);

  // Networked cores appear on unused AI start points at round start
  world.spawn("/obj/effect/landmark/start/ai", at(15, 5));
  world.events.emit("roundStart");
  assert.ok(at(15, 5).contents.some((c: any) => c.isType("/obj/structure/AIcore/latejoin_inactive")), "a networked core");
});
