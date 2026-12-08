// Simple animals' environment (simple_animal.dm handle_environment, environment_is_safe, handle_temperature_damage), the
// simple alien mobs (alien.dm) and the hivebots (hivebot.dm): body temperature drifting toward the air's, unsafe air and
// heat hurting, aliens burned badly by heat, drones planting weeds and fertile queens laying eggs while idle, the maid
// cleaning as it walks and polishing what it attacks, and hivebots lighting up red when they aggro and blowing apart
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("alien mobs and simple animal environments", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { AIStatus } = await import("../src/game/mobs/simple");
  const { airOf } = await import("../src/game/atmos/air");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor") || t.isBlocked() || !airOf(t as any)) continue;
    const e = world.turfAt(t.x + 1, t.y, t.z) as any;
    if (e && !e.density && e.isType("/turf/open/floor") && !e.isBlocked()) { floor = t; break; }
  }
  const east = world.turfAt(floor.x + 1, floor.y, floor.z) as any;

  // A cow in normal air is fine; its temperature drifts a fifth of the way to the air's
  const cow = world.spawn<any>("/mob/living/simple_animal/cow", floor);
  assert.ok(cow.environmentIsSafe(airOf(floor)));
  cow.bodytemperature = 200;
  const airTemp = airOf(floor)!.temperature;
  cow.handleEnvironment(2);
  assert.ok(Math.abs(cow.bodytemperature - (200 + (airTemp - 200) / 5)) < 0.01, "drifts toward the air's temperature");
  // Too cold: it takes its unsuitable_atmos_damage
  const hp = cow.health;
  cow.bodytemperature = 100;
  cow.handleTemperatureDamage();
  assert.equal(cow.health, hp - cow.unsuitableAtmosDamage);
  // No oxygen: unsafe
  const air = airOf(floor)!;
  const o2 = air.get("o2");
  air.set("o2", 0);
  assert.equal(cow.environmentIsSafe(air), false, "no oxygen");
  air.set("o2", o2);
  cow.qdel();

  // Aliens: heat burns 20 a time, cold only 2
  const hunter = world.spawn<any>("/mob/living/simple_animal/hostile/alien", floor);
  const h0 = hunter.health;
  hunter.bodytemperature = hunter.maxbodytemp + 10;
  hunter.handleTemperatureDamage();
  assert.equal(hunter.health, h0 - 20);
  hunter.qdel();

  // A drone plants weeds while idle, once its cooldown is down
  const drone = world.spawn<any>("/mob/living/simple_animal/hostile/alien/drone", floor);
  drone.toggleAi(AIStatus.Idle);
  drone.plantCooldown = 0;
  for (let i = 0; i < 200 && !floor.contents.some((c: any) => c.isType("/obj/structure/alien/weeds/node")); i++) {
    drone.plantCooldown = 0;
    drone.toggleAi(AIStatus.Idle);
    drone.handleAutomatedAction();
  }
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/structure/alien/weeds/node")), "planted weeds");
  drone.qdel();
  // A fertile queen lays eggs
  const queen = world.spawn<any>("/mob/living/simple_animal/hostile/alien/queen", floor);
  queen.sterile = 0;
  queen.plantsOff = 1;
  for (let i = 0; i < 200 && !floor.contents.some((c: any) => c.isType("/obj/structure/alien/egg")); i++) {
    queen.eggCooldown = 0;
    queen.toggleAi(AIStatus.Idle);
    queen.handleAutomatedAction();
  }
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/structure/alien/egg")), "laid an egg");
  queen.qdel();
  for (const c of [...floor.contents]) if (c.isType("/obj/structure/alien")) c.qdel();

  // The maid cleans the mess where it walks, and polishes what it attacks
  const maid = world.spawn<any>("/mob/living/simple_animal/hostile/alien/maid", floor);
  const mess = world.spawn<any>("/obj/effect/decal/cleanable/dirt", east);
  maid.step(4);
  assert.ok(mess.destroyed, "cleaned up as it walked");
  const spill = world.spawn<any>("/obj/effect/decal/cleanable/dirt", floor);
  assert.ok(maid.attackTarget(spill));
  assert.ok(spill.destroyed);
  const said: string[] = [];
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  victim.toChat = (m: string) => said.push(m);
  const hb = victim.getBruteLoss();
  assert.ok(maid.attackTarget(victim));
  assert.equal(victim.getBruteLoss(), hb, "polished, not hurt");
  assert.equal(maid.attackTarget(floor), false, "turfs aren't polished");
  maid.qdel();
  victim.qdel();

  // Hivebots: red-lit on harm intent when they aggro, plain again when they lose interest, and they blow apart
  const bot = world.spawn<any>("/mob/living/simple_animal/hostile/hivebot/range", floor);
  assert.equal(bot.deathmessage, `${bot.name} blows apart!`);
  bot.aggro();
  assert.equal(bot.intent, "harm");
  assert.equal(bot.iconState, "ranged_attack");
  assert.ok(bot.alertLight && bot.alertLight.lightRange === 6);
  bot.loseAggro();
  assert.equal(bot.intent, "help");
  assert.equal(bot.iconState, "ranged");
  assert.equal(bot.alertLight, null);
  bot.death();
  assert.ok(bot.destroyed, "gone, leaving debris");
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/effect/decal/cleanable/robot_debris")));
});
