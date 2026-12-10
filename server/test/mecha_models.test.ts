// Exosuit models: ripley plating and hold, gygax overload, durand grid, phazon phasing, loaded variants, odysseus HUD
import { test } from "node:test";
import assert from "node:assert";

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
  h.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {} };

  // Ripley: goliath plates
  const rip = world.spawn<any>("/obj/mecha/working/ripley", at(5, 5));
  const hide = world.spawn<any>("/obj/item/stack/sheet/animalhide/goliath_hide", at(5, 5));
  hide.amount = 3;
  h.putInHands(hide);
  const melee = rip.armor?.melee ?? 0;
  rip.attackBy(hide, h);
  assert.equal(rip.hides, 1);
  assert.equal(rip.armor.melee, melee + 10, "armoured");
  assert.ok(rip.overlays.some((o: any) => o.state === "ripley-g-open"), "plates show");

  // Gygax: leg overload
  const gyg = world.spawn<any>("/obj/mecha/combat/gygax", at(10, 10));
  h.forceMove(at(10, 9));
  await gyg.mouseDrop(h, h);
  assert.ok(h.actions.some((a: any) => a.id === "mech_overload"), "overload button");
  h.useAction("mech_overload");
  assert.ok(gyg.legOverloadMode && gyg.bumpsmash, "overloaded");
  gyg.goOut();

  // Durand: the grid blocks hits from the front, not behind
  const dur = world.spawn<any>("/obj/mecha/combat/durand", at(15, 15));
  h.forceMove(at(15, 14));
  await dur.mouseDrop(h, h);
  dur.dir = 1;
  await dur.toggleDefense();
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(dur.defenseMode, "grid up");
  dur.deflectChance = 0;
  const hp = dur.objIntegrity;
  dur.mechTakeDamage(30, "brute", "bullet", false, 1); // from the north, in front
  assert.equal(dur.objIntegrity, hp, "front hit absorbed");
  dur.mechTakeDamage(30, "brute", "bullet", false, 2); // from behind
  assert.ok(dur.objIntegrity < hp, "back hit lands");
  dur.goOut();

  // Phazon: phasing through a wall
  const ph = world.spawn<any>("/obj/mecha/combat/phazon", at(20, 5));
  world.changeTurf(at(20, 6), "/turf/closed/wall");
  h.forceMove(at(20, 4));
  await ph.mouseDrop(h, h);
  h.useAction("mech_phasing");
  assert.ok(ph.phasing);
  ph.dir = 1;
  ph.canMoveAt = 0;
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
