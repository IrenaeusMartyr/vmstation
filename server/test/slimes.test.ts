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
  baby.heardSpeech(h, `${baby.number} follow`);
  const said: string[] = [];
  baby.say = (m: string) => said.push(m);
  baby.handleSpeech();
  assert.equal(baby.leader, h);
  assert.deepEqual(said, ["I follow..."]);

  // BZ stasis
  const air = (await import("../src/game/atmos/air")).airOf(baby.getTurf());
  if (air) {
    air.set("bz", air.totalMoles());
    if (air.get("bz") > 0) {
      baby.handleSlimeEnvironment();
      assert.equal(baby.stat, 2, "BZ puts slimes in stasis");
    }
  }
});
