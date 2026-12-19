// The windoor assembly (windoor_assembly.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("building a secure windoor from an assembly", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { handRotate, Rotation } = await import("../src/game/components/simple_rotation");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isType("/obj/structure/window") || c.isType("/obj/machinery/door"));
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.toChat = () => {};
  const tool = (p: string) => {
    const i = world.spawn<any>(p, here);
    i.useTool = async () => true;
    h.putInActiveHand(i);
    return i;
  };
  h.doAfter = async () => true;
  h.doMob = async () => true;

  // Made from five reinforced glass
  const rg = world.spawn<any>("/obj/item/stack/sheet/rglass", here, { amount: 10 });
  h.putInActiveHand(rg);
  const idx = rg.recipes.findIndex((r: any) => r?.title === "windoor frame");
  assert.ok(idx >= 0, "recipe");
  h.dir = 1;
  await rg.make(h, null, idx + 1, 1);
  const a = here.contents.find((c: any) => c.isType("/obj/structure/windoor_assembly"));
  assert.ok(a, "frame built");
  h.dropItem(rg);
  assert.equal(a.iconState, "l_windoor_assembly01");

  // flip, rotate while loose
  a.flip(h);
  assert.equal(a.facing, "r");
  handRotate(a, h, Rotation.Clockwise);
  assert.equal(a.dir, 4, "rotated clockwise from north to east");

  const plasteel = world.spawn<any>("/obj/item/stack/sheet/plasteel", here, { amount: 5 });
  h.putInActiveHand(plasteel);
  await a.attackBy(plasteel, h);
  assert.ok(a.secure);
  h.dropItem(plasteel);
  await a.attackBy(tool("/obj/item/wrench"), h);
  assert.ok(a.anchored);
  handRotate(a, h, Rotation.Clockwise);
  assert.equal(a.dir, 4, "can't rotate when fastened");
  h.dropItem(h.getActiveHeld());
  const cable = world.spawn<any>("/obj/item/stack/cable_coil", here, { amount: 5 });
  h.putInActiveHand(cable);
  await a.attackBy(cable, h);
  assert.equal(a.state, "02");
  assert.equal(a.iconState, "r_secure_windoor_assembly02");
  h.dropItem(cable);
  const el = world.spawn<any>("/obj/item/electronics/airlock", here);
  el.accesses = [1];
  h.putInActiveHand(el);
  await a.attackBy(el, h);
  assert.equal(a.electronics, el);
  a.createdName = "Brig Desk";
  await a.attackBy(tool("/obj/item/crowbar"), h);
  assert.ok(a.destroyed, "assembly consumed");
  const door = here.contents.find((c: any) => c.isType("/obj/machinery/door/window/brigdoor"));
  assert.ok(door, "a secure windoor");
  assert.equal(door.name, "Brig Desk");
  assert.equal(door.dir, 4);
  assert.equal(door.baseState, "rightsecure");
  assert.deepEqual(door.reqAccess, [1]);
});
