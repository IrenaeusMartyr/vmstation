// AI piloting: intelliCard uploads, driving, middle-click equipment, carding back out, control beacons and domination
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("mech ai pilot", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("mech ai test", "space", 30, 30, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const client = () => ({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {}, setMousePointer: () => {}, closeWindow: () => {}, send: () => {} });
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.doAfter = async () => true;
  h.doMob = async () => true;
  h.toChat = () => {};
  const give = (path: string) => {
    const i = world.spawn<any>(path, at(5, 5));
    const old = h.getActiveHeld();
    if (old) h.unequip(old);
    h.putInHands(i);
    return i;
  };
  const ai = world.spawn<any>("/mob/living/silicon/ai", at(20, 20));
  ai.client = client();
  ai.userkey = "mechai";
  ai.toChat = () => {};

  // Card the AI, then upload it into an empty ripley
  const card = give("/obj/item/aicard");
  await card.afterAttack(ai, h, true);
  assert.equal(card.ai, ai, "carded");
  const mech = world.spawn<any>("/obj/mecha/working/ripley", at(5, 6));
  await card.afterAttack(mech, h, true);
  assert.equal(mech.occupant, ai, "AI is the pilot");
  assert.equal(ai.loc, mech);
  assert.ok(mech.siliconPilot);
  assert.ok(!ai.actions.some((a: any) => a.name === "Eject From Mech"), "no eject button for an AI");
  assert.ok(ai.actions.some((a: any) => a.name === "Toggle Lights"), "mech buttons on the AI");

  // The keys drive the mech
  mech.dir = 4;
  mech.canMove = -1;
  ai.relayMove(4); // east
  assert.equal(mech.getTurf(), at(6, 6), "AI drove the mech");

  // Carding back out needs maintenance protocols
  await card.afterAttack(mech, h, true);
  assert.equal(mech.occupant, ai, "refused without maintenance");
  mech.state = 1;
  await card.afterAttack(mech, h, true);
  assert.equal(card.ai, ai, "back on the card");
  assert.equal(mech.occupant, null);
  assert.equal(ai.controlledMech, null);
  mech.state = 0;

  // From the core: needs an AI control beacon
  ai.forceMove(at(20, 20));
  ai.controlDisabled = false;
  card.ai = null;
  // The ASSUME DIRECT CONTROL link: AI Topic(), which wants the mech in sight of a camera
  const { cameranet } = await import("../src/game/silicon/cameranet");
  cameranet.checkCameraVis = () => true;
  const aiTakeControl = (m: any, a: any) => a.topic(a, { ai_take_control: String(m.id) });
  aiTakeControl(mech, ai);
  assert.equal(mech.occupant, null, "no beacon, no control");
  const beacon = world.spawn<any>("/obj/item/mecha_parts/mecha_tracking/ai_control", at(6, 5));
  h.forceMove(at(6, 5));
  h.putInHands(beacon);
  await mech.attackBy(beacon, h);
  assert.ok(beacon.loc === mech && mech.trackers.includes(beacon), "beacon installed");
  assert.equal(mech.diagTrackHud, "hudtrackingai");
  aiTakeControl(mech, ai);
  assert.equal(mech.occupant, ai, "took control through the beacon");
  assert.ok(at(20, 20).contents.some((c: any) => c.isType("/obj/structure/AIcore/deactivated")), "left a core behind");

  // Domination: a malf AI throws a human pilot out of any mech
  const ai2 = world.spawn<any>("/mob/living/silicon/ai", at(25, 25));
  ai2.client = client();
  ai2.toChat = () => {};
  ai2.canDominateMechs = true;
  const gyg = world.spawn<any>("/obj/mecha/combat/gygax", at(10, 10));
  const pilot = world.spawn<any>("/mob/living/carbon/human", at(10, 11));
  pilot.client = client();
  pilot.toChat = () => {};
  gyg.movedInside(pilot);
  assert.equal(gyg.occupant, pilot);
  aiTakeControl(gyg, ai2);
  assert.equal(gyg.occupant, ai2, "dominated");
  assert.ok(pilot.loc?.isTurf(), "pilot ejected");
});
