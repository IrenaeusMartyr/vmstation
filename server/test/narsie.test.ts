// Nar'Sie (narsie.dm) and narsie_act(): corruption, Harvesters, the cult ending
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("nar'sie", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { makeCultist, cultTeamOf } = await import("../src/game/antag/cult");
  const narsie = await import("../src/game/antag/narsie");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { SSticker } = await import("../src/game/ticker");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;

  // narsie_act on things
  const table = world.spawn<any>("/obj/structure/table", at(1));
  const chair = world.spawn<any>("/obj/structure/chair", at(1));
  const girder = world.spawn<any>("/obj/structure/girder", at(2));
  const metal = world.spawn<any>("/obj/item/stack/sheet/metal", at(2), { amount: 7 });
  narsie.narsieAct(at(1), true);
  narsie.narsieAct(at(2), true);
  assert.ok(table.destroyed && at(1).contents.some((c: any) => c.isType("/obj/structure/table/wood")), "a wooden table");
  assert.ok(chair.destroyed && at(1).contents.some((c: any) => c.isType("/obj/structure/chair/wood")), "a wooden chair");
  assert.ok(girder.destroyed && at(2).contents.some((c: any) => c.isType("/obj/structure/girder/cult")), "a runed girder");
  assert.ok(metal.destroyed && at(2).contents.some((c: any) => c.isType("/obj/item/stack/sheet/runed_metal") && c.amount === 7), "runed metal");
  assert.ok(world.turfAt(here.x + 1, here.y, here.z)!.isType("/turf/open/floor/engine/cult"), "the floor is engraved");
  const door = world.spawn<any>("/obj/machinery/door/airlock", at(3));
  narsie.narsieAct(door);
  assert.ok(door.destroyed && at(3).contents.some((c: any) => c.isType("/obj/machinery/door/airlock/cult")), "a cult airlock");

  // A mob without a player becomes ash and a hungry construct
  const monkey = world.spawn<any>("/mob/living/carbon/human", at(4));
  narsie.narsieAct(monkey);
  assert.ok(monkey.destroyed, "consumed");
  assert.ok([...world.turfsInRange(at(4), 1)].some((t: any) => t.contents.some((c: any) => c.isType("/mob/living/simple_animal/hostile/construct"))), "a construct rises");

  // The summoning brings her through, and the end begins
  const cultist = world.spawn<any>("/mob/living/carbon/human", at(0));
  cultist.client = new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  makeCultist(cultist);
  SSticker.phase = "playing" as any;
  let ended = "";
  const end = SSticker.endRound.bind(SSticker);
  SSticker.endRound = (r: string) => void (ended = r);
  // The Nar'Sie rune calls her through
  world.spawn("/obj/singularity/narsie/large/cult", here);
  const her = narsie.cultNarsie as any;
  assert.ok(her && her.isType("/obj/singularity/narsie/large/cult"), "she has risen");
  const team = cultTeamOf(cultist)!;
  assert.ok(team.summonObjective()!.summoned, "the summon objective is done");
  assert.equal(team.bloodTarget, her, "the cult's blood target");
  // She moves, and doesn't stop for walls
  const before = her.getTurf();
  her.process();
  her.moveSelf = 1;
  her.move(1);
  assert.notEqual(her.getTurf(), before, "she moves");
  // The timeline runs (sped up in tests): delta, lockdown, then the end
  // The ending waits for the cinematic (about 14 seconds in)
  for (let i = 0; i < 1000 && !ended; i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(SSshuttle.lockdown && SSshuttle.hostileEnvironments.has(her), "the shuttle is locked down");
  assert.ok(ended.includes("cult wins"), `the round ended: ${ended}`);
  SSticker.endRound = end;
  her.qdel();
  assert.equal(narsie.cultNarsie, null);
});
