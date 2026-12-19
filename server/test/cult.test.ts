// The blood cult: runes, soulstones, shades and constructs (runes.dm, soulstone.dm, constructs.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("blood cult runes and constructs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { makeCultist, isCultist } = await import("../src/game/antag/cult");
  const { makeNewConstruct } = await import("../src/game/antag/constructs");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const a = world.spawn<any>("/mob/living/carbon/human", at(1));
  const b = world.spawn<any>("/mob/living/carbon/human", at(2));
  a.client = stub();
  b.client = stub();
  makeCultist(a);
  makeCultist(b);
  assert.ok(isCultist(a) && isCultist(b));

  // An Offer rune converts with two
  const offer = world.spawn<any>("/obj/effect/rune/convert", here);
  const crew = world.spawn<any>("/mob/living/carbon/human", here);
  crew.client = stub();
  const { mindOf } = await import("../src/game/mind");
  mindOf(crew);
  crew.job = "Assistant";
  await offer.invoke([a, b]);
  assert.ok(isCultist(crew), "converted");
  assert.ok(here.contents.some((c: any) => c.isType("/obj/item/melee/cultblade/dagger")), "a new dagger");

  // A dead body is sacrificed instead, and counts towards revives
  const corpse = world.spawn<any>("/mob/living/carbon/human", here);
  corpse.death();
  const heardA: string[] = [];
  a.toChat = (m: string) => heardA.push(m);
  await offer.invoke([a, b]);
  assert.ok(heardA.some((m) => m.includes("I accept this sacrifice.")), "a sacrifice");
  assert.ok(corpse.destroyed, "gibbed");
  assert.ok(here.contents.some((c: any) => c.isType("/obj/item/soulstone")), "a soulstone left behind");

  // Teleport runes
  const t1 = world.spawn<any>("/obj/effect/rune/teleport", at(3), { keyword: "alpha" });
  const t2 = world.spawn<any>("/obj/effect/rune/teleport", at(4), { keyword: "beta" });
  const crate = world.spawn<any>("/obj/item/toy/crayon/red", at(3));
  a.forceMove(at(3));
  t1.teleportTo(a, t2);
  assert.equal(crate.getTurf(), at(4));
  assert.equal(a.getTurf(), at(4), "and the invoker");

  // Barrier: up, and a nearby barrier rune goes up with it
  const w1 = world.spawn<any>("/obj/effect/rune/wall", at(1));
  const w2 = world.spawn<any>("/obj/effect/rune/wall", at(2));
  w1.invoke([a]);
  assert.ok(w1.density && w2.density, "barriers spread");
  w1.invoke([a]);
  w2.invoke([a]);

  // Revive a dead cultist (the first one is free)
  const rev = world.spawn<any>("/obj/effect/rune/raise_dead", at(2));
  b.forceMove(at(2));
  b.death();
  a.forceMove(at(3));
  await rev.invoke([a]);
  assert.notEqual(b.stat, Stat.Dead, "revived");

  // A shade becomes a construct
  const shade = world.spawn<any>("/mob/living/simple_animal/shade", here);
  // The soul's player moves with it: the cult only takes the minded
  const soul: any = new Proxy({ mob: shade, prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, setMob(m: any) { this.mob = m; m.client = soul; } }, { get: (t: any, k) => (k in t ? t[k] : () => {}) });
  shade.client = soul;
  (world.players as Set<any>).add(soul);
  const jug = makeNewConstruct("/mob/living/simple_animal/hostile/construct/armored", shade, a, false, here);
  assert.ok(jug && isCultist(jug) && shade.destroyed, "a cult juggernaut");
  (world.players as Set<any>).delete(soul);
  assert.ok(jug!.actions.some((x: any) => x.name === "Shield"), "with its abilities");
  const { actionsOf } = await import("../src/game/action");
  const summon = actionsOf(jug!).find((x: any) => x.name === "Summon Barrier Rune") as any;
  assert.ok(summon, "and its rune");
  // Its spells are real spells: the shield puts up cult forcefields
  const { spellsOf } = await import("../src/game/spells/spell");
  const shield = spellsOf(jug!).mob.find((sp: any) => sp.type === "/obj/effect/proc_holder/spell/targeted/forcewall/cult") as any;
  assert.ok(shield, "the Shield spell");
  shield.cast([jug], jug);
  assert.ok(jug!.getTurf()!.contents.some((c: any) => c.type === "/obj/effect/forcefield/cult"), "a cult forcefield");
  assert.ok(spellsOf(jug!).mob.some((sp: any) => sp.type === "/obj/effect/proc_holder/spell/targeted/projectile/dumbfire/juggernaut"), "and Gauntlet Echo");

  // A construct summons its rune where it stands
  (jug as any).doAfter = async () => true;
  (jug as any).doMob = async () => true;
  jug!.forceMove(at(3));
  for (const r of at(3).contents.filter((c: any) => c.isType("/obj/effect/rune"))) r.qdel();
  const barrier = await summon.create();
  assert.ok(barrier && barrier.type === "/obj/effect/rune/wall" && barrier.density, "an active barrier rune");
  assert.ok(!summon.isAvailable(), "then a cooldown");

  // The dagger purges holy water from a fellow cultist
  a.reagents.add("/datum/reagent/water/holywater", 10);
  const knife = world.spawn<any>("/obj/item/melee/cultblade/dagger", here);
  knife.attack(a, b);
  assert.equal(a.reagents.amount("/datum/reagent/water/holywater"), 0, "purged");
  assert.ok(a.reagents.amount("/datum/reagent/fuel/unholywater") > 0, "and made unholy");
  for (const m of [a, b, crew]) m.client = null;
});
