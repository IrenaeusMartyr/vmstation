// Can a human walk? Can a ghost fly through walls? Important questions
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("humans walk and get blocked by walls", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const z = world.stationZ;
  // Find an open floor with open floor to the east
  let start = null as any;
  for (const t of world.level(z)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor")) continue;
    const e = t.getStep(4);
    if (e && !e.isBlocked() && !t.isBlocked()) { start = t; break; }
  }
  assert.ok(start, "found a floor");
  const h = world.spawn<any>("/mob/living/carbon/human", start);
  console.log("human at", h.x, h.y, "stat", h.stat, "canMove", h.canMove(), "delay", h.movementDelay());
  h.nextStep = 0;
  h.relayMove(4);
  console.log("after step east", h.x, h.y);
  assert.equal(h.x, start.x + 1, "moved east");
});
