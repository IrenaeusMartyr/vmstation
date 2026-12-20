// The small door files: unpowered.dm (locked, it ignores bumps, tools and emags), passworddoor.dm (the right word
// typed in, or said nearby for the voice ones) and alarmlock.dm (open at start, shut by a severe air alarm in its area)
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("unpowered, password and alarm-lock doors", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const { SSradio, Signal, FREQ_ATMOS_ALARMS } = await import("../src/game/radio_frequency");
  const { NOPOWER } = await import("../src/game/machinery/machinery");
  await bootGame();
  const lvl = world.loadSpaceLevel("door types", "space", 12, 12, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 4));

  const U = world.spawn<any>("/obj/machinery/door/unpowered/shuttle", at(2, 2));
  U.locked = true;
  assert.equal(U.emagAct(h), false);
  U.bumpedBy(h);
  await wait(800);
  assert.ok(U.density, "locked: bumping does nothing");
  U.locked = false;
  h.lastBumped = -100;
  U.bumpedBy(h);
  await wait(1200);
  assert.ok(!U.density, "unlocked, it opens");

  const P = world.spawn<any>("/obj/machinery/door/password", at(5, 5));
  assert.equal(P.iconState, "closed");
  prompts.text = async () => "Hunter2";
  P.attackHand(h);
  await wait(800);
  assert.ok(P.density, "wrong password");
  prompts.text = async () => "Swordfish";
  P.attackHand(h);
  await wait(1200);
  assert.ok(!P.density && P.iconState === "open", "right password");

  const V = world.spawn<any>("/obj/machinery/door/password/voice", at(8, 5));
  world.events.emit("hear", h, "open up, swordfish", "", "say", 7, h);
  await wait(300);
  assert.ok(V.density, "it's case sensitive");
  world.events.emit("hear", h, "Swordfish!", "", "say", 7, h);
  await wait(1200);
  assert.ok(!V.density, "heard it");

  const A = world.spawn<any>("/obj/machinery/door/airlock/alarmlock", at(10, 10));
  A.stat &= ~NOPOWER;
  await wait(1500);
  const zone = A.getTurf().area.name;
  A.hasPower = () => true;
  A.open(2);
  await wait(1500);
  assert.ok(!A.density, "open");
  SSradio.returnFrequency(FREQ_ATMOS_ALARMS).postSignal(h, new Signal({ zone, type: "Atmospheric", alert: "severe" }), null, -1);
  await wait(1500);
  assert.ok(A.density && A.autoclose, "severe: shut");
  SSradio.returnFrequency(FREQ_ATMOS_ALARMS).postSignal(h, new Signal({ zone, type: "Atmospheric", alert: "clear" }), null, -1);
  await wait(1500);
  assert.ok(!A.density && !A.autoclose, "clear: open again");
});
