// Abductors (modules/antagonists/abductor): the team on its mothership, the gear, marking and retrieving a specimen,
// the gland and the experimentation machine, the console's supplies, and the vest's disguise
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("abductors", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const A = await import("../src/game/antag/abductor");
  const M = await import("../src/game/antag/abductor_machines");
  const { Gland } = await import("../src/game/antag/abductor_glands");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const stub = () => new Proxy({ roleBans: new Map(), prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  const human = () => {
    const h = world.spawn<any>("/mob/living/carbon/human", floor);
    h.client = stub();
    h.userkey = `userkey${h.id}`;
    h.doAfter = async () => true;
    h.doMob = async () => true;
    return h;
  };
  const agent = human();
  const sci = human();
  const team = A.makeAbductorTeam(agent, sci)!;
  assert.ok(team, "a team");
  assert.equal(sci.speciesId, "abductor");
  assert.equal(sci.realName, `${team.name} Scientist`);
  const consoleM = A.getAbductorConsole(team.teamNumber) as any;
  assert.ok(consoleM && consoleM.pad && consoleM.experiment, "the team's ship");
  assert.equal(sci.z, consoleM.z, "on the mothership");
  assert.ok(agent.slots.wear_suit instanceof A.AbductorVest && consoleM.vest === agent.slots.wear_suit, "the vest is linked");
  assert.ok(consoleM.gizmo instanceof A.AbductorGizmo, "the science tool is linked");
  assert.ok(sci.contents.some((c: any) => c.isType("/obj/item/implant/abductor")), "recall implant");
  assert.ok(sci.hasTrait(A.ABDUCTOR_SCIENTIST_TRAINING) && agent.hasTrait(A.ABDUCTOR_TRAINING));

  // Mark a specimen with the science tool, then retrieve it
  const victim = human();
  const G = consoleM.gizmo;
  sci.forceMove(floor);
  G.forceMove(sci);
  G.attackSelf(sci);
  await G.mark(victim, sci);
  assert.equal(G.marked, victim, "marked");
  consoleM.teleporterRetrieve();
  assert.equal(victim.getTurf(), consoleM.pad.getTurf(), "on the pad");

  // A gland in place of the heart, then the experimentation machine
  const heart = victim.contents.find((c: any) => c.isType("/obj/item/organ/heart"));
  heart.remove(victim);
  const gland = world.spawn<any>("/obj/item/organ/heart/gland/egg", null);
  gland.insertGland(victim, 2);
  assert.ok(gland instanceof Gland && !gland.active, "waits to be started");
  const X = consoleM.experiment as any;
  X.closeMachine(victim);
  assert.equal(X.occupant, victim);
  const res = await X.experiment(victim, 1, sci);
  assert.ok(res.includes("Experiment successful"), res);
  assert.equal(X.points, 1);
  assert.ok(gland.active, "started");
  assert.ok(victim.mind?.hasAntagDatum(A.AbducteeAntag), "an abductee");
  assert.notEqual(victim.z, consoleM.z, "sent home");

  // One credit: a baton costs two, the helmet one
  consoleM.dispense("/obj/item/abductor/baton", 2);
  assert.equal(X.credits, 1, "not enough for a baton");
  consoleM.dispense("/obj/item/clothing/head/helmet/abductor", 1);
  assert.equal(X.credits, 0);
  assert.ok(consoleM.pad.getTurf().contents.some((c: any) => c.isType("/obj/item/clothing/head/helmet/abductor")), "delivered to the pad");

  // The vest's disguise
  consoleM.addSnapshot(victim);
  assert.ok(consoleM.disguises.has(victim.name));
  // SelectDisguise(): the radial of scanned specimens
  const { prompts } = await import("../src/game/input");
  const radial = prompts.radial;
  prompts.radial = async (_u: any, _a: any, choices: any[]) => choices[0].key;
  await consoleM.selectDisguise(agent, true);
  prompts.radial = radial;
  agent.slots.wear_suit.activateStealth();
  assert.equal(agent.name, victim.name, "disguised");
  agent.slots.wear_suit.flipMode();
  assert.notEqual(agent.name, victim.name, "combat mode drops the disguise");

  // The baton's probe, and the gland's mind control
  const baton = world.spawn<any>("/obj/item/abductor/baton", null);
  let said = "";
  agent.toChat = (m: string) => (said += m);
  baton.mode = 3;
  baton.attack(victim, agent);
  assert.ok(said.includes("Experimental gland detected"), said);
  assert.ok(gland.mindControl("Dance", sci), "mind controlled");
  assert.ok(gland.activeMindControl && victim.screenAlerts.has("mind_control"));

  // The Human Observation Console (camera_advanced.dm): abductors only, its eye on a station camera, with the
  // camera's buttons and the console's; observers see the eye, the crew don't; walking off ends it
  const cam = consoleM.camera;
  assert.ok(cam instanceof (await import("../src/game/machinery/camera_advanced")).CameraAdvanced, "an advanced camera console");
  const stranger = human();
  stranger.forceMove(world.turfAt(cam.x, cam.y - 1, cam.z));
  cam.attackHand(stranger);
  assert.equal(stranger.eye ?? null, null, "not for the crew");
  agent.forceMove(world.turfAt(cam.x, cam.y - 1, cam.z));
  cam.attackHand(agent);
  const eye = cam.eyeobj!;
  assert.equal(agent.eye, eye);
  assert.equal(eye.z, world.stationZ, "on the station");
  assert.ok(["camera_off", "camera_jump", "abductor_cam_in", "abductor_cam_drop"].every((id) => agent.actions.some((a: any) => a.id === id)));
  const ghost = world.spawn<any>("/mob/dead/observer", world.turfAt(eye.x, eye.y, eye.z));
  assert.ok(eye.visibleTo(ghost) && !eye.visibleTo(victim) && eye.visibleTo(agent));
  agent.forceMove(floor);
  cam.checkEye(agent);
  assert.equal(agent.eye, null);
  assert.ok(!agent.actions.some((a: any) => a.id.startsWith("abductor_cam_") || a.id.startsWith("camera_")));
  void M;
});
