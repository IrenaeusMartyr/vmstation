// Fire alarms and firelocks (firealarm.dm, firedoor.dm, area firealert/firereset/ModifyFiredoors)
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

test("fire alarms and firelocks", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { FireAlarm, firereset } = await import("../src/game/atmos/firealarm");
  const { Firedoor, CONSTRUCTION_PANEL_OPEN } = await import("../src/game/machinery/doors");
  const { Light } = await import("../src/game/machinery/lights");
  await bootGame();

  // Nothing is shut at roundstart
  const all = [...world.instancesOf(Firedoor)].filter((d: any) => d.z === world.stationZ);
  assert.ok(all.filter((d: any) => d.density).length <= 4, "firelocks start open");

  // A powered alarm whose area has firelocks
  const alarm = [...world.instancesOf(FireAlarm)].find((a: any) => a.z === world.stationZ && a.isOperational() && (a.getTurf().area.firedoors?.size ?? 0) > 0) as any;
  assert.ok(alarm, "an alarm with firelocks");
  const area = alarm.getTurf().area;
  const doors = [...area.firedoors] as any[];
  const user = world.spawn<any>("/mob/living/carbon/human", alarm.getTurf());
  user.toChat = () => {};
  user.doAfter = async () => true;
  user.doMob = async () => true;

  // Pull it: the area alarms, the firelocks shut, the lights go red
  alarm.attackHand(user);
  assert.equal(area.fireAlarm, true);
  await wait(1500);
  assert.ok(doors.filter((d) => !d.welded).every((d) => d.density), "the area's firelocks shut");
  const light = area.turfs.flatMap((t: any) => t.contents).find((c: any) => c instanceof Light && c.on) as any;
  if (light) assert.equal(light.lightColor, "#FF3232", "emergency lighting");
  assert.ok(alarm.buildOverlays().some((o: any) => o.state === "fire_on"), "the alarm shows it");

  // Pry one open; the area shuts it again on its next sweep
  const pried = doors.find((d) => !d.welded);
  pried.tryToCrowbar(world.spawn<any>("/obj/item/crowbar", user.getTurf()), user);
  await wait(1500);
  assert.equal(pried.density, false, "pried open");
  area.firedoorsLastClosedOn = -1000;
  const { SSobj } = await import("../src/controllers/subsystems");
  SSobj.fire();
  await wait(1500);
  assert.equal(pried.density, true, "shut again by the area");

  // Reset: they open, unless a neighbouring area is also burning
  alarm.attackHand(user);
  assert.equal(area.fireAlarm, false);
  await wait(1500);
  assert.ok(doors.filter((d) => [...d.affectingAreas].every((a: any) => !a.fireAlarm)).every((d) => !d.density), "open again");
  firereset(area, null);

  // A fire on its tile sets it off; an emagged one doesn't notice
  alarm.lastAlarm = -Infinity;
  alarm.temperatureExpose(null, 1000, 2500);
  assert.equal(area.fireAlarm, true, "fire detected");
  alarm.attackHand(user);
  alarm.lastAlarm = -Infinity;
  alarm.emagAct(user);
  alarm.temperatureExpose(null, 1000, 2500);
  assert.equal(area.fireAlarm, false, "emagged: thermal sensors off");
  await wait(1500);

  // Firelock deconstruction: weld, unscrew the bolt locks, unwrench, then build it back
  const lvl = world.loadSpaceLevel("firelock test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const fd = world.spawn<any>("/obj/machinery/door/firedoor/closed", at(5, 5));
  user.forceMove(at(5, 4));
  const welder = world.spawn<any>("/obj/item/weldingtool", at(5, 4));
  welder.toolStartCheck = () => true;
  welder.useTool = async () => true;
  await fd.tryToWeld(welder, user);
  assert.ok(fd.welded && fd.buildOverlays().some((o: any) => o.state === "welded"), "welded");
  const wrench = world.spawn<any>("/obj/item/wrench", at(5, 4));
  wrench.useTool = async () => true;
  await fd.attackBy(wrench, user);
  assert.ok(!fd.destroyed, "the bolt locks hold it");
  await fd.attackBy(world.spawn<any>("/obj/item/screwdriver", at(5, 4)), user);
  assert.equal(fd.boltslocked, false);
  await fd.attackBy(wrench, user);
  const frame = at(5, 5).contents.find((c: any) => c.isType("/obj/structure/firelock_frame")) as any;
  assert.ok(fd.destroyed && frame && frame.constructionStep === CONSTRUCTION_PANEL_OPEN, "a frame left behind");
  await frame.attackBy(wrench, user);
  assert.ok(at(5, 5).contents.some((c: any) => c instanceof Firedoor), "bolted back into a firelock");

  // Edge firelocks only block their side
  const edge = world.spawn<any>("/obj/machinery/door/firedoor/border_only/closed", at(2, 2), { dir: 1 });
  edge.dir = 1;
  const walker = world.spawn<any>("/mob/living/carbon/human", at(2, 2));
  assert.equal(edge.checkExit(walker, at(2, 3)), false, "blocks north");
  assert.equal(edge.checkExit(walker, at(3, 2)), true, "not east");

  // Fire alarm frames build up from an empty casing
  const fa = world.spawn<any>("/obj/machinery/firealarm", at(8, 8));
  Object.assign(fa, { buildstage: 0, panelOpen: true });
  const board = world.spawn<any>("/obj/item/electronics/firealarm", at(8, 8));
  user.putInHands(board);
  await fa.attackBy(board, user);
  const coil = world.spawn<any>("/obj/item/stack/cable_coil", at(8, 8));
  coil.amount = 10;
  await fa.attackBy(coil, user);
  fa.screwdriverAct(user, world.spawn<any>("/obj/item/screwdriver", at(8, 8)));
  assert.ok(fa.buildstage === 2 && !fa.panelOpen, "built");
});
