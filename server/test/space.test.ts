// deep space: the DJ station ruin + lost radio exist, and drifting off the station edge takes you across
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("deep space and the lost radio", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const deep = world.levelsWithTrait("space")[0];
  assert.ok(deep, "deep space level exists");
  const radio = [...world.atoms.values()].find((a: any) => a.type === "/obj/machinery/jukebox/lost_radio") as any;
  assert.ok(radio, "lost radio placed");
  assert.equal(radio.z, deep.z);
  assert.equal(radio.color, "#ff88cc");
  // Station edge -> deep space
  const st = world.level(world.stationZ)!;
  const edge = world.turfAt(1, Math.floor(st.height / 2), st.z)!;
  assert.ok(edge.isType("/turf/open/space"), "station edge is space");
  const thing = world.spawn<any>("/obj/item/toy/crayon/red", world.turfAt(2, Math.floor(st.height / 2), st.z));
  thing.forceMove(edge);
  // Where the west edge leads depends on how the crosslinked levels were laid out this round
  assert.ok((edge as any).destinationZ > 0, "the edge is linked");
  assert.equal(thing.z, (edge as any).destinationZ, "drifted across");
});
