// Does the emergency shuttle actually show up and leave? The round depends on it
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("emergency shuttle loads, docks and leaves", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { docks } = await import("../src/game/shuttle/shuttle");
  await bootGame();
  console.log("shuttles", [...SSshuttle.shuttles.keys()], "docks", [...docks.keys()]);
  const em = SSshuttle.emergency!;
  assert.ok(em, "emergency shuttle loaded");
  console.log("emergency tiles", em.tiles.length, "at", em.x, em.y, em.z, "angle", em.angle);
  const before = em.turfs()[0];
  assert.ok(before.area.type.startsWith("/area/shuttle"), "shuttle area placed");
  SSshuttle.request(null, "", false);
  SSshuttle.timer = -1; // Skip the 10 minutes (a timer of 0 isn't running)
  SSshuttle.fire();
  console.log("mode", SSshuttle.mode, "now at", em.x, em.y, em.z, "angle", em.angle, "first turf area", em.turfs()[0]?.area.type);
  assert.equal(SSshuttle.mode, "docked");
  assert.equal(em.z, world.stationZ);
  // Ten seconds out the engines fire, then it leaves
  SSshuttle.timer = -1;
  SSshuttle.fire();
  assert.equal(SSshuttle.mode, "igniting");
  SSshuttle.fire();
  assert.equal(SSshuttle.mode, "escape");
  assert.equal(em.z, SSshuttle.transitZ);
});
