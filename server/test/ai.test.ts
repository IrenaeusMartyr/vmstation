// The AI (ai.dm, life.dm, death.dm, tracking.dm, _onclick/ai.dm): it only touches what its cameras see, runs on its
// backup battery when its area loses power and hunts for the APC, gets alarms with camera links, tracks people on
// camera, and unbolts when it dies
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("the AI", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { cameranet } = await import("../src/game/silicon/cameranet");
  await bootGame();
  const lvl = world.loadSpaceLevel("ai test", "space", 40, 40, []);
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const room = world.getArea("/area/testroom");
  room.requiresPower = true;
  room.alwaysUnpowered = false;
  for (let x = 2; x <= 20; x++) for (let y = 2; y <= 12; y++) {
    const T = world.changeTurf(at(x, y), "/turf/open/floor/plasteel");
    T.area.turfs.splice(T.area.turfs.indexOf(T), 1);
    T.area = room;
    room.turfs.push(T);
  }
  const cam = world.spawn<any>("/obj/machinery/camera", at(10, 7), { startActive: true });
  const ai = world.spawn<any>("/mob/living/silicon/ai", at(3, 3));
  const said: string[] = [];
  ai.toChat = (m: string) => said.push(m);
  ai.aiEye.setEyeLoc(at(10, 7));
  for (const c of cameranet.chunks.values()) c.update();

  // It can only interact with what its cameras see
  const seen = world.spawn<any>("/obj/item/toolbox", at(11, 7));
  assert.ok(ai.canInteractWith(seen), "on camera");
  const cell = world.spawn<any>("/obj/item/toolbox", at(30, 30));
  assert.ok(!ai.canInteractWith(cell), "off camera");

  // An alarm comes with a link to the camera that saw it
  ai.triggerAlarm("Fire", room, [cam], cam);
  assert.ok(ai.aiAlarms.Fire.has(room.name), "alarm listed");
  await passTime(3100);
  assert.ok(said.some((m) => m.includes("Fire alarm detected") && m.includes("switchcamera")), "announced with a camera link");
  ai.cancelAlarm("Fire", room, cam);
  assert.ok(!ai.aiAlarms.Fire.has(room.name), "cleared");

  // Tracking someone on camera moves the eye to them
  const crew = world.spawn<any>("/mob/living/carbon/human", at(12, 8));
  crew.name = "Test Crewman";
  assert.ok(ai.trackableMobs().has("Test Crewman"), "trackable on camera");
  ai.aiActualTrack(crew);
  assert.equal(ai.aiEye.getTurf(), crew.getTurf(), "the eye follows");
  ai.cameraFollow = null;

  // No power: the backup battery runs down and the restore routine starts
  room.powerEquip = false;
  ai.life(2);
  assert.equal(ai.aiRestorePowerRoutine, 1, "power lost");
  assert.ok(ai.incapacitated(), "incapacitated without power");
  const battery = ai.battery;
  ai.life(2);
  assert.equal(ai.battery, battery - 1, "running on the battery");
  room.powerEquip = true;
  ai.aiRestorePowerRoutine = 2;
  ai.life(2);
  assert.equal(ai.aiRestorePowerRoutine, 0, "power restored");

  // VOX: the word list, and a word played to one listener
  const { voxSounds, playVoxWord } = await import("../src/game/silicon/vox");
  assert.ok(Object.keys(voxSounds()).length > 900, "the VOX words");
  assert.ok(playVoxWord("alert", null, ai) && !playVoxWord("notaword", null, ai));
  // Talking through a holopad
  const pad = world.spawn<any>("/obj/machinery/holopad", at(11, 9));
  pad.stat = 0;
  // The first click looks at the pad, the second projects
  pad.attackAI(ai);
  pad.attackAI(ai);
  assert.equal(ai.current, pad, "projecting from the pad");
  const heard: string[] = [];
  crew.toChat = (m: string) => heard.push(m);
  ai.holopadTalk("Hello there", "common");
  assert.ok(said.some((m) => m.includes("Holopad transmitted")), "the AI sees it went out");
  // A core display
  ai.setCoreDisplayIcon("Blue");
  assert.equal(ai.iconState, "ai-blue");
  // Examining an unattended core
  assert.ok(ai.examine(crew).some((l: string) => l.includes("Core.exe has stopped responding")), "unattended core");

  // Laws: changing them announces it; the checklist chooses what State Laws says
  said.length = 0;
  // world.time stays 0 in tests, and one announcement per tick is allowed
  ai.lastLawchangeAnnounce = -1;
  ai.addIonLaw("THE STATION IS MADE OF CHEESE");
  // The laws are shown a tick later
  await new Promise<void>((r) => ai.addTimer(r, 1));
  assert.ok(said.includes("<b>Your laws have been changed.</b>") && said.some((m) => m.includes("CHEESE")), "announced and shown");
  assert.equal(ai.removeLaw(1), "You may not injure a human being or, through inaction, allow a human being to come to harm.", "law 1 removed");
  ai.addSuppliedLaw(2, "Keep the bar stocked.");
  assert.ok(ai.getLawList(true, true, false).some((l: string) => l.includes("3: Keep the bar stocked.")), "supplied laws number on after inherent");
  ai.checklaws();
  assert.equal(ai.ioncheck[0], "Yes", "ion laws are stated by default");
  // A synced cyborg takes the AI's laws, with the borg zeroth law
  ai.setZerothLaw("Serve the AI.", "Serve your AI.");
  const R = world.spawn<any>("/mob/living/silicon/robot", at(6, 6));
  R.toChat = () => {};
  R.connectedAi = ai;
  R.lawupdate = true;
  R.lawsync();
  assert.equal(R.laws.zeroth, "Serve your AI.");
  assert.ok(R.laws.ion.includes("THE STATION IS MADE OF CHEESE"));

  // Death unbolts the core and stops the tracking
  ai.adjustOxyLoss(500);
  assert.equal(ai.stat, 3, "dead");
  assert.ok(!ai.anchored, "unbolted");
});
