// paint a pixel, scrub it, carry the easel around with the canvas on it
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("easel and canvas", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Canvas, Easel } = await import("../src/game/objects/artstuff");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked() && t.getStep(4) && !t.getStep(4)!.density && !t.getStep(4)!.isBlocked()) { floor = t; break; }
  }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const canvas = world.spawn<any>("/obj/item/canvas/nineteenXnineteen", floor);
  assert.ok(canvas instanceof Canvas && !canvas.destroyed, "canvas survives spawning");
  assert.deepEqual(canvas.size, [19, 19]);
  const crayon = world.spawn<any>("/obj/item/toy/crayon/blue", floor);
  h.putInHand(crayon, h.activeHand);
  assert.ok(canvas.uiAct(h, "paint", { x: 3, y: 4 }));
  assert.notEqual(canvas.pixels[4 * 19 + 3], "#ffffff", "painted");
  assert.equal(canvas.uiAct(h, "paint", { x: 99, y: 0 }), false, "off the canvas");
  h.dropItem(crayon);
  h.putInHand(world.spawn<any>("/obj/item/soap", floor), h.activeHand);
  canvas.uiAct(h, "paint", { x: 3, y: 4 });
  assert.equal(canvas.pixels[4 * 19 + 3], "#ffffff", "scrubbed");
  const easel = world.spawn<any>("/obj/structure/easel", floor);
  assert.ok(easel instanceof Easel);
  h.dropItem(h.getActiveHeld());
  h.putInHand(canvas, h.activeHand);
  await easel.attackBy(canvas, h);
  assert.equal(canvas.loc, floor);
  easel.forceMove(floor.getStep(4));
  assert.equal(canvas.loc, floor.getStep(4), "canvas rides along");
});
