// The electric chair (electricchair.dm, shock_kit.dm): a helmet on an electropack makes an electrohelmet assembly,
// that on a chair makes an electric chair, and a signal on the electropack's frequency fries whoever is buckled in
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("electric chair", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density) && t.area?.powered?.("equip")) { floor = t; break; }
  assert.ok(floor, "a powered floor");
  const user = world.spawn<any>("/mob/living/carbon/human", floor);
  const pack = world.spawn<any>("/obj/item/electropack", floor);
  const helmet = world.spawn<any>("/obj/item/clothing/head/helmet", floor);
  user.putInHand(pack, user.activeHand);
  user.putInHand(helmet, user.activeHand === "l_hand" ? "r_hand" : "l_hand");
  pack.attackBy(helmet, user);
  const kit = [user.getActiveHeld(), user.getInactiveHeld()].find((i: any) => i?.type === "/obj/item/assembly/shock_kit");
  assert.ok(kit, "electrohelmet assembly in hand");
  assert.equal(pack.loc, kit);

  const chair = world.spawn<any>("/obj/structure/chair", floor);
  if (user.getActiveHeld() !== kit) user.swapHands?.();
  chair.attackBy(kit, user);
  const echair = floor.contents.find((c: any) => c.type === "/obj/structure/chair/e_chair");
  assert.ok(echair && echair.part === kit, "electric chair built");
  assert.ok(chair.destroyed);

  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  await echair.buckleMob(victim, victim);
  const remote = world.spawn<any>("/obj/item/assembly/signaler", floor);
  remote.setFrequency(pack.frequency);
  remote.code = pack.code;
  echair.lastTime = -100;
  remote.signal(user);
  assert.ok(victim.getFireLoss() >= 85, `shocked (${victim.getFireLoss()})`);
});
