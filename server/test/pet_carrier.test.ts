// The pet carrier: loading small animals, the door and lock, climbing and breaking out
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("pet carrier", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("carrier test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const chat: string[] = [];
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = (m: string) => chat.push(m);
  h.doAfter = async () => true;
  h.doMob = async () => true;
  const carrier = world.spawn<any>("/obj/item/pet_carrier", at(5, 5));
  h.putInHands(carrier);

  const mouse = world.spawn<any>("/mob/living/simple_animal/mouse", at(6, 5));
  mouse.doAfter = async () => true;
  mouse.doMob = async () => true;
  mouse.toChat = () => {};
  assert.ok(mouse.mobSize <= 1, `mice are small (${mouse.mobSize})`);
  await carrier.attack(mouse, h);
  assert.equal(mouse.loc, carrier, "mouse loaded");
  // People don't fit
  const other = world.spawn<any>("/mob/living/carbon/human", at(6, 6));
  await carrier.attack(other, h);
  assert.ok(chat.some((m) => m.includes("do not fit")), "humans refused");
  assert.notEqual(other.loc, carrier);

  // Close and lock it; the mouse fumbles the latch open
  carrier.attackSelf(h);
  assert.ok(!carrier.open && carrier.iconState === "pet_carrier_occupied");
  carrier.altClick(h);
  assert.ok(carrier.locked, "locked");
  carrier.attackSelf(h);
  assert.ok(!carrier.open, "a locked door stays shut");
  mouse.client = { queueHud() {} };
  await carrier.containerResist(mouse);
  assert.ok(!carrier.locked && mouse.loc === carrier, "lock popped, still inside");
  // Unlocked: moving pushes the door open, moving again climbs out
  carrier.relaymove(mouse, 1);
  assert.ok(carrier.open, "door pushed open");
  carrier.relaymove(mouse, 1);
  assert.ok(mouse.loc?.isTurf(), "climbed out");

  // Unloading onto the floor
  await carrier.attack(mouse, h);
  assert.equal(mouse.loc, carrier);
  assert.ok(carrier.mouseDragTo(at(5, 6), h), "unloaded");
  assert.equal(mouse.loc, at(5, 6));
});
