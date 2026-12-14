// Pew pew. Lasers hurt, disablers tire you out, batons drop you
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("guns and batons", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  await bootGame();
  // Find a long open corridor going east
  let start: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor")) continue;
    let ok = true;
    for (let i = 1; i <= 4; i++) { const n = world.turfAt(t.x + i, t.y, t.z); if (!n || n.isBlocked() || !n.isType("/turf/open")) ok = false; }
    if (ok && !t.isBlocked()) { start = t; break; }
  }
  const shooter = world.spawn<any>("/mob/living/carbon/human", start);
  const victim = world.spawn<any>("/mob/living/carbon/human", world.turfAt(start.x + 4, start.y, start.z));
  const gun = world.spawn<any>("/obj/item/gun/energy/e_gun", start);
  shooter.putInActiveHand(gun);
  shooter.intent = "harm";
  gun.afterAttack(victim, shooter, false); // Disabler
  for (let i = 0; i < 10; i++) Master.tick();
  console.log("after disabler: stamina", victim.getStaminaLoss(), "brute", victim.getBruteLoss(), "burn", victim.getFireLoss());
  gun.attackSelf(shooter);
  gun.semicd = false;
  gun.afterAttack(victim, shooter, false); // Laser
  for (let i = 0; i < 10; i++) Master.tick();
  console.log("after laser: burn", victim.getFireLoss(), "charge", gun.cell.charge);
  assert.ok(victim.getStaminaLoss() > 0 || victim.getFireLoss() > 0, "projectiles hit");
  const baton = world.spawn<any>("/obj/item/melee/baton/loaded", shooter.getTurf());
  console.log("baton cell", baton.cell?.charge);
  const cuffs = world.spawn<any>("/obj/item/restraints/handcuffs", null);
  assert.ok(cuffs);
});
