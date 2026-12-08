// The critters (crab.dm, butterfly.dm, lizard.dm, snake.dm, spaceman.dm) and the boss mobs (boss.dm, paperwizard.dm,
// stickman.dm): crabs scuttling sideways, butterflies coloured and bee-friendly, lizards and snakes gulping their prey,
// snake venom, the peacekeepers' backup call, the active timed battle's points, and the paper wizard's minions and copies
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("critters and bosses", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { beeFriendly } = await import("../src/game/botany/bees");
  const { wizardMinionsOut } = await import("../src/game/mobs/animals/bosses");
  await bootGame();
  // An open room: a tile with floor on every side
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
  const east = world.turfAt(floor.x + 1, floor.y, floor.z) as any;

  // Crabs only scuttle east or west
  const crab = world.spawn<any>("/mob/living/simple_animal/crab", floor);
  crab.turnsPerMove = 1;
  crab.life(2);
  assert.equal(crab.y, floor.y);
  assert.equal(Math.abs(crab.x - floor.x), 1, "scuttled sideways");
  crab.qdel();

  // Butterflies: a colour of their own, and the bees' friends
  const fly = world.spawn<any>("/mob/living/simple_animal/butterfly", floor);
  assert.match(fly.color ?? fly.atomColours?.find?.((c: any) => c) ?? "", /^#[0-9a-f]{6}$/);
  assert.ok(beeFriendly(fly));
  // Lizards only want butterflies and cockroaches, and gulp them down
  const lizard = world.spawn<any>("/mob/living/simple_animal/hostile/lizard", east);
  const person = world.spawn<any>("/mob/living/carbon/human", east);
  assert.equal(lizard.canAttack(person), false);
  assert.ok(lizard.canAttack(fly));
  lizard.target = fly;
  assert.ok(lizard.attackTarget(fly));
  assert.ok(fly.destroyed && lizard.target === null, "gulped");
  lizard.qdel();

  // Snakes: mice first, otherwise only their enemies
  const snake = world.spawn<any>("/mob/living/simple_animal/hostile/retaliate/poison/snake", floor);
  assert.deepEqual(snake.listTargets(), [], "no enemies yet");
  snake.enemies.add(person);
  assert.deepEqual(snake.listTargets(), [person]);
  const mouse = world.spawn<any>("/mob/living/simple_animal/mouse", east);
  assert.deepEqual(snake.listTargets(), [mouse], "mice first");
  assert.equal(snake.attackTarget(mouse), false);
  assert.ok(mouse.destroyed, "gulped");
  // A poisonous bite
  snake.poisonPerBite = 3;
  snake.attackTarget(person);
  assert.ok(person.reagents.amount("/datum/reagent/toxin") >= 3, "envenomed");
  snake.qdel();

  // The peacekeeper calls for backup
  const pk = world.spawn<any>("/mob/living/simple_animal/hostile/retaliate/nanotrasenpeace", floor);
  const said: string[] = [];
  pk.say = (m: string) => said.push(m);
  pk.aggro();
  assert.deepEqual(said, ["411 in progress, requesting backup!"]);
  pk.qdel();

  // The paper wizard: two abilities and fifty points to start
  const wiz = world.spawn<any>("/mob/living/simple_animal/hostile/boss/paper_wizard", floor);
  assert.equal(wiz.bossAbilities.length, 2);
  assert.equal(wiz.atb.points, 50);
  assert.equal(wiz.atb.highestCost, 40);
  const summon = wiz.bossAbilities.find((a: any) => a.name === "Summon Minions");
  const mimic = wiz.bossAbilities.find((a: any) => a.name === "Craft Mimicry");
  // Summoning needs no target: three stick men off the page, scattering paper
  assert.ok(summon.trigger());
  assert.equal(wiz.atb.points, 20);
  assert.equal(wizardMinionsOut(), 3);
  const sticks = [] as any[];
  for (const t of world.turfsInRange(floor, 1)) for (const c of t.contents) if ((c as any).isType("/mob/living/simple_animal/hostile/stickman")) sticks.push(c);
  assert.equal(sticks.length, 3);
  assert.ok(sticks.every((s) => s.summonedByWizard));
  sticks[0].death();
  assert.equal(wizardMinionsOut(), 2, "off the count");
  for (const s of sticks) s.qdel();
  // Not enough points to mimic, then with a target, copies around it
  assert.equal(mimic.trigger(), false, "too poor");
  wiz.atb.points = 100;
  assert.equal(mimic.trigger(), false, "the AI needs a target");
  wiz.target = person;
  assert.ok(mimic.trigger());
  assert.equal(wiz.copies.length, 3);
  assert.equal(wiz.minimumDistance, 1);
  assert.ok(wiz.getTurf() !== floor || person.getTurf() !== floor);
  // Hitting a copy hurts everyone about it but the wizard, and the other copies go
  const [c1, c2] = wiz.copies;
  const hp = person.health;
  c1.adjustHealth(5);
  assert.ok(c1.destroyed && c2.destroyed && wiz.copies.length === 0);
  assert.ok(person.health <= hp - 50, "hurt by the ruse");
  assert.equal(wiz.health, wiz.maxHealth, "the wizard untouched");
  assert.equal(wiz.minimumDistance, 3);
  // Hitting the real one clears its copies
  wiz.atb.points = 100;
  assert.ok(mimic.trigger());
  wiz.adjustHealth(10);
  assert.equal(wiz.copies.length, 0);
  // It spends points on its own over time
  for (let i = 0; i < 50 && (i === 0 || wiz.atb.points === 100); i++) {
    wiz.atb.points = 100;
    wiz.atb.process();
  }
  assert.ok(wiz.atb.points < 100, "spent");
  for (const c of [...wiz.copies]) c.qdel();
  // It dies through a gate, leaving its paper robe and hat
  const loc = wiz.getTurf();
  wiz.death();
  const gate = loc.contents.find((c: any) => c.isType("/obj/effect/temp_visual/paperwiz_dying"));
  assert.ok(gate, "the gate");
  gate.qdel();
  assert.ok(loc.contents.some((c: any) => c.isType("/obj/item/clothing/suit/wizrobe/paper")));
  void Stat;
});
