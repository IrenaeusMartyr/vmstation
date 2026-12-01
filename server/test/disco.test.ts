// The radiant dance machine (dance_machine.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("the radiant dance machine", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SONGS } = await import("../src/game/machinery/jukebox");
  await bootGame();
  SONGS.push({ title: "Test Hustle", url: "https://example.invalid/song.ogg" } as any);
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const d = world.spawn<any>("/obj/machinery/jukebox/disco", here);
  d.say = () => {};
  d.play(SONGS.length - 1, null);
  assert.ok(d.active);
  assert.ok(d.spotlights.length >= 4, `spotlights (${d.spotlights.length})`);
  const north = d.spotlights.find((l: any) => l.x === here.x && l.y === here.y + 1);
  if (north) assert.equal(north.lightColor, "#FA8282", "red to the north");
  // the dance moves
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.toChat = () => {};
  d.dance(h);
  await new Promise((r) => setTimeout(r, 300));
  d.stopAll();
  assert.equal(d.spotlights.length, 0, "the lights go when the music stops");
  assert.ok(!d.active);
});
