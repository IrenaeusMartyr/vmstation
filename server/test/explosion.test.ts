// Explosions: baseturf stacks, wall and object ex_act, and reactionary explosions that walls soak up
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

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

  // Each type's ex_act(), called directly
  const spot = at(1);
  const decal = world.spawn<any>("/obj/effect/decal/cleanable/dirt", spot);
  decal.exAct(3);
  assert.ok(decal.destroyed, "decals go in any blast");
  const gibs = world.spawn<any>("/obj/effect/decal/cleanable/blood/gibs", spot);
  gibs.exAct(1);
  assert.ok(!gibs.destroyed, "gibs survive the blast that made them");
  const shreds = world.spawn<any>("/obj/effect/decal/cleanable/shreds", spot);
  shreds.exAct(2);
  assert.ok(!shreds.destroyed);
  shreds.exAct(1);
  assert.ok(shreds.destroyed, "shreds only go in a devastating blast");
  const mark = world.spawn<any>("/obj/effect/landmark", spot);
  mark.exAct(1);
  assert.ok(!mark.destroyed, "landmarks stay");
  // A plain effect goes in a devastating blast, or always when it set it off
  const sparkle = world.spawn<any>("/obj/effect/overlay", spot);
  sparkle.exAct(1);
  assert.ok(sparkle.destroyed);
  // Ore only in a devastating blast; sand in any
  const ore = world.spawn<any>("/obj/item/stack/ore/iron", spot);
  ore.exAct(2);
  assert.ok(!ore.destroyed);
  ore.exAct(1);
  assert.ok(ore.destroyed);
  const sand = world.spawn<any>("/obj/item/stack/ore/glass", spot);
  sand.exAct(3);
  assert.ok(sand.destroyed);
  // Doors take the blast one step worse: a heavy hit destroys one
  const door = world.spawn<any>("/obj/machinery/door/airlock", at(2));
  door.exAct(2);
  assert.ok(door.destroyed, "if it blows up a wall it should blow up a door");
  const blast = world.spawn<any>("/obj/machinery/door/poddoor", at(2));
  const integrity = blast.objIntegrity;
  blast.exAct(3);
  assert.equal(blast.objIntegrity, integrity, "blast doors ignore light blasts");
  blast.qdel();
  // The freezer survives its first explosion
  const fridge = world.spawn<any>("/obj/structure/closet/secure_closet/freezer", at(4));
  const inside = world.spawn<any>("/obj/item/pen", fridge);
  fridge.exAct(1);
  assert.ok(!fridge.destroyed && !inside.destroyed, "the first is shrugged off");
  fridge.exAct(1);
  assert.ok(fridge.destroyed && inside.destroyed, "a closet's contents take the full blast");
  // Megafauna take brute damage by severity; the drake ignores light blasts; Bubblegum treats all as light
  const drake = world.spawn<any>("/mob/living/simple_animal/hostile/megafauna/dragon", at(4));
  drake.exAct(3);
  assert.equal(drake.getBruteLoss(), 0);
  drake.exAct(2);
  assert.equal(drake.getBruteLoss(), 100);
  drake.qdel();
  const bubblegum = world.spawn<any>("/mob/living/simple_animal/hostile/megafauna/bubblegum", at(4));
  bubblegum.exAct(1);
  assert.equal(bubblegum.getBruteLoss(), 50, "puny mortals");
  bubblegum.qdel();
  const roach = world.spawn<any>("/mob/living/simple_animal/cockroach", at(4));
  roach.exAct(1);
  assert.ok(!roach.destroyed && roach.stat !== 2, "the cockroach endures");

  // The syndicate base's walls: only a bomb's explosion sets off the charge inside
  const { explosionSourceOf } = await import("../src/game/explosion");
  const { z } = world.loadSpaceLevel("exploding walls", "space", 40, 40, []);
  const spot2 = (x: number) => world.turfAt(x, 20, z) as any;
  const charges: string[] = [];
  const watch = (T: any) => {
    const exAct = T.exAct.bind(T);
    T.exAct = (severity: number, target?: any) => {
      charges.push(explosionSourceOf(T.explosionId)?.type ?? "nothing");
      return exAct(severity, target);
    };
  };
  watch(spot2(20).changeTurf("/turf/closed/wall/mineral/plastitanium/explosive"));
  explosion(spot2(21), 0, 0, 3, 0, false, false, 0);
  await tick();
  assert.deepEqual(charges, ["/turf/open/space"].slice(0, charges.length), "an ordinary blast");
  const core = world.spawn<any>("/obj/item/bombcore/miniature", spot2(21));
  core.detonate();
  await passTime(200);
  assert.ok(charges.includes("/obj/item/bombcore/miniature"), "the bomb is what set it off");
  assert.ok(!spot2(20).isType("/turf/closed/wall/mineral/plastitanium/explosive"), "gone, with its charge");
});
