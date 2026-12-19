// Instruments (musician.dm): parse a song, play it, and the right note files sound
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("instruments", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  const user = world.spawn<any>("/mob/living/carbon/human", floor);
  const violin = world.spawn<any>("/obj/item/instrument/violin", floor);
  user.putInHand(violin, user.activeHand);
  assert.equal(violin.song.instrumentDir, "violin");
  // ParseSong(): the BPM line, and a line too long dropped with the count of the lines kept so far
  violin.song.parseSong(`BPM: 600\nC,D#,E4-G/2\n${"C,".repeat(30)}\nC`, user);
  assert.equal(violin.song.tempo, 1);
  assert.equal(violin.song.lines.length, 2);
  const played: string[] = [];
  user.client = { prefs: { hearInstruments: true }, sendSound: (s: any) => played.push(s.file), playSoundLocal: (s: any) => played.push(s.file), toChat() {}, send() {}, queueHud() {}, openWindow() {}, updateWindow() {}, closeWindow() {} };
  violin.song.lastHearcheck = -10; // last_hearcheck starts at 0, so the first check waits for world.time 4
  violin.song.playing = true;
  await violin.song.playsong(user);
  // D# becomes Eb; E4 is remembered for later E's; C stays in octave 3. The violin's notes are the rendered MIDI
  assert.deepEqual(played, ["sound/instruments/violin/Cn3", "sound/instruments/violin/Eb3", "sound/instruments/violin/En4", "sound/instruments/violin/Gn3", "sound/instruments/violin/Cn3"]);
  assert.equal(violin.song.playing, false);
  // sanitize_tempo(): whole ticks, at least one
  assert.equal(violin.song.sanitizeTempo(-0.3), 0.5);
  assert.equal(violin.song.sanitizeTempo(1.3), 1.5);
  // Topic(): help and edit take 1 or 2, lines are counted from 1, new lines are cut to 49 characters
  const { prompts } = await import("../src/game/input");
  const realText = prompts.text;
  (prompts as any).text = async () => "D".repeat(60);
  await violin.song.topic(user, { newline: 1 });
  assert.equal(violin.song.lines.at(-1).length, 49);
  await violin.song.topic(user, { deleteline: 1 });
  assert.equal(violin.song.lines[0], "C");
  await violin.song.topic(user, { help: 2 });
  assert.equal(violin.song.help, true);
  await violin.song.topic(user, { tempo: 0.5 });
  assert.equal(violin.song.tempo, 1.5);
  prompts.text = realText;
  // A piano won't play until it's bolted down
  const piano = world.spawn<any>("/obj/structure/piano/unanchored", floor);
  assert.equal(piano.anchored, false);
  assert.ok(["space minimoog", "space piano"].includes(piano.name));
  let opened = 0;
  user.client.openWindow = () => opened++;
  piano.attackHand(user);
  assert.equal(opened, 0, "unanchored");
  piano.anchored = true;
  piano.attackHand(user);
  assert.equal(opened, 1);
  assert.equal(user.machine, piano);
  user.client = null;

  // The harmonica stops when you talk
  const harmonica = world.spawn<any>("/obj/item/instrument/harmonica", floor);
  user.dropItem(violin);
  user.putInHand(harmonica, user.activeHand);
  harmonica.song.playing = true;
  world.events.emit("mobSay", user, { message: "hi", spans: [], language: null, mode: null, uppercase: false });
  assert.equal(harmonica.song.playing, false);
  assert.ok(user.actions.some((a: any) => a.name === "Use Instrument"), "its button");

  // A spectral trumpet hurts the mortal who plays it, and a doot past their limit makes a skeleton
  const trumpet = world.spawn<any>("/obj/item/instrument/trumpet/spectral", floor);
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  victim.adjustStaminaLoss(90);
  const orig = prompts.text;
  prompts.text = async () => "Mr. Bones";
  user.dropItem(harmonica);
  user.putInHand(trumpet, user.activeHand);
  trumpet.spooky.spectralAttack(victim, { name: "nobody" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(victim.speciesId, "skeleton");
  assert.equal(victim.realName, "Mr. Bones");
  prompts.text = orig;
  user.adjustStaminaLoss(-200);
  trumpet.spooky.spectralAttack(victim, user);
  assert.ok(user.getStaminaLoss() > 25, "not meant for mortals");
});
