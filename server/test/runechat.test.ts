// Runechat (datums/chatmessage.dm): messages over speakers' heads for listeners who have it on, clipped to their
// limit, coloured from the speaker's name (darker in italics), small for things that aren't mobs, over the source
// for radio, and the talk.dmi bubble for those who have it off
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("runechat", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { S2C } = await import("@vmstation/shared");
  const { Stat } = await import("../src/engine/mob");
  const S = await import("../src/game/speech");
  const R = await import("../src/game/runechat");
  await bootGame();
  const lvl = world.loadSpaceLevel("runechat test", "space", 20, 20, []);
  const { airOf } = await import("../src/game/atmos/air");
  for (const t of lvl.turfs) if (t) {
    const air = airOf(world.changeTurf(t, "/turf/open/floor/plasteel") as any);
    air?.set("o2", 21.8);
    air?.set("n2", 82);
    if (air) air.temperature = 293.15;
  }
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const listen = (m: any, prefs: Record<string, unknown> = {}) => {
    const got: any[] = [];
    const fx: any[] = [];
    m.client = { toChat() {}, send: (k: string, d: any) => k === S2C.runechat && got.push(d), sendSound() {}, playSoundLocal() {}, queueHud() {}, openWindow() {}, updateWindow() {}, setViewRange() {}, sendFx: (f: any) => fx.push(f), muted: 0, prefs };
    return { got, fx };
  };
  const a = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  a.name = a.realName = "Alice";
  const b = world.spawn<any>("/mob/living/carbon/human", at(6, 5));
  const L = listen(b);

  S.livingSay(a, "hello there");
  const m = L.got.at(-1);
  assert.ok(m, "a message over Alice");
  assert.equal(m.target, a.id);
  assert.equal(m.text, "Hello there", "the words alone, unquoted");
  assert.equal(m.color, R.colorizeString("Alice"));
  assert.equal(m.lifespan, 5000);
  assert.ok(!m.classes.includes("small"));
  // The same name always makes the same colour, and a pastel one
  assert.equal(R.colorizeString("Alice"), R.colorizeString("Alice"));
  assert.match(R.colorizeString("Bob") ?? "#000000", /^#[0-9a-f]{6}$/);

  // Clipped to the listener's limit
  b.client.prefs.maxChatLength = 3;
  S.livingSay(a, "hello there");
  assert.equal(L.got.at(-1).text, "Hel...");
  b.client.prefs.maxChatLength = 110;

  // Runechat off: the speech bubble instead, by how the line ends
  b.client.prefs.chatOnMap = false;
  const before = L.got.length;
  S.livingSay(a, "really?");
  assert.equal(L.got.length, before, "no runechat");
  assert.ok(L.fx.some((f) => f.kind === "flick" && f.id === a.id && f.icon === "icons/mob/talk" && f.state === "default1" && f.overlay), "the question bubble");
  b.client.prefs.chatOnMap = true;
  // Those with it on don't get the bubble
  L.fx.length = 0;
  S.livingSay(a, "hi");
  assert.ok(!L.fx.some((f) => f.icon === "icons/mob/talk"));

  // Things that aren't mobs are small, unless the listener doesn't want them at all
  const thing = world.spawn<any>("/obj/item/toy/crayon/red", at(5, 6));
  S.sendSpeech(thing, "beep", 7, [], null, null);
  assert.equal(L.got.at(-1).target, thing.id);
  assert.ok(L.got.at(-1).classes.includes("small"));
  b.client.prefs.seeChatNonMob = false;
  const n = L.got.length;
  S.sendSpeech(thing, "beep", 7, [], null, null);
  assert.equal(L.got.length, n);
  b.client.prefs.seeChatNonMob = true;

  // Italics use the darker colour
  S.sendSpeech(a, "psst", 7, ["italics"], null, null);
  assert.equal(L.got.at(-1).color, R.colorizeString("Alice", 0.85, 0.85));

  // Unconscious, nothing
  b.stat = Stat.Unconscious;
  const u = L.got.length;
  S.livingSay(a, "wake up");
  assert.equal(L.got.length, u);
  b.stat = Stat.Conscious;

  // Over the radio: over whoever spoke, with the radio icon, but never our own voice
  const V = world.spawn<any>("/atom/movable/virtualspeaker", null);
  V.source = a;
  V.name = a.name;
  R.createChatMessage(b, V, () => "over", []);
  assert.equal(L.got.at(-1).target, a.id);
  assert.ok(L.got.at(-1).classes.includes("virtual-speaker"));
  const own = world.spawn<any>("/atom/movable/virtualspeaker", null);
  own.source = b;
  const r = L.got.length;
  R.createChatMessage(b, own, () => "mine", []);
  assert.equal(L.got.length, r);

  // Whitespace and URL schemes
  R.createChatMessage(b, a, () => "   ", []);
  assert.equal(L.got.length, r);
  R.createChatMessage(b, a, () => "see https://example.com", []);
  assert.equal(L.got.at(-1).text, "see example.com");
});
