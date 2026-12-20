// lay_down() and set_resting() against living.dm: the Rest verb lies down at once and announces it, getting up takes
// a second's do_after and fails if interrupted, and set_resting is silent unless told otherwise
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("lay down", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t.isType("/turf/open/floor") && !t.density);
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  const chat: string[] = [];
  H.toChat = (m: string) => chat.push(m);
  await H.layDown();
  assert.ok(H.resting && chat.includes("<span class='notice'>You are now resting.</span>"), "down");
  H.doAfter = async () => false;
  H.doMob = async () => false;
  await H.layDown();
  assert.ok(H.resting && chat.some((m) => m.includes("You fail to get up!")), "interrupted");
  let delay = 0;
  H.doAfter = async (ds: number) => ((delay = ds), true);
  await H.layDown();
  assert.ok(!H.resting && delay === 1000 && chat.includes("<span class='notice'>You get up.</span>"), "up after a second");
  chat.length = 0;
  H.setResting(true);
  assert.ok(H.resting && chat.length === 0, "silent by default");
});
