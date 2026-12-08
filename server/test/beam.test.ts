// Beams (datums/beam.dm): segments, redrawing as the ends move, breaking off, and venus trap vines
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("beams", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { beam } = await import("../src/game/effects/beam");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density;
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (free(t) && [1, 2, 3, 4, 5].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const a = world.spawn<any>("/obj/item/crowbar", here);
  const b = world.spawn<any>("/obj/item/crowbar", at(3));
  const bm = beam(a, b, "lightning1", "icons/effects/beam.dmi", 50, 10);
  assert.equal(bm.elements.length, 3, "a segment per tile");
  assert.equal(bm.elements[0].turn, 90, "facing east");
  b.forceMove(at(5));
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(bm.elements.length, 5, "redrawn when the end moved");
  b.forceMove(world.turfAt(here.x + 20, here.y, here.z) ?? at(5));
  await new Promise((r) => setTimeout(r, 400));
  if (b.x - a.x >= 10) assert.ok(bm.finished && !bm.elements.length, "snaps when too far");
  bm.end();

  // Venus trap vines
  const trap = world.spawn<any>("/mob/living/simple_animal/hostile/venus_human_trap", here);
  const victim = world.spawn<any>("/mob/living/carbon/human", at(2));
  trap.findTarget = () => null; // keep it from simply attacking, to see the grasping
  const r = Math.random;
  Math.random = () => 0;
  trap.handleAutomatedAction();
  Math.random = r;
  const vine = trap.grasping.get(victim);
  assert.ok(vine && vine.elements.length >= 1 && vine.elements[0].isType("/obj/effect/ebeam/vine"), "vine drawn to the victim");
  trap.death();
  assert.ok(vine.finished, "vines go when it dies");
});
