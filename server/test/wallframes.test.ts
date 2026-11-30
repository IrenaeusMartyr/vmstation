// mount an air alarm frame, wire it up, get an air alarm. light fixture frames too
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("wall frames", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { WallBuild } = await import("../src/game/objects/wallframes");
  await bootGame();
  let floor = null as any, wall = null as any;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor") || t.isBlocked()) continue;
    const w = t.getStep(1);
    if (w?.isType("/turf/closed/wall") && !t.contents.some((c: any) => c.isType("/obj/machinery"))) { floor = t; wall = w; break; }
  }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.doAfter = async () => true;
  const give = (p: string, extra?: any) => { h.dropItem(h.getActiveHeld()); const i = world.spawn<any>(p, floor, extra); h.putInHand(i, h.activeHand); return i; };
  const frame = give("/obj/item/wallframe/airalarm");
  frame.afterAttack(wall, h, true);
  const build = floor.contents.find((c: any) => c instanceof WallBuild) as any;
  assert.ok(build, "frame mounted");
  assert.equal(build.pixelY, 26, "on the north wall");
  await build.attackBy(give("/obj/item/electronics/airalarm"), h);
  const coil = give("/obj/item/stack/cable_coil"); coil.amount = 30;
  await build.attackBy(coil, h);
  await build.attackBy(give("/obj/item/screwdriver"), h);
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/machinery/airalarm")), "air alarm built");
  // mapped light frames work too
  const lc = world.spawn<any>("/obj/structure/light_construct", floor);
  await lc.attackBy(coil, h);
  await lc.attackBy(give("/obj/item/screwdriver"), h);
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/machinery/light")), "light built");
});
