// Monkeys (carbon/monkey/combat.dm): mischief, grudges, recruiting the troop, fleeing when hurt
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("monkeys", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  const monkey = world.spawn<any>("/mob/living/carbon/monkey", floor);
  const friend = world.spawn<any>("/mob/living/carbon/monkey", floor);
  assert.equal(monkey.constructor.name, "Monkey");
  const human = world.spawn<any>("/mob/living/carbon/human", floor);
  // Mischief: it goes for a loose item
  const realRandom = Math.random;
  Math.random = () => 0;
  const banana = world.spawn<any>("/obj/item/bikehorn", floor);
  monkey.aiTick();
  monkey.aiTick();
  assert.ok(monkey.held.some((h: any) => h) || monkey.pickupTarget, "into mischief (picked something up)");
  void banana;
  // Grudges and the troop
  human.intent = Intent.Harm;
  monkey.attackHand(human);
  // the punch lands now, and at a zero roll knocks it out: bring it round
  monkey.setUnconscious(0);
  assert.equal(monkey.target, human, "retaliating");
  monkey.handleCombat();
  assert.equal(friend.target, human, "recruited a friend as it went after them");
  // A badly hurt monkey runs
  monkey.adjustBruteLoss(60);
  monkey.aiTick();
  assert.equal(monkey.mode, 2, "fleeing");
  Math.random = realRandom;
});
