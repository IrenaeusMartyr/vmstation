// Limbs (bodyparts.dm, dismemberment.dm): cut off and thrown, no hand to hold with, legs needed to stand, robotic
// limbs attached, the head (and the brain in it) only off the dead or dying, and per-limb damage
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("limbs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { dismember, attachLimb } = await import("../src/game/mobs/limbs");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  dismember(h, "l_arm", "test");
  const arm = [...world.instancesOf<any>((await import("../src/game/mobs/bodyparts")).Bodypart)].find((c: any) => c.bodyZone === "l_arm" && !c.owner);
  assert.ok(arm && arm.getTurf(), "the arm came off");
  assert.equal(h.putInHand(world.spawn<any>("/obj/item/pen", floor), 0), false, "no left hand");
  assert.ok(h.putInHand(world.spawn<any>("/obj/item/pen", floor), 1), "right hand fine");
  dismember(h, "l_leg", "test");
  h.updateMobility();
  assert.ok(!h.lying, "one leg is enough to stand");
  dismember(h, "r_leg", "test");
  h.updateMobility();
  assert.ok(h.lying, "no legs: on the ground");
  const robo = world.spawn<any>("/obj/item/bodypart/l_arm/robot", floor);
  assert.ok(attachLimb(h, robo, null), "robot arm attached");
  assert.ok(h.roboticLimbs.has("l_arm") && !h.missingLimbs.has("l_arm"));
  const v = world.spawn<any>("/mob/living/carbon/human", floor);
  const { getDismembermentChance } = await import("../src/game/mobs/limbs");
  const blade = world.spawn<any>("/obj/item/melee/transforming/energy/sword/saber", floor);
  blade.force = 30;
  blade.sharpness = 1;
  blade.wClass = 3;
  v.getBodypart("head").bruteDam = 100;
  assert.equal(getDismembermentChance(blade, v.getBodypart("head")), 0, "a weapon can't take the head off the living");
  v.death();
  assert.ok(getDismembermentChance(blade, v.getBodypart("head")) > 0, "but can off the dead");
  assert.ok(dismember(v, "head", "test"), "off the dead it comes");
  const head = [...world.instancesOf<any>((await import("../src/game/mobs/bodyparts")).HeadPart)].find((c: any) => !c.owner && c.brain);
  assert.ok(head && head.contents.some((o: any) => o.isType("/obj/item/organ/brain")), "the brain went with the head");
  assert.equal(v.stat, Stat.Dead);
  // Damage lands on the limb aimed at, and general healing only mends organic limbs
  const d = world.spawn<any>("/mob/living/carbon/human", floor);
  d.applyDamage(20, "brute", "r_arm");
  assert.equal(d.getBodypart("r_arm").bruteDam, 20, "the arm took it");
  assert.equal(d.getBruteLoss(), 20, "the body's brute is the sum of its limbs");
  const rarm = world.spawn<any>("/obj/item/bodypart/r_arm/robot", floor);
  rarm.replaceLimb(d, true);
  d.applyDamage(20, "brute", "r_arm");
  assert.equal(d.getBodypart("r_arm").bruteDam, 15, "robotic limbs shrug off 5 of each hit");
  d.adjustBruteLoss(-100);
  assert.equal(d.getBodypart("r_arm").bruteDam, 15, "chemicals don't mend a robotic arm");
  // Explosions now hurt people
  const e = world.spawn<any>("/mob/living/carbon/human", floor);
  e.exAct(3);
  assert.ok(e.getBruteLoss() > 0, "light explosion hurts");
});
