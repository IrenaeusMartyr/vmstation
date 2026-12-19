// singularity_act() along the type tree: what each thing is worth to the singularity, and what it does on the way in
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("singularity_act", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Mind } = await import("../src/game/mind");
  await bootGame();
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor/plasteel") && !t.contents.length) { here = t; break; }
  assert.ok(here);

  // A plain object is destroyed for 2
  const crowbar = world.spawn<any>("/obj/item/crowbar", here);
  assert.equal(crowbar.singularityAct(), 2);
  assert.ok(crowbar.destroyed);

  // A closet spills what it holds first
  const closet = world.spawn<any>("/obj/structure/closet", here);
  const inside = world.spawn<any>("/obj/item/crowbar", closet);
  assert.equal(closet.singularityAct(), 2);
  assert.equal(inside.loc, here, "dumped out");

  // An engineer is worth more than anyone else, and gibbed all the same
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.mind = new Mind("engineer");
  h.mind.assignedRole = "Station Engineer";
  assert.equal(h.singularityAct(), 100);
  assert.ok(h.destroyed);
  const plain = world.spawn<any>("/mob/living/carbon/human", here);
  assert.equal(plain.singularityAct(), 20);

  // The bag of holding detonates but is not itself eaten
  const boh = world.spawn<any>("/obj/item/storage/backpack/holding", here);
  assert.equal(boh.singularityAct(3), 0);

  // Space and indestructible turfs are worth nothing; a floor is scraped away for 2
  const floor = world.turfAt(here.x, here.y, here.z) as any;
  assert.equal(floor.singularityAct(), 2);
  assert.ok(!world.turfAt(here.x, here.y, here.z)!.isType("/turf/open/floor/plasteel"));
});
