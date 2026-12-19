// The minebot (minebot.dm): collecting ore, switching modes, upgrades, picking wildlife over people
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("minebot", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const bot = world.spawn<any>("/mob/living/simple_animal/hostile/mining_drone", here);
  assert.equal(bot.mode, 1, "starts collecting");
  const ore = world.spawn<any>("/obj/item/stack/ore/iron", at(3));
  // Searching for objects only, it walks to the ore and sweeps it up
  assert.equal(bot.searchObjects, 2);
  bot.handleAutomatedAction();
  assert.equal(bot.target, ore, "it goes for the ore");
  bot.forceMove(at(2));
  bot.handleAutomatedAction();
  assert.equal(ore.loc, bot, "swept up the ore");
  bot.forceMove(here);
  const user = world.spawn<any>("/mob/living/carbon/human", at(1));
  const scanner = world.spawn<any>("/obj/item/mining_scanner", at(1));
  bot.attackBy(scanner, user);
  assert.equal(ore.loc, bot.getTurf(), "scanner makes it drop its ore");

  // Help-intent click toggles; getting hurt puts it on the offensive
  user.intent = "help";
  bot.attackHand(user);
  assert.equal(bot.mode, 2);
  assert.ok(bot.ranged && !bot.wander);
  bot.attackHand(user);
  assert.equal(bot.mode, 1);
  bot.adjustBruteLoss(10);
  assert.equal(bot.mode, 2, "hurt: attack mode");
  // It goes for wildlife, never people, who share its neutral faction
  assert.equal(bot.canAttack(user), false, "the human is no target");
  bot.forceMove(here);
  user.forceMove(at(1));
  const carp = world.spawn<any>("/mob/living/simple_animal/hostile/carp", at(3));
  assert.ok(bot.canAttack(carp));
  // A person between it and the carp holds its fire
  assert.ok(bot.friendlyFireCheck(carp), "friendly fire check");
  user.forceMove(world.turfAt(here.x, here.y + 1, here.z));
  assert.ok(!bot.friendlyFireCheck(carp));
  carp.qdel();

  // Upgrades, once each
  const melee = world.spawn<any>("/obj/item/mine_bot_upgrade", here);
  melee.afterAttack(bot, user, true);
  assert.equal(bot.meleeDamageUpper, 22);
  const melee2 = world.spawn<any>("/obj/item/mine_bot_upgrade", here);
  melee2.afterAttack(bot, user, true);
  assert.equal(bot.meleeDamageUpper, 22, "only one combat upgrade");
  assert.ok(!melee2.destroyed);
  const armour = world.spawn<any>("/obj/item/mine_bot_upgrade/health", here);
  armour.afterAttack(bot, user, true);
  assert.equal(bot.maxHealth, 170);
  // The AI upgrade resets them
  const ai = world.spawn<any>("/obj/item/slimepotion/slime/sentience/mining", here);
  ai.afterSuccess(user, bot);
  assert.equal(bot.maxHealth, 130);
  assert.equal(bot.meleeDamageUpper, 16);
  // sentience_act(): a mind of its own knows where it is shooting
  bot.sentienceAct();
  assert.equal(bot.checkFriendlyFire, 0);
  // An ordinary sentience potion won't take
  const msgs: string[] = [];
  user.toChat = (m: string) => void msgs.push(m);
  world.spawn<any>("/obj/item/slimepotion/slime/sentience", here).attack(bot, user);
  assert.ok(msgs.pop()!.includes("won't work"));

  const ore2 = world.spawn<any>("/obj/item/stack/ore/gold", bot);
  bot.adjustBruteLoss(500);
  assert.equal(ore2.loc, here, "it drops its ore when it blows apart");
});

test("minebot radio and access", async () => {
  const { world } = await import("../src/engine/world");
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const bot = world.spawn<any>("/mob/living/simple_animal/hostile/mining_drone", here);
  // The mining radio implant won't go into a minebot (it isn't healable), but living/radio() finds it in its contents
  const imp = bot.contents.find((c: any) => c.isType("/obj/item/implant/radio/mining"));
  assert.ok(imp?.radio.channels.Supply, "on the supply channel");
  assert.equal(bot.implants.length, 0, "not implanted");
  assert.ok(bot.getIdCard()?.access.length > 0, "a miner's access");
});
