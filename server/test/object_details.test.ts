// Small behaviours of objects: messes on the floor, salt, oil, petrified statues, the guillotine, presents, the sabre's
// sheath, old syndicate lockers, recipe books and the xeno egg delivery
process.env.VMSTATION_ENV = "testing";
import test from "node:test";
import assert from "node:assert/strict";
import { bootGame } from "../src/game/index";
import { world } from "../src/engine/world";
import type { Atom } from "../src/engine/atom";
import type { Item } from "../src/engine/item";
import { Trait } from "../src/engine/traits";
import type { Human } from "../src/game/mobs/human";
import type { Living } from "../src/game/mobs/living";
import type { Reagents } from "../src/game/reagents/holder";
import type { Cleanable } from "../src/game/effects/effects";
import type { Guillotine } from "../src/game/objects/guillotine";
import type { Stack } from "../src/game/items/items";
import { petrify, type PetrifiedStatue } from "../src/game/objects/mineral_objects";

test("object details", async (t) => {
  await bootGame();
  const level = world.loadSpaceLevel("details", "space", 40, 40, []);
  for (let x = 1; x <= 40; x++) for (let y = 1; y <= 40; y++) world.turfAt(x, y, level.z)!.changeTurf("/turf/open/floor/plating");
  const at = (x: number, y: number) => world.turfAt(x, y, level.z)!;
  const human = (x: number, y: number) => {
    const h = world.spawn<Human>("/mob/living/carbon/human", at(x, y));
    h.doAfter = async () => true;
    return h;
  };
  const said = (h: Human) => {
    const out: string[] = [];
    h.toChat = (m: string) => void out.push(m);
    return out;
  };

  await t.test("messes are scooped up, heated and drunk", async () => {
    const h = human(3, 3);
    const heard = said(h);
    const mess = world.spawn<Cleanable>("/obj/effect/decal/cleanable/blood", at(4, 3));
    const beaker = world.spawn<Item & { reagents: Reagents }>("/obj/item/reagent_containers/glass/beaker", null);
    h.putInHands(beaker);
    mess.reagents.clear();
    await mess.attackBy(beaker, h);
    assert.ok(heard.some((m) => m.includes("isn't thick enough to scoop up!")));
    mess.reagents.add("/datum/reagent/water", 10);
    await mess.attackBy(beaker, h);
    assert.equal(beaker.reagents.amount("/datum/reagent/water"), 10);
    assert.ok(mess.destroyed, "all of it");
    const fly = human(3, 4);
    fly.setSpecies("fly");
    const before = (fly.nutrition = 100);
    const vomit = world.spawn<Cleanable>("/obj/effect/decal/cleanable/vomit", at(4, 4));
    vomit.reagents.add("/datum/reagent/consumable/nutriment", 5);
    vomit.attackHand(fly);
    assert.ok(vomit.destroyed && fly.nutrition > before);
  });

  await t.test("oil catches fire from something hot enough", async () => {
    const h = human(8, 3);
    const oil = world.spawn<Cleanable>("/obj/effect/decal/cleanable/oil", at(9, 3));
    assert.equal(oil.reagents.amount("/datum/reagent/oil"), 30);
    const lighter = world.spawn<Item & { lit: boolean }>("/obj/item/lighter", null);
    lighter.lit = true;
    await oil.attackBy(lighter, h);
    assert.ok(oil.destroyed);
    assert.ok(at(9, 3).contents.some((c: Atom) => c.isType("/obj/effect/hotspot")));
  });

  await t.test("snails don't cross salt", () => {
    const salt = at(12, 3);
    world.spawn("/obj/effect/decal/cleanable/food/salt", salt);
    const snail = human(11, 3), other = human(11, 4);
    snail.setSpecies("snail");
    snail.step(4);
    assert.notEqual(snail.loc, salt);
    other.forceMove(at(11, 3));
    other.step(4);
    assert.equal(other.loc, salt);
  });

  await t.test("a petrified person looks like themselves, and comes out of an animated statue", () => {
    const h = human(16, 3);
    assert.ok(petrify(h, 10000));
    const S = h.loc as PetrifiedStatue;
    assert.equal(S.name, `statue of ${h.name}`);
    assert.ok(S.overlays.length > 0 && S.color?.startsWith("matrix:"));
    assert.ok(h.hasTrait(Trait.Godmode));
    S.qdel();
    assert.equal(h.loc, at(16, 3));
    assert.ok(!h.hasTrait(Trait.Godmode));
    const ian = world.spawn<Living>("/mob/living/simple_animal/pet/dog/corgi", at(18, 3));
    assert.ok(petrify(ian));
    assert.equal((ian.loc as PetrifiedStatue).iconState, "corgi");
  });

  await t.test("plasteel mends the guillotine's blade", async () => {
    const h = human(22, 3);
    const G = world.spawn<Guillotine>("/obj/structure/guillotine", at(23, 3));
    G.bladeSharpness = 5;
    const plasteel = world.spawn<Stack>("/obj/item/stack/sheet/plasteel", null, { amount: 4 });
    h.putInHands(plasteel);
    await G.attackBy(plasteel, h);
    await G.attackBy(plasteel, h);
    assert.deepEqual([G.bladeSharpness, plasteel.amount], [10, 2]);
    await G.attackBy(plasteel, h);
    assert.equal(plasteel.amount, 2, "already sharp");
  });

  await t.test("one present each from the christmas tree", () => {
    const h = human(26, 3);
    h.userkey = "detailtester";
    const tree = world.spawn<Atom>("/obj/structure/flora/tree/pine/xmas/presents", at(27, 3));
    tree.attackHand(h);
    const gifts = () => h.held.filter((I) => I?.isType("/obj/item/a_gift")).length;
    assert.equal(gifts(), 1);
    tree.attackHand(h);
    assert.equal(gifts(), 1);
    const endless = world.spawn<Atom>("/obj/structure/flora/tree/pine/xmas/presents/unlimited", at(27, 4));
    endless.attackHand(h);
    assert.equal(gifts(), 2);
  });

  await t.test("the sabre's sheath shows and draws the blade", () => {
    const h = human(3, 10);
    const sheath = world.spawn<Item>("/obj/item/storage/belt/sabre", h.loc);
    assert.equal(sheath.iconState, "sheath-sabre");
    assert.ok(sheath.examine(h).some((l) => l.includes("draw the blade")));
    assert.ok(sheath.altClick(h));
    assert.ok(h.held.some((I) => I?.isType("/obj/item/melee/sabre")));
    assert.equal(sheath.iconState, "sheath");
  });

  await t.test("old syndicate lockers", () => {
    const types = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const C = world.spawn<Atom>("/obj/structure/closet/syndicate/resources", at(8, 10));
      for (const I of C.contents) types.add(I.type);
      for (const I of [...C.contents]) I.qdel();
      C.qdel();
    }
    assert.ok(types.has("/obj/item/stack/sheet/metal") && types.has("/obj/item/stack/sheet/plasteel"));
    const all = world.spawn<Atom>("/obj/structure/closet/syndicate/resources/everything", at(8, 12));
    assert.ok((all.contents as Stack[]).every((S) => S.amount === S.maxAmount));
  });

  await t.test("a xeno egg arrives with a warning", () => {
    world.spawn("/obj/effect/spawner/xeno_egg_delivery", at(12, 10));
    assert.ok(at(12, 10).contents.some((c: Atom) => c.isType("/obj/structure/alien/egg")));
    assert.ok(!at(12, 10).contents.some((c: Atom) => c.isType("/obj/effect/spawner/xeno_egg_delivery")));
  });
});
