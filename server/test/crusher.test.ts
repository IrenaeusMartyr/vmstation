// The kinetic crusher (kinetic_crusher.dm): marking, detonation, trophies and trophy drops
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("kinetic crusher", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  const { hasStatus } = await import("../src/game/status_effects");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && t.area.isType("/area/hallway") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const user = world.spawn<any>("/mob/living/carbon/human", here);
  user.intent = "harm";
  const crusher = world.spawn<any>("/obj/item/twohanded/kinetic_crusher", here);
  user.putInHands(crusher);
  const goliath = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/goliath/beast", at(3));
  goliath.toggleAi(3); // AI_OFF
  // Unwielded it does nothing at range
  crusher.afterAttack(goliath, user, false);
  assert.ok(crusher.charged);
  crusher.attackSelf(user);
  assert.ok(crusher.wielded);
  crusher.afterAttack(goliath, user, false);
  assert.ok(!crusher.charged, "fired the destabilizer");
  for (let i = 0; i < 100 && !hasStatus(goliath, "crusher_mark"); i++) {
    Master.tick();
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.ok(hasStatus(goliath, "crusher_mark"), "marked");
  // Trophies: legion skull speeds the recharge, a second one won't fit
  const skull = world.spawn<any>("/obj/item/crusher_trophy/legion_skull", here);
  crusher.attackBy(skull, user);
  assert.equal(crusher.chargeTime, 12);
  const skull2 = world.spawn<any>("/obj/item/crusher_trophy/legion_skull", here);
  crusher.attackBy(skull2, user);
  assert.equal(crusher.trophies.length, 1);
  // Detonate in melee: 20 + 50, facing it (not a backstab)
  goliath.forceMove(at(1));
  user.dir = 4;
  goliath.dir = 8;
  const hp = goliath.health;
  crusher.attack(goliath, user);
  assert.ok(!hasStatus(goliath, "crusher_mark"), "mark used up");
  assert.equal(hp - goliath.health, 70);
  assert.equal(goliath.crusherDamageTotal, 70, "damage tracked");
  // Crowbar takes the trophies off
  crusher.attackBy(world.spawn<any>("/obj/item/crowbar", here), user);
  assert.equal(crusher.trophies.length, 0);
  assert.equal(crusher.chargeTime, 15);
  // Killed mostly by a crusher: the trophy goes in the butcher results
  const r = Math.random;
  Math.random = () => 0;
  goliath.crusherDamageTotal = goliath.maxHealth;
  goliath.death();
  Math.random = r;
  assert.ok(Object.keys(goliath.butcherResults ?? {}).some((p) => p.includes("crusher_trophy")), "trophy to butcher");
});
