// silicon_defense.dm: bare hands, claws, teeth and bites on cyborgs and the AI
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("bare-handed attacks on silicons", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  await bootGame();
  const level = world.loadSpaceLevel("silicon defense", "space", 20, 20, []);
  for (const t of level.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, level.z) as any;
  const human = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  const borg = world.spawn<any>("/mob/living/silicon/robot", at(6, 5));
  const seen: string[] = [];
  for (const m of [human, borg]) m.visibleMessage = (text: string) => seen.push(text);

  human.intent = Intent.Help;
  human.unarmedAttack(borg, true);
  assert.ok(seen.pop()?.includes("pets"), "petted");

  human.intent = Intent.Harm;
  human.unarmedAttack(borg, true);
  assert.ok(seen.pop()?.includes("doesn't leave a dent"), "punched");
  assert.equal(borg.getBruteLoss(), 0, "without a dent");

  human.intent = Intent.Grab;
  human.unarmedAttack(borg, true);
  assert.equal(human.pulling, borg, "pulled");
  human.unarmedAttack(borg, true);
  assert.equal(human.grabState, 0, "but never grabbed any harder");

  const carp = world.spawn<any>("/mob/living/simple_animal/hostile/carp", at(6, 6));
  borg.attackAnimal(carp);
  const bite = borg.getBruteLoss();
  assert.ok(bite >= carp.meleeDamageLower && bite <= carp.meleeDamageUpper, "an animal's bite dents it");
  assert.equal(borg.getEarProtection(), 2);
});
