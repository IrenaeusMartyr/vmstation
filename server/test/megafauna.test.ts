// Megafauna (megafauna.dm, drake.dm): half damage from burns, no gibbing a living boss, and the ash drake's
// fire cone and swoop
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("ash drake", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let i = 0; i <= 6 && ok; i++) { const n = world.turfAt(t.x + i, t.y, t.z) as any; if (!n || n.density || n.contents.some((c: any) => c.density)) ok = false; }
    if (ok) { floor = t; break; }
  }
  const miner = world.spawn<any>("/mob/living/carbon/human", floor);
  const drake = world.spawn<any>("/mob/living/simple_animal/hostile/megafauna/dragon", world.turfAt(floor.x + 5, floor.y, floor.z));
  drake.adjustFireLoss(100);
  // simple_animal/adjustFireLoss(): damage_coeff halves it, and every kind of damage is kept as brute loss
  assert.equal(drake.getBruteLoss(), 50, "burns do half");
  drake.gib();
  assert.ok(!drake.destroyed, "can't gib a living boss");
  const realRandom = Math.random;
  Math.random = () => 0.99; // no meteors, straight cone
  drake.fireCone(miner, false);
  Math.random = realRandom;
  await new Promise((r) => setTimeout(r, 1500));
  assert.ok(miner.getFireLoss() >= 20, `burned by the breath (${miner.getFireLoss()})`);
  const brute = miner.getBruteLoss();
  const swoop = drake.swoopAttack(false, miner, 10);
  assert.ok(drake.swooping, "up");
  assert.equal(drake.iconState, "shadow");
  await new Promise((r) => setTimeout(r, 1100));
  // At the top of the flight it can't be hurt
  const hurt = drake.getBruteLoss();
  drake.adjustBruteLoss(100);
  assert.equal(drake.getBruteLoss(), hurt, "invulnerable");
  await swoop;
  assert.ok(!drake.swooping, "landed");
  assert.equal(drake.iconState, "dragon");
  assert.ok(miner.getBruteLoss() >= brute + 75 || miner.destroyed, `crushed (${miner.getBruteLoss()})`);

  // Its attack actions and giant sprite toggle; a player picks an attack
  const actions = [...drake.actions];
  assert.ok(actions.some((a: any) => a.name === "Lava Swoop"), "attack actions");
  assert.ok(actions.some((a: any) => a.name === "Toggle Giant Sprite"), "small sprite");
  const { MegafaunaAttackAction } = await import("../src/game/mining/megafauna");
  void MegafaunaAttackAction;
  const { create } = await import("../src/engine/registry");
  const massFire = create<any>("/datum/action/innate/megafauna_attack/mass_fire");
  massFire.grant(drake);
  const chat: string[] = [];
  drake.toChat = (m: string) => chat.push(m);
  massFire.trigger();
  assert.equal(drake.chosenAttack, 3);
  assert.match(chat.at(-1)!, /mass fire/);
  // The lesser drake has none
  const lesser = world.spawn<any>("/mob/living/simple_animal/hostile/megafauna/dragon/lesser", floor);
  assert.ok(![...lesser.actions].some((a: any) => a.name === "Lava Swoop"));
  lesser.qdel();

  // Lava welling up: hurts, then lava for a while, then back
  const spot = world.turfAt(floor.x + 2, floor.y, floor.z) as any;
  const kind = spot.type;
  const stander = world.spawn<any>("/mob/living/carbon/human", spot);
  world.spawn<any>("/obj/effect/temp_visual/lava_warning", spot, { resetTime: 5 });
  await new Promise((r) => setTimeout(r, 1500));
  assert.ok(stander.getFireLoss() >= 10, "fell in the lava");
  assert.ok(world.turfAt(spot.x, spot.y, spot.z)!.isType("/turf/open/lava"), "lava");
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(world.turfAt(spot.x, spot.y, spot.z)!.type, kind, "and back");
  // Fireballs land for ten
  const ball = world.turfAt(floor.x + 3, floor.y, floor.z) as any;
  const burnt = world.spawn<any>("/mob/living/carbon/human", ball);
  world.spawn<any>("/obj/effect/temp_visual/target", ball);
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(burnt.getFireLoss(), 10, "a fireball");
});

test("colossus", async () => {
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let i = 0; i <= 6 && ok; i++) { const n = world.turfAt(t.x + i, t.y, t.z) as any; if (!n || n.density || n.contents.some((c: any) => c.density || c.isMob?.())) ok = false; }
    if (ok) { floor = t; break; }
  }
  const miner = world.spawn<any>("/mob/living/carbon/human", floor);
  const col = world.spawn<any>("/mob/living/simple_animal/hostile/megafauna/colossus", world.turfAt(floor.x + 5, floor.y, floor.z));
  col.target = miner;
  const hp = miner.health;
  col.blast(miner);
  for (let i = 0; i < 30 && miner.health >= hp; i++) Master.tick();
  assert.ok(miner.health < hp, `hit by the blast (${hp} -> ${miner.health})`);
  col.qdel();
});

