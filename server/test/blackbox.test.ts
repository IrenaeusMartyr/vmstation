// SSblackbox (controllers/subsystem/blackbox.dm): record_feedback's five kinds, nested tallies that never merge a
// count into a list, associative records, sealing, radio broadcasts, the round's first death, and a wired site
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("blackbox", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSblackbox, FeedbackType } = await import("../src/game/blackbox");
  const { Mind } = await import("../src/game/mind");
  await bootGame();

  // text: appended once each, or replaced with overwrite
  SSblackbox.recordFeedback(FeedbackType.Text, "t", 1, "a");
  SSblackbox.recordFeedback(FeedbackType.Text, "t", 1, "a");
  SSblackbox.recordFeedback(FeedbackType.Text, "t", 1, "b");
  assert.deepEqual(SSblackbox.feedbackData("t"), ["a", "b"]);
  SSblackbox.recordFeedback(FeedbackType.Text, "t", 1, "c", true);
  assert.equal(SSblackbox.feedbackData("t"), "c");

  // amount and tally
  SSblackbox.recordFeedback(FeedbackType.Amount, "amt", 3);
  SSblackbox.recordFeedback(FeedbackType.Amount, "amt", 4);
  assert.equal(SSblackbox.feedbackData("amt"), 7);
  SSblackbox.recordFeedback(FeedbackType.Tally, "tal", 1, "x");
  SSblackbox.recordFeedback(FeedbackType.Tally, "tal", 2, "x");
  SSblackbox.recordFeedback(FeedbackType.Tally, "tal", 1, 5);
  assert.deepEqual(SSblackbox.feedbackData("tal"), { x: 3, 5: 1 });

  // nested tally: a count never lands on a list
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "nest", 1, ["a", "b"]);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "nest", 2, ["a", "b"]);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "nest", 1, ["a", "c", "d"]);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "nest", 1, ["a"]);
  assert.deepEqual(SSblackbox.feedbackData("nest"), { a: { b: 3, c: { d: 1 } } });

  // associative: numbered records, values made text unless they are lists
  SSblackbox.recordFeedback(FeedbackType.Associative, "assoc", 1, { n: 4, l: [1, 2], s: null });
  SSblackbox.recordFeedback(FeedbackType.Associative, "assoc", 1, { n: "x" });
  assert.deepEqual(SSblackbox.feedbackData("assoc"), { 1: { n: "4", l: [1, 2], s: "" }, 2: { n: "x" } });

  // radio broadcasts tallied by channel
  SSblackbox.logBroadcast(1459);
  SSblackbox.logBroadcast(1359);
  SSblackbox.logBroadcast(1234);
  assert.deepEqual(SSblackbox.feedbackData("radio_usage"), { common: 1, security: 1, other: 1 });

  // a wired site: using a cell outside an APC
  const floor = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const cell = world.spawn<any>("/obj/item/stock_parts/cell/high", floor);
  cell.use(10);
  assert.equal((SSblackbox.feedbackData("cell_used") as any)[cell.type], 1);

  // the first non-suicide death is kept for the report
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.userkey = "victim";
  h.mind = new Mind("victim");
  h.mind.assignedRole = "Assistant";
  h.suiciding = true;
  SSblackbox.reportDeath(h);
  assert.equal(SSblackbox.firstDeath, null, "a suicide isn't the first death");
  h.suiciding = false;
  h.lastWords = "ow";
  SSblackbox.reportDeath(h);
  assert.equal(SSblackbox.firstDeath?.role, "Assistant");
  assert.equal(SSblackbox.firstDeath?.lastWords, "ow");

  // SStime_track: the first fire only takes its readings, each one after records the dilation with its averages
  const { Master } = await import("../src/controllers/master");
  const TT = (Master as any).subsystems.find((x: any) => x.name === "Time Tracking");
  assert.equal(TT.wait, 60000);
  TT.fire();
  world.time += 60000;
  TT.fire();
  const td = SSblackbox.feedbackData("time_dilation_current") as any;
  assert.equal(Object.keys(td).length, 2);
  const rec = Object.values(td["2"])[0] as any;
  assert.deepEqual(Object.keys(rec), ["current", "avg_fast", "avg", "avg_slow"]);
  assert.equal(typeof rec.current, "string");

  // sealed: nothing more is recorded, and it seals once
  assert.equal(SSblackbox.seal(), true);
  assert.equal(SSblackbox.seal(), false);
  SSblackbox.recordFeedback(FeedbackType.Amount, "amt", 5);
  assert.equal(SSblackbox.feedbackData("amt"), 7);
});
