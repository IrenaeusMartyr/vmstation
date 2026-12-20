// Gibbing (living/death.dm, carbon/death.dm, human/death.dm and the others) and the gibs it leaves
// (gibspawner.dm, cleanable/humans.dm, robots.dm, rot.dm): the bursting animation, organs spilling and limbs flying,
// the spawner's gib kinds with the mob's blood, a mob inside bursting out, what was worn lost with the body, robot
// debris, butchering results from animals, slimes leaving nothing, gibs and corpses rotting into miasma
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("gibbing", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { forensics } = await import("../src/game/forensics");
  const { MIASMA_CORPSE_MOLES } = await import("../src/game/components/rot");
  const { returnAir } = await import("../src/game/atmos/air");
  const { Stat } = await import("../src/engine/mob");
  const G = await import("../src/game/effects/gibs");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const near = (type: string) => [...world.inRange(floor, 8)].filter((a: any) => a.isType?.(type) && !a.destroyed);

  // A human: the animation, limbs flung about, only the chest's organs loose, human gibs with their blood
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.dnaUE = "ABCDEF";
  h.bloodType = "AB-";
  const suit = world.spawn<any>("/obj/item/clothing/under/color/grey", floor);
  h.equipToSlot(suit, "w_uniform", true);
  const shoes = world.spawn<any>("/obj/item/clothing/shoes/sneakers/black", floor);
  h.equipToSlot(shoes, "shoes", true);
  const mouse = world.spawn<any>("/mob/living/simple_animal/mouse", h);
  const heard: string[] = [];
  const witness = world.spawn<any>("/mob/living/carbon/human", floor);
  witness.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {}, sendFx: () => {} };
  witness.toChat = (m: string) => heard.push(m);
  const heart = h.contents.find((c: any) => c.isType("/obj/item/organ/heart"));
  const brain = h.contents.find((c: any) => c.isType("/obj/item/organ/brain"));
  h.gib();
  assert.ok(h.destroyed);
  assert.equal(mouse.loc, floor, "the mouse bursts out");
  assert.ok(heard.some((m) => m.includes("bursts out of")));
  assert.equal(near("/obj/effect/temp_visual/gib_animation").length, 1, "the animation");
  assert.ok(heart.loc?.isTurf?.() && !heart.destroyed, "the heart spills");
  assert.ok(brain.loc?.isType?.("/obj/item/bodypart/head"), "the brain goes with the head");
  assert.equal(near("/obj/item/bodypart").length, 5, "head, arms and legs fly");
  assert.ok(!near("/obj/item/bodypart/chest").length, "the chest is lost with the body");
  assert.ok(suit.destroyed, "the jumpsuit goes with the body");
  assert.ok(!shoes.destroyed && shoes.loc?.isTurf?.(), "the shoes fall off with the legs");
  const gibs = near("/obj/effect/decal/cleanable/blood/gibs");
  // spawn_gibs(no_bodyparts): with real limbs flying, the gibs are the bodypartless kind
  assert.equal(gibs.length, 6, "the bodypartless spawner's six gibs");
  assert.ok(gibs.some((g: any) => g.isType("/obj/effect/decal/cleanable/blood/gibs/torso")));
  assert.equal(forensics(gibs[0]).bloodDNA.get("ABCDEF"), "AB-", "with the blood");
  assert.equal((gibs[0] as any).reagents.total, 5, "liquid gibs");

  // Without its bodyparts every organ spills, and the gibs include limbs
  for (const g of gibs) g.qdel();
  const h2 = world.spawn<any>("/mob/living/carbon/human", floor);
  h2.lying = 90;
  const brain2 = h2.contents.find((c: any) => c.isType("/obj/item/organ/brain"));
  h2.gib(false, false, true);
  assert.equal(near("/obj/effect/temp_visual/gib_animation").length, 1, "no animation for a body already down");
  assert.ok(brain2.loc?.isTurf?.(), "the brain spills");
  assert.equal(near("/obj/effect/decal/cleanable/blood/gibs").length, 7);
  assert.equal(near("/obj/effect/decal/cleanable/blood/gibs/limb").length, 1);

  // A cyborg leaves robot debris with oil on it
  const borg = world.spawn<any>("/mob/living/silicon/robot", floor);
  borg.gib();
  const debris = near("/obj/effect/decal/cleanable/robot_debris");
  assert.ok(debris.length >= 5);
  assert.equal(forensics(debris[0]).bloodDNA.get("MOTOR OIL"), "SAE 5W-30");

  // A carp drops its meat; a slime leaves nothing
  const carp = world.spawn<any>("/mob/living/simple_animal/hostile/carp", floor);
  carp.gib();
  assert.equal(near("/obj/item/reagent_containers/food/snacks/carpmeat").length, 2);
  const generic = near("/obj/effect/decal/cleanable/blood/gibs").length;
  const slime = world.spawn<any>("/mob/living/simple_animal/slime", floor);
  slime.gib();
  assert.ok(slime.destroyed);
  assert.equal(near("/obj/effect/decal/cleanable/blood/gibs").length, generic, "no gibs from a slime");

  // Gibs rot
  const g = world.spawn<any>("/obj/effect/decal/cleanable/blood/gibs", floor);
  assert.ok(g instanceof G.BloodGibs);
  g.startRotting();
  assert.equal(g.name, "rotting gibs");
  const rotter = world.spawn<any>("/obj/effect/decal/cleanable/blood/gibs/old", floor);
  assert.ok(rotter.iconState.endsWith("-old"));
  assert.ok(forensics(rotter).bloodDNA.has("Non-human DNA"));

  // A corpse rots after two minutes, not before
  const corpse = world.spawn<any>("/mob/living/carbon/human", floor);
  corpse.death();
  assert.equal(corpse.stat, Stat.Dead);
  corpse.life(2);
  const air = returnAir(floor);
  const before = air.get("miasma");
  const rot = (await import("../src/controllers/subsystems")).SSprocessing;
  const corpseRot = [...rot.processing].find((r: any) => r.corpse === corpse) as any;
  assert.ok(corpseRot, "the corpse rots");
  corpseRot.process();
  assert.equal(air.get("miasma"), before, "not yet");
  corpse.timeOfDeath = world.time - 3 * 60_000;
  corpseRot.process();
  assert.ok(Math.abs(air.get("miasma") - before - MIASMA_CORPSE_MOLES) < 1e-6, "miasma");
});
