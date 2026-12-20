// Brig cell timers against brigdoors.dm: linked by id to the cell's windoors, flashers and lockers within twenty
// tiles (broken without any), the presets and adjustments, starting shuts the doors and locks the lockers, the screen
// shows the cell and the time left, and running out opens everything again
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("brig timer", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { NOPOWER, BROKEN } = await import("../src/game/machinery/machinery");
  await bootGame();
  const lvl = world.loadSpaceLevel("brig test", "space", 12, 12, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

  const door = world.spawn<any>("/obj/machinery/door/window/brigdoor/security/cell/northleft", at(5, 5), { mapId: "Cell 1" });
  door.hasPower = () => true;
  const closet = world.spawn<any>("/obj/structure/closet/secure_closet/brig", at(3, 5), { mapId: "Cell 1" });
  const timer = world.spawn<any>("/obj/machinery/door_timer", at(5, 3), { mapId: "Cell 1" });
  timer.stat &= ~NOPOWER;
  assert.equal(timer.targets.length, 2, "the door and the locker");
  const lonely = world.spawn<any>("/obj/machinery/door_timer", at(10, 10), { mapId: "Cell 9" });
  assert.ok(lonely.stat & BROKEN, "nothing to run: broken");

  const officer = world.spawn<any>("/mob/living/carbon/human", at(5, 2));
  officer.hasUnlimitedAccess = () => true;
  timer.allowed = () => true;
  await door.open(2);
  assert.ok(!door.density);

  assert.equal(timer.uiAct(officer, "preset", { preset: "short" }), false, "changed");
  assert.equal(timer.timerDuration, 1200);
  timer.uiAct(officer, "time", { adjust: -600 });
  assert.equal(timer.timerDuration, 600);
  timer.uiAct(officer, "time", { adjust: 100000 });
  assert.equal(timer.timerDuration, 9000, "nine hundred seconds at most");
  timer.setTimer(20);
  assert.deepEqual(timer.uiData(), { seconds: 2, minutes: 0, timing: false, flash_charging: false });

  timer.uiAct(officer, "start", {});
  assert.ok(timer.timing);
  await wait(1300);
  assert.ok(door.density, "the cell door shut");
  assert.ok(closet.locked, "the locker locked");
  timer.process(1);
  assert.ok(String(timer.maptext).includes("CELL 1") && String(timer.maptext).includes("00:0"), String(timer.maptext));

  timer.activationTime = world.time - 2000;
  timer.process(1);
  assert.ok(!timer.timing && timer.timerDuration === 0, "ran out");
  await wait(1300);
  assert.ok(!door.density, "the cell door opened");
  assert.ok(!closet.locked, "the locker unlocked");
  assert.equal(timer.maptext, "");
});
