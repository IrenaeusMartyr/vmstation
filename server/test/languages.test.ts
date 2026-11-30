// languages: holders from the typetree, tongues, default language, scrambling, sources
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("languages", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { LANGUAGES, scramble } = await import("../src/game/languages");
  const { getOrgan, removeOrgan } = await import("../src/game/medical/organs");
  await bootGame();
  for (const id of ["galactic_common", "galactic_uncommon", "draconic", "codespeak", "machine", "monkey", "narsie", "ratvar", "slime", "swarmer", "xenocommon", "beachbum", "piratespeak", "aphasia", "mushroom", "drone", "sol_common", "squipple"]) {
    assert.ok(LANGUAGES[id], `${id} exists`);
  }
  for (const fake of ["calcic", "sylvan", "buzzwords", "dwarvish"]) assert.ok(!LANGUAGES[fake], `${fake} is not a real language`);
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;

  const human = world.spawn<any>("/mob/living/carbon/human", t);
  assert.deepEqual([...human.languages].sort(), ["galactic_common", "sol_common"]);
  assert.equal(human.defaultLanguage(), "galactic_common", "common has the highest priority");
  human.setSpecies("lizard");
  assert.ok(human.canSpeakLanguage("draconic") && !human.hasLanguage("sol_common"), "species swap swaps species languages");
  human.setSpecies("squid");
  assert.ok(human.canSpeakLanguage("squipple"));
  human.selectedLanguage = "squipple";
  assert.equal(human.defaultLanguage(), "squipple");
  // No tongue: only TONGUELESS_SPEECH languages (common has it, squipple does not)
  removeOrgan(human, getOrgan(human, "tongue")!, null);
  assert.equal(human.canSpeakLanguage("squipple"), false);
  assert.equal(human.defaultLanguage(), "galactic_common");

  const ash = world.spawn<any>("/mob/living/carbon/human", t);
  ash.setSpecies("ashwalker");
  assert.equal(ash.defaultLanguage(), "draconic", "ashwalkers default to Draconic");

  const monkey = world.spawn<any>("/mob/living/carbon/monkey", t);
  assert.deepEqual(monkey.languages, ["monkey"], "monkey holder");
  const borg = world.spawn<any>("/mob/living/silicon/robot", t);
  assert.equal(borg.hasLanguage("machine"), "shadowed");
  assert.ok(borg.understands("draconic") && borg.canSpeakLanguage("machine"), "synthetic shadow languages");
  const ghost = world.spawn<any>("/mob/dead/observer", t);
  assert.ok(ghost.understands("swarmer"));

  // scramble keeps the ending and repeats itself for the same line
  const a = scramble("Hello there!", "draconic");
  assert.ok(a.endsWith("!") && a.length >= 10);
  assert.equal(scramble("Hello there!", "draconic"), a, "cached");

  // Pirate hat
  const p = world.spawn<any>("/mob/living/carbon/human", t);
  p.equipToSlot(world.spawn("/obj/item/clothing/head/pirate", t), "head", true);
  assert.ok(p.hasLanguage("piratespeak"));
});
