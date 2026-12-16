// Footsteps (original footstep component), area ambience and lobby title music
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("footsteps and ambience", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { playFootstep } = await import("../src/game/footsteps");
  const { enteredArea, playTitleMusic, loginMusic } = await import("../src/game/ambience");
  await bootGame();
  const floors = [...world.level(world.stationZ)!.turfs].filter((x: any) => x && x.isType("/turf/open/floor") && !x.isType("/turf/open/floor/plating") && !x.isBlocked()) as any[];
  const t = floors[0];
  const played: { file: string; volume: number }[] = [];
  const orig = world.playSound.bind(world);
  (world as any).playSound = (_s: any, file: string, volume: number) => played.push({ file, volume });
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  // Original: every second step plays a sound
  for (let i = 0; i < 6; i++) playFootstep(h);
  assert.equal(played.length, 3, "one sound every other step");
  // Barefoot human on a floor: hardbarefoot
  assert.ok(played.every((p) => /hardbarefoot\d\.ogg$/.test(p.file)), `barefoot sounds: ${played.map((p) => p.file)}`);
  played.length = 0;
  assert.ok(h.equipToSlot(world.spawn("/obj/item/clothing/shoes/sneakers/black", t), "shoes", true));
  for (let i = 0; i < 2; i++) playFootstep(h);
  assert.ok(played.length === 1 && /footstep\/floor\d\.ogg$/.test(played[0].file), `shod sounds: ${played.map((p) => p.file)}`);
  assert.equal(played[0].volume, 75, "carbon volume 75 on floor");
  // Walking halves it
  played.length = 0;
  h.moveIntent = "walk";
  for (let i = 0; i < 2; i++) playFootstep(h);
  assert.equal(played[0].volume, 37.5);
  (world as any).playSound = orig;

  // ambience: ship hum on first area entry, area ambience at most once a minute
  const sent: any[] = [];
  const p: any = { connected: true, sendSound: (s: any) => sent.push(s), playSoundLocal: (s: any) => sent.push(s), inLobby: false, queueHud: () => {}, prefs: { hearAmbience: true, hearShipAmbience: true, lobbyMusic: true } };
  h.client = p;
  const other = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && x.area !== t.area && x.area.ambientsounds?.length) as any;
  const rnd = Math.random;
  Math.random = () => 0; // prob(35) passes
  h.forceMove(other);
  enteredArea(h, t);
  Math.random = rnd;
  assert.ok(sent.some((s) => s.channel === "buzz" && s.loop && s.file === "sound/ambience/shipambience"), "ship hum");
  assert.ok(sent.some((s) => s.channel === "ambience"), "area ambience");
  const n = sent.length;
  Math.random = () => 0;
  enteredArea(h, t);
  Math.random = rnd;
  assert.equal(sent.filter((s) => s.channel === "ambience").length, 1, "cooldown");
  assert.equal(sent.length, n, "hum only once");

  // lobby title music
  const lobby: any[] = [];
  playTitleMusic({ sendSound: (s: any) => lobby.push(s), playSoundLocal: (s: any) => lobby.push(s), prefs: { lobbyMusic: true } } as any);
  assert.equal(lobby[0].channel, "lobby");
  assert.match(lobby[0].file, /^sound\/ambience\/(title\d|clown)$/);
  void loginMusic;
});
