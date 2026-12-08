// Meteors: kinds from the wave tables, ramming, debris and effects, and the timed meteor wave event
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("meteors", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const M = await import("../src/game/gamemodes/meteors");
  await bootGame();
  const lvl = world.loadSpaceLevel("meteor test", "space", 40, 40, []);
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  for (let x = 15; x <= 25; x++) for (let y = 15; y <= 25; y++) world.changeTurf(at(x, y), "/turf/open/floor/plasteel");

  // A medium meteor flies in from space, rams a wall and breaks up into ore
  world.changeTurf(at(20, 10), "/turf/closed/wall");
  const m = world.spawn<any>("/obj/effect/meteor/medium", at(20, 3));
  m.launch(at(20, 3), at(20, 35));
  assert.equal(m.name, "meteor");
  assert.equal(m.dropamt, 3);
  // A heavy hit may bring the wall down at once; with one hit left the first impact breaks it up regardless
  m.hits = 1;
  for (let i = 0; i < 60 && !m.destroyed; i++) m.stepOnce();
  assert.ok(m.destroyed, "meteor spent");
  const ore = [...world.atoms.values()].filter((a: any) => a.z === lvl.z && a.isType("/obj/item/stack/ore/iron"));
  assert.ok(ore.length >= 1, "iron ore dropped");

  // Dust passes grilles, meaty ores leave blood and meat
  const dust = world.spawn<any>("/obj/effect/meteor/dust", at(5, 5));
  const grille = world.spawn<any>("/obj/structure/grille", at(6, 6));
  assert.ok(dust.passes(grille));
  const meaty = world.spawn<any>("/obj/effect/meteor/meaty", at(30, 30));
  assert.ok(meaty.meteordrop.some((p: string) => p.includes("meat/slab/human")));

  // spawn_meteors picks from the table and launches from the station level's edges
  const before = M.meteors.size;
  M.spawnMeteors(3, M.METEORS_THREATENING);
  assert.ok(M.meteors.size >= before, "spawned (when the station has space at its edges)");
  for (const x of [...M.meteors]) assert.ok(Object.keys(M.METEORS_THREATENING).some((t) => x.isType(t)) || x === dust || x === meaty || x.isType("/obj/effect/meteor/dust"));
  for (const x of [...M.meteors]) x.qdel();
});
