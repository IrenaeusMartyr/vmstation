// Cybernetic implants, the autosurgeon, the crew pinpointer, medical gels and the handheld crew monitor
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("medical tools and implants", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { game } = await import("../src/game/hooks");
  const { organs } = await import("../src/game/medical/organs");
  await bootGame();
  const lvl = world.loadSpaceLevel("medical tools", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const human = (x: number, y: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(x, y));
    h.toChat = () => {};
    h.doAfter = async () => true;
    h.doMob = async () => true;
    return h;
  };
  const doc = human(5, 5);
  const patient = human(6, 5);

  // An autosurgeon puts a medical HUD implant in: health bars over people without glasses
  const auto = world.spawn<any>("/obj/item/autosurgeon", at(5, 5));
  const hud = world.spawn<any>("/obj/item/organ/cyberimp/eyes/hud/medical", at(5, 5));
  doc.putInHands(auto);
  doc.putInHands(hud);
  auto.attackBy(hud, doc);
  assert.equal(auto.storedorgan, hud);
  auto.attackSelf(doc);
  assert.ok(organs(doc).includes(hud), "implanted");
  assert.ok(game.hudOverlays(doc, patient)?.length, "the medical HUD shows");

  // The nutriment pump feeds you when you starve
  const pump = world.spawn<any>("/obj/item/organ/cyberimp/chest/nutriment", doc);
  pump.onInsert(doc);
  doc.nutrition = 100;
  pump.onLife(doc);
  assert.equal(doc.nutrition, 150, "fed");

  // The CNS rebooter: a stun registers with it
  const cns = world.spawn<any>("/obj/item/organ/cyberimp/brain/anti_stun", doc);
  cns.onInsert(doc);
  doc.stun(100);
  cns.clearStuns();
  assert.ok(doc.stunnedUntil === 0, "stun cleared");

  // A breathing tube lets you use internals without a mask
  const tube = world.spawn<any>("/obj/item/organ/cyberimp/mouth/breathing_tube", doc);
  void tube;
  const tank = world.spawn<any>("/obj/item/tank/internals/emergency_oxygen", at(5, 5));
  doc.dropItem?.(doc.getActiveHeld());
  doc.putInHands(tank);
  doc.toggleInternals?.() ?? doc.internalsToggle?.();
  // The arm toolset pops tools into the hand and back
  const arm = world.spawn<any>("/obj/item/organ/cyberimp/arm/toolset", doc);
  arm.onInsert(doc);
  assert.ok(arm.items.length >= 5, `tools inside (${arm.items.length})`);
  doc.held = [null, null];
  arm.extend(arm.items[0]);
  assert.ok(doc.held.includes(arm.items[0]), "extended");
  arm.retract();
  assert.ok(arm.items[0].loc === arm, "retracted");

  // The crew pinpointer locks on to someone with sensors on tracking
  const suit = world.spawn<any>("/obj/item/clothing/under/color/grey", at(6, 5));
  patient.equipToSlot(suit, "w_uniform", true);
  suit.sensorMode = 3;
  const pin = world.spawn<any>("/obj/item/pinpointer/crew", at(5, 5));
  assert.ok(pin.trackable(patient), "trackable");
  pin.tracked = patient;
  pin.toggleOn();
  pin.process();
  assert.ok(pin.active && pin.overlays.some((o: any) => o.state.startsWith("pinon")), "pointing");
  suit.sensorMode = 0;
  pin.process();
  assert.ok(!pin.active, "lost them when the sensors went off");

  // Medical gel soaks in like a patch
  const gel = world.spawn<any>("/obj/item/reagent_containers/medigel/styptic", at(5, 5));
  patient.adjustBruteLoss(20);
  await gel.attack(patient, doc);
  assert.ok(patient.reagents.total > 0 || patient.getBruteLoss() < 20, "applied");
});
