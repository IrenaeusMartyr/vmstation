// The guillotine (guillotine.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("the guillotine", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && free(t.getStep(1)));
  const exec = world.spawn<any>("/mob/living/carbon/human", here.getStep(1));
  exec.toChat = () => {};
  exec.doAfter = async () => true;
  exec.doMob = async () => true;
  const g = world.spawn<any>("/obj/structure/guillotine", here);
  const traitor = world.spawn<any>("/mob/living/carbon/human", here);
  traitor.toChat = () => {};
  const y0 = traitor.pixelY;
  assert.ok(g.buckleMob(traitor, false, false));
  assert.equal(traitor.pixelY, y0 - 16, "only the head shows");

  // help intent lets them out
  exec.intent = "help";
  g.attackHand(exec);
  assert.ok(!g.buckledMobs.length);
  assert.equal(traitor.pixelY, y0);
  g.buckleMob(traitor, false, false);

  exec.intent = "harm";
  g.attackHand(exec);
  await new Promise((r) => setTimeout(r, 1200));
  assert.ok(traitor.missingLimbs.has("head"), "beheaded");
  assert.equal(g.killCount, 1);
  assert.equal(g.blade, "dropped");
  assert.equal(g.bladeSharpness, 9, "dulled a little");

  // raise and sharpen
  g.attackHand(exec);
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(g.blade, "raised");
  const stone = world.spawn<any>("/obj/item/sharpener", here);
  await g.attackBy(stone, exec);
  assert.equal(g.bladeSharpness, 10);

  // a dull blade only hurts
  g.bladeSharpness = 3;
  const v2 = world.spawn<any>("/mob/living/carbon/human", here);
  v2.toChat = () => {};
  g.buckleMob(v2, false, false);
  g.dropBlade(exec);
  assert.ok(!v2.missingLimbs.has("head") && v2.getBruteLoss() >= 40, "hurt, not beheaded");
});