test("bubblegum", async () => {
  const { world } = await import("../src/engine/world");
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let i = 0; i <= 7 && ok; i++) { const n = world.turfAt(t.x + i, t.y, t.z) as any; if (!n || n.density || n.contents.some((c: any) => c.density || c.isMob?.())) ok = false; }
    if (ok) { floor = t; break; }
  }
  const miner = world.spawn<any>("/mob/living/carbon/human", floor);
  // There is only ever one, and mining may have come with its own
  for (const a of [...world.atoms.values()] as any[]) if (a.isType("/mob/living/simple_animal/hostile/megafauna/bubblegum")) a.qdel();
  const bg = world.spawn<any>("/mob/living/simple_animal/hostile/megafauna/bubblegum", world.turfAt(floor.x + 5, floor.y, floor.z));
  bg.target = miner;
  // It bleeds as it moves
  bg.step(8);
  assert.ok(world.turfAt(floor.x + 4, floor.y, floor.z)!.contents.some((c: any) => c.isType("/obj/effect/decal/cleanable/blood")), "a trail of blood");
  // A charge tramples the miner
  const brute = miner.getBruteLoss();
  bg.charge(miner, 1, 2);
  await new Promise((r) => setTimeout(r, 1500));
  assert.ok(miner.getBruteLoss() >= brute + 30, `trampled (${miner.getBruteLoss()})`);
  // Standing in blood: a hand rends you
  world.spawn("/obj/effect/decal/cleanable/blood", miner.getTurf());
  const before = miner.getBruteLoss();
  void bg.bloodsmack(miner.getTurf(), true);
  await new Promise((r) => setTimeout(r, 700));
  assert.ok(miner.getBruteLoss() > before, "rent by the hand");
  bg.qdel();
});

test("legion splits", async () => {
  const { world } = await import("../src/engine/world");
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  // The one the Lavaland map places is gone first
  for (const m of [...world.mobs] as any[]) if (m.type === "/mob/living/simple_animal/hostile/megafauna/legion") m.qdel();
  const legion = world.spawn<any>("/mob/living/simple_animal/hostile/megafauna/legion", floor);
  const count = () => [...world.mobs].filter((m: any) => m.type === "/mob/living/simple_animal/hostile/megafauna/legion" && !m.destroyed && m.stat !== 2).length;
  legion.adjustBruteLoss(legion.maxHealth + 10);
  assert.equal(count(), 3, "now there are three of them");
  assert.equal(legion.size, 2);
  assert.equal(legion.maxHealth, 350);
  for (const l of [...world.mobs].filter((m: any) => m.type === "/mob/living/simple_animal/hostile/megafauna/legion")) (l as any).qdel();
});

test("blood-drunk miner", async () => {
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  const miner = world.spawn<any>("/mob/living/simple_animal/hostile/megafauna/blood_drunk_miner", floor);
  const victim = world.spawn<any>("/mob/living/carbon/human", world.turfAt(floor.x + 1, floor.y, floor.z) ?? floor);
  miner.adjustBruteLoss(300);
  victim.death();
  assert.equal(victim.stat, Stat.Dead);
  const hurt = miner.getBruteLoss();
  miner.attackTarget(victim);
  assert.ok(victim.destroyed, "butchered");
  // NPC bosses only heal off the station (on lavaland)
  // (the butchered body's limbs fly about and may hit it)
  assert.ok(miner.getBruteLoss() >= hurt, "no healing on the station");
  miner.qdel();
});

test("hierophant", async () => {
  const { world } = await import("../src/engine/world");
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let i = 0; i <= 6 && ok; i++) { const n = world.turfAt(t.x + i, t.y, t.z) as any; if (!n || n.density || n.contents.some((c: any) => c.density || c.isMob?.())) ok = false; }
    if (ok) { floor = t; break; }
  }
  const miner = world.spawn<any>("/mob/living/carbon/human", floor);
  const h = world.spawn<any>("/mob/living/simple_animal/hostile/megafauna/hierophant", world.turfAt(floor.x + 6, floor.y, floor.z));
  const burn = miner.getFireLoss();
  h.blasts(miner, [1, 2, 4, 8]);
  await new Promise((r) => setTimeout(r, 1200));
  assert.ok(miner.getFireLoss() > burn, `seared by the cross blast (${miner.getFireLoss()})`);
  const start = h.getTurf();
  h.blink(miner);
  await new Promise((r) => setTimeout(r, 1200));
  assert.notEqual(h.getTurf(), start, "blinked");
  assert.equal(h.getTurf(), miner.getTurf());
  h.qdel();
});
