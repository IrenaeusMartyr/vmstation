// Exosuit models: ripley plating and hold, gygax overload, durand grid, phazon phasing, loaded variants, odysseus HUD
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("mech models", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { game } = await import("../src/game/hooks");
  await bootGame();
  const lvl = world.loadSpaceLevel("mech models test", "space", 30, 30, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.doAfter = async () => true;
  h.doMob = async () => true;
  h.toChat = () => {};
  h.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {}, setMousePointer: () => {}, closeWindow: () => {}, send: () => {} };

  // Ripley: goliath plates
  const rip = world.spawn<any>("/obj/mecha/working/ripley", at(5, 5));
  const hide = world.spawn<any>("/obj/item/stack/sheet/animalhide/goliath_hide", at(5, 5));
  hide.amount = 3;
  h.putInHands(hide);
  const melee = rip.armor?.melee ?? 0;
  hide.meleeAttackChain(h, rip);
  assert.equal(rip.hidePlates, 1);
  assert.equal(rip.armor.melee, melee + 10, "armoured");
  assert.ok(rip.addedOverlays.some((o: any) => o.state === "ripley-g-open"), "plates show");

  // Gygax: leg overload
  const gyg = world.spawn<any>("/obj/mecha/combat/gygax", at(10, 10));
  h.forceMove(at(10, 9));
  await gyg.mouseDrop(h, h);
  const button = (name: string) => h.actions.find((a: any) => a.name === name);
  assert.ok(button("Toggle leg actuators overload"), "overload button");
  button("Toggle leg actuators overload").use(h);
  assert.ok(gyg.legOverloadMode && gyg.bumpsmash, "overloaded");
  gyg.goOut();

  // Durand: the grid blocks hits from the front, not behind
  const dur = world.spawn<any>("/obj/mecha/combat/durand", at(15, 15));
  h.forceMove(at(15, 14));
  await dur.mouseDrop(h, h);
  dur.dir = 1;
  button("Toggle an energy shield that blocks all attacks from the faced direction at a heavy power cost.").use(h);
  await passTime(1200);
  assert.ok(dur.defenseMode, "grid up");
  // prehit() checks from the Durand's own tile, so every projectile meets the shield while it's up
  assert.equal(dur.projectilePrehit(), dur.shield, "shots meet the shield");
  // ...but a melee attacker behind it isn't covered
  const hp = dur.objIntegrity;
  const behind = world.spawn<any>("/mob/living/carbon/human", at(15, 14));
  dur.deflectChance = 0;
  dur.attackGeneric(behind, 20, "brute", "melee", false);
  assert.ok(dur.objIntegrity < hp, "a blow from behind lands");
  dur.goOut();

  // Phazon: phasing through a wall
  const ph = world.spawn<any>("/obj/mecha/combat/phazon", at(20, 5));
  world.changeTurf(at(20, 6), "/turf/closed/wall");
  h.forceMove(at(20, 4));
  await ph.mouseDrop(h, h);
  button("Toggle Phasing").use(h);
  assert.ok(ph.phasing);
  ph.dir = 1;
  ph.canMove = -1;
  h.relayMove(1);
  assert.equal(ph.y, 6, "phased into the wall tile");
  ph.goOut();

  // Loaded variants come armed
  const mar = world.spawn<any>("/obj/mecha/combat/marauder/loaded", at(25, 25));
  assert.ok(mar.equipment.length >= 4, "loaded marauder");
  const rack = mar.equipment.find((x: any) => x.isType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/missile_rack"));
  assert.ok(rack, "missile rack");

  // Odysseus pilots see the medical HUD
  const ody = world.spawn<any>("/obj/mecha/medical/odysseus", at(3, 20));
  h.forceMove(at(3, 21));
  await ody.mouseDrop(h, h);
  const patient = world.spawn<any>("/mob/living/carbon/human", at(4, 20));
  const ov = game.hudOverlays(h, patient) ?? [];
  assert.ok(ov.some((o: any) => o.state.startsWith("hudhealth")), "medical HUD in the odysseus");
});
