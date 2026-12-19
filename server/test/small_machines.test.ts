// Status displays, meters, iv drips + blood packs
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("status displays, meters, iv drips", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { StatusDisplay } = await import("../src/game/machinery/status_display");
  const { Meter } = await import("../src/game/atmos/meter");
  const { IVDrip, BloodPack } = await import("../src/game/medical/ivdrip");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  await bootGame();
  // Evac display counts down once the shuttle is called
  const sd = [...world.atoms.values()].find((a) => a instanceof StatusDisplay && a.isType("/obj/machinery/status_display/evac")) as any;
  assert.ok(sd, "mapped evac display");
  sd.stat = 0;
  sd.process();
  assert.equal(sd.maptext, null, "blank when idle");
  SSshuttle.request(null, "", false);
  sd.process();
  assert.ok(String(sd.maptext).includes("-ETA-"), `shows ETA (${sd.maptext})`);
  // meters on the map found their pipe
  const meters = [...world.atoms.values()].filter((a) => a instanceof Meter) as any[];
  const working = meters.filter((m) => m.target);
  console.log("meters", meters.length, "attached", working.length);
  assert.ok(working.length > 0 && working.length >= meters.length * 0.8, "meters attached to pipes");
  working[0].stat = 0;
  working[0].processAtmos();
  assert.notEqual(working[0].iconState, "meterX");
  // Blood
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const doc = world.spawn<any>("/mob/living/carbon/human", floor);
  h.bloodType = "A+";
  h.bloodVolume = 300;
  const pack = world.spawn<any>("/obj/item/reagent_containers/blood/OMinus", floor);
  assert.ok(pack instanceof BloodPack);
  assert.equal(pack.name, "blood pack - O-");
  assert.equal(pack.reagents.total, 200);
  const drip = world.spawn<any>("/obj/machinery/iv_drip", floor);
  assert.ok(drip instanceof IVDrip);
  doc.putInHand(pack, doc.activeHand);
  drip.attackBy(pack, doc);
  assert.equal(drip.beaker, pack);
  drip.mouseDragTo(h, doc);
  assert.equal(drip.attached, h);
  for (let i = 0; i < 5; i++) drip.process();
  assert.equal(h.bloodVolume, 350, "O- into A+ works, 10u a tick");
  assert.equal(pack.reagents.total, 150);
  // Wrong type poisons
  const bad = world.spawn<any>("/obj/item/reagent_containers/blood/BPlus", floor);
  drip.beaker = bad; bad.forceMove(drip);
  drip.process();
  assert.ok(h.reagents.has("/datum/reagent/toxin"), "b+ into a+ is toxic");
  // Walk away: needle rips out
  h.forceMove(world.turfAt(floor.x + 5, floor.y, floor.z));
  drip.process();
  assert.equal(drip.attached, null);
});
