// Everyday gear works
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("gear", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const doc = world.spawn<any>("/mob/living/carbon/human", floor);
  const pat = world.spawn<any>("/mob/living/carbon/human", floor);
  pat.adjustBruteLoss(50);
  const pack = world.spawn<any>("/obj/item/stack/medical/bruise_pack", floor);
  doc.putInHand(pack, doc.activeHand);
  await pack.attack(pat, doc);
  assert.ok(pat.getBruteLoss() < 50, "bruise pack heals");
  doc.unequip(pack, true);
  const bin = world.spawn<any>("/obj/item/paper_bin", floor);
  bin.attackHand(doc);
  assert.ok(doc.getActiveHeld()?.isType("/obj/item/paper"), "paper from the bin");
  doc.unequip(doc.getActiveHeld(), true);
  pat.adjustFireStacks(5);
  pat.igniteMob();
  const ext = world.spawn<any>("/obj/item/extinguisher", floor);
  doc.putInHand(ext, doc.activeHand);
  ext.attackSelf(doc);
  // The spray has a 1.2 second cooldown from the start of the round, and world.time stands still in unit tests
  world.time = 1000;
  ext.afterAttack(pat, doc, true);
  await new Promise((r) => setTimeout(r, 1500));
  assert.ok(!pat.onFire, "extinguished");
  doc.unequip(ext, true);
  doc.equipToSlot(world.spawn<any>("/obj/item/clothing/glasses/meson", floor), "glasses", true);
  assert.equal(doc.sight & 16, 16, "mesons see walls");
});
