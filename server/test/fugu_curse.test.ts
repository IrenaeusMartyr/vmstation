// The wumborian fugu (wumborian_fugu.dm) inflating, untouchable and dangerous until it deflates and flees, its gland
// growing another animal once; and the curse mass (curse_blob.dm) drifting through everything at its one target and
// ignoring everyone else
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("fugu and curse blob", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor") || t.isBlocked()) continue;
    let ok = true;
    for (let dx = 0; dx <= 4 && ok; dx++) {
      const n = world.turfAt(t.x + dx, t.y, t.z) as any;
      if (!n || n.density || !n.isType("/turf/open/floor") || n.isBlocked()) ok = false;
    }
    if (ok) { floor = t; break; }
  }
  assert.ok(floor);
  const at = (dx: number) => world.turfAt(floor.x + dx, floor.y, floor.z) as any;
  const wait = (ds: number) => new Promise<void>((r) => world.spawn<any>("/obj/item/pen", null).addTimer(r, ds));

  // The fugu inflates when it aggroes: untouchable and dangerous
  const fugu = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/fugu", floor);
  assert.ok(fugu.E, "its Inflate action");
  fugu.aggro();
  assert.equal(fugu.wumbo, 1);
  assert.equal(fugu.iconState, "Fugu1");
  assert.equal(fugu.meleeDamageUpper, 20);
  const hp = fugu.health;
  fugu.adjustBruteLoss(30);
  assert.equal(fugu.health, hp, "untouchable while inflated");
  const said: string[] = [];
  fugu.toChat = (m: string) => said.push(m);
  fugu.E.activate();
  assert.match(said.at(-1)!, /ALREADY WUMBO/);
  // Deflated, it flees and needs time to gather its strength
  fugu.deflate();
  assert.equal(fugu.wumbo, 0);
  assert.equal(fugu.retreatDistance, 9);
  assert.equal(fugu.inflateCooldown, 4);
  fugu.E.activate();
  assert.match(said.at(-1)!, /gather your strength/);
  fugu.adjustBruteLoss(10);
  assert.equal(fugu.health, hp - 10, "fragile again");
  // Dead, it deflates and leaves its gland
  fugu.aggro();
  fugu.inflateCooldown = 0;
  fugu.E.activate();
  fugu.adjustHealth(1000, true, true);
  assert.equal(fugu.wumbo, 0, "deflated on death");
  const gland = floor.contents.find((c: any) => c.isType("/obj/item/fugu_gland"));
  assert.ok(gland, "its gland");

  // The gland grows another animal, once
  const user = world.spawn<any>("/mob/living/carbon/human", at(1));
  const bear = world.spawn<any>("/mob/living/simple_animal/hostile/bear", at(2));
  const max = bear.maxHealth;
  gland.afterAttack(bear, user, true);
  assert.ok(gland.destroyed);
  assert.equal(bear.buffed, 1);
  assert.equal(bear.maxHealth, max * 1.5);
  assert.equal(bear.resize, 2);
  const gland2 = world.spawn<any>("/obj/item/fugu_gland", at(1));
  gland2.afterAttack(bear, user, true);
  assert.ok(!gland2.destroyed, "no use a second time");
  bear.qdel();

  // The curse mass: only its target matters to it
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  const blob = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/curseblob", at(4));
  blob.moveToDelay = 1;
  blob.setTarget = victim;
  blob.giveTarget(null);
  assert.equal(blob.target, victim);
  assert.ok(blob.canPass(user), "passes through others");
  assert.equal(blob.canPass(victim), false);
  const bhp = blob.health;
  assert.equal(blob.attackHand(user), false, "ignores others");
  assert.equal(blob.health, bhp);
  await wait(400);
  assert.ok(blob.x < floor.x + 4, "drifting at its target");
  assert.notEqual(blob.getTurf(), floor, "never onto its target's turf");
  // Its target down, it fades
  victim.unconscious(1000);
  victim.updateStat();
  blob.loseTarget();
  assert.ok(blob.destroyed, "gone");
});
