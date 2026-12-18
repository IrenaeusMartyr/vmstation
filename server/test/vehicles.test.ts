// Vehicles: hop on a wheelchair and roll. The secway wants its keys
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("vehicles", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
    const n = world.turfAt(t.x, t.y + 1, t.z);
    if (n && !n.density && !n.contents.some((c: any) => c.density)) { floor = t; break; }
  }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const chair = world.spawn<any>("/obj/vehicle/ridden/wheelchair", floor);
  chair.lastVehicleMove = -1000; // last_vehicle_move starts at 0, a step waiting out the delay from the round's start
  await chair.mouseDrop(h, h);
  assert.equal(h.buckledTo, chair);
  const y = h.y;
  h.relayMove(1);
  assert.equal(chair.y, y + 1, "chair moved");
  assert.equal(h.y, y + 1, "rider came along");
  assert.ok(chair.glideMs > 0 && h.glideMs === chair.glideMs, "and glides with it, not ahead of it");
  chair.unbuckleMob(h);
  const sw = world.spawn<any>("/obj/vehicle/ridden/secway", h.getTurf());
  await sw.mouseDrop(h, h);
  h.relayMove(2);
  assert.equal(sw.y, y + 1, "no keys no drive");
});
