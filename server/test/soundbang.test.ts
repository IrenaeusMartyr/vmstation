// Loud bangs and bright flashes (living_defense.dm, carbon_defense.dm, the earprotection component and
// flashbang.dm): soundbang_act() deafens and stuns past the ears' protection, earmuffs take a point off,
// flash_act() hurts unprotected eyes, and a flashbang does both
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("soundbang and flash", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("bang test", "space", 12, 12, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const ears = (h: any) => h.contents.find((o: any) => o.slot === "ears" && o.owner === h);

  // A bang at intensity 1: stunned and deafened
  const a = world.spawn<any>("/mob/living/carbon/human", at(3, 3));
  assert.equal(a.soundbangAct(1, 20, 5, 15), 1, "fully affected");
  assert.ok(a.paralyzedUntil > Date.now(), "stunned");
  assert.ok(ears(a).deaf > 0, "deafened");

  // Earmuffs take the point off
  const b = world.spawn<any>("/mob/living/carbon/human", at(5, 3));
  b.equipToSlot(world.spawn<any>("/obj/item/clothing/ears/earmuffs", at(5, 3)), "ears", true);
  assert.equal(b.soundbangAct(1, 20, 5, 15), 0, "earmuffs protect");
  assert.ok(!(b.paralyzedUntil > Date.now()), "not stunned");
  // and mend the ears under them, a little every second, once the ears work at all
  const { SSprocessing } = await import("../src/controllers/subsystems");
  ears(b).deaf = 1;
  ears(b).damage = 10;
  SSprocessing.fire();
  assert.equal(ears(b).deaf, 0.75, "hearing comes back");
  assert.equal(ears(b).damage, 9.975, "the damage heals");
  b.dropItemToGround(b.slots.ears, true);
  SSprocessing.fire();
  assert.equal(ears(b).damage, 9.975, "only while they're worn");

  // Aliens and the earless don't care
  const xeno = world.spawn<any>("/mob/living/carbon/alien/humanoid/drone", at(7, 3));
  assert.equal(xeno.soundbangAct(), 0);

  // A flash hurts unprotected eyes, sunglasses stop it
  const c = world.spawn<any>("/mob/living/carbon/human", at(3, 6));
  assert.equal(c.flashAct(), true, "flashed");
  const d = world.spawn<any>("/mob/living/carbon/human", at(5, 6));
  d.equipToSlot(world.spawn<any>("/obj/item/clothing/glasses/sunglasses", at(5, 6)), "glasses", true);
  assert.equal(d.flashAct(), false, "sunglasses");

  // A flashbang at your feet
  const e = world.spawn<any>("/mob/living/carbon/human", at(9, 9));
  const fb = world.spawn<any>("/obj/item/grenade/flashbang", at(9, 9));
  fb.detonate();
  assert.ok(e.paralyzedUntil > Date.now() + 15000, "flattened");
  assert.ok(ears(e).damage > 0, "ears hurt");
});
