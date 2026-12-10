// Brain traumas (datums/brain_damage): gaining them from brain damage, the tier limits, the texts, the brain carrying
// them in and out of a body, the cures, phobias, hypnosis, cloning, the analyzer and the paraplegic quirk
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("brain traumas", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const T = await import("../src/game/medical/traumas");
  const Q = await import("../src/game/quirks");
  const { Carbon } = await import("../src/game/mobs/human");
  const { getOrgan } = await import("../src/game/medical/organs");
  await bootGame();
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;
  const mk = () => {
    const h = world.spawn<any>("/mob/living/carbon/human", t);
    h.chat = [] as string[];
    h.toChat = (m: string) => h.chat.push(m);
    return h;
  };
  const h = mk();
  // Brain damage is the brain's: the brain takes it, and gambles for traumas when it next processes
  const rnd = Math.random;
  h.adjustOrganLoss("brain", 150);
  assert.equal((getOrgan(h, "brain") as any).damage, 150);
  assert.equal(h.getOrganLoss("brain"), 150);
  assert.equal(T.traumasOf(h).length, 0, "nothing until the brain processes");
  Math.random = () => 0;
  (getOrgan(h, "brain") as any).process();
  Math.random = rnd;
  assert.ok(T.traumasOf(h).length >= 2, "a mild one and a severe or special one");
  assert.ok(h.chat.some((m: string) => m.includes("You feel lightheaded")), "the warning as it crosses the threshold");
  // No worse than before: no gamble, and no warning again
  h.chat.length = 0;
  const before = T.traumasOf(h).length;
  Math.random = () => 0;
  (getOrgan(h, "brain") as any).process();
  Math.random = rnd;
  assert.equal(T.traumasOf(h).length, before);
  assert.equal(h.chat.length, 0);
  // Godmode keeps the brain whole
  h.traits.add(Trait.Godmode);
  h.adjustOrganLoss("brain", 10);
  h.traits.delete(Trait.Godmode);
  assert.equal(h.getOrganLoss("brain"), 150);
  // Brain surgery cures severe ones and below
  T.cureAllTraumas(h, T.TraumaResilience.Surgery);
  assert.ok(T.traumasOf(h).every((x) => x.resilience > 2));

  // The texts: the gain text on gaining, the lose text when cured
  h.chat.length = 0;
  const mute = T.gainTrauma(h, "/datum/brain_trauma/severe/mute")!;
  assert.ok(h.chat.includes("<span class='warning'>You forget how to speak!</span>"));
  assert.ok(h.hasTrait(Trait.Mute));
  // One of each type
  assert.equal(T.gainTrauma(h, "/datum/brain_trauma/severe/mute"), null);
  // Tier limits: only two surgery-tier traumas at once
  T.gainTrauma(h, "/datum/brain_trauma/severe/pacifism");
  assert.equal(T.gainTrauma(h, "/datum/brain_trauma/severe/narcolepsy"), null);
  // ...but the resilience given decides the tier
  const deep = T.gainTrauma(h, "/datum/brain_trauma/severe/narcolepsy", T.TraumaResilience.Lobotomy)!;
  assert.equal(deep.resilience, 3);
  T.cureTrauma(mute);
  assert.ok(!h.hasTrait(Trait.Mute) && h.chat.includes("<span class='notice'>You suddenly remember how to speak.</span>"));

  // The brain carries them: quiet on the way out, the gain text again on the way back in
  const brain: any = getOrgan(h, "brain");
  const count = T.traumasOf(h).length;
  h.chat.length = 0;
  brain.remove(h);
  assert.ok(!h.hasTrait(Trait.Pacifism) && T.traumasOf(h).length === 0, "the traumas left with it");
  assert.ok(!h.chat.some((m: string) => m.includes("no longer feel compelled")), "silently");
  assert.equal(h.getOrganLoss("brain"), 0, "no brain, no brain damage");
  assert.equal(brain.damage, 150, "the damage went with it");
  brain.insert(h);
  assert.equal(h.getOrganLoss("brain"), 150);
  assert.equal(T.traumasOf(h).length, count);
  assert.ok(h.hasTrait(Trait.Pacifism) && h.chat.some((m: string) => m.includes("You feel oddly peaceful")), "back, with the gain text");

  // Aphasia swaps your languages for gibbering, curing gives them back
  const p = mk();
  const a = T.gainTrauma(p, "/datum/brain_trauma/severe/aphasia")!;
  assert.deepEqual([...p.getLanguageHolder().languages], ["aphasia"]);
  T.cureTrauma(a);
  assert.ok(p.hasLanguage("galactic_common") && !p.hasLanguage("aphasia"));
  // Expressive aphasia mangles long uncommon words
  T.gainTrauma(p, "/datum/brain_trauma/mild/expressive_aphasia");
  const out = { text: "the antidisestablishmentarianism" };
  world.events.emit("modifySpeech", p, out);
  assert.notEqual(out.text, "the antidisestablishmentarianism");
  // Neurine-tier cures take one basic trauma
  T.cureTraumaType(p);
  assert.equal(T.traumasOf(p).length, 0);

  // Paralysis: the kind given, or the subtype's, with the text to match
  const para: any = T.gainTrauma(p, "/datum/brain_trauma/severe/paralysis", undefined, "l_arm")!;
  assert.equal(para.gainText, "<span class='warning'>You can't feel your left arm anymore!</span>");
  assert.ok(p.hasTrait(Trait.ParalysisLArm) && !p.hasTrait(Trait.ParalysisRArm));
  T.cureTrauma(para);
  assert.ok(!p.hasTrait(Trait.ParalysisLArm));

  // Tenacity: no soft crit and no hard crit
  const ten = mk();
  T.gainTrauma(ten, "/datum/brain_trauma/special/tenacity");
  assert.ok(ten.hasTrait(Trait.NoSoftCrit) && ten.hasTrait(Trait.NoHardCrit));
  ten.adjustBruteLoss(170);
  ten.updateHealth();
  assert.equal(ten.stat, 0, "still standing at full crit");

  // Monkeys have brains too, and their Life() ticks the traumas
  const monkey = world.spawn<any>("/mob/living/carbon/monkey", t);
  monkey.toChat = () => {};
  const hal = T.gainTrauma(monkey, "/datum/brain_trauma/mild/hallucinations");
  assert.ok(hal, "a monkey can be traumatized");
  Carbon.handleBrainDamageHook!(monkey);
  assert.equal(monkey.hallucination, 10, "on_life()");

  // The analyzer lists them, with how hard they are to cure
  const lines: string[] = [];
  const { healthScan } = await import("../src/game/medical/medical");
  healthScan({ toChat: (s: string) => lines.push(s) } as any, h);
  assert.ok(lines.some((l) => l.includes("Cerebral traumas detected") && l.includes("deep-rooted traumatic narcolepsy")), lines.join("|"));

  // Paraplegic quirk: permanent leg paralysis, can't walk
  const pq = mk();
  Q.addQuirk(pq, "Paraplegic", false);
  assert.ok(pq.hasTrait(Trait.ParalysisLLeg) && pq.hasTrait(Trait.ParalysisRLeg));
  // update_disabled_bodyparts(): no working legs, so down on the floor
  pq.updateMobility();
  assert.ok(pq.lying, "can't stand");
  T.cureAllTraumas(pq, T.TraumaResilience.Magic);
  assert.ok(pq.hasTrait(Trait.ParalysisLLeg), "absolute resilience survives even magic");
});

