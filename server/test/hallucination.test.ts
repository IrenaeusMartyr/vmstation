// Hallucinations: the tick, every kind running cleanly, and what only the victim sees
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("hallucinations", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { game } = await import("../src/game/hooks");
  const hal = await import("../src/game/hallucination");
  await bootGame();
  world.pressureAt = () => 101.325; // sounds carry
  const lvl = world.loadSpaceLevel("hal test", "space", 30, 30, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const chat: string[] = [];
  const sounds: any[] = [];
  const human = (x: number, y: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(x, y));
    h.toChat = (m: string) => chat.push(m);
    return h;
  };
  const victim = human(10, 10);
  const runechat: any[] = [];
  victim.client = { sendSound: (s: any) => sounds.push(s), playSoundLocal: (s: any) => sounds.push(s), sendFx: () => {}, toChat: (m: string) => chat.push(m), send: (_k: string, d: any) => runechat.push(d), prefs: {} };
  victim.hearMessage = (html: string) => chat.push(html);
  victim.updateHud = () => {};
  const other = human(12, 10);
  const far = human(25, 25);
  world.spawn("/obj/machinery/atmospherics/components/unary/vent_pump", at(13, 13));
  world.spawn("/obj/machinery/door/airlock", at(8, 10));
  world.changeTurf(at(16, 10), "/turf/closed/wall");

  // Every kind runs without throwing
  for (const k of Object.keys(hal.HALLUCINATIONS)) assert.ok(hal.hallucinate(victim, k), k);

  // Delusions only change how others look to the victim
  const imgs = await hal.halDelusion(victim, "corgi", 0, false);
  assert.ok(imgs.length >= 2, "everyone else changed");
  const base = other.appearance();
  assert.equal(game.viewerAppearance(victim, other, base).state, "corgi", "victim sees a corgi");
  assert.equal(game.viewerAppearance(other, other, base).state, base.state, "nobody else does");
  for (const i of imgs) hal.removeImage(victim, i);
  assert.equal(game.viewerAppearance(victim, other, base).state, base.state, "and it wears off");

  // Lying HUD and fake alerts
  hal.setScrewyhud(victim, "dead");
  assert.equal(victim.healthHud().state, "health7");
  hal.setScrewyhud(victim, "");
  assert.notEqual(victim.healthHud().state, "health7");

  // Fake sounds come with a position and go to the victim only
  sounds.length = 0;
  const { playSoundLocal } = await import("../src/engine/sound");
  playSoundLocal(victim, at(15, 15), "sound/machines/airlock.ogg", 30);
  assert.equal(sounds.length, 1);
  assert.equal(victim.x + sounds[0].dx, 15);

  // The tick: points wear off, and something happens
  victim.hallucination = 10;
  chat.length = 0;
  sounds.length = 0;
  world.events.emit("metabolize", victim, 2);
  assert.equal(victim.hallucination, 9, "a point wears off");
  // Chat-style hallucinations from the person next to you
  chat.length = 0;
  hal.hallucinate(victim, "chat");
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(chat.some((m) => m.includes(other.name) || m.includes("[Common]")), `heard something: ${chat.join(" | ")}`);
  assert.ok(runechat.length, "and saw it over their head");
  void far;
  // Let the slower ones play out (and fail loudly if they throw)
  await new Promise((r) => setTimeout(r, 15000));
});
