// Multi-z: level links, open space, falling, stairs, ladders, moving between levels and air going up and down, on the
// original's multiz debug map
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("multi-z", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { getStepMultiz } = await import("../src/engine/turf");
  const { MovementType } = await import("../src/engine/movable");
  const { UP, DOWN, NORTH } = await import("@vmstation/shared");
  const { immediateCalculateAdjacentTurfs } = await import("../src/game/atmos/air");
  await bootGame();

  // The debug map's three levels, linked as its map config says
  const [z1, z2, z3] = world.loadMap("map_files/debug/multiz.json", "station", [{ up: 1 }, { up: 1, down: -1 }, { down: -1 }]);
  assert.equal(z1.up, 1);
  assert.equal(z3.down, -1);
  const isOpen = (t: any) => t?.isType("/turf/open/openspace");
  const floorUnder = (z: any) => z.turfs.find((t: any) => isOpen(t) && t.below()?.isType("/turf/open/floor") && !t.below().density && !t.below().contents.some((c: any) => c.density) && !t.contents.length);
  const hole = floorUnder(z2);
  assert.ok(hole, "open space over a floor");
  const below = world.turfAt(hole.x, hole.y, z1.z)!;
  assert.equal(hole.below(), below);
  assert.equal(below.above(), hole);
  assert.equal(getStepMultiz(below, UP | NORTH), world.turfAt(hole.x, hole.y + 1, z2.z));
  assert.equal(world.turfBelow(world.turfAt(1, 1, z1.z)), null, "nothing under the bottom level");
  assert.equal(hole.iconState, below.iconState, "open space shows what's under it");

  // Things fall through, and people get hurt: the fall counts as two levels once the impact adds its own
  const item = world.spawn<any>("/obj/item/crowbar", null);
  item.forceMove(hole);
  assert.equal(item.loc, below, "dropped through");
  const H = world.spawn<any>("/mob/living/carbon/human", null);
  H.forceMove(hole);
  assert.equal(H.getTurf(), below, "a person falls too");
  assert.ok(Math.abs(H.getBruteLoss() - 10 ** 1.5) < 0.1, `and lands hard: ${H.getBruteLoss()}`);
  assert.ok(H.knockdownUntil > Date.now(), "knocked down");

  // Flying things don't fall
  const flier = world.spawn<any>("/mob/living/simple_animal/bot/secbot", null);
  flier.movementType |= MovementType.Flying;
  flier.forceMove(hole);
  assert.equal(flier.getTurf(), hole, "fliers stay up");

  // Only fliers and ghosts move up and down on purpose
  const msgs: string[] = [];
  H.toChat = (m: string) => msgs.push(m);
  assert.equal(H.zMove(UP, true), false);
  assert.ok(msgs.some((m) => m.includes("couldn't move there")), "a floor in the way");
  const ghost = world.spawn<any>("/mob/dead/observer", below);
  assert.ok(ghost.zMove(UP, true) && ghost.getTurf() === hole, "ghosts float up");
  const top = world.turfAt(1, 1, z3.z)!;
  ghost.forceMove(top);
  ghost.toChat = (m: string) => msgs.push(m);
  assert.equal(ghost.zMove(UP, true), false);
  assert.ok(msgs.some((m) => m.includes("nothing in that direction")));

  // Air goes up through open space and not through a ceiling
  immediateCalculateAdjacentTurfs(hole);
  assert.ok(hole.atmosAdjacentTurfs?.has(below), "open space shares air with below");
  const solid = z2.turfs.find((t: any) => t?.isType("/turf/open/floor") && world.turfBelow(t)?.isType("/turf/open/floor"))!;
  immediateCalculateAdjacentTurfs(solid);
  assert.ok(!solid.atmosAdjacentTurfs?.has(world.turfBelow(solid)!), "a floor is a ceiling");

  // Ladders link through the level links
  const ladders = world.level(z1.z)!.turfs.flatMap((t: any) => t?.contents.filter((c: any) => c.isType("/obj/structure/ladder")) ?? []);
  assert.ok(ladders.some((l: any) => l.up), "a ladder up");

  // Stairs: walking off the top step the way they face goes up a level
  const clear = (t: any) => t?.isType("/turf/open/floor") && !t.contents.length;
  const base = z1.turfs.find((t: any) => clear(t) && clear(t.getStep(NORTH)) && isOpen(world.turfAbove(t)) && clear(world.turfAbove(t.getStep(NORTH))));
  assert.ok(base, "a spot for stairs");
  {
    const stairs = world.spawn<any>("/obj/structure/stairs", base, { dir: NORTH });
    assert.equal(stairs.iconState, "stairs_t", "the top step");
    const climber = world.spawn<any>("/mob/living/carbon/human", base);
    climber.step(NORTH);
    assert.equal(climber.getTurf()?.z, z2.z, "up the stairs");
  }

  // Open space with nothing under it becomes plating
  const lonely = world.turfAt(2, 2, z1.z)!.changeTurf("/turf/open/openspace");
  assert.ok(lonely.destroyed || world.turfAt(2, 2, z1.z)!.isType("/turf/open/floor/plating"), "pruned to plating");
});
