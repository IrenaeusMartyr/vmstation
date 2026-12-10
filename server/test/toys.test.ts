// Toys (toys.dm), the magic eightball (eightball.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("toys", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.length) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const give = (path: string) => {
    for (const it of h.held) if (it) h.unequip(it, true);
    const it = world.spawn<any>(path, floor);
    h.putInHand(it, h.activeHand);
    return it;
  };

  // Water balloon: filled from a beaker, a sharp thing bursts it over the floor
  const balloon = world.spawn<any>("/obj/item/toy/waterballoon", floor);
  const beaker = give("/obj/item/reagent_containers/glass/beaker");
  beaker.reagents.add("/datum/reagent/water", 20);
  balloon.attackBy(beaker, h);
  assert.equal(balloon.reagents.total, 10, "filled with ten units");
  assert.equal(balloon.iconState, "waterballoon");
  const knife = give("/obj/item/kitchen/knife");
  balloon.attackBy(knife, h);
  assert.ok(balloon.destroyed, "burst");

  // Cap gun: reloaded from the cap box
  const gun = world.spawn<any>("/obj/item/toy/gun", floor);
  gun.bullets = 0;
  const caps = give("/obj/item/toy/ammo/gun");
  gun.attackBy(caps, h);
  assert.equal(gun.bullets, 7, "loaded to the full seven");

  // Cards: drawn from the top in order, added back to the bottom
  const deck = world.spawn<any>("/obj/item/toy/cards/deck", floor);
  assert.equal(deck.cards.length, 52);
  assert.equal(deck.cards[0], "2 of Hearts", "unshuffled");
  for (const it of h.held) if (it) h.unequip(it, true);
  deck.attackHand(h);
  assert.equal(deck.cards.length, 51);
  const card = h.getActiveHeld();
  assert.equal(card?.cardname, "2 of Hearts");
  assert.equal(card.parentdeck, deck);
  deck.attackBy(card, h);
  assert.equal(deck.cards.at(-1), "2 of Hearts", "back on the bottom");
  const other = world.spawn<any>("/obj/item/toy/cards/deck", floor);
  for (const it of h.held) if (it) h.unequip(it, true);
  deck.attackHand(h);
  const stranger = h.getActiveHeld();
  other.attackBy(stranger, h);
  assert.equal(other.cards.length, 52, "cards from other decks don't mix");

  // Action figure: its catchphrase from the typetree
  const fig = give("/obj/item/toy/figure/borg");
  assert.equal(fig.toysay, "I. LIVE. AGAIN.");
  assert.equal(fig.desc, 'A "Space Life" brand Cyborg action figure.');

  // Eightball: shaken, it rattles an answer, then needs to settle
  const { Eightball, HauntedEightball } = await import("../src/game/items/eightball");
  const realRandom = Math.random;
  Math.random = () => 0.5;
  const ball = give("/obj/item/toy/eightball");
  Math.random = realRandom;
  assert.ok(ball instanceof Eightball && !ball.destroyed);
  const said: string[] = [];
  const onHear = (speaker: any, msg: string) => { if (speaker === ball) said.push(msg); };
  world.events.on("hear", onHear);
  h.doAfter = async () => true;
  h.doMob = async () => true;
  await ball.attackSelf(h);
  assert.equal(said.length, 1, "it rattled an answer");
  assert.ok(ball.onCooldown, "it needs time to settle");
  await ball.attackSelf(h);
  assert.equal(said.length, 1, "not while settling");
  world.events.off("hear", onHear);
  const broken = world.spawn<any>("/obj/item/toy/eightball/broken", floor);
  assert.equal(broken.getAnswer(), broken.getAnswer(), "the same answer every time");

  // The haunted one: the last answer to get any vote wins, not the most popular
  const haunted = world.spawn<any>("/obj/item/toy/eightball/haunted", floor);
  assert.ok(haunted instanceof HauntedEightball);
  const ghostly: any = haunted;
  haunted.votes.set("a", "Yes");
  haunted.votes.set("b", "Yes");
  haunted.votes.set("c", "Very doubtful");
  assert.equal((haunted as any).getAnswer(), "Very doubtful");
  // It remembers the last thing said near it
  const { sendSpeech } = await import("../src/game/speech");
  sendSpeech(h, "Will I live?", 7, [], "galactic_common", null);
  assert.equal(ghostly.lastMessage, "Will I live?");
});

test("plushies", async () => {
  const { world } = await import("../src/engine/world");
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.length) { floor = t; break; }
  const kid = world.spawn<any>("/mob/living/carbon/human", floor);
  const a = world.spawn<any>("/obj/item/toy/plush/carpplushie", floor);
  const b = world.spawn<any>("/obj/item/toy/plush/lizardplushie", floor);
  assert.ok(a.gender === "male" || a.gender === "female", "NEUTER plushes get a gender");
  assert.equal(world.spawn<any>("/obj/item/toy/plush/beeplushie", floor).gender, "female");
  const realRandom = Math.random;
  Math.random = () => 0.1;
  a.love(b, kid);
  assert.equal(a.lover, b, "they kissed");
  assert.match(a.desc, /is so happy, (he|she) could rip a seam!$/);
  a.love(b, kid);
  assert.equal(a.partner, b, "married");
  assert.match(a.desc, /It says bound to my dear \.$/, "the ring's message was written before there was a partner");
  a.love(b, kid);
  Math.random = realRandom;
  assert.ok(a.plushChild, "a little one");
  assert.match(a.plushChild.name, /Jr$/);
  assert.equal(b.plushChild, null, "the father doesn't take ownership");
  // A jilted plushie remembers, and is told when its scorner is gone
  const c = world.spawn<any>("/obj/item/toy/plush/snakeplushie", floor);
  Math.random = () => 0.01;
  c.love(b, kid);
  Math.random = realRandom;
  assert.equal(b.lover, c);
  assert.ok(a.scorned.includes(b), "a scorns b");
  assert.ok(b.scornedBy.includes(a));
  b.qdel();
  assert.ok(!a.scorned.includes(b));
  assert.equal(c.lover, null);
  assert.ok(c.heartbroken);
  // Stuffing out, grenade in, petting primes it quietly
  const knife = world.spawn<any>("/obj/item/kitchen/knife", floor);
  kid.putInHand(knife, kid.activeHand);
  a.attackBy(knife, kid);
  assert.equal(a.stuffed, false, "stuffing ripped out");
  kid.unequip(knife, true);
  const nade = world.spawn<any>("/obj/item/grenade/flashbang", floor);
  kid.putInHand(nade, kid.activeHand);
  a.attackBy(nade, kid);
  assert.equal(a.grenade, nade, "a nasty surprise inside");
  a.attackSelf(kid);
  assert.ok(nade.active, "primed by petting");
  // The dehydrated carp: always a bad feeling, even for its owner
  const carp = world.spawn<any>("/obj/item/toy/plush/carpplushie/dehy_carp", floor);
  carp.attackSelf(kid);
  assert.equal(carp.owner, kid);
  const seen: string[] = [];
  const realVM = carp.visibleMessage.bind(carp);
  carp.visibleMessage = (m: string, ...rest: any[]) => { seen.push(m); return realVM(m, ...rest); };
  carp.addTimer = (fn: () => void) => fn();
  await carp.swell();
  assert.ok(seen.some((m) => m.includes("bad feeling")));
  assert.ok(carp.destroyed);
});
