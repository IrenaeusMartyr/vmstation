// Storage limits from the original's ComponentInitialize blocks, and the rustle when you open or fill a bag
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("storage components and rustling", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("storage test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const duffel = world.spawn<any>("/obj/item/storage/backpack/duffelbag", at(2, 2));
  assert.equal(duffel.maxCombinedWClass, 30, "duffel bags hold more");
  assert.equal(duffel.storageSlots, 21, "the backpack's 21 slots carry down");
  const boh = world.spawn<any>("/obj/item/storage/backpack/holding", at(2, 2));
  assert.equal(boh.maxWClass, 6);
  const bio = world.spawn<any>("/obj/item/storage/bag/bio", at(2, 2));
  assert.ok(bio.canHold?.includes("/obj/item/slime_extract"));
  const sabre = world.spawn<any>("/obj/item/storage/belt/sabre", at(2, 2));
  assert.equal(sabre.rustleSound, false, "the sheath is quiet");

  const h = world.spawn<any>("/mob/living/carbon/human", at(3, 3));
  h.toChat = () => {};
  const sat = world.spawn<any>("/obj/item/storage/backpack/satchel", at(3, 3));
  h.putInHands(sat);
  const sounds: string[] = [];
  sat.playSound = (f: string) => sounds.push(f);
  sat.attackHand(h);
  assert.deepEqual(sounds, ["rustle"], "opening it rustles");
  const pen = world.spawn<any>("/obj/item/pen", at(3, 3));
  h.swapHand?.();
  h.putInHands(pen);
  sat.storageInsert(pen, h);
  assert.ok(sounds.length === 2 && pen.loc === sat, "and so does filling it");
  // put in by no one (handle_item_insertion() without a mob), nothing is said or heard
  const pen2 = world.spawn<any>("/obj/item/pen", at(3, 3));
  sat.storageInsert(pen2, null);
  assert.ok(sounds.length === 2 && pen2.loc === sat, "quietly");
  assert.ok(sat.altClick(h), "alt click opens it");
});
