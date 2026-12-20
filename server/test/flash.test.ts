// The flash (assembly/flash.dm): a targeted flash blinds and stuns, sunglasses stop it, an area flash confuses
// those around, cyborgs' sensors overload, and heavy use burns the bulb out
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("flash", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  world.time = 10000000;
  const lvl = world.loadSpaceLevel("flash test", "space", 12, 12, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const sec = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  const perp = world.spawn<any>("/mob/living/carbon/human", at(6, 5));
  const flash = world.spawn<any>("/obj/item/assembly/flash/handheld", at(5, 5));
  sec.putInHands(flash);
  flash.attack(perp, sec);
  assert.ok(perp.paralyzedUntil > world.time + 7000, "blinded and down");
  assert.ok(perp.confused > 0, "confused");

  const shaded = world.spawn<any>("/mob/living/carbon/human", at(4, 5));
  shaded.equipToSlot(world.spawn<any>("/obj/item/clothing/glasses/sunglasses", at(4, 5)), "glasses", true);
  world.time += 10000;
  flash.attack(shaded, sec);
  assert.ok(!(shaded.paralyzedUntil > world.time), "sunglasses");

  // An area flash: confusion, but no stun
  const bystander = world.spawn<any>("/mob/living/carbon/human", at(5, 7));
  world.time += 10000;
  flash.attackSelf(sec);
  assert.ok(bystander.confused > 0 && !(bystander.paralyzedUntil > world.time), "dazzled");

  // A cyborg's sensors overload
  const borg = world.spawn<any>("/mob/living/silicon/robot", at(6, 6));
  world.time += 10000;
  flash.attack(borg, sec);
  assert.ok(borg.paralyzedUntil > world.time, "overloaded");

  // Hammered without rest, it burns out
  for (let i = 0; i < 60 && !flash.burntOut; i++) flash.tryUseFlash();
  assert.ok(flash.burntOut, "burnt out");
  assert.equal(flash.tryUseFlash(), false);
});
