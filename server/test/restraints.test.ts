// Handcuffs, zipties, cable restraints, bear traps and bolas (handcuffs.dm)
process.env.VMSTATION_ENV = "testing";
import test from "node:test";
import assert from "node:assert/strict";
import { bootGame } from "../src/game/index";
import { world } from "../src/engine/world";
import type { Item } from "../src/engine/item";
import type { Human } from "../src/game/mobs/human";
import type { BearTrap } from "../src/game/items/restraints";
import type { Stack } from "../src/game/items/items";

test("restraints", async (t) => {
  await bootGame();
  const level = world.loadSpaceLevel("restraints", "space", 30, 30, []);
  for (let x = 1; x <= 30; x++) for (let y = 1; y <= 30; y++) world.turfAt(x, y, level.z)!.changeTurf("/turf/open/floor/plating");
  const at = (x: number, y: number) => world.turfAt(x, y, level.z)!;
  const human = (x: number, y: number) => {
    const h = world.spawn<Human>("/mob/living/carbon/human", at(x, y));
    h.doMob = async () => true;
    h.doAfter = async () => true;
    return h;
  };
  const said = (h: Human) => {
    const out: string[] = [];
    h.toChat = (m: string) => void out.push(m);
    return out;
  };
  const hold = <T extends Item>(h: Human, type: string, amount?: number) => {
    const I = world.spawn<T>(type, null, amount ? { amount } : undefined);
    h.putInHands(I);
    return I;
  };

  await t.test("handcuffs go from the hand to the wrists", async () => {
    const cop = human(3, 3), crook = human(4, 3);
    const loot = hold(crook, "/obj/item/crowbar");
    const cuffs = hold(cop, "/obj/item/restraints/handcuffs");
    await cuffs.attack(crook, cop);
    assert.equal(crook.handcuffed, cuffs);
    assert.equal(crook.slots.handcuffed, cuffs);
    assert.ok(!cop.isHolding(cuffs) && !crook.isHolding(loot), "empty handed");
  });

  await t.test("an interrupted arrest fails, and so does one with a missing hand", async () => {
    const cop = human(3, 6), crook = human(4, 6);
    const heard = said(cop);
    const cuffs = hold(cop, "/obj/item/restraints/handcuffs");
    cop.doMob = async () => false;
    await cuffs.attack(crook, cop);
    assert.ok(heard.some((m) => m.includes("You fail to handcuff")));
    crook.getBodypart("l_arm")!.dropLimb();
    await cuffs.attack(crook, cop);
    assert.ok(heard.some((m) => m.includes("doesn't have two hands...")));
    assert.ok(!crook.handcuffed && cop.isHolding(cuffs));
  });

  await t.test("zipties are used up", async () => {
    const cop = human(3, 9), crook = human(4, 9);
    const ties = hold(cop, "/obj/item/restraints/handcuffs/cable/zipties");
    await ties.attack(crook, cop);
    assert.equal(crook.handcuffed?.type, "/obj/item/restraints/handcuffs/cable/zipties/used");
    assert.ok(ties.destroyed);
    const other = human(5, 9);
    const used = hold(cop, "/obj/item/restraints/handcuffs/cable/zipties/used");
    await used.attack(other, cop);
    assert.ok(!other.handcuffed, "broken ones hold nobody");
  });

  await t.test("cable restraints make a wired rod, or a bola", async () => {
    const h = human(10, 3);
    const heard = said(h);
    const cable = world.spawn<Item>("/obj/item/restraints/handcuffs/cable", h.loc);
    const rods = hold<Stack>(h, "/obj/item/stack/rods", 3);
    await cable.attackBy(rods, h);
    assert.ok(cable.destroyed && rods.amount === 2);
    assert.ok(h.held.some((I) => I?.isType("/obj/item/wirerod")));
    h.dropAllHeld();
    const second = world.spawn<Item>("/obj/item/restraints/handcuffs/cable", h.loc);
    const few = hold<Stack>(h, "/obj/item/stack/sheet/metal", 5);
    await second.attackBy(few, h);
    assert.ok(heard.some((m) => m.includes("at least six metal sheets")) && !second.destroyed);
    few.amount = 10;
    await second.attackBy(few, h);
    assert.ok(second.destroyed && few.amount === 4);
    assert.ok(h.held.some((I) => I?.type === "/obj/item/restraints/legcuffs/bola"));
  });

  await t.test("bear traps snap on a leg; a snare with nobody in it fades", () => {
    const trap = world.spawn<BearTrap>("/obj/item/restraints/legcuffs/beartrap", at(16, 3));
    assert.equal(trap.iconState, "beartrap0");
    const mouse = world.spawn<Human>("/mob/living/simple_animal/mouse", at(15, 3));
    trap.armed = true;
    mouse.forceMove(trap.loc);
    assert.ok(trap.armed, "a mouse is too small");
    const h = human(15, 3);
    h.forceMove(trap.loc);
    assert.equal(h.legcuffed, trap);
    assert.ok(!trap.armed && h.getBruteLoss() >= 20);
    const snare = world.spawn<BearTrap>("/obj/item/restraints/legcuffs/beartrap/energy", at(18, 3));
    assert.equal(snare.iconState, "e_snare1");
  });

  await t.test("an energy bola leaves a snare around the legs", () => {
    const h = human(20, 9);
    const bola = world.spawn<Item>("/obj/item/restraints/legcuffs/bola/energy", h.loc);
    bola.throwImpact(h, null);
    assert.ok(bola.destroyed);
    assert.equal(h.legcuffed?.type, "/obj/item/restraints/legcuffs/beartrap/energy/cyborg");
  });
});
