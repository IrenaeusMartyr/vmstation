// The humanoid hostiles (syndicate.dm, pirate.dm, russian.dm, skeleton.dm, netherworld.dm) and the retaliating mobs
// (retaliate/clown.dm, frog.dm, ghost.dm, goose.dm): helmet and sword lights, shields blocking shots, civilians and
// officers calling for backup, viscerators swarming over each other, the netherworld link turning people into blank
// bodies, clowns honking, peeling and dosing, living lube, frogs croaking underfoot, ghosts with names, and Birdboat
// gobbling gross food and throwing it back up
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("humanoid and retaliating mobs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor") || t.isBlocked()) continue;
    const e = world.turfAt(t.x + 1, t.y, t.z) as any;
    if (e && !e.density && e.isType("/turf/open/floor") && !e.isBlocked()) { floor = t; break; }
  }
  const east = world.turfAt(floor.x + 1, floor.y, floor.z) as any;
  const wait = (ds: number) => new Promise<void>((r) => world.spawn<any>("/obj/item/pen", null).addTimer(r, ds));

  // Lights: helmets in space, a sword's red glow carried on the mob
  const commando = world.spawn<any>("/mob/living/simple_animal/hostile/syndicate/ranged/smg/space", floor);
  assert.equal(commando.lightRange, 4);
  commando.qdel();
  const swordsman = world.spawn<any>("/mob/living/simple_animal/hostile/syndicate/melee/sword/space", floor);
  assert.equal(swordsman.lightRange, 4);
  assert.ok(swordsman.sord?.isType("/obj/effect/light_emitter/red_energy_sword") && swordsman.sord.loc === swordsman);
  assert.equal(swordsman.sord.lightRange, 2);
  // Its shield blocks shots half the time
  assert.equal(swordsman.projectileDeflectChance, 50);
  swordsman.projectileDeflectChance = 100;
  const out = { blocked: false, deflect: false, pierce: false };
  world.events.emit("mobProjectileHit", swordsman, world.spawn<any>("/obj/item/projectile/bullet", null), out);
  assert.ok(out.blocked, "blocked");
  const sord = swordsman.sord;
  swordsman.qdel();
  assert.ok(sord.destroyed);

  // The civilian calls the guards
  const said: string[] = [];
  const civ = world.spawn<any>("/mob/living/simple_animal/hostile/syndicate/civilian", floor);
  civ.say = (m: string) => said.push(m);
  civ.aggro();
  assert.deepEqual(said, ["GUARDS!!"]);
  civ.qdel();
  const officer = world.spawn<any>("/mob/living/simple_animal/hostile/russian/ranged/officer", floor);
  officer.say = (m: string) => said.push(m);
  officer.aggro();
  assert.equal(said.at(-1), "V BOJ!!");
  officer.qdel();
  // Pirates and plasma miners glow
  const pirate = world.spawn<any>("/mob/living/simple_animal/hostile/pirate/melee/space", floor);
  assert.equal(pirate.lightRange, 2);
  assert.ok(pirate.sord);
  pirate.qdel();
  const miner = world.spawn<any>("/mob/living/simple_animal/hostile/skeleton/plasmaminer", floor);
  assert.equal(miner.lightRange, 2);
  miner.qdel();

  // Viscerators spread out over each other when they meet, and back when they part
  const v1 = world.spawn<any>("/mob/living/simple_animal/hostile/viscerator", floor);
  const v2 = world.spawn<any>("/mob/living/simple_animal/hostile/viscerator", east);
  v1.swarming.offsetX = 5;
  v1.swarming.offsetY = 5;
  v2.step(8);
  assert.ok(v1.swarming.isSwarming && v2.swarming.isSwarming, "swarming");
  assert.equal(v1.pixelX, 5);
  v2.step(4);
  assert.equal(v1.swarming.isSwarming, false);
  assert.equal(v1.pixelX, 0);
  v1.qdel();
  v2.qdel();

  // The netherworld link: pulled through, and back as a blank body
  const link = world.spawn<any>("/obj/structure/spawner/nether", east);
  const fool = world.spawn<any>("/mob/living/carbon/human", floor);
  fool.name = "Fool";
  link.attackHand(fool);
  assert.equal(fool.loc, link, "pulled in");
  for (let i = 0; i < 5 && !fool.destroyed; i++) link.process();
  assert.ok(fool.destroyed);
  const blank = east.contents.find((c: any) => c.isType("/mob/living/simple_animal/hostile/netherworld/blankbody"));
  assert.ok(blank && blank.name === "Fool" && blank.desc.includes("ashy texture"));
  blank.qdel();
  link.qdel();

  // Clowns: a honk when touched, and the dosing kind dose whoever they hit
  const honkling = world.spawn<any>("/mob/living/simple_animal/hostile/retaliate/clown/honkling", floor);
  assert.equal(honkling.attackReagent?.$type ?? honkling.attackReagent, "/datum/reagent/consumable/laughter");
  const target = world.spawn<any>("/mob/living/carbon/human", east);
  assert.ok(honkling.attackTarget(target));
  assert.ok(target.reagents.amount("/datum/reagent/consumable/laughter") >= 1, "dosed");
  // Too cold: ten a time
  const hp = honkling.health;
  honkling.bodytemperature = honkling.minbodytemp - 10;
  honkling.handleTemperatureDamage();
  assert.equal(honkling.health, hp - 10);
  honkling.qdel();
  // The banana clown drops peels about it
  const clownana = world.spawn<any>("/mob/living/simple_animal/hostile/retaliate/clown/banana", floor);
  clownana.bananaTime = 1;
  world.time = Math.max(world.time, 10);
  clownana.life(2);
  assert.ok(clownana.bananaTime > world.time, "rescheduled");
  clownana.qdel();
  // Living lube slicks its tile
  const lube = world.spawn<any>("/mob/living/simple_animal/hostile/retaliate/clown/lube", floor);
  lube.life(2);
  assert.equal(floor.isWet(), 8, "lubed");
  lube.qdel();

  // The frog croaks under anything bigger than it
  const frog = world.spawn<any>("/mob/living/simple_animal/hostile/retaliate/frog", east);
  const sounds: string[] = [];
  frog.playSound = (s: string) => sounds.push(s);
  target.forceMove(floor);
  target.step(4);
  assert.ok(sounds.includes("sound/effects/huuu.ogg"), "croaked");
  frog.qdel();

  // Ghosts: a name and a faint glow
  const ghost = world.spawn<any>("/mob/living/simple_animal/hostile/retaliate/ghost", floor);
  assert.match(ghost.name, /^ghost of \S+ \S+/);
  assert.equal(ghost.lightRange, 1);
  ghost.qdel();

  // Birdboat: only gross food, then it brings it back up
  const goose = world.spawn<any>("/mob/living/simple_animal/hostile/retaliate/goose/vomit", floor);
  assert.equal(goose.randomRetaliate, false);
  assert.ok(goose.goosevomit, "its vomit action");
  const gross = world.spawn<any>("/obj/item/reagent_containers/food/snacks/meat/slab", floor);
  gross.foodtype = 1024;
  goose.feed(gross);
  assert.equal(gross.loc, goose, "gobbled");
  assert.equal(goose.vomitCoefficient, 4);
  const nice = world.spawn<any>("/obj/item/reagent_containers/food/snacks/meat/slab", floor);
  nice.foodtype = 0;
  goose.feed(nice);
  assert.equal(nice.loc, floor, "refused");
  assert.ok(goose.goosevomit.trigger());
  await wait(14);
  assert.ok(goose.vomiting);
  await wait(30);
  assert.equal(goose.vomiting, false);
  assert.ok(!goose.contents.includes(gross), "brought it back up");
  goose.qdel();
  void Stat;
});
