// The twenty-eighth round: every timer, cooldown, delay and wait on game time (world.time), as in the original, and
// the night shift gone
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("twenty-eighth round: game time", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { globalProc, deltimer, timeleft, sleep, TimerFlag } = await import("../src/engine/datum");
  const { Master } = await import("../src/controllers/master");
  const { SSevents } = await import("../src/game/events/events");
  const { passTime } = await import("./helpers/game_time");
  const { stationTimeTimestamp } = await import("../src/game/util");
  await bootGame();

  // ---- SStimer ----
  assert.ok(Master.subsystems.some((s) => s.name === "Timer"), "timers have a subsystem of their own");
  const ran: string[] = [];
  globalProc.addTimer(() => ran.push("a"), 5);
  globalProc.addTimer(() => ran.push("b"), 5);
  globalProc.addTimer(() => ran.push("c"), 2);
  assert.deepEqual(ran, [], "nothing runs before its time");
  await passTime(5);
  assert.deepEqual(ran, ["c", "a", "b"], "due timers run by world.time, those due together in the order they were made");

  let loops = 0;
  const loop = globalProc.addTimer(() => loops++, 2, TimerFlag.Loop | TimerFlag.Stoppable);
  await passTime(10);
  assert.ok(loops >= 5, "a looping timer comes round every two deciseconds");
  deltimer(loop);
  const stopped = loops;
  await passTime(10);
  assert.equal(loops, stopped, "and stops when deleted");

  const long = globalProc.addTimer(() => {}, 100, TimerFlag.Stoppable);
  const left = timeleft(long)!;
  assert.ok(left > 99 && left <= 100, "timeleft() is in deciseconds of game time");
  deltimer(long);

  let woke = false;
  void sleep(10).then(() => (woke = true));
  await new Promise((r) => setImmediate(r));
  assert.equal(woke, false, "sleep() waits for game time to pass");
  await passTime(10);
  assert.equal(woke, true, "and wakes once it has");

  // ---- cooldowns and delays ----
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density));
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  H.paralyze(20);
  assert.equal(H.paralyzedUntil - world.time, 20, "a stun runs to a world.time");
  H.changeNextMove(8);
  assert.equal(H.nextMove - world.time, 8 * H.nextMoveModifier, "the click cooldown too");
  H.paralyzedUntil = 0;
  const tool = world.spawn<any>("/obj/item/screwdriver", here);
  H.putInHands(tool);
  let done: boolean | null = null;
  void H.doAfter(10, null).then((r: boolean) => (done = r));
  H.tickDoAfters(world.time);
  assert.equal(done, null, "a do_after isn't over before its time");
  await passTime(10);
  H.tickDoAfters(world.time);
  await new Promise((r) => setImmediate(r));
  assert.equal(done, true, "and is once world.time reaches it");

  // ---- the second pass ----
  const flow = world.spawn<any>("/obj/machinery/computer/apc_control", here);
  flow.operator = H;
  flow.logActivity("checked logs");
  flow.emagged = true;
  flow.logActivity("checked APCs");
  const stamp = stationTimeTimestamp(world.time);
  assert.deepEqual(flow.logs, [`<b>(${stamp})</b> ${H.name} checked logs`, `<b>(${stamp})</b> [NULL OPERATOR] checked APCs`], "the power flow log is stamped with the station time");

  // ---- SSevents ----
  SSevents.resetFrequency();
  assert.deepEqual([SSevents.frequencyLower, SSevents.frequencyUpper], [1800, 6000], "random events every three to ten minutes, in deciseconds");
  SSevents.reschedule();
  const wait = SSevents.nextEvent - world.time;
  assert.ok(wait >= 1800 && wait <= 6000, "the next is picked for a world.time in that window");
  const wizard = SSevents.wizardMode;
  SSevents.summonEvents();
  assert.deepEqual([SSevents.frequencyLower, SSevents.frequencyUpper, SSevents.wizardMode], [600, 3000, !wizard], "Summon Events: every one to five minutes");
  SSevents.summonEvents();
  assert.deepEqual([SSevents.frequencyLower, SSevents.frequencyUpper], [600, 2400], "cast again, it intensifies");
  SSevents.toggleWizardmode();
  SSevents.resetFrequency();

  // ---- the Status tab: the server's clock, the game's, the station's and the time dilation, as mob/Stat() has them ----
  const { SSticker } = await import("../src/game/ticker");
  const lines = new Map(SSticker.statLines());
  assert.match(lines.get("Server Time") ?? "", /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/, "the server's clock");
  const [hh, mm, ss] = (lines.get("Round Time") ?? "").split(":").map(Number);
  assert.ok(Math.abs(hh * 3600 + mm * 60 + ss - Math.floor(world.time / 10)) <= 1, "worldtime2text(), the game's clock");
  assert.equal(lines.get("Station Time"), stationTimeTimestamp(world.time));
  assert.match(lines.get("Time Dilation") ?? "", /^-?\d+% AVG:\(-?\d+%, -?\d+%, -?\d+%\)$/);

  // ---- a ghost steps every tick, not every five seconds (its 50 ms step delay came over as 50 deciseconds) ----
  const ghost = world.spawn<any>("/mob/dead/observer", here);
  ghost.relayMove(4);
  assert.ok(ghost.nextStep - world.time <= 0.5, "the next step a tick away");

  // ---- the night shift ----
  assert.ok(!Master.subsystems.some((s) => /night/i.test(s.name)), "no night shift");
  const apc = world.spawn<any>("/obj/machinery/power/apc", here);
  assert.ok(!("nightshiftLights" in apc) && !("nightshiftLights" in (apc.uiData?.(H) ?? {})), "nor its switch on the APC");
});
