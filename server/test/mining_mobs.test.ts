// Lavaland wildlife (mining_mobs/*.dm) and the hostile ranged brain (hostile.dm OpenFire/retreat): goliath
// tentacles snare, watchers chill you from range, hivelords spit broods, legion skulls infest the helpless,
// thrown junk bounces off
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("mining mobs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  // An open strip of floor to fight on
  let floor: any = null;
  const lvl = world.level(world.stationZ)!;
  for (const t of lvl.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let i = 0; i <= 5 && ok; i++) {
      const n = world.turfAt(t.x + i, t.y, t.z) as any;
      if (!n || n.density || n.contents.some((c: any) => c.density)) ok = false;
    }
    if (ok) { floor = t; break; }
  }
  assert.ok(floor);
  const at = (dx: number) => world.turfAt(floor.x + dx, floor.y, floor.z);
  const miner = world.spawn<any>("/mob/living/carbon/human", floor);
  const realRandom = Math.random;

  // Goliath tentacles
  const goliath = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/goliath/beast", at(4));
  goliath.target = miner;
  goliath.openFire(miner);
  const tentacle = floor.contents.find((c: any) => c.type === "/obj/effect/temp_visual/goliath_tentacle/original");
  assert.ok(tentacle, "a tentacle under the miner");
  const sides = [1, 2, 4, 8].filter((d) => floor.getStep(d)?.contents.some((c: any) => c.type === "/obj/effect/temp_visual/goliath_tentacle"));
  assert.equal(sides.length, 3, "three more on random sides");
  await passTime(1300);
  assert.ok(miner.getBruteLoss() >= 10, `grabbed (${miner.getBruteLoss()})`);
  goliath.qdel();
  miner.revive?.(true);
  miner.stunnedUntil = 0;

  // Watchers: ranged, and the shot chills
  const watcher = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/basilisk/watcher", at(5));
  assert.ok(watcher.ranged, "watchers shoot");
  const temp = miner.bodytemperature;
  watcher.target = miner;
  watcher.visionRange = 9;
  const { Master } = await import("../src/controllers/master");
  watcher.rangedCooldown = 0;
  watcher.handleAutomatedAction();
  for (let i = 0; i < 20 && miner.bodytemperature >= temp; i++) Master.tick();
  assert.ok(miner.bodytemperature < temp, `chilled (${temp} -> ${miner.bodytemperature})`);
  watcher.qdel();

  // Hivelords keep their distance and spit broods
  const hive = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/hivelord", at(2));
  hive.target = miner;
  const mobsBefore = world.mobs.size;
  hive.handleAutomatedAction();
  assert.ok(world.mobs.size > mobsBefore, "a brood");
  hive.qdel();

  // Thrown junk bounces off
  const goliath2 = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/goliath/beast", at(1));
  const tile = world.spawn<any>("/obj/item/stack/tile/plasteel", floor);
  goliath2.hitby(tile, false, true, false, { speed: 1 });
  assert.equal(goliath2.getBruteLoss(), 0, "no floor-tiling them to death");
  goliath2.qdel();

  // A legion skull infests someone lying unconscious
  const victim = world.spawn<any>("/mob/living/carbon/human", at(3));
  victim.unconscious(6000);
  victim.updateStat();
  const skull = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/hivelordbrood/legion", at(3));
  skull.life(2);
  assert.equal(victim.stat, Stat.Dead);
  assert.ok(victim.loc?.isType("/mob/living/simple_animal/hostile/asteroid/hivelord/legion"), "wearing them now");
  const legion = victim.loc;
  legion.death();
  assert.ok(victim.loc?.isTurf?.(), "the body drops out when the legion dies");
  Math.random = realRandom;
});

test("goldgrubs and gutlunches", async () => {
  const { world } = await import("../src/engine/world");
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  // A goldgrub swallows ore and spits it all up when it dies
  const grub = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/goldgrub", floor);
  const swallowedBefore = grub.swallowed.length;
  const ore = world.spawn<any>("/obj/item/stack/ore/gold", floor);
  grub.eatOre(ore);
  assert.ok(grub.swallowed.length > swallowedBefore, "swallowed");
  const n = grub.swallowed.length;
  grub.death();
  assert.ok(floor.contents.filter((c: any) => c.isType("/obj/item/stack/ore")).length >= 1, `spat up ${n} ores`);
  // A gutlunch slurps gibs and fills up with cream and salglu
  const gut = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/gutlunch", floor);
  assert.equal(gut.udder.reagents.total, 0, "starts empty");
  world.spawn("/obj/effect/decal/cleanable/blood/gibs", floor);
  const realRandom = Math.random;
  Math.random = () => 0;
  // It finds the gibs, then eats them
  gut.handleAutomatedAction();
  gut.handleAutomatedAction();
  Math.random = realRandom;
  assert.ok(gut.udder.reagents.total > 0, "fed");
  assert.ok(!floor.contents.some((c: any) => c.isType("/obj/effect/decal/cleanable/blood/gibs")), "gibs slurped");
});

test("gutlunch kinds", async () => {
  const { world } = await import("../src/engine/world");
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  // Gubbucks are smaller and coloured
  const buck = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/gutlunch/gubbuck", floor);
  assert.equal(buck.resize, 0.85);
  assert.ok(["#E39FBB", "#D97D64", "#CF8C4A"].includes(buck.color), `coloured (${buck.color})`);
  buck.qdel();
  // A grublunch grows up after fifty ticks, keeping its faction and stunned for a moment
  const grub = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/gutlunch/grublunch", floor);
  assert.equal(grub.resize, 0.45);
  grub.faction = ["test_faction"];
  for (let i = 0; i <= 50 && !grub.destroyed; i++) grub.life(2);
  assert.ok(grub.destroyed, "grown up");
  const adult = floor.contents.find((c: any) => c.isType?.("/mob/living/simple_animal/hostile/asteroid/gutlunch/gubbuck") || c.isType?.("/mob/living/simple_animal/hostile/asteroid/gutlunch/guthen")) as any;
  assert.ok(adult, "a gubbuck or a guthen");
  assert.deepEqual(adult.faction, ["test_faction"]);
  adult.qdel();
});
