// mechs: build a ripley from parts, climb in, walk, drill
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("ripley", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
    const n = world.turfAt(t.x, t.y + 1, t.z);
    if (n && !n.density && !n.contents.some((c: any) => c.density)) { floor = t; break; }
  }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.doAfter = async () => true;
  const chassis = world.spawn<any>("/obj/item/mecha_parts/chassis/ripley", floor);
  for (const p of ["torso", "left_arm", "right_arm", "left_leg", "right_leg"]) {
    const part = world.spawn<any>(`/obj/item/mecha_parts/part/ripley_${p}`, floor);
    h.putInHand(part, h.activeHand);
    chassis.attackBy(part, h);
  }
  const cell = world.spawn<any>("/obj/item/stock_parts/cell/high", floor);
  h.putInHand(cell, h.activeHand);
  chassis.attackBy(cell, h);
  const mech = floor.contents.find((c: any) => c.isType("/obj/mecha/working/ripley")) as any;
  assert.ok(mech, "ripley built");
  const drill = world.spawn<any>("/obj/item/mecha_parts/mecha_equipment/drill", floor);
  h.putInHand(drill, h.activeHand);
  mech.attackBy(drill, h);
  assert.equal(mech.selected, drill);
  await mech.mouseDrop(h, h);
  assert.equal(mech.pilot, h, "piloting");
  const y = mech.y;
  mech.dir = 1;
  h.relayMove(1);
  assert.equal(mech.y, y + 1, "walked north");
  mech.eject();
  assert.equal(h.loc, mech.getTurf());
});
