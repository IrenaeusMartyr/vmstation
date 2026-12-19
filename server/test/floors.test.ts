// Floors and walls with looks of their own (floor/*.dm, closed.dm), and how they join up (icon_smoothing.dm)
process.env.VMSTATION_ENV = "testing";
import { test, before } from "node:test";
import assert from "node:assert/strict";

let world: any;
let SSiconSmooth: any;
let human: any;
const at = (x: number, y: number) => world.turfAt(x, y, level.z);
let level: any;

before(async () => {
  const { bootGame } = await import("../src/game/index");
  await bootGame();
  ({ world } = await import("../src/engine/world"));
  ({ SSiconSmooth } = await import("../src/game/smoothing"));
  level = world.loadSpaceLevel("floors test", "space", 40, 40, []);
  for (let x = 2; x <= 30; x++) for (let y = 2; y <= 30; y++) at(x, y).changeTurf("/turf/open/floor/plating");
  human = world.spawn("/mob/living/carbon/human", at(3, 3));
});

const corners = (T: any) => (T.smoothCorners ?? []).map((o: any) => o.state);

test("the station's maps are smoothed when the game starts", () => {
  const unsmoothed: string[] = [];
  for (const t of world.level(world.stationZ).turfs) for (const a of t ? [t, ...t.contents] : []) if (a.smooth && !a.smoothCorners) unsmoothed.push(a.type);
  assert.deepEqual([...new Set(unsmoothed)], []);
});

test("a lone outer corner of a shuttle wall is cut off, with the floor beside it showing", () => {
  for (const [x, y] of [[10, 10], [11, 10], [10, 11]]) at(x, y).changeTurf("/turf/closed/wall/mineral/titanium");
  SSiconSmooth.flush();
  const wall = at(10, 10);
  assert.deepEqual(corners(wall), ["plating", "d-sw", "d-sw-0"]);
  assert.equal(wall.smoothCorners[0].icon, "icons/turf/floors");
  assert.ok(wall.smoothCorners[0].layer < 0, "under the wall");
  assert.equal(wall.iconState, "");
  at(11, 11).changeTurf("/turf/closed/wall/mineral/titanium");
  SSiconSmooth.flush();
  assert.deepEqual(corners(wall).slice(1), ["d-sw", "d-sw-1"], "filled in behind");
  // A wall mapped against space shows space whatever is beside it
  for (const [x, y] of [[20, 10], [21, 10], [20, 11]]) at(x, y).changeTurf("/turf/closed/wall/mineral/titanium/overspace");
  SSiconSmooth.flush();
  assert.equal(at(20, 10).smoothCorners[0].icon, "icons/turf/space");
  assert.equal(at(20, 10).smoothCorners[0].plane, -95);
});

test("a shuttle's walls don't join the station's", () => {
  at(10, 20).changeTurf("/turf/closed/wall");
  at(11, 20).changeTurf("/turf/closed/wall");
  SSiconSmooth.flush();
  assert.deepEqual(corners(at(10, 20)), ["1-i", "2-e", "3-i", "4-e"]);
  at(11, 20).area = world.getArea("/area/shuttle/mining");
  world.queueSmooth(at(10, 20));
  SSiconSmooth.flush();
  assert.deepEqual(corners(at(10, 20)), ["1-i", "2-i", "3-i", "4-i"]);
});

test("lava, chasms and the necropolis walls join up", () => {
  for (const type of ["/turf/open/lava/smooth", "/turf/open/chasm", "/turf/closed/indestructible/riveted/boss", "/turf/open/floor/plating/ashplanet/ash", "/turf/open/indestructible/hierophant"]) {
    at(14, 14).changeTurf(type);
    at(15, 14).changeTurf(type);
    SSiconSmooth.flush();
    assert.deepEqual(corners(at(14, 14)), ["1-i", "2-e", "3-i", "4-e"], type);
  }
  assert.equal(at(14, 14).iconState, "floor");
});

test("dirt on tiles joins the walls, dirt on planks doesn't", () => {
  at(5, 25).changeTurf("/turf/open/floor/wood");
  const plain = world.spawn("/obj/effect/decal/cleanable/dirt", at(5, 25));
  assert.equal(plain.smooth, 0);
  at(8, 25).changeTurf("/turf/open/floor/plasteel");
  at(8, 26).changeTurf("/turf/closed/wall");
  const tiled = world.spawn("/obj/effect/decal/cleanable/dirt", at(8, 25));
  SSiconSmooth.flush();
  assert.equal(tiled.icon, "icons/effects/dirt");
  assert.deepEqual(corners(tiled), ["1-n", "2-n", "3-i", "4-i"]);
});

test("planks come up whole with a screwdriver and ruined with a crowbar", () => {
  const T = () => at(4, 8);
  const planks = () => T().contents.filter((c: any) => c.isType("/obj/item/stack/tile/wood")).length;
  T().placeOnTop("/turf/open/floor/wood");
  assert.ok(T().examine(human).some((l: string) => l.includes("screws")));
  T().screwdriverAct(human, world.spawn("/obj/item/screwdriver", at(3, 3)));
  assert.equal(T().type, "/turf/open/floor/plating");
  assert.equal(planks(), 1);
  T().placeOnTop("/turf/open/floor/wood");
  T().crowbarAct(human, world.spawn("/obj/item/crowbar", at(3, 3)));
  assert.equal(T().type, "/turf/open/floor/plating");
  assert.equal(planks(), 1, "destroyed in the process");
});

test("carpet that's torn or burnt comes off, snow can't be pried", () => {
  at(4, 10).placeOnTop("/turf/open/floor/carpet");
  at(4, 10).burnTile();
  assert.equal(at(4, 10).type, "/turf/open/floor/plating");
  at(4, 11).placeOnTop("/turf/open/floor/grass/snow");
  assert.equal(at(4, 11).crowbarAct(human, world.spawn("/obj/item/crowbar", at(3, 3))), false);
  assert.equal(at(4, 11).type, "/turf/open/floor/grass/snow");
});

test("circuit floors flash red while the doomsday device counts down", () => {
  const T = at(6, 6).changeTurf("/turf/open/floor/circuit");
  const off = at(6, 7).changeTurf("/turf/open/floor/circuit/off");
  assert.equal(T.iconState, "bcircuit");
  assert.equal(T.lightRange, 1.4);
  const nuke = { destroyed: false };
  world.events.emit("nukeThreat", nuke, true);
  assert.equal(T.iconState, "rcircuitanim");
  assert.equal(T.lightColor, "#FA644B");
  assert.equal(off.iconState, "bcircuitoff");
  world.events.emit("nukeThreat", nuke, false);
  assert.equal(T.iconState, "bcircuit");
  assert.notEqual(T.lightColor, "#FA644B");
});

test("mineral floors break into their own look, and fake windows have a grille in them", () => {
  const gold = at(6, 9).changeTurf("/turf/open/floor/mineral/gold");
  gold.breakTile();
  assert.equal(gold.iconState, "gold_dam");
  const glass = at(6, 11).changeTurf("/turf/closed/indestructible/fakeglass");
  SSiconSmooth.flush();
  assert.equal(glass.iconState, "");
  assert.ok(glass.overlays.some((o: any) => o.state === "grille" && o.layer < 0));
  assert.ok(glass.overlays.some((o: any) => o.state === "1-i"));
});
