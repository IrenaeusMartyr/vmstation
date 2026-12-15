// The emotes: which mobs can do them, what they do besides showing a message, and the Me verb
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("emotes", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { runEmote, emoteList } = await import("../src/game/emote");
  const { customEmote, Mute } = await import("../src/game/speech");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  const { z } = world.loadSpaceLevel("emotes", "space", 40, 40, []);
  for (let x = 1; x <= 12; x++) for (let y = 1; y <= 6; y++) world.turfAt(x, y, z)!.changeTurf("/turf/open/floor/plasteel");
  const make = (type: string, x: number) => {
    const h = world.spawn<any>(type, world.turfAt(x, 3, z)!);
    h.said = [] as string[];
    h.shown = [] as string[];
    h.sounds = [] as string[];
    h.toChat = (m: string) => h.said.push(m);
    h.visibleMessage = h.audibleMessage = (m: string) => h.shown.push(m);
    h.playSound = (f: string) => h.sounds.push(f);
    return h;
  };
  const human = (x: number) => make("/mob/living/carbon/human", x);

  const h = human(1);
  runEmote(h, "wave", true);
  assert.equal(h.shown.at(-1), `<b>${h.name}</b> waves.`);
  runEmote(h, "point Bob", true);
  assert.ok(h.shown.at(-1).endsWith("points at bob."));
  runEmote(h, "jiggle", true);
  assert.ok(h.said.at(-1).includes("Unusable emote 'jiggle'"), "the slime's");
  runEmote(h, "jiggle", false);
  assert.equal(h.said.length, 1, "nothing said of one nobody asked for");
  runEmote(h, "nonsense", true);
  assert.ok(h.said.at(-1).includes("'nonsense' emote does not exist"));

  // Screams are only heard when something causes them
  runEmote(h, "scream", true);
  assert.equal(h.sounds.length, 0);
  h.emote("scream");
  assert.equal(h.sounds.length, 1);

  // What they do
  runEmote(h, "slap", true);
  runEmote(h, "circle", true);
  assert.deepEqual(h.held.map((i: any) => i?.type).sort(), ["/obj/item/circlegame", "/obj/item/slapper"]);
  runEmote(h, "slap", true);
  assert.ok(h.said.at(-1).includes("incapable of slapping"));
  runEmote(human(2), "signal three", true);
  const surrenders = human(3);
  runEmote(surrenders, "surrender", true);
  assert.ok(surrenders.paralyzedUntil > Date.now() + 15_000);
  runEmote(surrenders, "dance", true);
  assert.ok(surrenders.said.some((m: string) => m.includes("You cannot dance while stunned!")));
  const faints = human(4);
  runEmote(faints, "faint", true);
  assert.ok(faints.shown.at(-1).endsWith("faints."));
  assert.ok(faints.stat > 0, "asleep");
  const armless = human(5);
  armless.getNumArms = () => 0;
  runEmote(armless, "point clown", true);
  assert.ok(armless.shown.at(-1).includes("tries to point at clown with a leg"));
  const signer = human(6);
  runEmote(signer, "signal 3", true);
  assert.ok(signer.shown.at(-1).endsWith("raises 3 fingers."));
  runEmote(signer, "signal three", true);
  assert.equal(signer.shown.length, 1, "only numbers");

  const monkey = make("/mob/living/carbon/monkey", 7);
  assert.ok(emoteList(monkey).includes("roll") && !emoteList(monkey).includes("salute"));
  const corgi = make("/mob/living/simple_animal/pet/dog/corgi", 8);
  corgi.emote("scream");
  assert.ok(corgi.shown.at(-1).endsWith("makes a loud and pained whimper."));

  // The Me verb
  const me = human(9);
  customEmote(me, "hums <b>loudly</b>");
  assert.ok(me.shown.at(-1).endsWith("hums &lt;b&gt;loudly&lt;/b&gt;"));
  me.emote("me", false, "does nothing");
  assert.equal(me.shown.length, 1, "never by code");
  Object.assign(prompts, { text: async () => "yells at everyone" });
  runEmote(me, "me", true);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(me.said.at(-1).includes("Invalid emote."));
  Object.assign(prompts, { text: async () => "taps a foot", choose: async () => "Hearable" });
  runEmote(me, "me", true);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(me.shown.at(-1).endsWith("taps a foot"));
  me.client = new Proxy({ muted: Mute.IC } as any, { get: (o, k) => (k in o ? o[k] : () => false) });
  customEmote(me, "waves");
  assert.ok(me.said.some((m: string) => m.includes("cannot send IC messages (muted)")));
  me.client = null;
});
