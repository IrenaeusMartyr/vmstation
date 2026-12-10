// Space transitions (space_level.dm, space_transition.dm, space.dm's Entered): the crosslinked levels laid out on a
// grid, every edge space turf pointing at its neighbour's far side, drifting across with what you pull, landing
// clear of walls and shuttles, levels without linkage left alone, and ghosts clicking the edge
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("space transitions", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { TRANSITIONEDGE } = await import("../src/game/space_transition");
  await bootGame();
  const linked = world.levels.filter((l) => ["station", "space", "empty"].includes(l.trait)).map((l) => l.z);
  assert.ok(linked.length >= 2);

  // Every space turf in an edge block of the station leads to a crosslinked level
  const station = world.level(world.stationZ)!;
  const edge = station.turfs.filter((t: any) => t && t.isType("/turf/open/space") && t.y > station.height - TRANSITIONEDGE) as any[];
  assert.ok(edge.length > 0);
  assert.ok(edge.every((t) => linked.includes(t.destinationZ) && t.destinationY === TRANSITIONEDGE + 2 && t.destinationX === t.x), "north edge comes out near the bottom");
  const west = station.turfs.find((t: any) => t && t.isType("/turf/open/space") && t.x <= 1 + TRANSITIONEDGE && t.y > 1 + TRANSITIONEDGE && t.y < station.height - TRANSITIONEDGE) as any;
  assert.equal(west.destinationX, station.width - TRANSITIONEDGE - 1, "west edge comes out near the east side");
  // A turf away from the edges goes nowhere
  const middle = station.turfs.find((t: any) => t && t.isType("/turf/open/space") && t.x > 20 && t.x < 200 && t.y > 20 && t.y < 200) as any;
  if (middle) assert.equal(middle.destinationZ, 0);
  // Lavaland isn't linked
  const lava = world.levelsWithTrait("mining")[0];
  if (lava) assert.ok(!lava.turfs.some((t: any) => t?.destinationZ), "no transitions on lavaland");
  // Drifting into the edge carries you over, with what you pull
  // Away from the corners, where the arrival point is itself on another edge
  const from = edge.find((t) => !t.density && t.contents.length === 0 && t.x > TRANSITIONEDGE + 1 && t.x < station.width - TRANSITIONEDGE - 1)!;
  const spaceman = world.spawn<any>("/mob/living/carbon/human", world.turfAt(from.x, from.y - 1, from.z));
  const crate = world.spawn<any>("/obj/structure/closet/crate", world.turfAt(from.x, from.y - 2, from.z));
  spaceman.startPulling(crate);
  assert.equal(spaceman.pulling, crate);
  spaceman.forceMove(from);
  assert.equal(spaceman.z, from.destinationZ, "carried to the linked level");
  const dest = spaceman.getTurf();
  assert.ok(!dest.density && !dest.area.isType("/area/shuttle"), "landed clear");
  assert.equal(crate.z, spaceman.z, "the crate came along");
  assert.equal(spaceman.pulling, crate, "still pulling it");
  assert.equal(crate.canBeZMoved, true);

  // A ghost clicking the edge goes where it leads
  const ghost = world.spawn<any>("/mob/dead/observer", world.turfAt(from.x, from.y - 3, from.z));
  from.attackGhost(ghost);
  assert.equal(ghost.z, from.destinationZ);
});
