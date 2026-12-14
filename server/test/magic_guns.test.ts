// Magic staves, wands and bolts (guns/magic, projectile/magic.dm)
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("magic guns", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && t.area.isType("/area/hallway") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const bolt = (path: string) => world.spawn<any>(path, null);
  const wiz = world.spawn<any>("/mob/living/carbon/human", here);
  wiz.intent = "harm";

  // A staff fires and spends a charge, then recharges
  const staff = world.spawn<any>("/obj/item/gun/magic/staff/healing", here);
  wiz.putInHands(staff);
  const max = staff.charges;
  const corpse = world.spawn<any>("/mob/living/carbon/human", at(3));
  corpse.death();
  staff.semicd = false;
  staff.processFire(corpse, wiz);
  assert.equal(staff.charges, max - 1);
  for (let i = 0; i < 40 && corpse.stat === Stat.Dead; i++) {
    Master.tick();
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.notEqual(corpse.stat, Stat.Dead, "raised from the dead");
  for (let i = 0; i < staff.rechargeRate; i++) staff.process();
  assert.equal(staff.charges, max, "recharged");

  // Death
  const victim = world.spawn<any>("/mob/living/carbon/human", at(1));
  bolt("/obj/item/projectile/magic/death").onHit(victim);
  assert.equal(victim.stat, Stat.Dead);
  // Door creation in a wall
  const wall = at(2).changeTurf("/turf/closed/wall");
  bolt("/obj/item/projectile/magic/door").onHit(wall);
  const t2 = at(2);
  assert.ok(!t2.density && t2.contents.some((c: any) => c.isType("/obj/structure/mineral_door")), "a door where the wall was");
  // Animation: a toolbox comes alive, loyal to its maker
  const box = world.spawn<any>("/obj/item/storage/toolbox/mechanical", at(1));
  bolt("/obj/item/projectile/magic/animate").onHit(box);
  const mimic = at(1).contents.find((c: any) => c.isType("/mob/living/simple_animal/hostile/mimic/copy"));
  assert.ok(mimic && box.loc === mimic && mimic.name === box.name);
  // Change: a new body
  const subject = world.spawn<any>("/mob/living/carbon/human", at(3));
  const { wabbajack } = await import("../src/game/combat/magic");
  const n = wabbajack(subject);
  assert.ok(n && subject.destroyed, "wabbajacked");
  // Locker bolt
  // it swallows whoever it passes (prehit lets it fly on), and leaves them sealed in a locker where it lands
  const caught = world.spawn<any>("/mob/living/carbon/human", at(2));
  const lockerBolt = bolt("/obj/item/projectile/magic/locker");
  lockerBolt.forceMove(at(2));
  assert.equal(lockerBolt.prehit(caught), false, "passes on");
  assert.equal(caught.loc, lockerBolt, "swallowed");
  lockerBolt.onHit(at(2));
  lockerBolt.qdel();
  assert.ok(caught.loc?.isType("/obj/structure/closet/decay") && caught.loc.welded && caught.loc.loc === at(2), "sealed in a locker");
  // Anti-magic stops the staff
  wiz.traits.add(Trait.AntiMagic);
  const msgs: string[] = [];
  wiz.toChat = (m: string) => void msgs.push(m);
  staff.semicd = false;
  staff.processFire(corpse, wiz);
  assert.ok(msgs.pop()!.includes("interfering"));
  wiz.traits.delete(Trait.AntiMagic);

  // Wands: rolled charges, zapping yourself
  const wand = world.spawn<any>("/obj/item/gun/magic/wand/resurrection", here);
  assert.ok([10, 5, 4].includes(wand.maxCharges), "charges rolled");
  wiz.adjustBruteLoss(50);
  const c0 = wand.charges;
  wand.afterAttack(wiz, wiz, true);
  assert.equal(wand.charges, c0 - 1);
  assert.equal(wiz.getBruteLoss(), 0, "you feel great");
});
