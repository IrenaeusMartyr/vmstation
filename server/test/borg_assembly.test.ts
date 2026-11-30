// robot suit assembly: limbs + cell, an inactive posibrain gets refused
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cyborg assembly", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const suit = world.spawn<any>("/obj/item/robot_suit", floor);
  const give = (p: string) => {
    const i = world.spawn<any>(p, floor);
    h.putInHand(i, h.activeHand);
    suit.attackBy(i, h);
    if (h.holds(i)) h.unequip(i, true);
    return i;
  };
  for (const l of ["chest", "head", "l_arm", "r_arm", "l_leg", "r_leg"]) give(`/obj/item/bodypart/${l}/robot`);
  assert.equal(suit.limbs.size, 6);
  give("/obj/item/stock_parts/cell/high");
  assert.ok(suit.cell);
  const brain = give("/obj/item/mmi/posibrain");
  assert.ok(!brain.destroyed && !suit.destroyed, "inactive brain refused");
});
