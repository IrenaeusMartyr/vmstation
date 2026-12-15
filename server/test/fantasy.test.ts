// RPG loot's qualities, affixes and what they do (datums/components/fantasy)
process.env.VMSTATION_ENV = "testing";
import test from "node:test";
import assert from "node:assert/strict";
import { bootGame } from "../src/game/index";
import { world } from "../src/engine/world";
import { Intent } from "../src/engine/mob";
import type { Item } from "../src/engine/item";
import type { Human } from "../src/game/mobs/human";
import { applyFantasy, type Fantasy } from "../src/game/items/fantasy";
import type { Gun } from "../src/game/combat/weapons";

test("RPG loot", async (t) => {
  await bootGame();
  const z = world.loadSpaceLevel("fantasy", "space", 30, 30, []).z;
  for (let x = 1; x <= 30; x++) for (let y = 1; y <= 30; y++) world.turfAt(x, y, z)!.changeTurf("/turf/open/floor/plating");
  const at = (x: number, y: number) => world.turfAt(x, y, z)!;
  const human = (x: number, y: number) => world.spawn<Human>("/mob/living/carbon/human", at(x, y));
  /** Rolls until the affix we're after comes up */
  const rolled = (path: string, quality: number, word: string): [Item, Fantasy] => {
    for (let i = 0; i < 3000; i++) {
      const I = world.spawn<Item>(path, at(1, 1));
      const f = applyFantasy(I, quality);
      if (I.name.includes(word)) return [I, f];
      I.qdel();
    }
    throw new Error(`never rolled ${word}`);
  };

  await t.test("a quality, the same affixes as it grows, and back to what it was", () => {
    const [I, f] = rolled("/obj/item/crowbar", 2, "of strength");
    const plain = world.spawn<Item>("/obj/item/crowbar", at(1, 1));
    assert.equal(I.force, plain.force + 2);
    assert.equal(I.armor!.melee, (plain.armor?.melee ?? 0) + 2);
    assert.ok(I.name.endsWith(" +2"));
    applyFantasy(I, 1, false, true);
    assert.equal(f.quality, 3);
    assert.ok(I.name.includes("of strength") && I.name.endsWith(" +3"));
    f.unmodify();
    assert.deepEqual([I.name, I.force], [plain.name, plain.force]);
  });

  await t.test("too much of a good thing", () => {
    const [I] = rolled("/obj/item/crowbar", 15, "crowbar");
    applyFantasy(I, 5, true, true);
    assert.ok(I.destroyed, "it evaporates");
  });

  await t.test("a vampiric weapon heals, a pyromantic one burns, a strong one throws", async () => {
    const [h, v] = [human(10, 10), human(11, 10)];
    h.intent = Intent.Harm;
    const hit = async (word: string, quality: number) => {
      const [I] = rolled("/obj/item/crowbar", quality, word);
      h.dropAllHeld();
      h.putInHand(I, h.activeHand);
      await I.meleeAttackChain(h, v);
    };
    h.adjustBruteLoss(30);
    await hit("vampiric", 6);
    assert.ok(Math.abs(h.getBruteLoss() - 24) < 0.01);
    await hit("pyromantic", 4);
    assert.ok(v.onFire);
    v.extinguish();
    await hit("of strength", 5);
    assert.ok(v.throwing || v.x > 11, "sent flying");
  });

  await t.test("something to fight beside you, and shrapnel out of a gun", async () => {
    const [h, v] = [human(10, 20), human(11, 20)];
    const [I, f] = rolled("/obj/item/crowbar", 5, "summoning");
    h.putInHand(I, h.activeHand);
    const before = new Set(world.instancesOf((await import("../src/game/mobs/living")).Living));
    await I.meleeAttackChain(h, v);
    const made = [...world.instancesOf((await import("../src/game/mobs/living")).Living)].filter((m) => !before.has(m));
    assert.ok(made.length >= 1);
    assert.equal(f.quality, 5);
    const [gun] = rolled("/obj/item/gun/energy/laser", 10, "shrapnel");
    let fired = 0;
    const count = (a: { type: string }) => void (a.type.startsWith("/obj/item/projectile") && fired++);
    world.events.on("atomSpawned", count);
    world.events.emit("projectileOnHit", gun as Gun, h, v, 90);
    world.events.removeListener("atomSpawned", count);
    assert.equal(fired, 8);
  });

  await t.test("tactical: you're a crowbar", async () => {
    const [I] = rolled("/obj/item/crowbar", 15, "tactical");
    const { game } = await import("../src/game/hooks");
    const [h, v] = [human(20, 20), human(21, 20)];
    const look = () => game.viewerAppearance(v, h, h.appearance());
    const plain = look().icon;
    h.putInHand(I, h.activeHand);
    assert.equal(look().icon, I.icon);
    h.dropItem(I);
    assert.equal(look().icon, plain);
  });
});
