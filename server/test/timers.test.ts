// controllers/subsystem/timer.dm: addtimer() and its flags (unique, override, no hash wait, stoppable, loop),
// deltimer(), timeleft(), the tick-lag minimum, and timers dying with the datum they belong to; and the looping
// sound datum that runs on them
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("timers", async () => {
  const { Datum, TimerFlag, deltimer, timeleft, globalProc } = await import("../src/engine/datum");
  const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

  // A plain timer runs once, and returns no id to stop it by
  const a = new Datum();
  let runs = 0;
  assert.equal(a.addTimer(() => runs++, 50), null);
  await wait(80);
  assert.equal(runs, 1);

  // Unique: a second timer for the same key and wait is refused; the pending one's id comes back if stoppable
  const b = new Datum();
  let hits = 0;
  const first = b.addTimer(() => hits++, 100, TimerFlag.Unique | TimerFlag.Stoppable, "ping");
  assert.ok(first);
  assert.equal(b.addTimer(() => hits++, 100, TimerFlag.Unique | TimerFlag.Stoppable, "ping"), first);
  // A different wait is a different timer, unless the wait is left out of the hash
  assert.notEqual(b.addTimer(() => hits++, 200, TimerFlag.Unique | TimerFlag.Stoppable, "ping"), first);
  assert.equal(b.addTimer(() => hits++, 300, TimerFlag.Unique | TimerFlag.NoHashWait, "pong"), null);
  assert.equal(b.addTimer(() => hits += 10, 100, TimerFlag.Unique | TimerFlag.NoHashWait, "pong"), null);
  await wait(400);
  assert.equal(hits, 3, "ping at 1, ping at 2, pong once");

  // Override: the new timer replaces the pending one
  const c = new Datum();
  const seen: string[] = [];
  c.addTimer(() => seen.push("old"), 100, TimerFlag.Unique | TimerFlag.Override, "say");
  c.addTimer(() => seen.push("new"), 100, TimerFlag.Unique | TimerFlag.Override, "say");
  await wait(200);
  assert.deepEqual(seen, ["new"]);

  // Stoppable: deltimer() stops it, timeleft() counts down
  const d = new Datum();
  let stopped = 0;
  const id = d.addTimer(() => stopped++, 5000, TimerFlag.Stoppable);
  const left = timeleft(id);
  assert.ok(left !== null && left > 4500 && left <= 5000, `timeleft ${left}`);
  assert.equal(deltimer(id), true);
  assert.equal(deltimer(id), false, "already gone");
  assert.equal(timeleft(id), null);

  // Loop: again every wait until deleted
  const e = new Datum();
  let loops = 0;
  const loop = e.addTimer(() => loops++, 50, TimerFlag.Loop | TimerFlag.Stoppable);
  await wait(230);
  deltimer(loop);
  const counted = loops;
  assert.ok(counted >= 3, `looped ${counted} times`);
  await wait(120);
  assert.equal(loops, counted, "stopped looping");

  // Deleting the owner stops its timers; a global timer belongs to nothing
  const f = new Datum();
  let ran = 0;
  f.addTimer(() => ran++, 50);
  globalProc.addTimer(() => ran += 10, 50);
  f.qdel();
  await wait(100);
  assert.equal(ran, 10);

  // A unique timer has to say what it is
  assert.throws(() => new Datum().addTimer(() => {}, 100, TimerFlag.Unique));

  // The looping sound: start, the mid sounds on a loop, the end sound on stop
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { LoopingSound } = await import("../src/game/looping_sound");
  await bootGame();
  const turf = world.level(world.stationZ)!.turfs.find((t) => t && t.isType("/turf/open/floor"))!;
  const played: string[] = [];
  const thing = world.spawn<any>("/obj/item/pen", turf);
  thing.playSound = (f: string) => played.push(f);
  const sl = new LoopingSound("/datum/looping_sound/generator", [thing]);
  assert.equal(sl.midLength, 4);
  sl.start();
  assert.deepEqual(played, ["sound/machines/generator/generator_start.ogg"]);
  // looping sounds are on TIMER_CLIENT_TIME, the real clock
  const realWait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await realWait(1000);
  assert.ok(played.slice(1).every((f) => /generator_mid[123]\.ogg$/.test(f)) && played.length >= 2, played.join(","));
  sl.stop();
  assert.equal(played.at(-1), "sound/machines/generator/generator_end.ogg");
  const n = played.length;
  await realWait(500);
  assert.equal(played.length, n, "quiet once stopped");
});
