// Mount an air alarm frame, wire it up, get an air alarm. Light fixture frames too
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("wall frames", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor = null as any, wall = null as any;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor") || t.isBlocked()) continue;
    const w = t.getStep(1);
    if (w?.isType("/turf/closed/wall") && !t.contents.some((c: any) => c.isType("/obj/machinery"))) { floor = t; wall = w; break; }
  }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.doAfter = async () => true;
  h.doMob = async () => true;
  const give = (p: string, extra?: any) => { h.dropItem(h.getActiveHeld()); const i = world.spawn<any>(p, floor, extra); h.putInHand(i, h.activeHand); return i; };
  const frame = give("/obj/item/wallframe/airalarm");
  frame.afterAttack(wall, h, true);
  // Alarms go up as an empty casing that builds itself
  const build = floor.contents.find((c: any) => c.isType("/obj/machinery/airalarm")) as any;
  assert.ok(build && build.buildstage === 0 && build.panelOpen, "empty casing mounted");
  assert.equal(build.dir, 2, "facing away from the wall");
  assert.equal(build.pixelY, 24, "set into the north wall");
  await build.attackBy(give("/obj/item/electronics/airalarm"), h);
  const coil = give("/obj/item/stack/cable_coil"); coil.amount = 30;
  await build.attackBy(coil, h);
  await build.attackBy(give("/obj/item/screwdriver"), h);
  assert.ok(build.buildstage === 2 && !build.panelOpen, "air alarm built");
  // Mapped light frames work too
  const lc = world.spawn<any>("/obj/structure/light_construct", floor);
  await lc.attackBy(coil, h);
  await lc.attackBy(give("/obj/item/screwdriver"), h);
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/machinery/light")), "light built");
  const light = floor.contents.find((c: any) => c.isType("/obj/machinery/light")) as any;
  assert.equal(light.status, 1, "a built fixture starts empty");
  // A second frame on the same wall is refused
  const frame2 = give("/obj/item/wallframe/airalarm");
  frame2.afterAttack(wall, h, true);
  assert.ok(!frame2.destroyed, "there's already an item on this wall");
  // Camera frames go up as an assembly: weld, wire, screw shut
  const floor2 = floor.getStep(4), wall2 = floor2?.getStep(1);
  if (floor2?.isType("/turf/open/floor") && wall2?.isType("/turf/closed/wall")) {
    h.forceMove(floor2);
    give("/obj/item/wallframe/camera").afterAttack(wall2, h, true);
    const ca = floor2.contents.find((c: any) => c.isType("/obj/structure/camera_assembly")) as any;
    assert.ok(ca && ca.dir === 2, "camera assembly mounted");
    const welder = give("/obj/item/weldingtool");
    welder.attackSelf(h);
    await ca.attackBy(welder, h);
    assert.equal(ca.state, 2, "welded");
    const coil2 = give("/obj/item/stack/cable_coil");
    await ca.attackBy(coil2, h);
    assert.equal(ca.state, 3, "wired");
    const { prompts } = await import("../src/game/input");
    prompts.text = async () => "SS13,Security";
    await ca.screwdriverAct(h, give("/obj/item/screwdriver"));
    const cam = floor2.contents.find((c: any) => c.isType("/obj/machinery/camera")) as any;
    assert.ok(cam && cam.assembly === ca && ca.loc === cam, "a camera holding its assembly");
    assert.deepEqual(cam.network, ["ss13", "security"]);
  }
});
