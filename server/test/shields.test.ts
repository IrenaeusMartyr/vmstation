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
    // The energy shield blocks nothing, but reflects energy bolts while lit
    const es = world.spawn<any>("/obj/item/shield/energy", here);
    guard.putInHands(es);
    assert.ok(!guard.checkReflect("chest"), "not while off");
    es.attackSelf(guard);
    assert.ok(!guard.checkShields(foe, 5, "the punch", "melee"), "no blocking");
    assert.ok(guard.checkReflect("chest"), "reflected");
    guard.dropItem(es);
    // Shields stop every leap and more thrown things
    const buckler = world.spawn<any>("/obj/item/shield/riot/buckler", here);
    guard.putInHands(buckler);
    buckler.blockChance = 0;
    Math.random = () => 0.99;
    assert.ok(guard.checkShields(foe, 0, "the pounce", "leap"), "a leap is always stopped");
    Math.random = () => 0;
    guard.dropItem(buckler);
    // The strobe shield goes off when it blocks, and takes a new bulb
    const strobe = world.spawn<any>("/obj/item/shield/riot/flash", here);
    guard.putInHands(strobe);
    let flashed = 0;
    const realActivate = strobe.embeddedFlash.activate.bind(strobe.embeddedFlash);
    strobe.embeddedFlash.activate = () => (flashed++, realActivate());
    assert.ok(guard.checkShields(foe, 5, "the punch", "melee"));
    assert.equal(flashed, 1, "the bulb went off");
    strobe.embeddedFlash.burntOut = true;
    strobe.updateIcon();
    assert.equal(strobe.iconState, "riot", "a dead bulb looks like a plain riot shield");
    const bulb = world.spawn<any>("/obj/item/assembly/flash/handheld", here);
    guard.putInHands(bulb);
    guard.doAfter = async () => true;
    guard.doMob = async () => true;
    strobe.attackBy(bulb, guard);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(strobe.embeddedFlash, bulb, "new bulb");
    assert.equal(strobe.iconState, "flashshield");
  } finally {
    Math.random = r;
  }
});
