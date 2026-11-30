// Marker beacons (marker_beacons.dm): placing, colours and picking them back up
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("marker beacons", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    const air = (t as any)?.air;
    if (t && t.isType("/turf/open/floor") && t.area.isType("/area/hallway") && !t.density && air && air.pressure() > 90 && air.pressure() < 120 && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  }
  const user = world.spawn<any>("/mob/living/carbon/human", floor);
  const stack = world.spawn<any>("/obj/item/stack/marker_beacon/ten", floor);
  assert.equal(stack.amount, 10);
  user.putInHands(stack);
  stack.pickedColor = "Teal";
  stack.attackSelf(user);
  const beacon = floor.contents.find((c: any) => c.isType("/obj/structure/marker_beacon"));
  assert.ok(beacon, "placed");
  assert.equal(stack.amount, 9);
  assert.equal(beacon.iconState, "markerteal-on");
  assert.equal(beacon.lightColor.toUpperCase(), "#40CEFF");
  assert.ok(beacon.lightRange > 0);
  stack.attackSelf(user);
  assert.equal(stack.amount, 9, "one per tile");
  // Random settles on a real colour
  const r = world.spawn<any>("/obj/structure/marker_beacon", null);
  assert.ok(r.pickedColor && r.pickedColor !== "Random");
  r.qdel();
  // Pick it back up with the stack
  beacon.attackBy(stack, user);
  for (let i = 0; i < 400 && !beacon.destroyed; i++) {
    Master.tick();
    await new Promise((res) => setTimeout(res, 5));
  }
  assert.ok(beacon.destroyed, "picked up");
  assert.equal(stack.amount, 10);
});
