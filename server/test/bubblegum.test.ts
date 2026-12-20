// Bubblegum (megafauna/bubblegum.dm): only one at a time, warping through blood into an enrage that closes in and
// deflects projectiles, dragging the helpless through the blood to be devoured, and hallucinated copies that charge
// once and burst into blood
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

test("bubblegum", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { SSprojectiles } = await import("../src/game/combat/weapons");
  await bootGame();
  const centre = clearSquare(world, 3);
  assert.ok(centre, "a clear square");
  const at = (dx: number, dy: number) => world.turfAt(centre.x + dx, centre.y + dy, centre.z);
  const BG = "/mob/living/simple_animal/hostile/megafauna/bubblegum";

  // Lavaland may have made its own
  for (const m of [...world.mobs]) if (m.isType(BG)) m.qdel();
  const bg = world.spawn<any>(BG, at(-3, 0));
  bg.aiStatus = 3;
  assert.ok(!bg.destroyed);
  // There can be only one
  const second = world.spawn<any>(BG, at(-3, 1));
  assert.ok(second.destroyed, "a second one is deleted");

  // Blood warp: from blood beside it to blood four to five tiles from the target, then enraged
  const miner = world.spawn<any>("/mob/living/carbon/human", at(2, 0));
  bg.target = miner;
  world.spawn("/obj/effect/decal/cleanable/blood", at(-3, 0));
  world.spawn("/obj/effect/decal/cleanable/blood", at(-2, 0));
  // The world doesn't tick here: put its last enrage well in the past
  bg.enrageTill = -1000;
  assert.ok(await bg.bloodWarp(), "warped");
  assert.ok(Math.max(Math.abs(bg.x - miner.x), Math.abs(bg.y - miner.y)) === 5, `out of blood five tiles from the target (${bg.x - miner.x})`);
  assert.ok(bg.enraged && bg.moveToDelay === 3.75 && bg.minimumDistance === 1 && bg.retreatDistance === null, "enraged and closing in");

  // Enraged, projectiles bounce off
  const before = bg.getBruteLoss() + bg.getFireLoss();
  const { fireProjectile } = await import("../src/game/combat/weapons");
  const shot = fireProjectile("/obj/item/projectile/bullet/c38", at(2, 0)!, bg, miner) as any;
  for (let i = 0; i < 10 && !shot.destroyed; i++) shot.pixelMove(1);
  SSprojectiles.processing.delete(shot);
  assert.equal(bg.getBruteLoss() + bg.getFireLoss(), before, "deflected");

  // The enrage ends, and it keeps its distance again
  bg.bloodEnrageEnd();
  bg.enrageTill = 0;
  bg.updateApproach();
  assert.ok(bg.moveToDelay === 5 && bg.minimumDistance === 5 && bg.retreatDistance === 5, "calmed down");

  // The helpless in blood are dragged to it and devoured
  const victim = world.spawn<any>("/mob/living/carbon/human", at(0, 2));
  world.spawn("/obj/effect/decal/cleanable/blood", at(0, 2));
  victim.death();
  assert.equal(victim.stat, Stat.Dead);
  await bg.bloodgrab(at(0, 2), true);
  await wait(300);
  assert.ok(victim.destroyed, "dragged through the blood and devoured");

  // A hallucinated copy charges once and bursts into blood
  const H = world.spawn<any>(`${BG}/hallucination`, at(-3, -3));
  assert.equal(H.aiStatus, 3, "no AI of its own");
  assert.ok(!H.destroyed, "a copy can exist alongside it");
  const T = at(-3, -3)!;
  void H.charge(miner, 1, 0);
  await wait(1500);
  assert.ok(H.destroyed, "gone after its charge");
  assert.ok([...world.atoms.values()].some((a: any) => a.type === "/obj/effect/decal/cleanable/blood" && a.z === T.z && Math.abs(a.x - miner.x) <= 3), "left blood");

  // Explosions: a light blast does nothing
  const brute = bg.getBruteLoss();
  bg.exAct(3);
  assert.equal(bg.getBruteLoss(), brute, "puny mortals");
  bg.qdel();
  miner.qdel();
});
