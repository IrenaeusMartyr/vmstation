// Lavaland's ruin objects: the necropolis gate, stone tiles, the sin ruins, the magic mirror, dice and the Die of
// Fate, the sliding puzzle and ash flora
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("lavaland ruin objects", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { MagicServant } = await import("../src/game/mining/lavaland_ruins");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  const lvl = world.loadSpaceLevel("ruin test", "space", 40, 40, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const human = (x: number, y: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(x, y));
    h.doAfter = async () => true;
    h.doMob = async () => true;
    h.chat = [];
    h.toChat = (m: string) => h.chat.push(m);
    return h;
  };

  // The gate blocks its south edge until opened
  const gate = world.spawn<any>("/obj/structure/necropolis_gate", at(10, 10));
  assert.ok(gate.sightBlocker && gate.sightBlocker.loc === at(10, 11), "a sight blocker north of it");
  const walker = human(10, 9);
  walker.forceMove(at(10, 9));
  assert.equal(at(10, 10).blockerFor(walker, at(10, 9)) === gate, true, "shut");
  await gate.toggleTheGate(walker);
  assert.ok(gate.open && !gate.density, "open");
  assert.equal(at(10, 10).blockerFor(walker, at(10, 9)), null, "and passable");

  // Stone tiles pick a sprite
  const tile = world.spawn<any>("/obj/structure/stone_tile/cracked", at(5, 5));
  assert.ok(/^cracked_tile\d+$/.test(tile.iconState), "a random tile sprite");

  // Greed: the slot machine costs clone damage; a jackpot leaves the money bag, which holds a die of fate
  const greedy = human(20, 20);
  greedy.userkey = "greedy";
  const slots = world.spawn<any>("/obj/structure/cursed_slot_machine", at(21, 20));
  slots.winProb = 100;
  slots.attackHand(greedy);
  assert.equal(greedy.cloneLoss, 20);
  slots.determineVictor(greedy);
  const bag = at(21, 20).contents.find((c: any) => c.isType("/obj/structure/cursed_money"));
  assert.ok(bag && slots.destroyed, "the jackpot");
  bag.attackHand(greedy);
  const die = greedy.held.find((i: any) => i?.isType("/obj/item/dice/d20/fate/one_use"));
  assert.ok(die, "a one-use die of fate");
  // The fates
  die.effect(greedy, 11);
  assert.ok(at(20, 20).contents.some((c: any) => c.name === "Cookie of Fate"), "11: a cookie");
  greedy.adjustBruteLoss(30);
  die.effect(greedy, 12);
  assert.equal(greedy.getBruteLoss(), 0, "12: healed");
  die.effect(greedy, 18);
  assert.ok(at(20, 20).contents.some((c: any) => c.isType("/obj/item/card/id/captains_spare")), "18: the spare ID");
  die.effect(greedy, 6);
  assert.equal(greedy.movespeedModifiers.get("die_of_fate")?.slowdown, 1, "6: slower");
  // 16: a servant, and the spell to call them
  const Sp = await import("../src/game/spells/spell");
  die.effect(greedy, 16);
  const summon = Sp.spellsOf(greedy).mind.find((sp: any) => sp.type === "/obj/effect/proc_holder/spell/targeted/summonmob") as any;
  assert.ok(summon?.targetMob?.mind?.hasAntagDatum(MagicServant), "Summon Servant");
  // 19: physiology halves brute and burn
  die.effect(greedy, 19);
  assert.equal(greedy.physiology.bruteMod, 0.5);
  assert.equal(greedy.physiology.burnMod, 0.5);
  // Rolling it: once only
  die.diceroll(greedy);
  assert.ok(die.used, "used up");

  // Gluttony's wall lets only the fat through
  const wall = world.spawn<any>("/obj/effect/gluttony", at(30, 30));
  const thin = human(30, 29);
  assert.equal(wall.canPass(thin, at(30, 30), at(30, 29)), false, "too thin");
  thin.nutrition = 700;
  assert.equal(wall.canPass(thin, at(30, 30), at(30, 29)), true, "fat enough");

  // Envy's knife: you become who you stab
  const envious = human(25, 25);
  const victim = human(26, 25);
  victim.realName = victim.name = "Better Person";
  const knife = world.spawn<any>("/obj/item/kitchen/knife/envy", at(25, 25));
  envious.putInHands(knife);
  knife.afterAttack(victim, envious, true);
  assert.equal(envious.realName, "Better Person");

  // The magic mirror changes your name; pride's mirror drops you through the floor
  const vain = human(15, 15);
  const mirror = world.spawn<any>("/obj/structure/mirror/magic", at(15, 16));
  const { prompts } = await import("../src/game/input");
  const { choose, text } = prompts;
  const answers = ["Shaved", "Bald", "name"];
  prompts.choose = (async () => answers.shift() ?? null) as any;
  prompts.text = (async () => "Gorgeous") as any;
  await mirror.use(vain);
  Object.assign(prompts, { choose, text });
  assert.equal(vain.hairStyle, "Bald", "an ordinary mirror first");
  assert.equal(vain.realName, "Gorgeous", "renamed");
  assert.ok(mirror.choosableRaces.length > 0, "races to pick from");
  const pride = world.spawn<any>("/obj/structure/mirror/magic/pride", at(16, 16));
  pride.curse(vain);
  assert.ok(at(15, 15).isType("/turf/open/chasm"), "the ground splits");

  // Dice
  const d6 = world.spawn<any>("/obj/item/dice/d6", at(5, 30));
  const r = d6.diceroll(null);
  assert.ok(r >= 1 && r <= 6);

  // The sliding puzzle: solve it, get the reward
  const puzzle = world.spawn<any>("/obj/effect/sliding_puzzle", at(20, 5));
  puzzle.setup();
  assert.equal(puzzle.elements.length, 8, "eight pillars");
  assert.equal(puzzle.isSolvable(), true, "solvable");
  for (const el of [...puzzle.elements]) el.forceMove(puzzle.turfFor(el.pieceId));
  puzzle.validate();
  assert.ok(puzzle.finished, "solved");
  assert.ok(at(20, 5).contents.some((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/cookie")), "a cookie");

  // Ash flora: harvest by hand, then it regrows later
  const flora = world.spawn<any>("/obj/structure/flora/ash/leaf_shroom", at(35, 5));
  const picker = human(35, 4);
  flora.attackHand(picker);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(flora.harvested && flora.iconState.endsWith("p"), "harvested");
  assert.ok(at(35, 5).contents.some((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/grown/ash_flora/mushroom_leaf")), "leaves");
  assert.equal(picker.stat, Stat.Conscious);
});
