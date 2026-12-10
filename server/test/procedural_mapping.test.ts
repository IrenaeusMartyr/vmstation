// Procedural mapping (modules/procedural_mapping): generators through the mapGenerator landmark, the borders, the
// cellular automata, the mass deletion's backwards flag and the debug verb's prompts
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("procedural mapping", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { VERBS } = await import("../src/game/verb_registry");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  const lvl = world.loadSpaceLevel("Procgen", "away", 60, 60, []);
  const z = lvl.z;
  const at = (x: number, y: number): any => world.turfAt(x, y, z);
  const box = (x1: number, y1: number, x2: number, y2: number) => {
    const out: any[] = [];
    for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) out.push(at(x, y));
    return out;
  };
  const landmark = (type: string, x1: number, y1: number, x2: number, y2: number) =>
    world.spawn("/obj/effect/landmark/mapGenerator", at(x1, y1), { startTurfX: x1, startTurfY: y1, endTurfX: x2, endTurfY: y2, mapGeneratorType: type });

  // A cult room: cult floor inside, cult walls round the edge, and air
  landmark("/datum/mapGenerator/cult", 2, 2, 8, 8);
  assert.ok(box(3, 3, 7, 7).every((t) => t.isType("/turf/open/floor/engine/cult")), "the floor");
  assert.ok([at(2, 2), at(8, 5), at(5, 8)].every((t) => t.isType("/turf/closed/wall/mineral/cult")), "the walls");
  assert.ok(at(5, 5).air.totalMoles() > 0, "repressurized");

  // Nature: grass everywhere, and flora on some of it
  landmark("/datum/mapGenerator/nature", 10, 10, 25, 25);
  const nature = box(10, 10, 25, 25);
  assert.ok(nature.every((t) => t.isType("/turf/open/floor/grass")), "grass");
  assert.ok(nature.some((t) => t.contents.some((c: any) => c.isType("/obj/structure/flora"))), "and plants");

  // The mass deletion keeps turfs when told to delete them
  const crate = world.spawn<any>("/obj/structure/closet/crate", at(5, 5));
  const monkey = world.spawn<any>("/mob/living/carbon/monkey", at(5, 5));
  landmark("/datum/mapGenerator/massdelete/nomob", 4, 4, 6, 6);
  assert.ok(crate.destroyed, "the crate is gone");
  assert.ok(!monkey.destroyed, "the monkey stays");
  assert.ok(at(5, 5).isType("/turf/open/floor/engine/cult"), "and so does the floor");

  // A maze from a cellular automaton: floors and walls only
  landmark("/datum/mapGenerator/ca/maze", 30, 30, 50, 50);
  const maze = box(30, 30, 49, 49);
  assert.ok(maze.every((t) => t.isType("/turf/open/floor/plating") || t.isType("/turf/closed/wall")), "a maze");
  assert.ok(at(50, 40).isType("/turf/open/space"), "its width stops a column short");

  // The debug verb runs the nature generator over the typed box
  const replies = ["40;2;" + z, "45;6;" + z];
  const oldText = prompts.text;
  const oldChoose = prompts.choose;
  prompts.text = async () => replies.shift() ?? null;
  // "None" leaves each module's own flags; "All" would keep even the grass from clustering
  prompts.choose = async () => "None";
  const said: string[] = [];
  const player: any = { mob: null, key: "admin", toChat: (m: string) => said.push(m) };
  await VERBS.get("debugNatureMapGenerator")!.run(player, {});
  assert.deepEqual(said, ["Defining Region", "Region Defined", "Generating Region", "Generated Region"]);
  assert.ok(box(40, 2, 45, 6).every((t) => t.isType("/turf/open/floor/grass")), "grass from the verb");
  // Cancelling the cluster flags stops it
  replies.push("1;1;" + z, "2;2;" + z);
  prompts.choose = async () => null;
  said.length = 0;
  await VERBS.get("debugNatureMapGenerator")!.run(player, {});
  assert.deepEqual(said, ["Invalid Cluster Flags"]);
  prompts.text = oldText;
  prompts.choose = oldChoose;
});
