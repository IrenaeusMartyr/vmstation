// The map helpers and spawners beyond the airlocks' (mapping_helpers.dm, effects/spawners), and the small items whose
// only code is an override of their parent's
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.VMSTATION_ENV = "testing";

test("mapping helpers, spawners and small overrides", async () => {
  const { bootGame } = await import("../src/game");
  bootGame();
  const { world } = await import("../src/engine/world");
  const { organs, ORGAN_FROZEN } = await import("../src/game/medical/organs");
  const { NO_LAVA_GEN } = await import("../src/game/mining/lavaland_gen");
  const { stationNameHooks } = await import("../src/game/station_name");
  assert.ok(stationNameHooks);

  // The station's morgue came with bodies: some organs gone, the rest kept fresh
  const bodies = world.mobs ? [...world.mobs].filter((m) => m.loc?.isType?.("/obj/structure/bodycontainer/morgue")) : [];
  assert.ok(bodies.length >= 2, `bodies in the morgue (${bodies.length})`);
  for (const B of bodies as any[]) {
    assert.equal(B.stat, 3, "dead");
    for (const O of organs(B)) assert.ok(O.organFlags & ORGAN_FROZEN, `${O.name} kept fresh`);
  }
  // The helpers are gone once they've done their work
  assert.ok(![...world.atoms.values()].some((a) => !a.destroyed && (a.isType("/obj/effect/mapping_helpers") || a.isType("/obj/effect/baseturf_helper"))), "no helpers left");

  const z = world.loadSpaceLevel("extras", "space", 40, 40, []);
  for (let x = 2; x <= 30; x++) for (let y = 2; y <= 30; y++) world.changeTurf(world.turfAt(x, y, z.z)!, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, z.z)!;
  const count = (t: any, path: string) => t.contents.filter((c: any) => !c.destroyed && c.isType(path)).length;

  // No lava
  world.spawn("/obj/effect/mapping_helpers/no_lava", at(3, 3));
  assert.ok(NO_LAVA_GEN.has(`3,3,${z.z}`));

  // What lies under an area
  const helper = world.spawn<any>("/obj/effect/baseturf_helper/asteroid/airless", at(4, 4));
  helper.lateInitialize();
  const under = [at(5, 5).baseturfs].flat();
  assert.ok(under.includes("/turf/open/floor/plating/asteroid/airless"), under.join());
  assert.ok(!under.some((t: string) => t.startsWith("/turf/open/space")), under.join());

  // Spawners
  world.spawn("/obj/effect/spawner/bundle/costume/chicken", at(6, 6));
  for (const p of ["/obj/item/clothing/suit/chickensuit", "/obj/item/clothing/head/chicken", "/obj/item/reagent_containers/food/snacks/egg"]) assert.equal(count(at(6, 6), p), 1, p);
  world.spawn("/obj/effect/spawner/lootdrop/costume", at(7, 7));
  assert.ok(count(at(7, 7), "/obj/item") >= 1, "a costume");
  world.spawn("/obj/effect/spawner/lootdrop/three_course_meal", at(8, 8));
  assert.equal(count(at(8, 8), "/obj/item/reagent_containers/food/snacks"), 3, "three courses");
  assert.equal(count(at(8, 8), "/obj/item/reagent_containers/food/snacks/soup"), 1);
  assert.equal(count(at(8, 8), "/obj/item/reagent_containers/food/snacks/salad"), 1);
  world.spawn("/obj/effect/spawner/trap", at(9, 9));
  assert.equal(count(at(9, 9), "/obj/structure/trap"), 1);

  // A birthday, whatever the day
  world.spawn("/obj/structure/table/reinforced", at(10, 10));
  world.spawn("/obj/effect/mapping_helpers/ianbirthday/admin", at(11, 11));
  assert.equal(count(at(10, 10), "/obj/item/reagent_containers/food/snacks/store/cake/birthday"), 1, "cake");
  assert.equal(count(at(12, 12), "/obj/effect/decal/cleanable/confetti"), 1, "confetti");
  assert.equal([...world.atoms.values()].filter((a) => a.z === z.z && !a.destroyed && a.isType("/obj/item/toy/balloon")).length, 8, "two clusters of four balloons");

  // An iced abductor is still in there
  world.spawn<any>("/obj/structure/fluff/iced_abductor", at(13, 13)).qdel();
  assert.equal(count(at(13, 13), "/obj/effect/mob_spawn/human/abductor"), 1);

  // Punji sticks go through shoes
  const H = world.spawn<any>("/mob/living/carbon/human", at(15, 15));
  H.equipToSlot?.(world.spawn("/obj/item/clothing/shoes/jackboots", at(15, 15)), "shoes");
  world.spawn("/obj/structure/punji_sticks", at(16, 15));
  H.forceMove(at(16, 15));
  assert.ok(H.getBruteLoss() > 0, "stabbed in the foot");

  // Small overrides
  const paper = world.spawn("/obj/item/paper/construction", at(17, 17));
  assert.ok(paper.color, "coloured");
  assert.equal(world.spawn("/obj/item/reagent_containers/food/drinks/soda_cans/lemon_lime", at(17, 17)).name, "lemon-lime soda");
  const blade = world.spawn<any>("/obj/item/nullrod/claymore/multiverse", at(17, 17));
  const forces = new Set<number>();
  for (let i = 0; i < 20; i++) {
    const victim = world.spawn<any>("/mob/living/carbon/monkey", at(18, 18));
    blade.attack(victim, H);
    forces.add(blade.force);
    victim.qdel();
  }
  assert.ok(forces.size > 3, "its sharpness fluctuates");
  const labeler = world.spawn<any>("/obj/item/hand_labeler/borg", at(19, 19));
  const borg = world.spawn<any>("/mob/living/silicon/robot", at(19, 20));
  labeler.mode = true;
  labeler.label = "x";
  const before = borg.cell.charge;
  labeler.afterAttack(paper, borg, true);
  assert.equal(labeler.labelsLeft, 30);
  assert.equal(before - borg.cell.charge, 50, "fifty a label");
});
