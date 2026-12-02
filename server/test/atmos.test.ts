// Space is cold and empty. if this test passes, so is your room after you breach it
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("rooms vent into space and people take pressure damage", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSair, airOf } = await import("../src/game/atmos/air");
  const { Master } = await import("../src/controllers/master");
  await bootGame();
  const z = world.stationZ;
  // Sealed room stays ~1 atm
  let floor: any = null;
  for (const t of world.level(z)!.turfs) if (t && t.isType("/turf/open/floor/plasteel") && airOf(t)) { floor = t; break; }
  assert.ok(floor);
  for (let i = 0; i < 20; i++) Master.tick();
  const p0 = airOf(floor)!.pressure();
  console.log("initial pressure", p0.toFixed(1));
  assert.ok(p0 > 95 && p0 < 110, "normal air at roundstart");
  // Breach: turn the floor next to it into space
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const hole = floor.getStep(4)?.isType("/turf/open") ? floor.getStep(4) : floor.getStep(1);
  hole.changeTurf("/turf/open/space");
  for (let i = 0; i < 60; i++) Master.tick();
  const p1 = airOf(floor)!.pressure();
  console.log("pressure after breach", p1.toFixed(1), "active turfs", SSair.activeTurfs.size);
  assert.ok(p1 < p0 * 0.5, "room vented");
  for (let i = 0; i < 3; i++) h.life(2);
  console.log("human brute after life ticks", h.getBruteLoss(), "oxy", h.oxyLoss, "bodytemp", h.bodytemperature.toFixed(1));
  assert.ok(h.getBruteLoss() > 0 || h.oxyLoss > 0, "took damage in vacuum");
});
