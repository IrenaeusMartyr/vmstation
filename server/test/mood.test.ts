// mood: events from the typetree, mood levels, sanity drift, sources
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("mood", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const M = await import("../src/game/mood");
  await bootGame();
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  const mood = M.moodOf(h)!;
  assert.equal(mood.moodLevel, 5);
  M.addMoodEvent(h, "jolly", "jolly"); // +6
  assert.equal(mood.moodLevel, 7);
  M.addMoodEvent(h, "back_pain", "back_pain"); // -15
  assert.equal(mood.mood, -9);
  assert.equal(mood.moodLevel, 3);
  M.clearMoodEvent(h, "back_pain");
  assert.equal(mood.moodLevel, 7);
  assert.match(mood.print(), /I feel pretty good/);
  assert.match(mood.print(), /happy for no particular reason/);
  // sanity drifts up while happy, capped by the level's maximum
  const s0 = mood.sanity;
  mood.process();
  assert.ok(mood.sanity > s0);
  // very sad for a long time: sanity drops, crit gets closer and you slow down
  M.clearMoodEvent(h, "jolly");
  M.addMoodEvent(h, "depression", "depression"); // -12
  M.addMoodEvent(h, "back_pain", "back_pain"); // -15
  assert.equal(mood.moodLevel, 1);
  for (let i = 0; i < 600; i++) mood.process();
  assert.ok(mood.sanity < 25, `sanity ${mood.sanity}`);
  assert.equal(h.critThreshold, 10, "major insanity penalty");
  assert.equal(h.movespeedModifiers.get("MOOD_SANITY")?.slowdown, 1);
  // hugs
  const friend = world.spawn<any>("/mob/living/carbon/human", t);
  world.events.emit("hugged", h, friend);
  assert.ok(mood.events.has("hug"));
  // the hud icon
  assert.equal(h.hudData().mood.state, "mood_insane");
});
