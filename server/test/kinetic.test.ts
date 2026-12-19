// Kinetic mining tools (kinetic_accelerator.dm, resonator.dm): reloading, rock breaking, the pressure penalty,
// modkits and resonance fields
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("kinetic accelerator and resonator", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  await bootGame();
  const wait = async (cond: () => boolean, n = 400) => {
    for (let i = 0; i < n && !cond(); i++) {
      Master.tick();
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  const free = (t: any) => t && t.isType("/turf/open/floor") && t.area.isType("/area/hallway") && !t.density && t.air && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  assert.ok(here);
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const user = world.spawn<any>("/mob/living/carbon/human", here);
  user.intent = "harm";
  const ka = world.spawn<any>("/obj/item/gun/energy/kinetic_accelerator", here);
  assert.equal(ka.cell.charge, 0, "starts empty");
  user.putInHands(ka);
  await wait(() => ka.cell.charge >= ka.shot().eCost);
  assert.ok(ka.cell.charge >= ka.shot().eCost, "reloads when picked up");

  // Indoors the bolt is weakened to a quarter
  const carp = world.spawn<any>("/mob/living/simple_animal/hostile/carp", at(2));
  carp.toggleAi(3); // AI_OFF
  const before = carp.health;
  ka.semicd = false;
  ka.afterAttack(carp, user, false);
  assert.ok(ka.overheat, "overheats after a shot");
  await wait(() => carp.health < before);
  assert.equal(before - carp.health, 10, "40 damage at a quarter indoors");
  await wait(() => !ka.overheat);

  // Modkits: damage fits, a second cooldown mod fits too, then there's no room
  const dmg = world.spawn<any>("/obj/item/borg/upgrade/modkit/damage", here);
  user.putInHands(dmg);
  ka.attackBy(dmg, user);
  assert.equal(ka.modkits.length, 1);
  assert.equal(ka.getRemainingModCapacity(), 70);
  const cool = world.spawn<any>("/obj/item/borg/upgrade/modkit/cooldown", here);
  const oldHeat = ka.overheatTime;
  ka.attackBy(cool, user);
  assert.equal(ka.overheatTime, oldHeat - cool.modifier);
  const range = world.spawn<any>("/obj/item/borg/upgrade/modkit/range", here);
  ka.attackBy(range, user);
  const dmg2 = world.spawn<any>("/obj/item/borg/upgrade/modkit/damage", here);
  ka.attackBy(dmg2, user);
  assert.equal(ka.modkits.length, 3, "no room for a fourth");
  // Damage mod: 50 at a quarter
  const before2 = carp.health;
  ka.semicd = false;
  ka.afterAttack(carp, user, false);
  await wait(() => carp.health < before2);
  assert.equal(before2 - carp.health, 12.5);
  // Crowbar pulls them all out
  const bar = world.spawn<any>("/obj/item/crowbar", here);
  ka.crowbarAct(user, bar);
  assert.equal(ka.modkits.length, 0);
  assert.equal(ka.overheatTime, oldHeat, "cooldown restored");
  assert.equal(dmg.getTurf(), user.getTurf());
  carp.qdel();

  // The bolt breaks rock
  const rock = at(2).changeTurf("/turf/closed/mineral");
  await wait(() => !ka.overheat);
  ka.semicd = false;
  ka.afterAttack(rock, user, false);
  await wait(() => !world.turfAt(here.x + 2, here.y, here.z)!.isType("/turf/closed/mineral"));
  assert.ok(!world.turfAt(here.x + 2, here.y, here.z)!.isType("/turf/closed/mineral"), "rock broken");

  // Resonator: a field on someone, burst early for 80%
  const res = world.spawn<any>("/obj/item/resonator", here);
  const victim = world.spawn<any>("/mob/living/carbon/human", at(1));
  res.createResonance(victim, user);
  const field = at(1).contents.find((c: any) => c.isType("/obj/effect/temp_visual/resonance"));
  assert.ok(field, "field laid");
  assert.equal(res.fieldList.size, 1);
  const hp = victim.health;
  res.createResonance(victim, user);
  assert.ok(field.destroyed, "burst early");
  assert.equal(hp - victim.health, 16, "20 at 80% indoors");
  assert.equal(res.fieldList.size, 0);
  res.attackSelf(user);
  assert.equal(res.burstTime, 50);
});
