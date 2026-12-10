// The projectile hit chain (projectile.dm's Bump/process_hit/select_target/can_hit_target and on_hit, atoms.dm,
// obj_defense.dm, turf.dm, living_defense.dm, silicon_defense.dm, animal_defense.dm and the overrides): a shot flown
// down a hallway hits the first standing mob, passes over the fallen, stops at walls; silicons dent, simple animals
// take it straight, mining mobs shrug off weak energy, the goldgrub repels it, the jaunting let it through, targets
// take holes, freeze beams chill, and hostile mobs turn on whoever shot them
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("bullet_act", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { fireProjectile } = await import("../src/game/combat/weapons");
  await bootGame();

  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4, 5].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) {
      here = t;
      break;
    }
  }
  assert.ok(here, "a straight stretch of hallway");
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.toChat = () => {};
    return h;
  };
  const fly = (p: any) => {
    for (let i = 0; i < 30 && !p.destroyed && p.stepOnce(); i++);
  };
  const clear = () => {
    for (let dx = 0; dx <= 5; dx++) for (const c of [...at(dx).contents]) if (!c.isType("/obj/effect") && !c.isType("/obj/machinery") && !c.isType("/obj/structure")) c.qdel();
  };

  // A bullet down the hall: the standing man in the way takes it, the one behind doesn't
  const shooter = human(0);
  const first = human(2);
  const behind = human(4);
  const heard: string[] = [];
  first.visibleMessage = (m: string) => void heard.push(m);
  let p: any = fireProjectile("/obj/item/projectile/bullet", at(0), behind, shooter);
  fly(p);
  assert.ok(first.getBruteLoss() > 0, "the first in line is hit");
  assert.equal(behind.getBruteLoss(), 0, "the shot stopped there");
  assert.ok(p.destroyed, "and is gone");
  assert.ok(heard.some((m) => m.includes("is hit by")), "told");

  // The paralysed are passed over (merely knocked down, they could still use their hands and are hit); the one aimed
  // at is hit even so
  first.paralyze(100);
  first.lying = true;
  const firstBefore = first.getBruteLoss();
  p = fireProjectile("/obj/item/projectile/bullet", at(0), behind, shooter);
  fly(p);
  assert.equal(first.getBruteLoss(), firstBefore, "passed over the fallen");
  assert.ok(behind.getBruteLoss() > 0, "and hit the one behind");
  behind.paralyze(100);
  behind.lying = true;
  const behindBefore = behind.getBruteLoss();
  p = fireProjectile("/obj/item/projectile/bullet", at(0), behind, shooter);
  fly(p);
  assert.ok(behind.getBruteLoss() > behindBefore, "the direct target is hit lying down");
  clear();

  // Walls stop it
  const wallSpot = at(3);
  const wall = wallSpot.changeTurf("/turf/closed/wall");
  p = fireProjectile("/obj/item/projectile/bullet", at(0), at(5), null);
  fly(p);
  assert.ok(p.destroyed && p.loc !== at(5), "stopped at the wall");
  wall.changeTurf("/turf/open/floor/plasteel");

  // Silicons: brute and burn alike dent the chassis
  const borg = world.spawn<any>("/mob/living/silicon/robot", at(2));
  const laser = world.spawn<any>("/obj/item/projectile/beam/laser", null);
  assert.equal(borg.bulletAct(laser, "chest"), "HIT");
  assert.ok(borg.getBruteLoss() >= laser.damage && borg.getFireLoss() === 0, "the laser counts as brute");
  borg.qdel();

  // Simple animals take the damage straight
  const corgi = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", at(2));
  const hp = corgi.health;
  const bullet = world.spawn<any>("/obj/item/projectile/bullet", null);
  bullet.damage = 5;
  assert.equal(corgi.bulletAct(bullet), "HIT");
  assert.equal(corgi.health, hp - bullet.damage, "no armour");
  corgi.qdel();

  // Mining mobs: weak energy shots do a third
  const basilisk = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/basilisk", at(2));
  const weak = world.spawn<any>("/obj/item/projectile/beam/laser", null);
  weak.damage = 21;
  basilisk.bulletAct(weak);
  assert.equal(weak.damage, 7, "reduced effect");
  basilisk.qdel();
  // The goldgrub repels it
  const grub = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/goldgrub", at(2));
  const grubHp = grub.health;
  assert.equal(grub.bulletAct(world.spawn<any>("/obj/item/projectile/bullet", null)), "BLOCK");
  assert.equal(grub.health, grubHp, "repelled by its girth");
  grub.qdel();

  // The jaunting let it through
  const jaunt = world.spawn<any>("/obj/effect/dummy/phased_mob/spell_jaunt", at(2));
  assert.equal(jaunt.bulletAct(world.spawn<any>("/obj/item/projectile/bullet", null)), "PIERCE");
  jaunt.qdel();

  // A practice target takes a hole only when aimed at, and otherwise lets it through
  const target = world.spawn<any>("/obj/item/target", at(2));
  const aimed = world.spawn<any>("/obj/item/projectile/bullet", null);
  aimed.original = target;
  assert.equal(target.bulletAct(aimed), "HIT");
  assert.equal(target.holes.length, 1, "a bullet hole");
  assert.equal(target.holes[0].state, "dent");
  const stray = world.spawn<any>("/obj/item/projectile/bullet", null);
  assert.equal(target.bulletAct(stray), "PIERCE", "a miss goes through");
  target.qdel();

  // The freeze beam chills by what armour lets through
  const cold = human(2);
  const temp = cold.bodytemperature;
  const freeze = world.spawn<any>("/obj/item/projectile/temp", null);
  freeze.onHit(cold, 0);
  assert.equal(Math.round(cold.bodytemperature), Math.round(temp + (100 - temp)), "all the way to the beam's temperature");
  cold.qdel();

  // A hostile mob shot while idle turns on whoever fired
  const carp = world.spawn<any>("/mob/living/simple_animal/hostile/carp", at(3));
  carp.faction = ["carp"];
  const gunman = human(1);
  const shot = world.spawn<any>("/obj/item/projectile/bullet", null);
  shot.firer = gunman;
  shot.starting = at(1);
  shot.damage = 1;
  carp.bulletAct(shot);
  assert.equal(carp.target, gunman, "it turns on the shooter");
});
