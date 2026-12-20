// The swarmer beacon and its AI swarmers (megafauna/swarmer.dm): blockades and four resource swarmers about the beacon,
// spawning up to half the swarm's cap, the caps by kind, lights on, catwalks over lava and no walking into chasms,
// resource swarmers learning what's food, replicating into more AI swarmers, and the melee swarmers' shocks
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("swarmer AI", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const AI = await import("../src/game/antag/swarmer_ai");
  await bootGame();
  world.time = Math.max(world.time, 100000);
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor") || t.isBlocked()) continue;
    let ok = true;
    for (let dx = -2; dx <= 2 && ok; dx++) for (let dy = -2; dy <= 2 && ok; dy++) {
      const n = world.turfAt(t.x + dx, t.y + dy, t.z) as any;
      if (!n || n.density || !n.isType("/turf/open/floor") || n.isBlocked()) ok = false;
    }
    if (ok) { floor = t; break; }
  }
  assert.ok(floor);
  const at = (dx: number, dy: number) => world.turfAt(floor.x + dx, floor.y + dy, floor.z) as any;

  // The beacon walls itself in and sends four resource swarmers out
  const beacon = world.spawn<any>("/mob/living/simple_animal/hostile/megafauna/swarmer_swarm_beacon", floor);
  assert.equal(AI.aiSwarmerCount(), 4);
  for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) assert.ok(at(dx, dy).contents.some((c: any) => c.isType("/obj/structure/swarmer/blockade")), "blockade");
  const swarmers = [...world.mobs].filter((m: any) => m.isType("/mob/living/simple_animal/hostile/swarmer/ai/resource")) as any[];
  assert.equal(swarmers.length, 4);
  assert.equal(swarmers[0].lightRange, 3, "lit");
  // It spawns more until half the cap is out, every fifteen seconds
  assert.equal(AI.getTotalAISwarmerCap(), 60);
  beacon.life(2);
  assert.equal(AI.aiSwarmerCount(), 5);
  beacon.life(2);
  assert.equal(AI.aiSwarmerCount(), 5, "on cooldown");
  // Uncapped kinds only
  const caps = AI.AI_SWARMER_CAPS_BY_TYPE;
  const saved = { ...caps };
  for (const k of Object.keys(caps)) caps[k] = 0;
  assert.equal(AI.getUncappedAISwarmerType(), null);
  Object.assign(caps, saved);
  beacon.qdel();

  // Lava gets a catwalk rather than a swarmer, and chasms throw it back
  const S = swarmers[0];
  S.forceMove(floor);
  const east = at(1, 0);
  for (const c of [...east.contents]) if (c.isType("/obj/structure/swarmer/blockade")) c.qdel();
  const lava = world.changeTurf(east, "/turf/open/lava/smooth") as any;
  assert.equal(S.step(4), false);
  assert.equal(S.loc, floor);
  assert.ok(lava.contents.some((c: any) => c.isType("/obj/structure/lattice/catwalk/swarmer_catwalk")), "catwalk");
  assert.ok(lava.isSafe(), "safe now");
  assert.equal(S.stopAutomatedMovement, 1, "sitting still");
  S.endAction();
  assert.ok(S.step(4), "over the catwalk");
  world.changeTurf(lava, "/turf/open/floor/plasteel");

  // Resource swarmers learn what's food
  S.forceMove(floor);
  const rod = world.spawn<any>("/obj/item/stack/rods", at(1, 0));
  assert.ok(S.attackTarget(rod), "ate the rods");
  assert.ok(S.canAttack(world.spawn<any>("/obj/item/stack/rods", at(1, 0))), "rods are food now");
  // Replicating makes another AI swarmer
  S.resources = 50;
  S.doAfter = async () => true;
  S.doMob = async () => true;
  await S.createSwarmer();
  assert.ok(floor.contents.some((c: any) => c !== S && c.isType("/mob/living/simple_animal/hostile/swarmer/ai")), "a new AI swarmer");

  // Melee swarmers shock what they don't teleport
  const melee = world.spawn<any>("/mob/living/simple_animal/hostile/swarmer/ai/melee_combat", floor);
  const victim = world.spawn<any>("/mob/living/carbon/human", at(0, 1));
  const hp = victim.health;
  for (let i = 0; i < 30 && victim.health === hp; i++) melee.attackTarget(victim);
  assert.ok(victim.health < hp, "hurt");
  for (const m of [...world.mobs].filter((m: any) => m.isType("/mob/living/simple_animal/hostile/swarmer/ai")) as any[]) m.qdel();
  assert.equal(AI.aiSwarmerCount(), 0);
});
