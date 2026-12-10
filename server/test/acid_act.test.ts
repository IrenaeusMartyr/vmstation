// acid_act() down the type tree (atoms.dm, turf.dm, alien_acid.dm, living_defense.dm, monkey_defense.dm,
// human_defense.dm): a splash leaves a puddle of acid on the floor, xenomorph acid brings a wall down, clothes take
// the acid for the body under them, bare skin burns, aliens are immune, remains dissolve
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("acid_act", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor/plasteel") && !t.contents.length;
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (free(t) && free(world.turfAt(t!.x + 1, t!.y, t!.z))) { here = t; break; }
  assert.ok(here);
  const next = world.turfAt(here.x + 1, here.y, here.z) as any;

  // A floor splash leaves acid; a second tops it up (from the acid's level var, as the original has it)
  here.acidAct(10, 10);
  const puddle = here.contents.find((c: any) => c.isType("/obj/effect/acid")) as any;
  assert.ok(puddle && !puddle.isType("/obj/effect/acid/alien"), "a puddle of acid");
  assert.equal(puddle.acidLevel, 100);
  here.acidAct(10, 10);
  assert.equal(puddle.acidLevel, puddle.level + 100);
  assert.equal(here.contents.filter((c: any) => c.isType("/obj/effect/acid")).length, 1, "topped up, not doubled");
  puddle.qdel();

  // Xenomorph acid on a wall brings it down once its strength is spent
  const wall = next.changeTurf("/turf/closed/wall");
  wall.acidAct(200, 100);
  const xacid = wall.contents.find((c: any) => c.isType("/obj/effect/acid/alien")) as any;
  assert.ok(xacid, "alien acid");
  for (let i = 0; i < 40 && !xacid.destroyed; i++) xacid.process();
  assert.ok(!world.turfAt(next.x, next.y, next.z)!.isType("/turf/closed/wall"), "the wall collapses");
  // A reinforced wall only ever takes weak acid
  const rwall = world.turfAt(next.x, next.y, next.z)!.changeTurf("/turf/closed/wall/r_wall") as any;
  rwall.acidAct(200, 100);
  assert.ok(!rwall.contents.some((c: any) => c.isType("/obj/effect/acid/alien")), "capped below alien strength");
  for (const c of [...rwall.contents]) c.qdel();
  rwall.changeTurf("/turf/open/floor/plasteel");

  // A human: the jumpsuit takes it for the chest, bare arms burn
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.toChat = () => {};
  const suit = world.spawn<any>("/obj/item/clothing/under/color/grey", null);
  h.equipToSlot(suit, "w_uniform", true);
  assert.equal(h.slots.w_uniform, suit);
  h.acidAct(10, 10, "chest");
  assert.ok(suit.acidLevel > 0, "the jumpsuit is eaten");
  assert.equal(h.getFireLoss(), 0, "the chest is spared");
  h.slots.w_uniform = null;
  h.acidAct(10, 10, "l_arm");
  assert.ok(h.getFireLoss() > 0, "bare arms burn");
  h.qdel();

  // Simple mobs: a limb's worth of brute; aliens: immune
  const corgi = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", here);
  const hp = corgi.health;
  assert.equal(corgi.acidAct(10, 5), true);
  assert.equal(corgi.health, hp - 5);
  corgi.qdel();
  const alien = world.spawn<any>("/mob/living/carbon/alien/humanoid/drone", here);
  assert.equal(alien.acidAct(10, 10), false);
  alien.qdel();

  // A monkey with nothing on its head burns
  const monkey = world.spawn<any>("/mob/living/carbon/monkey", here);
  monkey.acidAct(10, 10);
  assert.ok(monkey.getBruteLoss() > 0);
  monkey.qdel();

  // Remains dissolve into glowing goop
  const bones = world.spawn<any>("/obj/effect/decal/remains/human", here);
  bones.acidAct(10, 10);
  assert.ok(bones.destroyed);
  assert.ok(here.contents.some((c: any) => c.isType("/obj/effect/decal/cleanable/greenglow")));
});
