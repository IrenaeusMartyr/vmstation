// Copy mimics (simple_animal/hostile/mimic.dm, mimic/copy) and animate_atom_living (projectile/magic.dm): objects
// coming alive with their looks and googly eyes, items hitting as hard as they would and moving as slowly as they're
// big, structures taking a beating and knocking people down, wasting away with nobody to fight, dropping what they
// were when they die, changing sides when animated again, guns shooting their own ammo until they run dry and then
// charging in, protected objects left alone, and petrified statues rising as animate statues
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("copy mimics", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { animateAtom } = await import("../src/game/combat/magic");
  const { petrify } = await import("../src/game/objects/mineral_objects");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  }
  const mimicOn = (path: string) => floor.contents.find((c: any) => c.isType(path) && !c.destroyed) as any;
  const wizard = world.spawn<any>("/mob/living/carbon/human", floor);

  // An item: its look, googly eyes, its force and size
  const box = world.spawn<any>("/obj/item/storage/toolbox/mechanical", floor);
  animateAtom(box, wizard);
  const m = mimicOn("/mob/living/simple_animal/hostile/mimic/copy");
  assert.ok(m && box.loc === m);
  assert.equal(m.name, box.name);
  assert.equal(m.iconState, box.iconState);
  assert.ok(m.overlays.some((o: any) => o.state === "googly_eyes"), "googly eyes");
  assert.equal(m.maxHealth, 15 * box.wClass);
  assert.equal(m.meleeDamageLower, 2 + box.force);
  assert.equal(m.moveToDelay, 2 * box.wClass + 1);
  assert.equal(m.creator, wizard);
  assert.ok(m.faction.includes(`ref_${wizard.id}`));
  assert.equal(m.canAttack(wizard), false, "not its creator");
  assert.equal(m.destroyObjects, 0);
  // Animated again by someone else: it changes sides
  const other = world.spawn<any>("/mob/living/carbon/human", floor);
  animateAtom(m, other);
  assert.equal(m.creator, other);
  assert.ok(!m.listTargets().includes(other));
  // With nobody to fight it wastes away
  const hp = m.health;
  m.life(2);
  assert.equal(m.health, hp - 1);
  // Dead, the toolbox drops back out and the mimic is gone
  m.death();
  assert.equal(box.loc, floor);
  assert.ok(m.destroyed);

  // A structure: 50 health whatever it was (the mob's own anchored is read), and it breaks things in its way
  const statue = world.spawn<any>("/obj/structure/statue/sandstone/assistant", floor);
  statue.density = true;
  statue.anchored = true;
  animateAtom(statue, null);
  const s = mimicOn("/mob/living/simple_animal/hostile/mimic/copy");
  assert.equal(s.maxHealth, 50);
  assert.equal(s.destroyObjects, 1);
  assert.equal(s.knockdownPeople, 1, "dense and anchored, it knocks people down");
  assert.equal(s.meleeDamageLower, 16, "and hits twice as hard");
  s.qdel();

  // Protected objects stay put
  const table = world.spawn<any>("/obj/structure/table", floor);
  animateAtom(table, null);
  assert.equal(table.loc, floor);
  table.qdel();

  // An energy gun: each shot drains its cell, and empty it charges in
  const laser = world.spawn<any>("/obj/item/gun/energy/laser", floor);
  animateAtom(laser, wizard);
  const g = mimicOn("/mob/living/simple_animal/hostile/mimic/copy/ranged");
  assert.ok(g && laser.loc === g);
  assert.equal(g.ranged, 1);
  assert.equal(g.minimumDistance, 6);
  assert.ok(g.projectiletype, "the laser's projectile");
  const target = world.spawn<any>("/mob/living/carbon/human", floor);
  const charge = laser.cell.charge;
  g.openFire(target);
  assert.equal(laser.cell.charge, charge - laser.shot().eCost);
  g.zapgun = null;
  g.openFire(target);
  assert.equal(g.ranged, 0, "BANZAI");
  assert.equal(g.minimumDistance, 1);
  g.qdel();

  // A ballistic gun: the chambered round fired and ejected, the next one chambered
  const pistol = world.spawn<any>("/obj/item/gun/ballistic/automatic/pistol", floor);
  animateAtom(pistol, wizard);
  const p = mimicOn("/mob/living/simple_animal/hostile/mimic/copy/ranged");
  assert.ok(p.casingtype);
  const rounds = pistol.magazine.storedAmmo.length;
  p.openFire(target);
  assert.ok(pistol.chambered);
  assert.equal(pistol.magazine.storedAmmo.length, rounds - 1);
  p.qdel();

  // A petrified statue: an animate statue of whoever was stoned, on its animator's side
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  victim.name = "Bob";
  petrify(victim);
  const stone = victim.loc;
  assert.ok(stone.isType("/obj/structure/statue/petrified"));
  animateAtom(stone, wizard);
  const S = mimicOn("/mob/living/simple_animal/hostile/statue");
  assert.ok(S && stone.loc === S);
  assert.equal(S.name, "statue of Bob");
  assert.deepEqual(S.faction, [`ref_${wizard.id}`]);
  assert.equal(S.creator, wizard);
});
