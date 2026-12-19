// antagonists/santa, valentines, survivalist and wishgranter: the datums as the original wrote them, quirks included
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("small antagonist datums", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { mindOf } = await import("../src/game/mind");
  const { Trait } = await import("../src/engine/traits");
  const { SantaDatum, ValentineDatum, Heartbreaker } = await import("../src/game/holidays");
  const { WishgranterAvatar } = await import("../src/game/wishgranter");
  const { Survivalist } = await import("../src/game/antag/wizard");
  const { HijackStance } = await import("../src/game/antag/antag");
  await bootGame();

  const floors = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density));
  let next = 0;
  const chat = new Map<any, string[]>();
  const human = (name: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", floors[next++ * 7]);
    h.realName = h.name = name;
    const log: string[] = [];
    chat.set(h, log);
    h.toChat = (m: string) => log.push(m);
    mindOf(h);
    return h;
  };
  const heard = (h: any, text: string) => chat.get(h)!.some((m) => m.includes(text));

  // Santa's traits go on the mind, where the presents and the bag never look
  const santa = human("Santa Claus");
  mindOf(santa).addAntagDatum(new SantaDatum());
  assert.ok(santa.mind.traits.has(Trait.CannotOpenPresents) && santa.mind.traits.has(Trait.PresentVision));
  assert.ok(!santa.hasTrait(Trait.CannotOpenPresents));
  assert.ok(!heard(santa, "You are the Santa!"), "no role announcement beyond the greeting");
  const gift = world.spawn<any>("/obj/item/a_gift", santa.loc);
  assert.ok(!gift.examine(santa).some((l: string) => l.includes("It contains")), "no present vision");
  santa.putInActiveHand(gift);
  gift.attackSelf(santa);
  assert.ok(gift.destroyed, "Santa opens presents after all");

  // The valentine: a mind's pronouns are "it" and "its"
  const lover = human("Romeo Montague");
  const date = human("Juliet Capulet");
  const V = new ValentineDatum(date);
  mindOf(lover).addAntagDatum(V);
  assert.equal(V.roundendCategory, "valentines");
  assert.ok(heard(lover, "You're on a date with Juliet Capulet! Protect it at all costs."));
  assert.equal(V.objectives[0].explanationText, "Protect Juliet Capulet, your date.");
  assert.match(V.roundendReport(), /Romeo Montague (protected its date|date failed!)/);
  const lonely = human("Lonely Heart");
  mindOf(lonely).addAntagDatum(new Heartbreaker());
  assert.ok(heard(lonely, "Your current objectives:"));

  // Survivalist and the wish granter's avatar set the mind's special role
  const surv = human("Prepper Pete");
  mindOf(surv).addAntagDatum(new Survivalist("guns"));
  assert.equal(surv.mind.specialRole, "survivalist");
  assert.ok(heard(surv, "Your current objectives:"));
  const avatar = human("Wish Maker");
  const W = new WishgranterAvatar();
  mindOf(avatar).addAntagDatum(W);
  assert.equal(avatar.mind.specialRole, "Avatar of the Wish Granter");
  assert.equal(W.canHijack, HijackStance.Hijacker);

  // An ash walker looking at a head on a pike
  const { AshWalkerAntag } = await import("../src/game/ghost_roles");
  const { moodOf } = await import("../src/game/mood");
  const ashie = human("Walks-In-Ash");
  mindOf(ashie).addAntagDatum(new AshWalkerAntag());
  const pike = world.spawn<any>("/obj/structure/headpike", ashie.loc);
  ashie.examinate(pike);
  assert.ok(moodOf(ashie)?.events.has("oogabooga"), "the sacrifice pleases the gods");
});
