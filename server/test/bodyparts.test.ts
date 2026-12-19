// bodyparts.dm, dismemberment.dm, head.dm and helpers.dm: what a limb looks like on its own, what goes with it when it
// comes off, the head's name, hair and organs, and the carbon helpers
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("bodyparts", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const BPm = await import("../src/game/mobs/bodyparts");
  await bootGame();
  const floor: any = [...world.level(world.stationZ)!.turfs].find((t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density));

  // A dropped arm is drawn from its overlays: the skin-toned arm and the hand, facing south at its offsets
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.skinTone = "african1";
  for (const B of h.bodyparts) B.updateLimb();
  const arm = h.getBodypart("l_arm");
  arm.receiveDamage(30);
  arm.dropLimb();
  assert.equal(arm.loc, floor);
  assert.equal(arm.iconState, "");
  const ov = arm.addedOverlays;
  const limb = ov.find((o: any) => o.state === "human_l_arm");
  assert.ok(limb, "the arm itself");
  assert.equal(limb.icon, "icons/mob/human_parts_greyscale");
  assert.equal(limb.color, "#754523", "skintone2hex()");
  assert.equal(limb.px, -6);
  assert.ok(ov.some((o: any) => o.state === "human_l_hand"), "the hand");
  assert.ok(ov.some((o: any) => o.icon === "icons/mob/dam_mob" && o.state === "human_l_arm_20"), "its bruises");
  // update_limb(): once dropped it no longer follows its owner
  h.skinTone = "albino";
  arm.updateLimb();
  assert.equal(arm.skinTone, "african1");
  // Put back on, a foreign arm keeps its own look
  const other = world.spawn<any>("/mob/living/carbon/human", floor);
  other.getBodypart("l_arm").dropLimb();
  arm.attachLimb(other);
  other.skinTone = "albino";
  arm.updateLimb();
  assert.equal(arm.skinTone, "african1", "a foreign limb");
  assert.equal(arm.noUpdate, true);

  // The head takes its owner's name, the eyes and the brain, and shows them when dropped
  const v = world.spawn<any>("/mob/living/carbon/human", floor);
  v.realName = "Joe Head";
  v.hairStyle = "Afro (Large)";
  v.hairColor = "a0522d";
  v.death();
  const head = v.getBodypart("head");
  head.dropLimb();
  assert.equal(head.name, "Joe Head's head");
  assert.equal(head.realName, "Joe Head");
  assert.equal(head.hairStyle, "Afro (Large)");
  assert.ok(head.brain && head.brain.loc === head, "the brain is in the head");
  assert.ok(head.eyes, "and the eyes");
  const hov = head.addedOverlays;
  assert.ok(hov.some((o: any) => o.state === "hair_bigafro" && o.color === "#a0522d"), "the hair");
  assert.ok(hov.some((o: any) => o.state === "eyes"), "the eyes");
  // Examining it
  const ex = head.examine(v);
  assert.ok(!ex.some((l: string) => l.includes("eyes appear to have been removed")));
  // Cut open with something sharp, the brain comes out, and the hole shows
  const saw = world.spawn<any>("/obj/item/scalpel", floor);
  const surgeon = world.spawn<any>("/mob/living/carbon/human", floor);
  surgeon.doAfter = async () => true;
  surgeon.doMob = async () => true;
  await head.attackBy(saw, surgeon);
  assert.equal(head.brain, null);
  assert.ok(head.addedOverlays.some((o: any) => o.state === "debrained"), "debrained");
  assert.ok(head.examine(v).some((l: string) => l.includes("The brain has been removed from")));
  assert.ok(head.examine(v).some((l: string) => l.includes("Joe Head's eyes appear to have been removed.")));

  // helpers.dm
  const c = world.spawn<any>("/mob/living/carbon/human", floor);
  assert.equal(BPm.hasLeftHand(c), true);
  c.getBodypart("l_arm").dropLimb();
  assert.equal(BPm.hasLeftHand(c), false);
  assert.equal(BPm.hasRightHand(c), true);
  c.getBodypart("r_leg").receiveDamage(200);
  assert.deepEqual(BPm.getDisabledLimbs(c), ["r_leg"]);
  // Digitigrade legs swap in and out, and shoes come off
  const shoes = world.spawn<any>("/obj/item/clothing/shoes/sneakers/black", floor);
  assert.ok(c.equipToSlot(shoes, "shoes", true), "shoes on");
  BPm.digitigradeLegSwap(c, false);
  assert.ok(c.getBodypart("l_leg").useDigitigrade, "digitigrade");
  assert.equal(c.getBodypart("l_leg").name, "left digitigrade leg");
  assert.equal(c.slots.shoes, null, "the shoes came off");
  BPm.digitigradeLegSwap(c, true);
  assert.ok(!c.getBodypart("l_leg").useDigitigrade, "and back");
  // A monkey's new limbs are monkey limbs
  const m = world.spawn<any>("/mob/living/carbon/monkey", floor);
  m.getBodypart("r_arm").dropLimb();
  assert.equal(BPm.regenerateLimb(m, "r_arm"), true);
  assert.equal(m.getBodypart("r_arm").animalOrigin, "monkey");
});
