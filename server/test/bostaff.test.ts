// The bo staff against sleeping_carp.dm: blocking only wielded, the wielded disarm-intent beating of a human's
// stamina that knocks them out cold once they're in crit, no strikes on the downed, and the clumsy clubbing themselves
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("bo staff", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  const { Trait } = await import("../src/engine/traits");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)));
  const user = world.spawn<any>("/mob/living/carbon/human", here);
  const foe = world.spawn<any>("/mob/living/carbon/human", here.getStep(4));
  const chat: string[] = [];
  user.toChat = (m: string) => chat.push(m);
  const staff = world.spawn<any>("/obj/item/twohanded/bostaff", null);
  assert.equal(staff.constructor.name, "BoStaff");
  user.putInHands(staff);
  const r = Math.random;

  // unwielded, it never blocks; wielded, at its fifty
  Math.random = () => 0;
  assert.ok(!staff.hitReaction(user, foe, "the attack", 50, 10, "melee"), "no block one-handed");
  staff.attackSelf(user);
  assert.ok(staff.wielded && staff.iconState === "bostaff1", "wielded");
  assert.ok(staff.hitReaction(user, foe, "the attack", 50, 10, "melee"), "blocks wielded");
  Math.random = r;

  // disarm intent beats down their stamina without hurting them
  user.intent = Intent.Disarm;
  Math.random = () => 0.5;
  staff.attack(foe, user);
  Math.random = r;
  assert.ok(foe.getStaminaLoss() >= 13 && foe.getBruteLoss() === 0, "stamina only");
  // once their health less stamina is in crit, they're knocked out cold
  foe.adjustStaminaLoss(100);
  foe.updateMobility?.();
  foe.stat = 0;
  Math.random = () => 0.5;
  staff.attack(foe, user);
  Math.random = r;
  assert.ok(foe.sleepingUntil > Date.now(), "out cold");
  // and then it would be dishonourable
  chat.length = 0;
  foe.stat = 1;
  staff.attack(foe, user);
  assert.ok(chat.some((m) => m.includes("dishonorable")), "no hitting the downed");

  // the clumsy club themselves
  user.traits.add(Trait.Clumsy, "test");
  Math.random = () => 0;
  staff.attack(foe, user);
  Math.random = r;
  assert.ok(user.getBruteLoss() > 0 && user.paralyzedUntil > Date.now(), "clubbed themselves");
});
