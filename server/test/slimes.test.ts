// slimes: feeding, growth, evolving, splitting with mutations, BZ stasis, plasma friendship, commands
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("slimes", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Slime, mutationTable } = await import("../src/game/mobs/slime");
  await bootGame();
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked() && world.turfAt(x.x + 1, x.y, x.z) && !world.turfAt(x.x + 1, x.y, x.z)!.isBlocked()) as any;
  const s = world.spawn<any>("/mob/living/simple_animal/slime", t);
  assert.ok(s instanceof Slime);
  assert.match(s.name, /^grey baby slime \(\d+\)$/);
  assert.equal(s.iconState, "grey baby slime");
  assert.deepEqual(mutationTable("grey"), ["orange", "metal", "blue", "purple"]);

  // feeding on a monkey
  const monkey = world.spawn<any>("/mob/living/carbon/monkey", world.turfAt(t.x + 1, t.y, t.z));
  assert.ok(s.canFeedOn(monkey, true));
  s.feedOn(monkey);
  assert.equal(s.buckledTo, monkey);
  const n0 = s.nutrition;
  s.handleFeeding();
  assert.ok(s.nutrition > n0 && monkey.cloneLoss > 0);
  s.feedstop(true);

  // growth: over grow nutrition, ten growth steps evolve it
  s.amountGrown = 10;
  s.evolve();
  assert.ok(s.isAdult && /adult/.test(s.name));
  // splitting: four babies, mutations follow the table
  s.amountGrown = 10;
  s.mutationChance = 100;
  const before = [...world.mobs].filter((m: any) => m instanceof Slime).length;
  s.reproduce();
  const babies = [...world.mobs].filter((m: any) => m instanceof Slime && !m.destroyed);
  assert.equal(babies.length, before - 1 + 4);
  assert.ok(babies.some((b: any) => b.colour === "rainbow"), "mutation chance 100 makes rainbow slimes");

  // plasma makes friends, friends can give orders
  const baby = babies[babies.length - 1] as any;
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  for (let i = 0; i < 3; i++) baby.attackBy(Object.assign(world.spawn<any>("/obj/item/stack/sheet/mineral/plasma", t), { amount: 1 }), h);
  assert.equal(baby.friends.get(h), 3);
  // Hear(): the whole message, lowercased and decoded
  baby.heardMessage(`<span class='name'>Bob</span> says, &quot;${baby.number} FOLLOW&quot;`, h, 0);
  assert.equal(baby.speechBuffer[1], `<span class='name'>bob</span> says, "${baby.number} follow"`);
  baby.heardMessage("ignored over the radio", h, 1459);
  assert.ok(baby.speechBuffer[1].includes("follow"));
  const said: string[] = [];
  baby.say = (m: string) => said.push(m);
  baby.handleSpeech();
  assert.equal(baby.leader, h);
  assert.deepEqual(said, ["I follow..."]);
  assert.deepEqual(baby.speechBuffer, []);
  // a slime nobody has talked to (the typetree's speech_buffer = list()) has nothing to answer
  const quiet = world.spawn<any>("/mob/living/simple_animal/slime", t);
  assert.deepEqual(quiet.speechBuffer, []);
  assert.doesNotThrow(() => quiet.handleSpeech());

  // the slime's own actions: Feed, plus Evolve until it's grown; the button only works once it's grown
  const ids = () => baby.actions.map((a: any) => a.name);
  assert.deepEqual(ids(), ["Feed", "Evolve"]);
  assert.ok(baby.actionButtons()[1].unavailable, "Evolve needs growth");
  baby.amountGrown = 10;
  baby.useAction(baby.actions[1].id);
  assert.ok(baby.isAdult && /^\w[\w ]* adult slime \(\d+\)$/.test(baby.name));
  assert.deepEqual(ids(), ["Feed", "Reproduce"], "the Evolve button gives Reproduce");

  // mood emotes set the face
  baby.emote("moodsmile");
  assert.equal(baby.mood, ":3");
  assert.ok(baby.buildOverlays().some((o: any) => o.state === "aslime-:3"));

  // the health HUD and the damage slowdown
  baby.adjustBruteLoss(100);
  const hud = baby.hudData();
  assert.equal(hud.kind, "slime");
  assert.equal(hud.health.state, "slime_health3");
  assert.equal(baby.screens.get("brute")?.severity, 3, "the brute overlay");
  assert.equal(baby.movespeedModifiers.get("SLIME_HEALTH_MODIFIER")?.slowdown, 4);

  // burns heal slimes unless forced
  baby.adjustFireLoss(30);
  assert.equal(baby.getBruteLoss(), 70);
  baby.adjustFireLoss(10, true, true);
  assert.equal(baby.getBruteLoss(), 80);

  // a slime glomping a human: past the round-start check, brute damage, and a charged one may shock
  baby.adjustBruteLoss(-200);
  const victim = world.spawn<any>("/mob/living/carbon/human", world.turfAt(t.x + 1, t.y, t.z));
  const hp = victim.health;
  baby.powerlevel = 0;
  const { Living } = await import("../src/game/mobs/living");
  const chat: string[] = [];
  baby.toChat = (m: string) => chat.push(m);
  assert.equal(victim.attackSlime(baby), false);
  assert.deepEqual(chat, ["You cannot attack people before the game has started."]);
  Living.hasRoundStarted = () => true;
  assert.ok(victim.attackSlime(baby) !== false);
  assert.ok(victim.health < hp, "the glomp hurts");
  // feeding on it, then glomping it again only lets go
  baby.forceMove(victim.getTurf());
  baby.feedOn(victim);
  assert.equal(baby.buckledTo, victim);
  assert.ok(!baby.canMove(), "buckled, it can't move");
  victim.attackSlime(baby);
  assert.equal(baby.buckledTo, null, "attacking its meal lets go");
  // discipline: it backs off and stops chasing
  baby.target = victim;
  baby.disciplineSlime(victim);
  assert.equal(baby.target, null);
  assert.ok(!baby.canMove(), "backing off");

  // a slime pulled off another
  const other = world.spawn<any>("/mob/living/simple_animal/slime", t);
  other.feedOn(victim);
  const n1 = baby.nutrition;
  other.attackSlime(baby);
  assert.equal(other.buckledTo, null, "pulled off");
  other.nutrition = 500;
  other.attackSlime(baby);
  assert.equal(other.nutrition, 410, "an adult steals 90");
  assert.ok(baby.nutrition > n1);

  // an adult dying splits off a rabid baby and lives on as a baby
  const count = () => [...world.mobs].filter((m: any) => m instanceof Slime && !m.destroyed).length;
  const c0 = count();
  baby.death();
  assert.equal(count(), c0 + 1);
  assert.ok(!baby.isAdult && baby.stat === 0 && /baby/.test(baby.name));
  assert.deepEqual(ids(), ["Feed", "Evolve"]);

  // the cold stuns it: it won't move unless it's eating
  baby.tempstun = true;
  assert.ok(!baby.canMove());
  baby.tempstun = false;

  // BZ stasis
  const air = (await import("../src/game/atmos/air")).airOf(baby.getTurf());
  if (air) {
    air.set("bz", air.totalMoles());
    if (air.get("bz") > 0) {
      baby.handleEnvironment(2);
      assert.equal(baby.stat, 2, "BZ puts slimes in stasis");
    }
  }

  // a bio bag feeds a mutating adult the matching extracts
  const adult = world.spawn<any>("/mob/living/simple_animal/slime", t, { isAdult: true });
  assert.ok(/adult/.test(adult.name) && adult.maxHealth === 200);
  const bag = world.spawn<any>("/obj/item/storage/bag/bio", t);
  adult.attackBy(bag, h);
  adult.effectmod = "reproductive";
  for (let i = 0; i < 2; i++) world.spawn<any>("/obj/item/slime_extract/grey", bag);
  adult.attackBy(bag, h);
  assert.equal(adult.applied, 2);
});
