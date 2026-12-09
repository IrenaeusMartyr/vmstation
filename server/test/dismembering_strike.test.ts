// dismembering_strike() against carbon_defense.dm: a limb destroyer (the viscerator, aliens) with no player goes for the
// most hurt arm or leg and takes it off once it's at its limit; anything else bites where it bites
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("dismembering strike", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)));
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  H.toChat = () => {};
  const V = world.spawn<any>("/mob/living/simple_animal/hostile/viscerator", here.getStep(4));
  assert.equal(V.limbDestroyer, 1, "a limb destroyer");
  // the most hurt limb is the one it goes for
  const leg = H.getBodypart("l_leg");
  leg.receiveDamage(10, 0);
  assert.equal(H.dismemberingStrike(V, "chest"), "l_leg", "the hurt leg");
  // at its limit, it comes off
  leg.receiveDamage(leg.maxDamage, 0);
  const r = Math.random;
  Math.random = () => 0.99;
  H.attackAnimal(V);
  Math.random = r;
  assert.ok(!H.getBodypart("l_leg"), "cut off");
  // a carp isn't one
  const carp = world.spawn<any>("/mob/living/simple_animal/hostile/carp", here.getStep(4));
  assert.equal(H.dismemberingStrike(carp, "chest"), "chest", "just bites");
  // an alien is
  const alien = world.spawn<any>("/mob/living/carbon/alien/humanoid/drone", here.getStep(4));
  assert.equal(alien.limbDestroyer, 1, "aliens too");
});
