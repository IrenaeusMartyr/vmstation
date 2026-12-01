// Command headsets: alt-click for high-volume mode; ordinary headsets don't have it
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("headset loud mode", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("radio test", "space", 10, 10, []);
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = () => {};
  const cap = world.spawn<any>("/obj/item/radio/headset/heads/captain", at(5, 5));
  h.putInHands(cap);
  cap.altClick(h);
  assert.ok(cap.useCommand, "loud");
  cap.altClick(h);
  assert.ok(!cap.useCommand, "quiet again");
  const plain = world.spawn<any>("/obj/item/radio/headset", at(5, 5));
  plain.altClick(h);
  assert.ok(!plain.useCommand, "no command mode on a plain headset");
});
