// singularity_pull() along the type tree (atoms.dm, objs.dm, items.dm, living.dm, human.dm, floor.dm, walls.dm,
// lattice.dm and the rest) and the singularity's eat() calling it
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("singularity pull", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.isType("/turf/open/floor/plating") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (free(t) && [1, 2, 3, 4].every((d) => free(world.turfAt(t!.x + d, t!.y, t!.z)))) { here = t; break; }
  const at = (d: number) => world.turfAt(here.x + d, here.y, here.z) as any;
  const S = world.spawn<any>("/obj/effect/landmark", at(0));
  const random = Math.random;
  Math.random = () => 0;
  try {
    // A loose item steps toward it; an anchored obj stays until STAGE_FIVE
    const pen = world.spawn<any>("/obj/item/pen", at(3));
    pen.singularityPull(S, 1);
    assert.equal(pen.loc, at(2), "stepped toward");
    const closet = world.spawn<any>("/obj/structure/closet", at(3));
    closet.anchored = true;
    closet.singularityPull(S, 7);
    assert.equal(closet.loc, at(3), "anchored");
    closet.singularityPull(S, 9);
    assert.equal(closet.loc, at(2), "ripped loose at stage five");

    // A human loses what they hold, and takes radiation
    const h = world.spawn<any>("/mob/living/carbon/human", at(4));
    const tank = world.spawn<any>("/obj/item/tank/internals/oxygen", at(4));
    h.putInHands(tank);
    const chat: string[] = [];
    h.toChat = (m: string) => chat.push(m);
    const rads = h.radiation;
    h.singularityPull(S, 9);
    assert.ok(!h.held.includes(tank) && chat.some((m) => m.includes("from your grip!")), "torn from the grip");
    assert.ok(h.radiation > rads, "irradiated");
    assert.equal(h.loc, at(3), "and pulled");

    // The floor gives up its tile; the lattice comes apart; an effect doesn't care
    const floor = at(1);
    floor.singularityPull(S, 5);
    const plating = at(1);
    assert.ok(plating.isType("/turf/open/floor/plating") && plating.contents.some((c: any) => c.isType("/obj/item/stack/tile")), "tile up");
    const lattice = world.spawn<any>("/obj/structure/lattice", at(2));
    lattice.singularityPull(S, 7);
    assert.ok(lattice.destroyed, "lattice torn apart");
    const landmark = world.spawn<any>("/obj/effect/landmark", at(2));
    landmark.singularityPull(S, 11);
    assert.equal(landmark.loc, at(2), "effects ignore it");
  } finally {
    Math.random = random;
  }

  // The singularity's eat() pulls through singularity_pull()
  const sing = world.spawn<any>("/obj/singularity", at(0));
  const coin = world.spawn<any>("/obj/item/coin/iron", at(4));
  sing.eat();
  assert.notEqual(coin.loc, at(4), "the coin was pulled");
  sing.qdel();
});
