// Vocal cords (vocal_cords.dm): the colossus's Voice of God makes its listeners obey, and adamantine golems resonate
// to every golem with a resonator
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("vocal cords", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { insertOrgan, getOrgan } = await import("../src/game/medical/organs");
  const { voiceOfGod } = await import("../src/game/medical/internal_organs/vocal_cords");
  const { livingSay } = await import("../src/game/speech");
  const { airOf } = await import("../src/game/atmos/air");
  await bootGame();
  const lvl = world.loadSpaceLevel("voice test", "space", 20, 20, []);
  const room = world.getArea("/area/ruin/powered");
  for (const t of lvl.turfs) if (t) {
    const f = world.changeTurf(t, "/turf/open/floor/plasteel") as any;
    f.area = room;
    const air = airOf(f);
    air?.set("o2", 21.8);
    air?.set("n2", 82);
  }
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const god = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  const crew = world.spawn<any>("/mob/living/carbon/human", at(7, 5));
  crew.realName = crew.name = "Joe Schmoe";

  // The divine cords: :x speaks with the Voice of God, and the listener obeys
  const cords = world.spawn<any>("/obj/item/organ/vocal_cords/colossus", at(5, 5));
  insertOrgan(god, cords, null);
  assert.strictEqual(getOrgan(god, "vocal_cords"), cords);
  livingSay(god, ":x stop");
  assert.ok(crew.stunnedUntil > world.time, "stunned");
  assert.ok(cords.nextCommand > world.time, "on cooldown");
  // Naming someone focuses the command on them
  const cd = voiceOfGod("JOE HURT", god, null);
  assert.strictEqual(cd, 600);
  assert.ok(crew.getBruteLoss() > 0, "hurt by name");

  // Adamantine cords resonate to golems with a resonator
  const golem = world.spawn<any>("/mob/living/carbon/human", at(10, 10));
  golem.setSpecies("adamantine golem");
  assert.ok(getOrgan(golem, "vocal_cords") && getOrgan(golem, "adamantine_resonator"), "adamantine organs");
  const heard: string[] = [];
  golem.client = { toChat: (h: string) => heard.push(h), sendSound() {}, playSoundLocal() {}, queueHud() {}, openWindow() {}, updateWindow() {}, setViewRange() {}, sendFx() {}, muted: 0, prefs: {} };
  (world.players as Set<any>).add({ mob: golem, toChat: () => {} });
  (getOrgan(golem, "vocal_cords") as any).handleSpeech("for the free golems");
  assert.ok(heard.some((h) => h.includes("resonates") && h.includes("for the free golems")), heard.join("\n"));
});
