// building an airlock from scratch
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("door assembly", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const eng = world.spawn<any>("/mob/living/carbon/human", floor);
  eng.doAfter = async () => true;
  const a = world.spawn<any>("/obj/structure/door_assembly/door_assembly_eng", floor);
  const use = async (path: string, edit?: (i: any) => void) => {
    const i = world.spawn<any>(path, floor);
    edit?.(i);
    eng.putInHand(i, eng.activeHand);
    await a.attackBy(i, eng);
    if (!i.destroyed && eng.holds(i)) eng.unequip(i, true);
  };
  await use("/obj/item/wrench");
  assert.ok(a.anchored, "anchored");
  await use("/obj/item/stack/cable_coil", (c) => (c.amount = 30));
  assert.equal(a.state, 1, "wired");
  await use("/obj/item/electronics/airlock", (e) => { e.accesses = [10]; });
  assert.equal(a.state, 2, "electronics in");
  await use("/obj/item/screwdriver");
  const door = floor.contents.find((c: any) => c.isType("/obj/machinery/door/airlock/engineering")) as any;
  assert.ok(door, "engineering airlock built");
  assert.deepEqual(door.reqAccess, [10]);
  assert.ok(a.destroyed);
});
