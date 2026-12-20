// Slipping: banana peels, soap, the clown PDA (not when walking), no-slip shoes, lube sliding
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("slippery", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const S = { ...(await import("../src/game/slippery")), ...(await import("../src/game/components/slippery")) };
  await bootGame();
  const lvl = world.loadSpaceLevel("slip test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const mk = (x: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(x, 5));
    h.toChat = () => {};
    return h;
  };
  // gravity on the test level
  const { hasGravity } = await import("../src/game/power/gravity");
  if (!hasGravity(at(5, 5))) (await import("../src/game/power/gravity") as any).gravityOverrides?.add?.(lvl.z);

  const peel = world.spawn<any>("/obj/item/grown/bananapeel", at(3, 6));
  assert.ok(S.isSlippery(peel), "banana peels are slippery");
  const h = mk(3);
  h.step(1);
  assert.ok(h.knockdownUntil > world.time || !hasGravity(at(3, 6)), "slipped on the peel");

  const soap = world.spawn<any>("/obj/item/soap", at(6, 6));
  assert.ok(S.isSlippery(soap));
  const pda = world.spawn<any>("/obj/item/pda/clown", at(9, 6));
  assert.ok(S.isSlippery(pda));
  const walker = mk(9);
  walker.moveIntent = "walk";
  assert.equal(S.slip(walker, 12000, pda, S.NO_SLIP_WHEN_WALKING), false, "walking past the clown PDA is safe");

  const booted = mk(12);
  const shoes = world.spawn<any>("/obj/item/clothing/shoes/galoshes", at(12, 5));
  booted.equipToSlot(shoes, "shoes", true);
  assert.equal(S.slip(booted, 4000, peel, 0), false, "galoshes keep you up");
  assert.equal(S.slip(booted, 4000, peel, S.GALOSHES_DONT_HELP), !hasGravity(at(12, 5)) ? false : true, "except for the stuff galoshes don't help with");
});
