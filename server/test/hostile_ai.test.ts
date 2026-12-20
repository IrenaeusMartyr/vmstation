// The hostile mob AI (hostile.dm) and its scheduling (npcpool, idlenpcpool, AI statuses): factions deciding targets,
// walking to the target and hitting it, going idle with nothing to fight and waking when something turns up, switching
// off with no players on the level, robust searching with friends, search_objects ignoring mobs until hurt, the walk
// procs moving anchored things, and the tether a venus human trap's vines hold you with
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("hostile AI", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { AIStatus } = await import("../src/game/mobs/simple");
  const { addTether } = await import("../src/game/effects/tether");
  await bootGame();
  // A clear run of floor to the east
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let i = 0; i <= 6 && ok; i++) {
      const n = world.turfAt(t.x + i, t.y, t.z) as any;
      if (!n || n.density || !n.isType("/turf/open/floor") || n.contents.some((c: any) => c.density || c.isMob?.())) ok = false;
    }
    if (ok) { floor = t; break; }
  }
  const at = (dx: number) => world.turfAt(floor.x + dx, floor.y, floor.z) as any;
  const wait = (ds: number) => new Promise<void>((r) => world.spawn<any>("/obj/item/pen", null).addTimer(r, ds));

  // Factions decide what it goes after
  const carp = world.spawn<any>("/mob/living/simple_animal/hostile/carp", at(0));
  const human = world.spawn<any>("/mob/living/carbon/human", at(4));
  const carp2 = world.spawn<any>("/mob/living/simple_animal/hostile/carp", at(6));
  assert.equal(carp.aiStatus, AIStatus.On);
  assert.ok(carp.faction.includes("carp") && carp.faction.includes(`ref_${carp.id}`), "its own faction and its REF one");
  assert.ok(carp.canAttack(human));
  assert.equal(carp.canAttack(carp2), false, "not its own kind");
  carp2.qdel();
  // Not the dead, without robust searching
  human.stat = Stat.Dead;
  assert.equal(carp.canAttack(human), false);
  human.stat = Stat.Conscious;

  // It finds the human, and the next cycle walks to them and bites
  carp.handleAutomatedAction();
  assert.equal(carp.target, human);
  assert.equal(carp.visionRange, carp.aggroVisionRange);
  carp.handleAutomatedAction();
  for (let i = 0; i < 30 && !carp.adjacent(human); i++) await wait(100);
  assert.ok(carp.adjacent(human), "walked up to them");
  const before = human.getBruteLoss();
  carp.handleAutomatedAction();
  assert.ok(human.getBruteLoss() > before, "bitten");
  assert.ok(carp.inMelee);

  // Nothing left to fight: idle, and awake again when something turns up
  human.forceMove(null);
  carp.handleAutomatedAction();
  assert.equal(carp.target, null);
  assert.equal(carp.aiStatus, AIStatus.Idle);
  const human2 = world.spawn<any>("/mob/living/carbon/human", at(3));
  carp.handleAutomatedAction();
  assert.equal(carp.aiStatus, AIStatus.On, "woken by a target");
  assert.equal(carp.target, human2);
  // Hurt while idle, it wakes and looks around
  carp.toggleAi(AIStatus.Idle);
  carp.adjustBruteLoss(1);
  assert.equal(carp.aiStatus, AIStatus.On);

  // No players on the level: switched off, until it changes level
  carp.toggleAi(AIStatus.Idle);
  carp.considerWakeup();
  assert.equal(carp.aiStatus, AIStatus.ZOff);
  const elsewhere = world.turfAt(floor.x, floor.y, floor.z === 1 ? 2 : 1);
  carp.forceMove(elsewhere);
  assert.equal(carp.aiStatus, AIStatus.On, "back to its initial status on the new level");
  carp.forceMove(at(0));

  // Robust searching: friends are spared, and the unconscious are fair game up to stat_attack
  carp.robustSearching = 1;
  carp.statAttack = Stat.Unconscious;
  human2.stat = Stat.Unconscious;
  assert.ok(carp.canAttack(human2));
  carp.friends.add(human2);
  assert.equal(carp.canAttack(human2), false, "a friend");
  carp.friends.clear();
  human2.stat = Stat.Dead;
  assert.equal(carp.canAttack(human2), false, "too far gone");
  human2.stat = Stat.Conscious;
  carp.robustSearching = 0;

  // search_objects 2: mobs ignored until it's hurt, then fought for a while
  carp.searchObjects = 2;
  assert.equal(carp.canAttack(human2), false);
  carp.adjustBruteLoss(1);
  assert.equal(carp.searchObjects, 0);
  assert.ok(carp.canAttack(human2));
  carp.searchObjectsRegainTime = 1;
  carp.loseSearchObjects();
  await wait(300);
  assert.equal(carp.searchObjects, 0, "back to its initial search_objects");
  carp.qdel();
  human2.qdel();

  // BYOND's walk procs move anchored things too
  const rock = world.spawn<any>("/obj/structure/statue", at(0));
  rock.anchored = true;
  rock.walkTo(at(3), 0, 1);
  for (let i = 0; i < 20 && rock.x !== at(3).x; i++) await wait(100);
  assert.equal(rock.x, at(3).x, "walked to the end");
  rock.walk(0);
  rock.qdel();

  // A tether: no stepping where the line back to its other end is blocked
  const held = world.spawn<any>("/mob/living/carbon/human", at(2));
  const anchor = world.spawn<any>("/obj/item/pen", at(0));
  const said: string[] = [];
  held.toChat = (m: string) => said.push(m);
  const tether = addTether(held, anchor, 5, "/obj/effect/ebeam/vine");
  assert.ok(tether);
  assert.equal(addTether(held, anchor, 5, "test"), tether, "one tether a mob");
  const wall = world.spawn<any>("/obj/structure/statue", at(1));
  wall.density = true;
  assert.equal(held.step(4), false, "the vine catches on the statue");
  assert.ok(said.some((m) => m.includes("The thick vine catches on")));
  wall.qdel();
  assert.ok(held.step(4));
  tether!.remove();
  assert.equal(held.tether, null);
});
