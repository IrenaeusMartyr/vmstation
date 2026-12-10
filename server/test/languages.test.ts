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
  for (const id of ["galactic_common", "galactic_uncommon", "draconic", "codespeak", "machine", "monkey", "narsie", "ratvar", "slime", "swarmer", "xenocommon", "beachbum", "piratespeak", "aphasia", "mushroom", "drone", "sol_common", "squipple", "dwarvish"]) {
    assert.ok(LANGUAGES[id], `${id} exists`);
  }
  for (const fake of ["calcic", "sylvan", "buzzwords"]) assert.ok(!LANGUAGES[fake], `${fake} is not a real language`);
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;

  const human = world.spawn<any>("/mob/living/carbon/human", t);
  assert.deepEqual([...human.getLanguageHolder().languages].sort(), ["galactic_common", "sol_common"]);
  assert.equal(human.defaultLanguage(), "galactic_common", "common has the highest priority");
  human.setSpecies("lizard");
  assert.ok(human.canSpeakLanguage("draconic") && !human.hasLanguage("sol_common"), "species swap swaps species languages");
  human.setSpecies("squid");
  assert.ok(human.canSpeakLanguage("squipple"));
  human.getLanguageHolder().selectedDefaultLanguage = "squipple";
  assert.equal(human.defaultLanguage(), "squipple");
  // No tongue: only TONGUELESS_SPEECH languages (common has it, squipple does not)
  removeOrgan(human, getOrgan(human, "tongue")!, null);
  assert.equal(human.canSpeakLanguage("squipple"), false);
  assert.equal(human.defaultLanguage(), "galactic_common");

  const ash = world.spawn<any>("/mob/living/carbon/human", t);
  ash.setSpecies("ashwalker");
  assert.equal(ash.defaultLanguage(), "draconic", "ashwalkers default to Draconic");

  const monkey = world.spawn<any>("/mob/living/carbon/monkey", t);
  assert.deepEqual([...monkey.getLanguageHolder().languages], ["monkey"], "monkey holder");
  // Shadow languages only count through a holder that isn't the body's own: a mindless borg doesn't have them
  const borg = world.spawn<any>("/mob/living/silicon/robot", t);
  assert.equal(borg.hasLanguage("machine"), false, "no mind, no shadowing");
  assert.equal(borg.canSpeakLanguage("machine"), false);
  const { Mind } = await import("../src/game/mind");
  const { LanguageKnowledge } = await import("../src/engine/language_holder");
  borg.mind = new Mind("borg");
  borg.mind.current = borg;
  assert.equal(borg.hasLanguage("machine"), LanguageKnowledge.Shadowed);
  assert.ok(borg.understands("draconic") && borg.canSpeakLanguage("machine"), "synthetic shadow languages");

  // The mind's holder: a copy of the body's, which shadows it, and goes where the mind goes
  const body = world.spawn<any>("/mob/living/carbon/human", t);
  const other = world.spawn<any>("/mob/living/carbon/monkey", t);
  const mind = new Mind("speaker");
  mind.current = body;
  body.mind = mind;
  body.grantLanguage("codespeak");
  assert.ok(body.hasLanguage("codespeak") && !body.getLanguageHolder(false).languages.has("codespeak"), "learnt by the mind");
  body.grantLanguage("machine", true);
  assert.ok(body.getLanguageHolder(false).shadowLanguages.has("machine") && body.hasLanguage("machine") === LanguageKnowledge.Shadowed, "the body's shadow languages");
  mind.transferTo(other);
  assert.ok(other.hasLanguage("codespeak") && other.hasLanguage("galactic_common"), "the mind's languages came along");
  assert.equal(body.hasLanguage("codespeak"), false, "the body never knew it");
  assert.equal(other.hasLanguage("machine"), false, "shadow languages stay with the body");
  // A mind entering a body for the first time takes that body's languages
  const fresh = new Mind("fresh");
  const monkey2 = world.spawn<any>("/mob/living/carbon/monkey", t);
  fresh.transferTo(monkey2);
  assert.deepEqual([...fresh.getLanguageHolder().languages], ["monkey"]);
  // The default: a priority of 0 is no choice at all, so the next speakable language takes over
  const cs = world.spawn<any>("/mob/living/carbon/human", t);
  const H = cs.getLanguageHolder();
  H.languages = new Set(["codespeak", "aphasia"]);
  assert.equal(cs.defaultLanguage(), "aphasia");
  H.selectedDefaultLanguage = "draconic";
  assert.equal(cs.defaultLanguage(), "aphasia", "an unspeakable selection is dropped");
  assert.equal(H.selectedDefaultLanguage, null);

  // High: Beachtongue until it wears off, unless you're a stoner
  cs.adjustDrugginess(5);
  assert.ok(cs.hasLanguage("beachbum"));
  cs.adjustDrugginess(-5);
  assert.ok(!cs.hasLanguage("beachbum"));
  cs.adjustDrugginess(2);
  cs.setDrugginess(0);
  assert.ok(!cs.hasLanguage("beachbum"));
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
