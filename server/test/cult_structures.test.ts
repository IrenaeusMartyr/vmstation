// Cult structures (cult_structures.dm), runed metal, the runed girder and the engraved floor
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cult structures", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { makeCultist } = await import("../src/game/antag/cult");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const cultist = world.spawn<any>("/mob/living/carbon/human", at(0));
  cultist.client = stub();
  cultist.doAfter = async () => true;
  cultist.doMob = async () => true;
  makeCultist(cultist);
  const crew = world.spawn<any>("/mob/living/carbon/human", at(0));
  crew.client = stub();

  // Runed metal: only the faithful can work it
  const metal = world.spawn<any>("/obj/item/stack/sheet/runed_metal", at(0), { amount: 10 });
  assert.ok(metal.recipes.some((r: any) => r?.title === "altar"));
  crew.putInHands(metal);
  let opened = false;
  crew.client = new Proxy({}, { get: (_t, k) => (k === "openWindow" ? () => (opened = true) : () => {}) });
  metal.attackSelf(crew);
  assert.equal(opened, false, "crew can't work it");
  crew.dropItem(metal);
  cultist.putInHands(metal);
  cultist.forceMove(at(1));
  assert.ok(cultist.holds(metal), "holding the metal");
  assert.ok(metal.veilWeak(cultist), "the veil is weak");
  await metal.make(cultist, null, metal.recipes.findIndex((r: any) => r?.title === "altar") + 1, 1);
  const altar = at(1).contents.find((c: any) => c.isType("/obj/structure/destructible/cult/talisman"));
  assert.ok(altar && metal.amount === 7, "an altar for three sheets");

  // The altar hands out a whetstone, then needs time to recover
  altar.make(cultist, "whetstone");
  assert.ok(at(1).contents.some((c: any) => c.isType("/obj/item/sharpener/cult")), "whetstone");
  altar.make(cultist, "unholy");
  assert.ok(!at(1).contents.some((c: any) => c.isType("/obj/item/reagent_containers/glass/beaker/unholywater")), "on cooldown");

  // Unanchored with the dagger, it won't work
  const dagger = world.spawn<any>("/obj/item/melee/cultblade/dagger", at(1));
  altar.cooldownUntil = 0;
  altar.attackBy(dagger, cultist);
  assert.equal(altar.anchored, false);
  altar.make(cultist, "unholy");
  assert.ok(!at(1).contents.some((c: any) => c.isType("/obj/item/reagent_containers/glass/beaker/unholywater")), "needs anchoring");
  altar.attackBy(dagger, cultist);

  // Concealed and revealed
  altar.conceal();
  assert.ok(altar.invisibility > 0 && !altar.density);
  altar.reveal();
  assert.ok(!altar.invisibility && altar.density);

  // Artificers repair cult structures
  altar.takeDamage(20);
  const art = world.spawn<any>("/mob/living/simple_animal/hostile/construct/builder", at(2));
  const before = altar.objIntegrity;
  art.unarmedAttack(altar, true);
  assert.equal(altar.objIntegrity, before + 5, "repaired");

  // A pylon heals the faithful and engraves the floor
  const pylon = world.spawn<any>("/obj/structure/destructible/cult/pylon", at(3));
  cultist.adjustBruteLoss(10);
  const b = cultist.getBruteLoss();
  pylon.heal();
  assert.equal(cultist.getBruteLoss(), b - 1, "healed");
  const count = () => [...world.turfsInRange(at(3), 5)].filter((t: any) => t.isType("/turf/open/floor/engine/cult")).length;
  const n0 = count();
  pylon.corrupt();
  const engraved = [...world.turfsInRange(at(3), 5)].filter((t: any) => t.isType("/turf/open/floor/engine/cult"));
  assert.equal(engraved.length, n0 + 1, "another tile engraved");
  const floor: any = engraved[0];
  assert.ok(floor.realappearance?.isType("/obj/effect/clockwork/overlay/floor/bloodcult") && floor.realappearance.loc === floor, "drawn with the cult's markings");
  floor.conceal();
  assert.equal(floor.realappearance.alpha, 0, "hidden");
  floor.reveal();
  assert.equal(floor.realappearance.alpha, 255, "and shown again");

  // A runed girder becomes a runed wall
  const girder = world.spawn<any>("/obj/structure/girder/cult", at(4));
  await girder.attackBy(metal, cultist);
  assert.ok(at(4).isType("/turf/closed/wall/mineral/cult"), "a runed wall");
});
