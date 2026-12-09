// Human inventory against inventory.dm: a straightjacket put on stops its wearer pulling, and taken off drops whatever
// they're holding, as the original does on unequipping a restraining suit
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("straightjacket", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)));
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  const crate = world.spawn<any>("/obj/item/toy/plush/carpplushie", here.getStep(4));
  H.startPulling(crate);
  assert.equal(H.pulling, crate, "pulling");
  const jacket = world.spawn<any>("/obj/item/clothing/suit/straight_jacket", null);
  assert.ok(jacket.breakouttime > 0);
  assert.ok(H.equipToSlot(jacket, "wear_suit", true), "on");
  assert.ok(!H.pulling && H.restrained(), "no pulling in a straightjacket");
  const thing = world.spawn<any>("/obj/item/screwdriver", null);
  H.putInHands(thing);
  H.unequip(jacket, true);
  assert.ok(!H.isHolding(thing) && thing.loc === here, "the held item dropped as it comes off");
});
