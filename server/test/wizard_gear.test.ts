// The wizard's heavier artefacts: Mjolnir, the singularity hammer, battlemage armour, soulstone shards
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("wizard gear", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    return h;
  };
  const wiz = human(0);
  const victim = human(1);
  wiz.intent = "harm";

  // Mjolnir: a wielded blow stuns and sends them flying
  const mj = world.spawn<any>("/obj/item/twohanded/mjollnir", at(0));
  wiz.putInHands(mj);
  mj.attackSelf(wiz);
  assert.ok(mj.wielded && mj.force === 25, "wielded");
  mj.attack(victim, wiz);
  assert.ok(victim.stunnedUntil > Date.now(), "stunned");
  assert.ok(victim.throwing, "and thrown");
  victim.throwing = null;
  victim.forceMove(at(1));
  wiz.dropItem(mj);

  // The singularity hammer drags things to the point of impact
  const hammer = world.spawn<any>("/obj/item/twohanded/singularityhammer", at(0));
  wiz.putInHands(hammer);
  hammer.attackSelf(wiz);
  // Everything loose within five tiles is dragged toward the point of impact
  const loose = () => [...world.turfsInRange(victim.getTurf(), 5)].flatMap((t: any) => t.contents).filter((a: any) => !a.anchored && !a.isMob?.() && a !== hammer);
  const spread = () => loose().reduce((n: number, a: any) => n + Math.max(Math.abs(a.x - victim.x), Math.abs(a.y - victim.y)), 0);
  world.spawn<any>("/obj/item/toy/crayon/red", world.turfAt(here.x + 1, here.y + 4, here.z) ?? at(4));
  const before = spread();
  hammer.afterAttack(victim, wiz, true);
  assert.equal(hammer.charged, 0, "spent its charge");
  assert.ok(spread() < before, "pulled in");
  assert.ok(victim.paralyzedUntil > Date.now(), "people are knocked off their feet");
  victim.paralyzedUntil = 0;
  wiz.dropItem(hammer);

  // Battlemage armour blocks hits until its charges run out, and runes add more
  const armour = world.spawn<any>("/obj/item/clothing/suit/space/hardsuit/shielded/wizard", at(0));
  assert.ok(wiz.equipToSlot(armour, "wear_suit", true), "worn");
  assert.equal(armour.currentCharges, 15);
  assert.ok(wiz.checkShields(victim, 10, "the punch", "melee"), "blocked");
  assert.equal(armour.currentCharges, 14);
  armour.currentCharges = 0;
  assert.equal(wiz.checkShields(victim, 10, "the punch", "melee"), false, "depleted");
  const rune = world.spawn<any>("/obj/item/wizard_armour_charge", at(0));
  rune.afterAttack(armour, wiz);
  assert.equal(armour.currentCharges, 8, "recharged by the rune");
  assert.ok(rune.destroyed);

  // A syndicate shielded suit recharges on its own
  const syndi = world.spawn<any>("/obj/item/clothing/suit/space/hardsuit/shielded/syndi", at(0));
  syndi.rechargeDelay = 0;
  syndi.hitReaction(victim, wiz, "the attack", 0, 0, "melee");
  assert.equal(syndi.currentCharges, syndi.maxCharges - 1);
  const { Master } = await import("../src/controllers/master");
  for (const until = Date.now() + 20000; Date.now() < until && syndi.currentCharges < syndi.maxCharges; ) {
    Master.tick();
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(syndi.currentCharges, syndi.maxCharges, "recharged");

  // The spellbook: soulstone shards come with Artificer, battlemage armour only once
  const S = await import("../src/game/spells/spell");
  const book = world.spawn<any>("/obj/item/spellbook", at(0));
  book.owner = wiz;
  const idx = (name: string) => book.entries.findIndex((E: any) => E.name === name) + 1;
  await book.topic(wiz, { buy: idx("Six Soul Stone Shards and the spell Artificer") });
  const belt = at(0).contents.find((c: any) => c.isType("/obj/item/storage/belt/soulstone/full"));
  assert.ok(belt && belt.contents.filter((c: any) => c.isType("/obj/item/soulstone")).length === 6, "six shards");
  assert.ok(S.hasSpell(wiz, "/obj/effect/proc_holder/spell/aoe_turf/conjure/construct"), "and the Artificer spell");
  await book.topic(wiz, { buy: idx("Battlemage Armour") });
  const usesBefore = book.uses;
  await book.topic(wiz, { buy: idx("Battlemage Armour") });
  assert.equal(book.uses, usesBefore, "only one set of battlemage armour");
});
