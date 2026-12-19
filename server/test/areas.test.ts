// Areas (areas.dm, ai_monitored.dm, areas/holodeck.dm, areas/shuttles.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("areas", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { teleportLocs, POWER_EQUIP } = await import("../src/engine/area");
  await bootGame();
  const lvl = world.loadSpaceLevel("area test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const intoArea = (T: any, A: any) => {
    T.area.turfs.splice(T.area.turfs.indexOf(T), 1);
    T.area = A;
    A.turfs.push(T);
  };

  // Teleport locations, Z to A
  const names = [...teleportLocs().keys()];
  assert.ok(names.length > 2);
  assert.deepEqual(names, [...names].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? 1 : a.toLowerCase() > b.toLowerCase() ? -1 : 0)), "descending");

  // Space is never powered
  assert.equal(world.getArea("/area/space").powered(POWER_EQUIP), false);

  // Plating built on a shuttle gets a skipover under it
  const shuttle = world.getArea("/area/shuttle/escape");
  intoArea(at(3, 3), shuttle);
  const T = at(3, 3).changeTurf("/turf/open/space");
  const built = T.placeOnTop("/turf/open/floor/plating");
  assert.ok(built.isType("/turf/open/floor/plating"));
  assert.ok((built.baseturfs as string[]).includes("/turf/baseturf_skipover/shuttle"), String(built.baseturfs));
  // Not off a shuttle
  const T2 = at(5, 5).changeTurf("/turf/open/space");
  const built2 = T2.placeOnTop("/turf/open/floor/plating");
  assert.ok(!String(built2.baseturfs).includes("skipover"));

  // The holodeck runs off its computer's area
  const holo = world.getArea("/area/holodeck/rec_center");
  const { HolodeckArea } = await import("../src/game/machinery/holodeck");
  assert.ok(holo instanceof HolodeckArea);
  const linked = (holo as any).linked;
  if (linked) {
    const A = linked.getTurf().area;
    assert.equal(holo.powered(POWER_EQUIP), A.powered(POWER_EQUIP));
  } else assert.equal(holo.powered(POWER_EQUIP), false, "no computer, no power");

  // An AI monitored area: the first motion camera hears of everyone coming and going
  const { AIMonitoredArea, Camera } = await import("../src/game/machinery/camera");
  const armory = world.getArea("/area/ai_monitored/security/armory") as any;
  assert.ok(armory instanceof AIMonitoredArea);
  intoArea(at(10, 10), armory);
  const cam = world.spawn<any>("/obj/machinery/camera/motion", at(10, 10));
  assert.ok(cam instanceof Camera && cam.isMotion());
  armory.motioncameras.add(cam);
  cam.areaMotion = armory;
  const intruder = world.spawn<any>("/mob/living/carbon/human", at(12, 12));
  intruder.forceMove(at(10, 10));
  assert.ok(armory.motionTargets.has(intruder), "spotted coming in");
  intruder.forceMove(at(12, 12));
  assert.ok(!armory.motionTargets.has(intruder), "lost going out");

  // A burglar alarm only reaches silicons
  const { burglarAlert } = await import("../src/game/atmos/firealarm");
  const borg = world.spawn<any>("/mob/living/silicon/robot", at(15, 15));
  let borgAlarms = 0;
  borg.triggerAlarm = () => (borgAlarms++, true);
  const { alertConsoles } = await import("../src/game/machinery/monitors") as any;
  const consoleCalls: string[] = [];
  const fake = { triggerAlarm: (c: string) => consoleCalls.push(c), cancelAlarm: () => {} };
  alertConsoles?.add?.(fake);
  burglarAlert(armory, null);
  assert.equal(borgAlarms, 1);
  assert.ok(!consoleCalls.includes("Burglar"), "not on the alert consoles");
  assert.ok(armory.fireAlarm, "the alarm lights go up");
});
