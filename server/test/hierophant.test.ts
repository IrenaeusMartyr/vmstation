// The Hierophant (megafauna/hierophant.dm) and its club (necropolis_chests.dm): vortex blasts, chasers, bursts,
// returning to its beacon, its dying burst, and the club's blasts, chasers and beacon recall
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

/** An open floor with clear floor `n` tiles all around it */
function clearSquare(world: any, n: number): any {
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let dx = -n; dx <= n && ok; dx++) {
      for (let dy = -n; dy <= n && ok; dy++) {
        const c = world.turfAt(t.x + dx, t.y + dy, t.z) as any;
        if (!c || c.density || !c.isType("/turf/open/floor") || c.contents.some((a: any) => a.density || a.isMob?.())) ok = false;
      }
    }
    if (ok) return t;
  }
  return null;
}

test("the hierophant and its club", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  const centre = clearSquare(world, 3);
  assert.ok(centre, "a clear square");
  const at = (dx: number, dy: number) => world.turfAt(centre.x + dx, centre.y + dy, centre.z);
  const blast = "/obj/effect/temp_visual/hierophant/blast";
  const blastsOn = (T: any) => T.contents.filter((c: any) => c.type === blast).length;

  // A blast goes off after 0.6 seconds, sparing its caster and (with friendly fire off) the caster's faction
  const caster = world.spawn<any>("/mob/living/carbon/human", at(-3, -3));
  const victim = world.spawn<any>("/mob/living/carbon/human", centre);
  const ally = world.spawn<any>("/mob/living/carbon/human", at(1, 0));
  caster.faction = ["hierophant_test"];
  ally.faction = ["hierophant_test"];
  world.spawn(blast, centre, { caster, friendlyFireCheck: true, damage: 20 });
  world.spawn(blast, at(1, 0), { caster, friendlyFireCheck: true, damage: 20 });
  assert.equal(victim.getFireLoss(), 0, "not yet");
  await wait(750);
  assert.ok(victim.getFireLoss() > 0, `seared (${victim.getFireLoss()})`);
  assert.equal(ally.getFireLoss(), 0, "the caster's faction spared");
  ally.qdel();

  // A chaser runs at its target leaving blasts behind it
  const chaser = world.spawn<any>("/obj/effect/temp_visual/hierophant/chaser", at(-3, 0), { caster, target: victim, speed: 1, damage: 0 });
  await wait(600);
  assert.ok(chaser.x > centre.x - 3, `moved towards the target (${chaser.x - centre.x})`);
  chaser.qdel();
  victim.qdel();

  // The boss: a beacon where it spawned, and a burst of blasts spiralling out
  const boss = world.spawn<any>("/mob/living/simple_animal/hostile/megafauna/hierophant", centre);
  boss.aiStatus = 3;
  assert.ok(boss.spawnedBeacon && boss.spawnedBeacon.loc === centre, "its beacon");
  boss.burstRange = 2;
  void boss.burst(centre);
  await wait(50);
  assert.ok(blastsOn(centre) >= 1, "the burst starts at the middle");
  await wait(600);
  assert.ok(blastsOn(at(2, 2)) >= 1, "and spreads two tiles out");

  // Away from its beacon with no target, it blinks home and heals
  boss.forceMove(at(3, 0));
  boss.adjustBruteLoss(1000);
  boss.didReset = false;
  boss.timeoutTime = 1;
  boss.target = null;
  const hurt = boss.getBruteLoss();
  boss.life(2);
  assert.ok(boss.getBruteLoss() <= hurt - 250, "repaired");
  await wait(1000);
  assert.equal(boss.loc, centre, "back on its beacon");
  assert.ok(!boss.blinking, "done blinking");

  // Cross blasts under a target, walls of them each way
  const target = world.spawn<any>("/mob/living/carbon/human", at(0, 2));
  void boss.blasts(target, [1, 2, 4, 8]);
  await wait(300);
  assert.ok(blastsOn(at(0, 2)) >= 1 && blastsOn(at(2, 2)) >= 1 && blastsOn(at(0, 4)) >= 1, "a cross");
  target.qdel();

  // Dying: a ten-tile burst first, and only then the death and its club
  boss.adjustBruteLoss(boss.health + 10);
  assert.equal(boss.stat, Stat.Dead, "dead while it bursts");
  assert.ok(!boss.destroyed, "still here during the burst");
  await wait(4500);
  assert.ok(boss.destroyed, "gone");
  assert.ok(centre.contents.some((c: any) => c.type === "/obj/item/hierophant_club"), "left its club");
  assert.ok(!centre.contents.some((c: any) => c.type === "/obj/effect/hierophant"), "its beacon gone with it");
  await wait(1200);

  // The club: a 3x3 of blasts up close
  const club = centre.contents.find((c: any) => c.type === "/obj/item/hierophant_club");
  caster.forceMove(centre);
  caster.putInHands(club);
  assert.ok(caster.isHolding(club), "held");
  const dummy = world.spawn<any>("/mob/living/carbon/human", at(1, 0));
  club.afterAttack(dummy, caster, true);
  await wait(300);
  assert.ok(blastsOn(at(1, 1)) >= 1 && blastsOn(at(2, 0)) >= 1, "a 3x3 around the target");
  assert.ok(club.timer > world.time, "on cooldown");
  dummy.qdel();
  await wait(1200);

  // Detaching the beacon, walking off, and recalling to it with whoever is next to us
  club.timer = 0;
  // The world doesn't tick do_afters here
  caster.doAfter = async () => true;
  caster.doMob = async () => true;
  const recall = club.actions.find((a: any) => a.name === "Vortex Recall");
  club.uiActionClick(caster, recall);
  await wait(100);
  assert.ok(club.beacon && club.beacon.loc === centre, "the beacon placed");
  caster.forceMove(at(3, 3));
  const friend = world.spawn<any>("/mob/living/carbon/human", at(2, 3));
  club.timer = 0;
  club.uiActionClick(caster, recall);
  assert.ok(club.teleporting, "channelling");
  await wait(1200);
  assert.equal(caster.getTurf(), centre, "recalled to the beacon");
  assert.equal(friend.getTurf(), at(-1, 0), "the friend beside them came along");
  assert.ok(!club.teleporting);

  // Friendly fire toggles
  const ff = club.actions.find((a: any) => a.name.startsWith("Toggle Friendly Fire"));
  club.uiActionClick(caster, ff);
  assert.ok(club.friendlyFireCheck, "friendly fire off");
});
