// brain traumas: gaining from brain damage, limits, behaviours, cures, the analyzer, paraplegic quirk
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("brain traumas", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const T = await import("../src/game/medical/traumas");
  const Q = await import("../src/game/quirks");
  await bootGame();
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  h.toChat = () => {};
  // heavy brain damage rolls traumas
  const rnd = Math.random;
  Math.random = () => 0;
  h.adjustBrainLoss(150);
  Math.random = rnd;
  assert.ok(T.traumasOf(h).length >= 1, "brain damage caused traumas");
  assert.ok(T.traumasOf(h).length >= 2, "a mild one and a severe or special one");
  // brain surgery cures severe ones and below
  world.events.emit("cureTraumas", h, 2);
  assert.ok(T.traumasOf(h).every((x: any) => x.resilience > 2));

  // aphasia swaps your languages for gibbering, curing gives them back
  const a = T.gainTrauma(h, "/datum/brain_trauma/severe/aphasia")!;
  assert.deepEqual(h.languages, ["aphasia"]);
  T.cureTrauma(a);
  assert.ok(h.languages.includes("galactic_common") && !h.languages.includes("aphasia"));
  // tier limits: only 2 surgery-tier traumas at once
  T.gainTrauma(h, "/datum/brain_trauma/severe/mute");
  T.gainTrauma(h, "/datum/brain_trauma/severe/pacifism");
  assert.equal(T.gainTrauma(h, "/datum/brain_trauma/severe/narcolepsy"), null);
  assert.ok(h.hasTrait("mute") && h.hasTrait("pacifism"));
  // expressive aphasia mangles long uncommon words
  const ea = T.gainTrauma(h, "/datum/brain_trauma/mild/expressive_aphasia")!;
  const out = { text: "the antidisestablishmentarianism" };
  world.events.emit("modifySpeech", h, out);
  assert.notEqual(out.text, "the antidisestablishmentarianism");
  // neurine cures basic (mild) traumas
  Math.random = () => 0;
  world.events.emit("cureTraumaType", h, 1);
  Math.random = rnd;
  assert.ok(!T.traumasOf(h).includes(ea));
  // the analyzer lists them
  const lines: string[] = [];
  const { healthScan } = await import("../src/game/medical/medical");
  healthScan({ toChat: (s: string) => lines.push(s) } as any, h);
  assert.ok(lines.some((l) => l.includes("Cerebral traumas detected")));

  // paraplegic quirk: permanent leg paralysis, can't walk
  const p = world.spawn<any>("/mob/living/carbon/human", t);
  p.toChat = () => {};
  Q.addQuirk(p, "Paraplegic", false);
  assert.ok(p.hasTrait("para-l-leg") && p.hasTrait("para-r-leg"));
  const pre = { blocked: false };
  world.events.emit("preMove", p, 1, pre);
  assert.ok(pre.blocked);
  world.events.emit("cureTraumas", p, 4);
  assert.ok(p.hasTrait("para-l-leg"), "absolute resilience survives even magic");
});

test("phobias and special traumas", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const T = await import("../src/game/medical/traumas");
  await bootGame();
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  const chat: string[] = [];
  h.toChat = (m: string) => chat.push(m);
  const ph = T.gainTrauma(h, "/datum/brain_trauma/mild/phobia/clowns")!;
  assert.equal(ph.scanDesc, "phobia of clowns");
  // saying the trigger word is impossible
  const out = { text: "honk honk" };
  world.events.emit("modifySpeech", h, out);
  assert.equal(out.text, "");
  // seeing clown shoes freaks you out
  world.spawn("/obj/item/clothing/shoes/clown_shoes", t);
  world.events.emit("lifeEnvironment", h, 2);
  assert.ok(chat.some((m) => m.includes("clown shoes")), chat.join("|"));
  // tenacity removes crit
  T.gainTrauma(h, "/datum/brain_trauma/special/tenacity");
  assert.ok(h.hasTrait("nosoftcrit"));
  // death whispers: hear the dead for a while
  const dw = T.gainTrauma(h, "/datum/brain_trauma/special/death_whispers")!;
  const rnd = Math.random;
  Math.random = () => 0;
  world.events.emit("lifeEnvironment", h, 2);
  Math.random = rnd;
  assert.ok(h.hasTrait("sixthsense"));
  T.cureTrauma(dw);
  assert.ok(!h.hasTrait("sixthsense"));
});

test("lobotomy", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const T = await import("../src/game/medical/traumas");
  const { SSresearch } = await import("../src/game/research/techweb");
  await bootGame();
  assert.ok(!SSresearch.scienceTech.researchedDesigns.has("surgery_lobotomy"), "not known at roundstart");
  SSresearch.scienceTech.researchNodeId("adv_surgery", true, false, false);
  assert.ok(SSresearch.scienceTech.researchedDesigns.has("surgery_lobotomy"));
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  h.toChat = () => {};
  T.gainTrauma(h, "/datum/brain_trauma/severe/mute", 3);
  world.events.emit("cureTraumas", h, 3);
  assert.ok(!h.hasTrait("mute"), "lobotomy-tier cure removes deep-rooted traumas");
});
