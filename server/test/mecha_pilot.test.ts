// Mecha pilots (hostile/syndicate/mecha_pilot): spawning in their mech with its lights on and set up for range, the
// mech moving for them, refusing their own mech, ejecting on a flat cell and stealing the next good one, the no_mech
// pilots ignoring mobs until hurt, overloading the legs to run when the hull is failing, and climbing out to die
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("mecha pilot", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor") || t.isBlocked()) continue;
    // Room to walk east
    const e1 = world.turfAt(t.x + 1, t.y, t.z), e2 = world.turfAt(t.x + 2, t.y, t.z);
    if (e1 && e2 && !e1.density && !e2.density && !e1.isBlocked() && !e2.isBlocked() && e1.isType("/turf/open/floor") && e2.isType("/turf/open/floor")) { floor = t; break; }
  }
  const east = world.turfAt(floor.x + 1, floor.y, floor.z)!;

  // Spawned in its loaded mauler, lights on, keeping its distance for the guns
  const p = world.spawn<any>("/mob/living/simple_animal/hostile/syndicate/mecha_pilot", floor);
  const M = p.mecha;
  assert.ok(M?.isType("/obj/mecha/combat/marauder/mauler/loaded"));
  assert.equal(M.occupant, p);
  assert.equal(p.loc, M);
  assert.equal(p.targetsFrom, M);
  assert.equal(p.ranged, 1);
  assert.equal(p.minimumDistance, 5);
  assert.ok(M.lights);
  assert.equal(p.canAttack(M), false);

  // The Nanotrasen pilot gets a plain marauder
  const nt = world.spawn<any>("/mob/living/simple_animal/hostile/syndicate/mecha_pilot/nanotrasen", floor);
  assert.ok(nt.mecha?.isType("/obj/mecha/combat/marauder/loaded"));
  assert.ok(!nt.mecha.isType("/obj/mecha/combat/marauder/mauler"));
  // Each has the other's pilot to fight, through the mech
  assert.ok(p.canAttack(nt.mecha));
  const ntMech = nt.mecha;
  nt.death();
  assert.equal(nt.mecha, null);
  // An empty mech isn't worth a pilot's attention from inside another
  assert.equal(ntMech.occupant, null);
  assert.equal(p.canAttack(ntMech), false);
  ntMech.qdel();

  // Moving moves the mech
  M.dir = 4;
  M.canMoveAt = 0;
  assert.ok(p.step(4));
  assert.equal(M.getTurf(), east);
  assert.equal(p.getTurf(), east);

  // A flat cell: out it climbs, and with no mech about it ignores mobs until hurt
  M.cell.charge = 0;
  p.handleAutomatedAction();
  assert.equal(p.mecha, null);
  assert.equal(M.occupant, null);
  assert.equal(p.loc, east);
  assert.equal(p.targetsFrom, null);
  assert.equal(p.searchObjects, 2);
  assert.equal(p.ranged, 0);
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  assert.equal(p.canAttack(h), false);
  p.adjustHealth(5);
  assert.equal(p.searchObjects, 0);
  assert.ok(p.canAttack(h));
  h.qdel();

  // A good mech next to it becomes its target, and is stolen the next cycle
  const G = world.spawn<any>("/obj/mecha/combat/gygax/loaded", floor);
  assert.ok(p.isValidMecha(G));
  p.handleAutomatedAction();
  assert.equal(p.target, G);
  // Its rapid melee spreads the "hits" through the cycle
  p.handleAutomatedAction();
  await new Promise<void>((r) => p.addTimer(r, 15));
  assert.equal(p.mecha, G);
  assert.equal(G.occupant, p);

  // The hull failing: legs overloaded to run, and off again ten seconds later
  p.defenseModeChance = 0;
  p.retreatChance = 100;
  G.objIntegrity = G.maxIntegrity * 0.2;
  p.handleAutomatedAction();
  assert.ok(G.legOverloadMode);
  assert.equal(p.retreatDistance, 50);
  await new Promise<void>((r) => G.addTimer(r, 101));
  assert.equal(G.legOverloadMode, false);

  // Dead, it falls out of the mech (and, being a syndicate mob, leaves only its corpse spawner)
  p.death();
  assert.equal(p.stat, Stat.Dead);
  assert.equal(G.occupant, null);
  assert.ok(!G.contents.includes(p));

  G.objIntegrity = G.maxIntegrity;
  // The no_mech pilot starts on foot, wanting mechs only
  const n = world.spawn<any>("/mob/living/simple_animal/hostile/syndicate/mecha_pilot/no_mech", floor);
  assert.equal(n.mecha, null);
  assert.equal(n.searchObjects, 2);
  assert.ok(n.canAttack(G));
  n.handleAutomatedAction();
  n.handleAutomatedAction();
  await new Promise<void>((r) => n.addTimer(r, 15));
  assert.equal(n.mecha, G);
});
