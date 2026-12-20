// Transforming weapons (melee/transforming.dm, energy.dm, necropolis_chests.dm), the saw bleed status, and the
// blood-drunk miner (megafauna/blood_drunk_miner.dm) swinging, flipping and dashing with its saw
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

/** An open floor with `n` clear tiles east of it */
function clearRow(world: any, n: number): any {
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let i = 0; i <= n && ok; i++) {
      const c = world.turfAt(t.x + i, t.y, t.z) as any;
      if (!c || c.density || !c.isType("/turf/open/floor") || c.contents.some((a: any) => a.density || a.isMob?.())) ok = false;
    }
    if (ok) return t;
  }
  return null;
}

test("transforming weapons, the cleaving saw's bleed, and the blood-drunk miner", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { hasStatus } = await import("../src/game/status_effects");
  await bootGame();
  const floor = clearRow(world, 6);
  assert.ok(floor, "a clear row");
  const east = (i: number) => world.turfAt(floor.x + i, floor.y, floor.z);

  // An energy saber: a light when it's on, hot, and the on force from the typetree
  const user = world.spawn<any>("/mob/living/carbon/human", floor);
  const saber = world.spawn<any>("/obj/item/melee/transforming/energy/sword/saber", floor);
  const offForce = saber.force;
  assert.ok(saber.itemColor, "a colour picked");
  assert.ok(saber.transformWeapon(user, true));
  assert.ok(saber.active && saber.force === 30 && saber.lightRange > 0 && saber.isHot(), `lit (${saber.force})`);
  saber.transformWeapon(user, true);
  assert.ok(!saber.active && saber.force === offForce && saber.lightRange === 0, "put away");

  // The cleaving saw, closed, builds a bleed on fauna that bursts at ten stacks
  const saw = world.spawn<any>("/obj/item/melee/transforming/cleaving_saw", floor);
  const goliath = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/goliath", east(1));
  goliath.aiStatus = 3;
  saw.attack(goliath, user);
  await wait(10);
  const B = hasStatus(goliath, "saw_bleed") as any;
  assert.ok(B, "bleeding");
  assert.equal(B.data.stacks, 3);
  const before = goliath.getBruteLoss();
  for (let i = 0; i < 3; i++) saw.attack(goliath, user);
  assert.ok(goliath.getBruteLoss() - before >= 200, `burst (${goliath.getBruteLoss() - before})`);
  assert.ok(!hasStatus(goliath, "saw_bleed"), "the bleed spent");
  // Transforming is on a cooldown
  saw.transformCooldown = 0;
  assert.ok(saw.transformWeapon(user, true) && saw.active);
  assert.ok(!saw.transformWeapon(user, true), "too soon to fold it again");
  goliath.qdel();
  user.qdel();

  // The miner carries its own saw, swings it at the living without letting a stun through, and flips it
  const miner = world.spawn<any>("/mob/living/simple_animal/hostile/megafauna/blood_drunk_miner", floor);
  assert.ok(miner.minerSaw && miner.minerSaw.loc === miner, "its saw");
  assert.equal(miner.minerSaw.force, 6);
  const victim = world.spawn<any>("/mob/living/carbon/human", east(1));
  const hp = victim.health;
  assert.ok(miner.attackTarget(victim));
  assert.ok(victim.health < hp, "cut");
  assert.ok(!victim.stunAbsorption.has("miner"), "the stun absorption taken off after the swing");
  miner.transformWeapon();
  assert.ok(miner.minerSaw.active && miner.iconState === "miner_transformed" && miner.rapidMelee === 3, "opened");
  assert.ok(!miner.attackTarget(victim), "no swing straight after transforming");
  const nextTransform = miner.timeUntilNextTransform;
  assert.ok(nextTransform >= world.time + 5000 && nextTransform <= world.time + 10000);
  miner.transformWeapon();
  assert.ok(miner.minerSaw.active, "not again for five seconds at least");
  victim.qdel();

  // Dashing: straight to the edge of its reach, a fading copy left behind, unable to walk until it lands
  miner.dashCooldown = 0;
  const start = miner.getTurf();
  assert.ok(miner.dash(null), "dashed");
  assert.ok(miner.dashing && !miner.step(4), "no walking mid-dash");
  assert.ok(start.contents.some((c: any) => c.isType("/obj/effect/temp_visual/decoy")), "a decoy");
  assert.ok(!miner.dash(null), "dash on cooldown");
  await wait(400);
  assert.ok(!miner.dashing, "landed");
  const landed = miner.getTurf();
  assert.ok(Math.max(Math.abs(landed.x - start.x), Math.abs(landed.y - start.y)) >= 4, "four tiles away");

  // A blast it can dash out of does nothing
  miner.dashCooldown = 0;
  const brute = miner.getBruteLoss();
  miner.exAct(1);
  assert.equal(miner.getBruteLoss(), brute, "dashed out of the blast");
  await wait(400);
  miner.qdel();

  const hunter = world.spawn<any>("/mob/living/simple_animal/hostile/megafauna/blood_drunk_miner/hunter", floor);
  assert.ok(hunter.minerSaw, "the hunter has a saw too");
  hunter.qdel();
});
