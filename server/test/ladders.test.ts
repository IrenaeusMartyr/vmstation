// ladders: climb up, climb down, drag your friend along
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("sturdy ladders link by id and height", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Ladder } = await import("../src/game/objects/ladders");
  await bootGame();
  const z = world.stationZ;
  let a = null as any;
  for (const t of world.level(z)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { a = t; break; }
  const deep = world.levelsWithTrait("space")[0]!;
  const b = world.turfAt(50, 50, deep.z)!;
  const low = world.spawn<any>("/obj/structure/ladder/unbreakable", a);
  const high = world.spawn<any>("/obj/structure/ladder/unbreakable", b);
  assert.ok(low instanceof Ladder);
  low.mapId = "cave"; high.mapId = "cave"; high.height = 1;
  low.link(); high.link();
  assert.equal(low.up, high);
  assert.equal(high.down, low);
  assert.equal(low.iconState, "ladder10");
  assert.equal(high.iconState, "ladder01");
  const h = world.spawn<any>("/mob/living/carbon/human", a);
  low.attackHand(h);
  assert.equal(h.z, deep.z, "climbed up");
  high.attackHand(h);
  assert.equal(h.z, z, "climbed down");
  const lone = world.spawn<any>("/obj/structure/ladder", world.turfAt(a.x, a.y, a.z));
  lone.link();
  assert.equal(lone.iconState, "ladder00", " make your ladders properly");
});
