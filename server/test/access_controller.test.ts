// Airlock cycling (access_controller.dm) and door buttons controlling airlocks by id_tag
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("airlock cycling and door buttons", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  await bootGame();
  const ticks = async (n: number) => {
    for (let i = 0; i < n; i++) {
      Master.tick();
      await new Promise((r) => setTimeout(r, 10)); // door animations are real 0.5s timers
    }
  };
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isType("/obj/machinery"));
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const inner = world.spawn<any>("/obj/machinery/door/airlock", at(1), { idTag: "test_in" });
  const outer = world.spawn<any>("/obj/machinery/door/airlock", at(3), { idTag: "test_out" });
  const ctrl = world.spawn<any>("/obj/machinery/doorButtons/airlock_controller", at(2), { idSelf: "test_ctrl", idInterior: "test_in", idExterior: "test_out" });
  const btn = world.spawn<any>("/obj/machinery/doorButtons/access_button", here, { idSelf: "test_ctrl", idDoor: "test_in" });
  for (const m of [inner, outer, ctrl, btn]) m.hasPower = () => true;
  ctrl.findObjsByTag();
  btn.findObjsByTag();
  assert.equal(ctrl.interior, inner);
  const user = world.spawn<any>("/mob/living/carbon/human", here);
  user.getAccess = () => [];
  ctrl.reqAccess = btn.reqAccess = [];
  // Both shut: the button just opens its door
  btn.attackHand(user);
  await ticks(80);
  assert.ok(!inner.density, "inner opened");
  // From the far side: cycle to the outer door, which closes the inner one first
  ctrl.cycleClose(outer);
  await ticks(80);
  ctrl.process();
  await ticks(80);
  assert.ok(inner.density && inner.locked, "inner shut and bolted");
  assert.ok(!outer.density, "outer open");

  // A bolt button finds its airlock by id_tag
  const door = world.spawn<any>("/obj/machinery/door/airlock", at(2), { idTag: "permabolt_test" });
  door.hasPower = () => true;
  const bolt = world.spawn<any>("/obj/machinery/button/door", here, { mapId: "permabolt_test", normaldoorcontrol: 1, specialfunctions: 4 });
  bolt.hasPower = () => true;
  bolt.stat = 0;
  bolt.attackHand(user);
  await ticks(1);
  assert.ok(door.locked, "bolted by the button");
});
