// Speech (mob/living/say.dm, game/say.dm, saymode.dm): verbs and spans, whispers overheard with letters missing,
// critical whispers and last words, speech impediments, hiveminds that swallow the message, and the deaf
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("speech", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const S = await import("../src/game/speech");
  const { airOf } = await import("../src/game/atmos/air");
  const { getOrgan, removeOrgan } = await import("../src/game/medical/organs");
  await bootGame();
  const lvl = world.loadSpaceLevel("speech test", "space", 20, 20, []);
  const room = world.getArea("/area/ruin/powered");
  for (const t of lvl.turfs) if (t) {
    const f = world.changeTurf(t, "/turf/open/floor/plasteel") as any;
    f.area = room;
    const air = airOf(f);
    air?.set("o2", 21.8);
    air?.set("n2", 82);
    if (air) air.temperature = 293.15;
  }
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const heardBy = (m: any) => {
    const lines: string[] = [];
    m.client = { toChat: (h: string) => lines.push(h), send() {}, sendSound() {}, playSoundLocal() {}, queueHud() {}, openWindow() {}, updateWindow() {}, setViewRange() {}, sendFx() {}, muted: 0, prefs: {} };
    m.hearMessage = (h: string) => lines.push(h);
    return lines;
  };
  const a = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  const near = world.spawn<any>("/mob/living/carbon/human", at(6, 5));
  const mid = world.spawn<any>("/mob/living/carbon/human", at(7, 5));
  const far = world.spawn<any>("/mob/living/carbon/human", at(10, 5));
  a.name = a.realName = "Alice";
  const nearL = heardBy(near), midL = heardBy(mid), farL = heardBy(far);

  // Plain speech, with the yell span on a double exclamation mark
  S.livingSay(a, "hello there");
  assert.ok(nearL.some((l) => l.includes("Alice") && l.includes("says") && l.includes("Hello there")), nearL.join("\n"));
  assert.ok(farL.length >= 1, "heard across the room");
  S.livingSay(a, "help!!");
  assert.ok(nearL.some((l) => l.includes("yells") && l.includes("yell")), "yelled");

  // Whispers: a tile away in full, two tiles away with letters missing, further not at all
  nearL.length = midL.length = farL.length = 0;
  S.livingSay(a, "#the secret is in the toolbox");
  assert.ok(nearL.some((l) => l.includes("whispers") && l.includes("The secret is in the toolbox")), "whispered");
  assert.ok(midL.length === 1 && !midL[0].includes("The secret is in the toolbox"), "overheard with letters missing");
  assert.strictEqual(farL.length, 0, "out of earshot");

  // Stuttering and slurring change the verb
  nearL.length = 0;
  a.stuttering = 10;
  S.livingSay(a, "hello");
  assert.ok(nearL.some((l) => l.includes("stammers")), "stammers");
  a.stuttering = 0;
  a.slurring = 10;
  S.livingSay(a, "hello");
  assert.ok(nearL.some((l) => l.includes("slurs")), "slurs");
  a.slurring = 0;

  // A hivemind key a non-changeling can't use is swallowed, not said aloud
  nearL.length = 0;
  S.livingSay(a, ":g psst");
  assert.strictEqual(nearL.length, 0, "the hivemind key eats the message");

  // The deaf see someone talking but hear nothing
  nearL.length = 0;
  near.earDeaf = 10;
  S.livingSay(a, "can you hear me");
  assert.ok(nearL.some((l) => l.includes("something but you cannot hear")), nearL.join("\n"));
  near.earDeaf = 0;

  // Tongues: a lizard's hisses, a robotic voicebox's font, and without a tongue the hard consonants go
  const { insertOrgan } = await import("../src/game/medical/organs");
  insertOrgan(a, world.spawn<any>("/obj/item/organ/tongue/lizard", at(5, 5)), null);
  nearL.length = 0;
  S.livingSay(a, "yes sir");
  assert.ok(nearL.some((l) => l.includes("hisses") && l.includes("Yesss sssir")), nearL.join("\n"));
  insertOrgan(a, world.spawn<any>("/obj/item/organ/tongue/robot", at(5, 5)), null);
  nearL.length = 0;
  S.livingSay(a, "beep");
  assert.ok(nearL.some((l) => l.includes("states") && l.includes("robot")), "voicebox");
  removeOrgan(a, getOrgan(a, "tongue")!, null);
  nearL.length = 0;
  S.livingSay(a, "good dog");
  assert.ok(nearL.some((l) => !l.includes("Good dog") && l.includes("says")), "tongueless");

  // Ears: no ears, no hearing; damaged ears count down deafness
  const ears = getOrgan(near, "ears") as any;
  ears.adjustEarDamage(0, 5);
  assert.ok(near.earDeaf >= 5 && !near.canHear(), "deafened");
  ears.restoreEars();
  assert.ok(near.canHear(), "restored");
  removeOrgan(near, ears, null);
  assert.ok(!near.canHear(), "no ears, no hearing");
  insertOrgan(near, ears, null);

  // No lungs, no voice
  const lungs = getOrgan(a, "lungs")!;
  removeOrgan(a, lungs, null);
  nearL.length = 0;
  S.livingSay(a, "hello");
  assert.strictEqual(nearL.length, 0, "can't speak without lungs");

  // Last words: someone in full crit can only whisper, and whispering their last breath, they succumb
  const b = world.spawn<any>("/mob/living/carbon/human", at(5, 6));
  b.name = "Bob";
  b.adjustOxyLoss(150);
  b.updateHealth();
  assert.strictEqual(b.stat, Stat.Unconscious);
  nearL.length = 0;
  S.livingSay(b, "avenge me");
  assert.strictEqual(nearL.length, 0, "full crit can't speak aloud");
  S.livingSay(b, "#avenge me");
  assert.ok(nearL.some((l) => l.includes("last breath")), nearL.join("\n"));
  assert.ok(b.lastWords.length > 0 && b.stat === Stat.Dead, "succumbed");

  // in_character_filter.txt: a filtered word stops the message, warns with the word in bold and is tallied
  const { icFilter } = await import("../src/game/ic_filter");
  const { SSblackbox } = await import("../src/game/blackbox");
  const real = icFilter.regex;
  icFilter.regex = /\b(lol)\b/i;
  const c = world.spawn<any>("/mob/living/carbon/human", at(5, 7));
  const own = heardBy(c);
  const ownChat: string[] = [];
  c.toChat = (m: string) => ownChat.push(m);
  const before = nearL.length;
  S.livingSay(c, "that is so LOL funny");
  assert.equal(nearL.length, before, "nobody hears it");
  assert.ok(ownChat.some((m) => m.includes("prohibited in IC chat") && m.includes("<span replaceRegex='show_filtered_ic_chat'>\"")), ownChat.join("\n"));
  assert.equal((SSblackbox.feedbackData("ic_blocked_words") as any)?.lol, 1);
  S.livingSay(c, "lollipop", { forced: "test" });
  assert.equal(ownChat.filter((m) => m.includes("prohibited")).length, 1, "forced speech and other words get through");
  icFilter.regex = real;
  void own;
});
