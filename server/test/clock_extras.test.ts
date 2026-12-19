// Soul vessels, the soothing sleeper and the ratvarian camera observer
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("clockwork extras", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const cc = await import("../src/game/antag/clockcult");
  const ex = await import("../src/game/antag/clock_extras");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const human = (dx: number, userkey: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    h.userkey = userkey;
    h.doAfter = async () => true;
    h.doMob = async () => true;
    return h;
  };
  const s = human(0, "servant");
  cc.addServant(s, true);

  // A soul vessel claims the mind of a fallen heretic
  const vessel = world.spawn<any>("/obj/item/mmi/posibrain/soul_vessel", at(0));
  const heretic = human(1, "heretic");
  heretic.paralyze(100);
  heretic.unconscious(100);
  assert.ok(vessel.attack(heretic, s));
  assert.equal(vessel.brainmob.userkey, "heretic", "the mind is trapped");
  assert.ok(vessel.brainmob.name.startsWith("Slave "), "named a slave");
  assert.equal(heretic.stat, Stat.Dead);
  // Non-servants can't use one
  const crew = human(2, "crew");
  vessel.brainmob.userkey = null;
  vessel.attackSelf(crew);
  assert.ok(!vessel.searching, "nothing happens");

  // The soothing sleeper spends vitality to heal
  const sleeper = world.spawn<any>("/obj/machinery/sleeper/clockwork", at(3));
  const patient = human(3, "patient");
  patient.adjustBruteLoss(30);
  sleeper.closeMachine(patient);
  cc.clockState.vitality = 50;
  for (let i = 0; i < 4; i++) sleeper.process(2);
  assert.ok(patient.getBruteLoss() < 30 && cc.clockState.vitality < 50, "healed with vitality");

  // The camera observer warps a servant from Reebe to where the eye looks
  cc.loadReebe();
  const spawn = cc.clockState.servantSpawns[0];
  const cam = world.spawn<any>("/obj/machinery/computer/camera_advanced/ratvar", spawn);
  const crewSaid: string[] = [];
  const crewChat = crew.toChat;
  crew.toChat = (m: string) => crewSaid.push(m);
  crew.forceMove(spawn);
  cam.attackHand(crew);
  assert.equal(cam.currentUser, null, "heretics can't use it");
  assert.ok(crewSaid.some((m) => m.includes("keys are in a language foreign to you")));
  crew.toChat = crewChat;
  s.forceMove(spawn);
  cam.attackHand(s);
  assert.ok(s.eye && s.eye === cam.eyeobj, "looking through the observer");
  assert.ok(cam.eyeobj.visibleIcon && cam.eyeobj.iconState === "generic_camera");
  assert.ok(s.actions.some((a: any) => a.id === "camera_jump") && s.actions.some((a: any) => a.id === "ratvarcam_warp"));
  cam.eyeobj.setEyeLoc(at(1));
  cc.clockState.servantsActive = true;
  const { prompts } = await import("../src/game/input");
  prompts.alert = async () => "Warp";
  await cam.warp(s);
  assert.equal(s.getTurf(), at(1), "warped down");
  assert.equal(s.eye, null, "and back in their own eyes");
  void ex;
});
