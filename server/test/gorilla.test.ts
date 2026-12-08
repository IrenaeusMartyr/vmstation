// The gorilla (hostile/gorilla): standing up and slowing down while holding something, too meaty for trigger guards,
// tearing a limb off an unconscious carbon, never going after monkeys, and leaving a brain with its mind when gibbed.
// Also can_use_guns() for the other mobs: humans with chunky fingers, monkeys always, simple animals without hands
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("gorilla", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { Mind } = await import("../src/game/mind");
  const { Trait } = await import("../src/engine/traits");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const said: string[] = [];
  const g = world.spawn<any>("/mob/living/simple_animal/hostile/gorilla", floor);
  g.toChat = (m: string) => said.push(m);
  assert.equal(g.iconState, "crawling");

  // Picking something up stands it up
  const wrench = world.spawn<any>("/obj/item/wrench", floor);
  g.putInActiveHand(wrench);
  assert.equal(g.iconState, "standing");
  assert.equal(g.speed, 3);
  g.dropItem(wrench);
  assert.equal(g.iconState, "crawling");
  assert.equal(g.speed, 1);

  // No guns
  const gun = world.spawn<any>("/obj/item/gun/energy/laser", floor);
  assert.equal(gun.canTriggerGun(g), false);
  assert.ok(said.includes("<span class='warning'>Your meaty finger is much too large for the trigger guard!</span>"));
  // Humans can, until their fingers are chunky; monkeys always; a corgi has no dexterity
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const hSaid: string[] = [];
  h.toChat = (m: string) => hSaid.push(m);
  assert.ok(h.canUseGuns(gun));
  h.traits.add(Trait.ChunkyFingers, "test");
  assert.equal(h.canUseGuns(gun), false);
  assert.ok(hSaid.includes("<span class='warning'>Your meaty finger is much too large for the trigger guard!</span>"));
  const monkey = world.spawn<any>("/mob/living/carbon/monkey", floor);
  assert.ok(monkey.canUseGuns(gun));
  assert.equal(monkey.isAdvancedToolUser(), false);
  const corgi = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", floor);
  assert.equal(corgi.canUseGuns(gun), false);

  // Never monkeys
  assert.equal(g.canAttack(monkey), false);
  assert.ok(g.canAttack(h));

  // An unconscious carbon loses a limb, not the head or chest
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  victim.stat = Stat.Unconscious;
  const limbsBefore = victim.bodyparts.length;
  g.lastAttack = 0;
  g.attackTarget(victim);
  assert.equal(victim.bodyparts.length, limbsBefore - 1);
  assert.ok(victim.bodyparts.some((BP: any) => BP.bodyZone === "head"));

  // Gibbed: a brain mob named after it, with its mind
  const mind = new Mind("gorilla_test");
  mind.transferTo(g);
  g.realName = "Gorilla (123)";
  g.gib();
  // Spawned on the floor, the brain mob gets a brain to live in
  const organ = floor.contents.find((c: any) => c.isType("/obj/item/organ/brain") && c.brainmob);
  assert.ok(organ, "a brain left behind");
  const brain = organ.brainmob;
  assert.equal(brain.realName, "Gorilla (123)");
  assert.equal(brain.mind, mind);
});
