// Grenades: the timer, and each kind doing its own thing when it primes
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("grenades", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { hasGravity } = await import("../src/game/power/gravity");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

  // A screwdriver cycles the timer: five seconds, instant, three, five
  const G = world.spawn<any>("/obj/item/grenade/empgrenade", floor);
  assert.equal(G.detTime, 50);
  G.changeDetTime();
  assert.equal(G.detTime, 0);
  G.changeDetTime();
  assert.equal(G.detTime, 30);
  G.changeDetTime(1);
  assert.equal(G.detTime, 30, "never under three seconds");
  G.changeDetTime(9);
  assert.equal(G.detTime, 50, "never over five");

  // EMP
  const cell = world.spawn<any>("/obj/item/stock_parts/cell/high", floor);
  const full = cell.charge;
  G.prime();
  assert.ok(G.destroyed);
  assert.ok(cell.charge < full, "the EMP drained the cell");

  // Delivery: five carp
  const carp = () => [...world.mobs].filter((m: any) => m.isType("/mob/living/simple_animal/hostile/carp")).length;
  const before = carp();
  world.spawn<any>("/obj/item/grenade/spawnergrenade/spesscarp", floor).prime();
  assert.equal(carp() - before, 5, "five carp delivered");

  // A cleaner grenade doesn't explode
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  world.spawn<any>("/obj/item/grenade/chem_grenade/cleaner", floor).detonate();
  assert.equal(h.getBruteLoss(), 0, "the cleaner grenade doesn't explode");

  // Clusterbusters scatter armed payload grenades
  const cb = world.spawn<any>("/obj/item/grenade/clusterbuster/emp", floor);
  cb.minSpawned = cb.maxSpawned = 4;
  cb.segmentChance = 0;
  cb.prime();
  const payloads = [...world.turfsInRange(floor, 5)].flatMap((n: any) => n.contents.filter((c: any) => c.type === "/obj/item/grenade/empgrenade"));
  assert.equal(payloads.length, 4, "four EMP grenades");
  assert.ok(payloads.every((p: any) => p.active), "all armed");
  for (const p of payloads) p.qdel();

  // The antigravity grenade turns gravity off around it for a while
  assert.ok(hasGravity(floor), "gravity to begin with");
  world.spawn<any>("/obj/item/grenade/antigravity", floor).prime();
  assert.ok(!hasGravity(floor), "no gravity after the antigravity grenade");

  // C-4 planted on a wall goes off after its timer and brings the wall down
  let wall: any = null;
  let stand: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/closed/wall") || t.isType("/turf/closed/wall/r_wall")) continue;
    const s = [1, 2, 4, 8].map((d) => world.turfAt(t.x + (d === 4 ? 1 : d === 8 ? -1 : 0), t.y + (d === 1 ? 1 : d === 2 ? -1 : 0), t.z)).find((n: any) => n?.isType("/turf/open/floor") && !n.contents.some((c: any) => c.density));
    if (s) {
      wall = t;
      stand = s;
      break;
    }
  }
  assert.ok(wall, "found a wall");
  const op = world.spawn<any>("/mob/living/carbon/human", stand);
  op.doAfter = async () => true;
  op.doMob = async () => true;
  const c4 = world.spawn<any>("/obj/item/grenade/c4", stand);
  op.putInActiveHand(c4);
  // The timer is in seconds; one second for the test
  c4.detTime = 1;
  c4.afterAttack(wall, op, true);
  await wait(50);
  assert.equal(c4.target, wall, "planted on the wall");
  assert.equal(c4.loc, null, "the charge left the hand");
  await wait(1300);
  assert.ok(c4.destroyed, "it went off");
  assert.ok(!world.turfAt(wall.x, wall.y, wall.z)!.isType("/turf/closed/wall"), "the wall it was planted on is gone");
});
