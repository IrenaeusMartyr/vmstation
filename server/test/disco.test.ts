// The radiant dance machine (dance_machine.dm)
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.VMSTATION_ENV = "testing";

test("the radiant dance machine", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { loadTracks } = await import("../src/game/machinery/jukebox");
  await bootGame();
  // The songs come from the folder, each with its length and beat in its name
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jukebox-"));
  for (const f of ["Test Hustle+1800+5.ogg", "no beat+1800.ogg", "exclude", "junk+x+5.ogg"]) fs.writeFileSync(path.join(dir, f), "");
  const songs = loadTracks(dir);
  fs.rmSync(dir, { recursive: true });
  assert.deepEqual(songs, [{ name: "Test Hustle", url: "/jukebox/Test%20Hustle%2B1800%2B5.ogg", length: 1800, beat: 5 }]);

  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const d = world.spawn<any>("/obj/machinery/jukebox/disco", here);
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  h.hasUnlimitedAccess = () => true;
  d.stat = 0;
  d.attackHand(h);
  assert.ok(said.at(-1)!.includes("must be anchored"));
  d.attackBy(world.spawn("/obj/item/wrench", here), h);
  assert.ok(d.anchored && said.at(-1)!.includes("secure"));
  d.attackHand(h);
  assert.ok(said.at(-1)!.includes("No music tracks"));
  d.songs = songs;
  d.selection = songs[0];
  assert.ok(d.uiData().html.includes("Track Length: 3 minutes"));
  await d.uiAct(h, "toggle");
  assert.ok(d.active && d.iconState === "disco-active");
  assert.ok(d.spotlights.length >= 4, `spotlights (${d.spotlights.length})`);
  const north = d.spotlights.find((l: any) => l.x === here.x && l.y === here.y + 1);
  if (north) assert.equal(north.lightColor, "#FA8282", "red to the north");
  await d.uiAct(h, "select");
  assert.ok(said.at(-1)!.includes("cannot change the song"));
  // the dance moves
  const fx: any[] = [];
  const was = world.fx;
  world.fx = (f: any) => fx.push(f);
  void d.dance3(h);
  await passTime(300);
  world.fx = was;
  assert.equal(fx[0].offsets.length, 76, "three quarters of a hundred steps, and back");
  // Turned off, it stops on the next cycle and then needs ten seconds
  await d.uiAct(h, "toggle");
  d.process(2);
  assert.equal(d.spotlights.length, 0, "the lights go when the music stops");
  assert.ok(!d.active && d.iconState === "disco");
  await d.uiAct(h, "toggle");
  assert.ok(!d.active && said.at(-1)!.includes("still resetting"));
});
