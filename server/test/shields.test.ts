// Shields (shields.dm): blocking, breaking, repairs, energy reflection, telescopic shields
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("shields", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density) { here = t; break; }
  }
  const guard = world.spawn<any>("/mob/living/carbon/human", here);
  const foe = world.spawn<any>("/mob/living/carbon/human", here);
  const r = Math.random;
  Math.random = () => 0; // every block roll succeeds
  try {
    const riot = world.spawn<any>("/obj/item/shield/riot", here);
    guard.putInHands(riot);
    assert.ok(guard.checkShields(foe, 10, "the punch", "melee"), "blocks");
    assert.equal(riot.objIntegrity, riot.maxIntegrity - 10, "takes the hit");
    // A laser goes straight through a glass riot shield
    const laser = world.spawn<any>("/obj/item/projectile/beam/laser", null);
    assert.ok(!guard.checkShields(laser, 20, "the laser", "projectile"), "beams pass through");
    // Titanium patches it up
    const ti = world.spawn<any>("/obj/item/stack/sheet/mineral/titanium", here);
    riot.attackBy(ti, guard);
    assert.equal(riot.objIntegrity, riot.maxIntegrity);
    // A big enough blow shatters it
    assert.ok(!guard.checkShields(foe, 80, "the hammer", "melee"), "shattered rather than blocked");
    assert.ok(riot.destroyed && here.contents.some((c: any) => c.isType("/obj/item/shard")));
    // Telescopic: collapsed, it blocks nothing
    const tele = world.spawn<any>("/obj/item/shield/riot/tele", here);
    guard.putInHands(tele);
    assert.ok(!guard.checkShields(foe, 5, "the punch", "melee"));
    tele.attackSelf(guard);
    assert.ok(guard.checkShields(foe, 5, "the punch", "melee"), "extended, it blocks");
    guard.dropItem(tele);
    // The energy shield reflects energy bolts while lit
    const es = world.spawn<any>("/obj/item/shield/energy", here);
    guard.putInHands(es);
    es.attackSelf(guard);
    const out = { deflect: false };
    world.events.emit("mobProjectileHit", guard, laser, out);
    assert.ok(out.deflect, "reflected");
  } finally {
    Math.random = r;
  }
});
