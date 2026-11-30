// limbs: chop chop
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
  const before = h.movementDelay();
  dismember(h, "l_arm", "test");
  const arm = floor.contents.find((c: any) => c.isType("/obj/item/bodypart/l_arm"));
  assert.ok(arm, "arm on the floor");
  assert.equal(h.putInHand(world.spawn<any>("/obj/item/pen", floor), 0), false, "no left hand");
  assert.ok(h.putInHand(world.spawn<any>("/obj/item/pen", floor), 1), "right hand fine");
  dismember(h, "l_leg", "test");
  assert.ok(h.movementDelay() > before, "slower with one leg");
  const robo = world.spawn<any>("/obj/item/bodypart/l_arm/robot", floor);
  assert.ok(attachLimb(h, robo, null), "robot arm attached");
  assert.ok(h.roboticLimbs.has("l_arm") && !h.missingLimbs.has("l_arm"));
  const v = world.spawn<any>("/mob/living/carbon/human", floor);
  dismember(v, "head", "test");
  assert.equal(v.stat, Stat.Dead, "no head = dead");
  const head = floor.contents.find((c: any) => c.isType("/obj/item/bodypart/head") && c.contents.some((o: any) => o.isType("/obj/item/organ/brain")));
  assert.ok(head, "brain went with the head");
  // explosions now hurt people
  const e = world.spawn<any>("/mob/living/carbon/human", floor);
  e.exAct(3);
  assert.ok(e.bruteLoss > 0, "light explosion hurts");
});
