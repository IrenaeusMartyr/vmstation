// Fancy packs come full; cigarette packs hand you a smoke; empty boxes fold flat
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("fancy packs and boxes", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("box test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = () => {};

  const donuts = world.spawn<any>("/obj/item/storage/fancy/donut_box", at(5, 5));
  assert.equal(donuts.contents.length, 6, "a dozen... well, six donuts");
  // Donut boxes start open (fancy_open = TRUE), showing the count
  assert.equal(donuts.iconState, "donutbox6");
  donuts.attackSelf(h);
  assert.equal(donuts.iconState, "donutbox", "closed");
  assert.equal(world.spawn<any>("/obj/item/storage/fancy/egg_box", at(5, 5)).contents.length, 12, "eggs");

  const pack = world.spawn<any>("/obj/item/storage/fancy/cigarettes", at(5, 5));
  assert.equal(pack.contents.length, 6, "six cigarettes");
  h.putInHands(pack);
  pack.altClick(h);
  assert.equal(pack.contents.length, 5, "pulled one out");
  assert.ok(h.held.some((i: any) => i?.isType("/obj/item/clothing/mask/cigarette")), "into a hand");
  pack.attack(h, h);
  assert.ok(h.slots.wear_mask?.isType("/obj/item/clothing/mask/cigarette"), "straight into the mouth");
  assert.ok(pack.overlays.some((o: any) => o.state === "cigarette_1"), "open pack shows its cigarettes");

  // Boxes show their illustration and fold when empty
  const box = world.spawn<any>("/obj/item/storage/box", at(5, 5));
  assert.ok(box.overlays.some((o: any) => o.state === "writing"), "illustration");
  h.dropItem(h.getActiveHeld());
  h.putInHands(box);
  box.attackSelf(h);
  assert.ok(box.destroyed, "folded");
  assert.ok(h.held.some((i: any) => i?.isType("/obj/item/stack/sheet/cardboard")), "cardboard in hand");
  const full = world.spawn<any>("/obj/item/storage/box/beakers", at(5, 5));
  full.attackSelf(h);
  assert.ok(!full.destroyed, "won't fold with things inside");

  // Boxes filled from a var
  assert.equal(world.spawn<any>("/obj/item/storage/box/monkeycubes", at(5, 5)).contents.length, 5, "monkey cubes");
  const pair = world.spawn<any>("/obj/item/storage/box/pinpointer_pairs", at(5, 5));
  const [a, b] = pair.contents;
  assert.equal(a.otherPair, b, "paired");
  a.scanForTarget();
  assert.equal(a.tracked, b, "points at its twin");
});
