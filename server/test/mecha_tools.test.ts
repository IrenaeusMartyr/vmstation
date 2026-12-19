// Exosuit medical and utility equipment, and the handheld medical beam
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("mech medical and utility tools", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSobj } = await import("../src/controllers/subsystems");
  await bootGame();
  const lvl = world.loadSpaceLevel("mech tools test", "space", 30, 30, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(10, 10));
  h.doAfter = async () => true;
  h.doMob = async () => true;
  h.toChat = () => {};
  h.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {}, setMousePointer: () => {}, closeWindow: () => {}, send: () => {} };
  const give = (path: string) => {
    const i = world.spawn<any>(path, at(10, 10));
    h.dropItem?.(h.getActiveHeld());
    h.putInHands(i);
    return i;
  };

  const ody = world.spawn<any>("/obj/mecha/medical/odysseus", at(10, 10));
  const sleeper = give("/obj/item/mecha_parts/mecha_equipment/medical/sleeper");
  await ody.attackBy(sleeper, h);
  const sg = give("/obj/item/mecha_parts/mecha_equipment/medical/syringe_gun");
  await ody.attackBy(sg, h);
  assert.equal(ody.equipment.length, 2, "medical gear on the odysseus");
  const ripley = world.spawn<any>("/obj/mecha/working/ripley", at(20, 20));
  const sl2 = give("/obj/item/mecha_parts/mecha_equipment/medical/sleeper");
  await ripley.attackBy(sl2, h);
  assert.ok(!ripley.equipment.includes(sl2), "medical gear only fits medical mechs");

  await ody.mouseDrop(h, h);
  ody.dir = 1;
  ody.selected = sleeper;
  const patient = world.spawn<any>("/mob/living/carbon/human", at(10, 11));
  patient.adjustOxyLoss(20);
  await ody.clickAction(patient, ody.occupant);
  assert.equal(sleeper.patient, patient, "patient loaded");
  const oxy = patient.oxyLoss;
  sleeper.process();
  assert.ok(patient.oxyLoss < oxy, "stabilised");
  assert.ok(patient.reagents.amount("/datum/reagent/medicine/epinephrine") >= 5, "epinephrine");
  // Synthesise (the second known reagent, from the syringe gun's form) and inject from its reserve
  await sg.topic(h, { select_reagents: "1", reagent_2: "/datum/reagent/medicine/charcoal" });
  sg.process();
  assert.ok(sg.reagents.amount("/datum/reagent/medicine/charcoal") > 0, "synthesised");
  const charcoal = sg.reagents.list.find((r: any) => r.type === "/datum/reagent/medicine/charcoal");
  await sleeper.topic(h, { inject: String(charcoal.id) });
  assert.ok(patient.reagents.amount("/datum/reagent/medicine/charcoal") > 0, "injected");
  await sleeper.topic(h, { eject: "1" });
  assert.ok(patient.loc?.isTurf(), "ejected");
  ody.goOut();

  // The handheld medical beam heals whoever it's locked on to
  h.forceMove(at(4, 4));
  const gun = world.spawn<any>("/obj/item/gun/medbeam", at(4, 4));
  h.dropItem?.(h.getActiveHeld());
  h.putInHands(gun);
  const hurt = world.spawn<any>("/mob/living/carbon/human", at(7, 4));
  hurt.adjustBruteLoss(30);
  gun.fireAt(hurt);
  assert.equal(gun.currentTarget, hurt);
  gun.lastCheck = -100;
  gun.process();
  assert.ok(hurt.getBruteLoss() < 30, "healed by the beam");

  // Repair droid, tesla relay and generator on a ripley
  const rd = world.spawn<any>("/obj/item/mecha_parts/mecha_equipment/repair_droid", at(20, 20));
  rd.attach(ripley);
  ripley.objIntegrity -= 20;
  await rd.topic(h, { toggle_repairs: "1" });
  const before = ripley.objIntegrity;
  rd.process();
  assert.ok(ripley.objIntegrity > before, "droid repairing");
  assert.ok(ripley.addedOverlays.some((o: any) => o.state === "repair_droid_a"), "droid shows on the mech");
  const gen = world.spawn<any>("/obj/item/mecha_parts/mecha_equipment/generator", at(20, 20));
  gen.attach(ripley);
  const plasma = world.spawn<any>("/obj/item/stack/sheet/mineral/plasma", at(20, 20));
  plasma.amount = 5;
  gen.loadFuel(plasma);
  assert.ok(gen.fuel.amount > 0, "fuelled");
  ripley.cell.charge = 0;
  await gen.topic(h, { toggle: "1" });
  gen.process();
  assert.ok(ripley.cell.charge > 0, "generator charging");
  void SSobj;
});
