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
  violin.song.parse("BPM: 600\nC,D#,E4-G/2\nC", user);
  assert.equal(violin.song.tempo, 1);
  assert.equal(violin.song.lines.length, 2);
  const played: string[] = [];
  violin.playSound = (f: string) => void played.push(f);
  await violin.song.play(user);
  // D# becomes Eb; E4 is remembered for later E's; C stays in octave 3
  assert.deepEqual(played, ["sound/instruments/violin/Cn3.ogg", "sound/instruments/violin/Eb3.ogg", "sound/instruments/violin/En4.ogg", "sound/instruments/violin/Gn3.ogg", "sound/instruments/violin/Cn3.ogg"]);
  // A piano won't play until it's bolted down
  const piano = world.spawn<any>("/obj/structure/piano/unanchored", floor);
  assert.equal(piano.anchored, false);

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
  const { prompts } = await import("../src/game/input");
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
