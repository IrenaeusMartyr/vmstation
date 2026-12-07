// Explosions: baseturf stacks, wall and object ex_act, and reactionary explosions that walls soak up
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("explosions", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { explosion } = await import("../src/game/explosion");
  await bootGame();
  const tick = () => new Promise((r) => setTimeout(r, 30));

  // A row of five plain floor tiles to work on
  let row: any[] = [];
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.type !== "/turf/open/floor/plasteel") continue;
    const cand = [0, 1, 2, 3, 4].map((i) => world.turfAt(t.x + i, t.y, t.z));
    if (!cand.every((c: any) => c && c.type === "/turf/open/floor/plasteel" && !c.contents.length)) continue;
    // Clear of anything a blast would set off in turn (fuel tanks, canisters)
    const volatile = [...world.turfsInRange(t, 9)].some((n: any) => n.contents.some((c: any) => c.isType("/obj/structure/reagent_dispensers") || c.isType("/obj/machinery/portable_atmospherics")));
    if (!volatile) {
      row = cand;
      break;
    }
  }
  assert.equal(row.length, 5, "found a row of floor");
  const at = (i: number) => world.turfAt(row[0].x + i, row[0].y, row[0].z) as any;

  // Baseturfs: a floor sits on plating on the level's bottom turf
  assert.deepEqual(at(0).baseturfs, ["/turf/baseturf_bottom", "/turf/open/floor/plating"]);
  const plating = at(0).scrapeAway();
  assert.equal(plating.type, "/turf/open/floor/plating");
  assert.equal(at(0).scrapeAway().type, "/turf/open/space", "plating scrapes down to space on the station");
  at(0).changeTurf("/turf/open/floor/plasteel", undefined, 0, ["/turf/baseturf_bottom", "/turf/open/floor/plating"]);

  // A wall taken apart leaves its girder and sheets, and the floor under it
  const wall = at(4).placeOnTop("/turf/closed/wall");
  assert.equal(wall.type, "/turf/closed/wall");
  wall.dismantleWall();
  assert.equal(at(4).type, "/turf/open/floor/plasteel", "the floor under the wall is back");
  assert.ok(at(4).contents.some((c: any) => c.isType("/obj/structure/girder")), "a girder");
  assert.ok(at(4).contents.some((c: any) => c.isType("/obj/item/stack/sheet/metal")), "and its metal");
  for (const c of [...at(4).contents]) c.qdel();

  // Objects: devastation destroys them outright
  const box = world.spawn<any>("/obj/structure/closet", at(2));
  box.exAct(1);
  assert.ok(box.destroyed, "devastated");

  // A reinforced wall soaks up two tiles of the blast: the tile behind it is out of a light range of four
  at(1).changeTurf("/turf/closed/wall/r_wall");
  const hits: number[] = [];
  const behind = at(2);
  const orig = behind.exAct.bind(behind);
  behind.exAct = (sev: number, target?: any) => {
    hits.push(sev);
    return orig(sev, target);
  };
  // No flames: they could set off something nearby on the station (a fuel tank) and muddy the result
  explosion(at(0), 0, 0, 4, 0, false, false, 0);
  await tick();
  assert.deepEqual(hits, [], "the tile behind the wall wasn't hit");
  // Without the wall, it is
  at(1).changeTurf("/turf/open/floor/plasteel");
  const behind2 = at(2);
  const hits2: number[] = [];
  const orig2 = behind2.exAct.bind(behind2);
  behind2.exAct = (sev: number, target?: any) => {
    hits2.push(sev);
    return orig2(sev, target);
  };
  explosion(at(0), 0, 0, 4, 0, false, false, 0);
  await tick();
  assert.deepEqual(hits2, [3], "a light hit with nothing in the way");

  // A person at a devastated epicentre is gibbed (no bomb armour)
  const h = world.spawn<any>("/mob/living/carbon/human", at(3));
  explosion(at(3), 1, 0, 0, 0, false);
  await tick();
  assert.ok(h.destroyed || h.stat === 3, "gibbed");
});