test("phobias, hypnosis, cloning and the special traumas", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const T = await import("../src/game/medical/traumas");
  const { markHeardSpeech } = await import("../src/game/hearing");
  await bootGame();
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked() && !x.contents.length) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  const chat: string[] = [];
  h.toChat = (m: string) => chat.push(m);
  const ph: any = T.gainTrauma(h, "/datum/brain_trauma/mild/phobia/clowns")!;
  assert.equal(ph.scanDesc, "phobia of clowns");
  assert.ok(chat.includes("<span class='warning'>You start finding clowns very unnerving...</span>"));
  // Saying the trigger word is impossible
  const out = { text: "honk honk" };
  world.events.emit("modifySpeech", h, out);
  assert.equal(out.text, "");
  // Hearing it: the word is swapped for an empty phobia span, as the original's $1 does
  const other = world.spawn<any>("/mob/living/carbon/human", t);
  world.events.emit("modifyHeard", h, other, { text: "the clown is here" });
  assert.equal(markHeardSpeech(h, "the clown is here"), "the <span class='phobia'></span> is here");
  // Wearing clown shoes yourself is enough
  const shoes = world.spawn<any>("/obj/item/clothing/shoes/clown_shoes", t);
  shoes.forceMove(null);
  h.equipToSlot(shoes, "shoes");
  ph.nextCheck = -1;
  ph.nextScare = -1;
  chat.length = 0;
  ph.onLife();
  assert.ok(chat.some((m) => m.includes("clown shoes")), chat.join("|"));
  // A clone fears the same thing
  const clone: any = ph.onClone();
  assert.equal(clone.phobiaType, "clowns");
  assert.equal(clone.scanDesc, "phobia of clowns");

  // Hypnosis: the phrase is marked wherever it's heard
  const hyp: any = T.gainTrauma(h, "/datum/brain_trauma/hypnosis", T.TraumaResilience.Surgery, "dance")!;
  assert.ok(chat.some((m) => m.includes("reallybig hypnophrase") && m.includes("dance")));
  assert.equal(markHeardSpeech(h, "you should dance now"), "you should <span class='hypnophrase'>dance</span> now");
  T.cureTrauma(hyp);
  assert.ok(chat.some((m) => m.includes("You suddenly snap out of your hypnosis")));

  // Death whispers: hear the dead for a while
  const dw: any = T.gainTrauma(h, "/datum/brain_trauma/special/death_whispers")!;
  const rnd = Math.random;
  Math.random = () => 0;
  dw.onLife();
  Math.random = rnd;
  assert.ok(h.hasTrait(Trait.SixthSense));
  T.cureTrauma(dw);
  assert.ok(!h.hasTrait(Trait.SixthSense));

  // Mind echo: after five things heard, the words can come back as something said before
  const echo: any = T.gainTrauma(h, "/datum/brain_trauma/mild/mind_echo")!;
  for (const w of ["one", "two", "three", "four", "five"]) world.events.emit("modifyHeard", h, other, { text: w });
  Math.random = () => 0;
  const heard = { text: "six" };
  world.events.emit("modifyHeard", h, other, heard);
  Math.random = rnd;
  assert.ok(["one", "two", "three", "four", "five"].includes(heard.text), heard.text);
  T.cureTrauma(echo);

  // Existential crisis: gone for a while, then back where it left off
  const ec: any = T.gainTrauma(h, "/datum/brain_trauma/special/existential_crisis")!;
  ec.nextCrisis = -1;
  Math.random = () => 0;
  ec.onLife();
  Math.random = rnd;
  assert.ok(h.loc.isType("/obj/effect/abstract/sync_holder/veil"), "faded out");
  T.cureTrauma(ec);
  assert.equal(h.loc, t, "faded back in when cured");

  // A trauma that can't be cloned doesn't come back
  const bath: any = T.newTrauma("/datum/brain_trauma/special/psychotic_brawling/bath_salts");
  assert.equal(bath.onClone(), null);
});
