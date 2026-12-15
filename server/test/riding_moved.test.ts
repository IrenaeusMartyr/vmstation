// riding.dm against vehicles: vehicle_moved() re-facing the riders and re-layering the vehicle however it moved,
// handle_vehicle_layer() overriding the default only with a true layer, and handle_vehicle_offsets() leaving riders
// where they are for a direction their offsets leave out
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("riding moved", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)) && free(t.getStep(1)));
  const atv = world.spawn<any>("/obj/vehicle/ridden/atv", here);
  const rider = world.spawn<any>("/mob/living/carbon/human", here);
  assert.ok(atv.buckleMob(rider, false, false), "riding");
  atv.dir = 2;
  atv.handleLayer();
  const south = atv.layer;
  // pushed east: the rider turns with it and the layer follows
  atv.step(4);
  assert.equal(atv.dir, 4);
  assert.equal(rider.dir, 4, "rider faces east");
  assert.notEqual(atv.layer, south, "re-layered");
  // a null layer keeps the default
  atv.dirLayers[1] = null;
  atv.dir = 1;
  atv.layer = 99;
  atv.handleLayer();
  assert.equal(atv.layer, 3, "OBJ_LAYER default for north");
  // offsets missing a direction leave the rider be
  atv.ridingOffsets = { "1": { north: [5, 7] } };
  atv.dir = 1;
  atv.handleOffsets();
  assert.ok(rider.pixelX === 5 && rider.pixelY === 7, "north offsets");
  atv.dir = 4;
  atv.handleOffsets();
  assert.ok(rider.pixelX === 5 && rider.pixelY === 7, "kept for east");
  atv.unbuckleMob(rider);
  assert.ok(rider.pixelX === 0 && rider.pixelY === 0, "restore_position");
});
