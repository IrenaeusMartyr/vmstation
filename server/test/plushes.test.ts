// Plushies (plushes.dm): kiss, marry, plush Jr; stuffing and hidden grenades
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("plushies", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const kid = world.spawn<any>("/mob/living/carbon/human", floor);
  const a = world.spawn<any>("/obj/item/toy/plush/carpplushie", floor);
  const b = world.spawn<any>("/obj/item/toy/plush/lizardplushie", floor);
  const realRandom = Math.random;
  Math.random = () => 0.1;
  a.love(b, kid);
  assert.equal(a.lover, b, "they kissed");
  a.love(b, kid);
  assert.equal(a.partner, b, "married");
  a.love(b, kid);
  Math.random = realRandom;
  assert.ok(a.plushChild, "a little one");
  assert.match(a.plushChild.name, /Jr$/);
  // Stuffing out, grenade in
  const knife = world.spawn<any>("/obj/item/kitchen/knife", floor);
  kid.putInHand(knife, kid.activeHand);
  a.attackBy(knife, kid);
  assert.equal(a.stuffed, false, "stuffing ripped out");
  kid.unequip(knife, true);
  const nade = world.spawn<any>("/obj/item/grenade/flashbang", floor);
  kid.putInHand(nade, kid.activeHand);
  a.attackBy(nade, kid);
  assert.equal(a.grenade, nade, "a nasty surprise inside");
});
