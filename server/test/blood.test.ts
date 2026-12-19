// blood.dm and the digestion half of species.dm: bleeding from wounds and embedded objects, regeneration
// from food, the effects of blood loss, bandages holding it back, and getting fat from overeating
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("blood and digestion", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.toChat = () => {};

  // a fresh bleed (a surgical incision) drips, and wears off by half a unit a tick
  h.bleedRate = 3;
  const before = h.bloodVolume;
  h.handleBlood(1);
  assert.equal(h.bleedRate, 2.5);
  assert.equal(h.bloodVolume, before - 2.5, "lost 2.5 units");
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/effect/decal/cleanable/blood/drip")), "dripped on the floor");

  // badly bruised limbs keep bleeding
  h.bleedRate = 0;
  h.applyDamage(40, "brute", "chest");
  h.handleBlood(1);
  assert.ok(Math.abs(h.bleedRate - 40 * 0.013) < 0.01, `bruised chest bleeds (${h.bleedRate})`);

  // a bandage stops it for a while
  h.suppressBloodloss(600);
  const v = h.bloodVolume;
  h.handleBlood(1);
  assert.ok(h.bloodVolume >= v, "no loss while bandaged");

  // vein threading quarters what's lost
  h.bleedsuppress = false;
  h.physiology.bleedMod = 0.25;
  const w = h.bloodVolume;
  h.bleed(4);
  assert.equal(h.bloodVolume, w - 1);
  h.physiology.bleedMod = 1;

  // regeneration costs food
  h.adjustBruteLoss(-h.getBruteLoss());
  h.bleedRate = 0;
  h.bloodVolume = 400;
  h.nutrition = 400;
  h.handleBlood(1);
  assert.equal(h.bloodVolume, 400 + 0.5 * 0.8);
  assert.ok(h.nutrition < 400);

  // NOBLOOD species never bleed
  h.setSpecies("skeleton");
  h.bleedRate = 5;
  h.handleBlood(1);
  assert.equal(h.bleedRate, 0);
  h.setSpecies("human");

  // overeating for long enough makes you fat; lipoplasty's can_start checks for it
  h.nutrition = 700;
  for (let i = 0; i < 101; i++) h.species.handleDigestion(h);
  assert.ok(h.hasTrait(Trait.Fat), "fat");
  h.nutrition = 100;
  for (let i = 0; i < 6; i++) h.species.handleDigestion(h);
  assert.ok(!h.hasTrait(Trait.Fat), "fit again");
});
