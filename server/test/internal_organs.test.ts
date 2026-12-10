// Internal organs (organ_internal.dm, heart.dm, lungs.dm, liver.dm, stomach.dm, appendix.dm) and the breath chain
// (carbon/life.dm, human/life.dm): organs go in and out with Insert() and Remove(), the liver does the metabolizing,
// a missing heart is cardiac arrest, and the lungs decide what a breath does
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("internal organs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { getOrgan, organs, insertOrgan, removeOrgan, handleOrgans } = await import("../src/game/medical/organs");
  const { Heart, handleHeart, undergoingCardiacArrest } = await import("../src/game/medical/internal_organs/heart");
  const { Lungs } = await import("../src/game/medical/internal_organs/lungs");
  const { GasMixture } = await import("../src/game/atmos/gas");
  const { infect, diseasesOf } = await import("../src/game/disease/disease");
  const { landmarks } = await import("../src/game/jobs");
  await bootGame();
  const T = landmarks("/obj/effect/landmark/start")[0].getTurf()!;

  const H = world.spawn<any>("/mob/living/carbon/human", T);
  for (const slot of ["brain", "heart", "lungs", "liver", "stomach", "appendix", "eye_sight", "ears", "tongue"]) {
    const O = getOrgan(H, slot);
    assert.ok(O, `has ${slot}`);
    assert.strictEqual(O!.owner, H, `${slot} is owned`);
  }
  // Monkeys have their own set (monkey/create_internal_organs)
  const M = world.spawn<any>("/mob/living/carbon/monkey", T);
  assert.strictEqual(organs(M).length, 9, "a monkey's organs");

  // The liver metabolizes: bicaridine heals with one, and does nothing without
  H.adjustBruteLoss(20);
  H.reagents.add("/datum/reagent/medicine/bicaridine", 10);
  const before = H.getBruteLoss();
  handleOrgans(H);
  assert.ok(H.getBruteLoss() < before, "the liver metabolized bicaridine");
  const liver = getOrgan(H, "liver")!;
  removeOrgan(H, liver, null);
  assert.strictEqual(liver.owner, null);
  assert.ok(liver.loc === T, "dropped on the floor");
  const b2 = H.getBruteLoss();
  handleOrgans(H);
  assert.strictEqual(H.getBruteLoss(), b2, "no liver, no metabolism");
  insertOrgan(H, liver as any, null);
  assert.strictEqual(getOrgan(H, "liver"), liver);

  // Inserting into a filled slot replaces what was there
  const newLiver = world.spawn<any>("/obj/item/organ/liver/cybernetic", T);
  insertOrgan(H, newLiver, null);
  assert.strictEqual(getOrgan(H, "liver"), newLiver);
  assert.strictEqual(liver.loc, T, "the old liver dropped out");

  // No heart: cardiac arrest, which suffocates and tears tissue
  const heart = getOrgan(H, "heart") as InstanceType<typeof Heart>;
  assert.ok(!undergoingCardiacArrest(H));
  removeOrgan(H, heart, null);
  assert.ok(undergoingCardiacArrest(H), "no heart is cardiac arrest");
  const oxy = H.oxyLoss;
  const brute = H.getBruteLoss();
  handleHeart(H);
  assert.strictEqual(H.oxyLoss, oxy + 8);
  assert.strictEqual(H.getBruteLoss(), brute + 2);
  insertOrgan(H, heart, null);
  assert.ok(!undergoingCardiacArrest(H));
  heart.stop();
  assert.ok(heart.stopped && undergoingCardiacArrest(H), "a stopped heart");
  heart.restart();
  // A cybernetic heart stops when EMPed
  const cyber = world.spawn<any>("/obj/item/organ/heart/cybernetic", T);
  insertOrgan(H, cyber, null);
  cyber.empAct(1);
  assert.ok(!cyber.beating, "EMP stopped the cybernetic heart");
  cyber.restart();

  // The lungs: nothing to breathe is suffocation, normal air clears the alert
  const lungs = getOrgan(H, "lungs") as InstanceType<typeof Lungs>;
  H.oxyLoss = 0;
  lungs.checkBreath(null, H);
  assert.ok(H.oxyLoss > 0, "suffocating");
  assert.ok(H.screenAlerts.has("not_enough_oxy"), "the alert is up");
  const air = new GasMixture(0.5);
  air.temperature = 293.15;
  // About one breath of station air
  air.set("o2", 0.0045);
  air.set("n2", 0.017);
  lungs.checkBreath(air, H);
  assert.ok(!H.screenAlerts.has("not_enough_oxy"), "breathing again");
  assert.ok(!H.failedLastBreath);
  // Plasma poisons
  const tox = H.toxLoss;
  const bad = new GasMixture(0.5);
  bad.temperature = 293.15;
  bad.set("o2", 0.0045);
  bad.set("plasma", 0.002);
  lungs.checkBreath(bad, H);
  assert.ok(H.toxLoss > tox, "plasma hurts");
  assert.ok(H.screenAlerts.has("too_much_tox"));

  // The appendix: removing it cures appendicitis and leaves it inflamed
  infect(H, "appendicitis", true);
  const appendix = getOrgan(H, "appendix") as any;
  removeOrgan(H, appendix, null);
  assert.ok(!diseasesOf(H).some((d) => d.def.id === "appendicitis"), "cured");
  assert.ok(appendix.inflamed && appendix.name === "inflamed appendix");

  // Eyes: damage impairs and failure blinds; X-ray eyes see through walls
  const eyes = getOrgan(H, "eye_sight") as any;
  eyes.applyDamage(25);
  eyes.onLife();
  assert.strictEqual(H.screens.get("eye_damage")?.severity, 1, "impaired sight");
  eyes.applyDamage(eyes.maxHealth);
  eyes.onLife();
  assert.ok(H.traits.hasFrom(Trait.Blind, "eye_damage") && H.isBlind(), "blinded");
  // Healed (oculine, applyOrganDamage), the failing flag clears on the next on_life()
  eyes.applyDamage(-eyes.maxHealth);
  eyes.onLife();
  assert.ok(!H.traits.hasFrom(Trait.Blind, "eye_damage"), "sight back once healed");
  const xray = world.spawn<any>("/obj/item/organ/eyes/robotic/xray", T);
  insertOrgan(H, xray, null);
  assert.ok((H.sight & (4 | 8 | 16)) === (4 | 8 | 16) && H.seeInDark === 8, "X-ray eyes");
  removeOrgan(H, xray, null);
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(H.isBlind(), "no eyes, no sight");

  // A cat tail on a human adds its mutant bodypart; taking it out takes the part away
  const tail = world.spawn<any>("/obj/item/organ/tail/cat", T);
  insertOrgan(H, tail, null);
  assert.ok(H.species.mutantBodyparts.includes("tail_human") && H.features.tail_human === "Cat", "a cat tail");
  removeOrgan(H, tail, null);
  assert.ok(!H.species.mutantBodyparts.includes("tail_human"), "no tail");

  // Removing the brain (a vital organ) kills
  const brain = getOrgan(H, "brain")!;
  removeOrgan(H, brain, null);
  assert.strictEqual(H.stat, 3, "dead without a brain");
});
