// Holopads and holocalls (hologram.dm, holocall.dm): dialing an area, the pads ringing, answering with the caller's
// hologram and eye, steering it, talking both ways, the call ending when the eye leaves the pad's area or the caller
// steps off, the dial timeout; an AI's hologram following its eye and handed to the next pad; a holodisk recording
// and replaying, the preset disks' quirks, copying a disk, and the tutorial pad playing for whoever comes near
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("holopads and holocalls", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Holopad, Holocall, HoloRecordCommand, HolopadScreen } = await import("../src/game/silicon/holopad");
  const { languageByPath } = await import("../src/game/languages");
  const { hearSay } = await import("../src/game/speech");
  const { prompts } = await import("../src/game/input");
  const { CARDINALS } = await import("@vmstation/shared");
  await bootGame();

  const pads = [...world.instancesOf(Holopad)].filter((p) => p.z === world.stationZ);
  assert.ok(pads.length >= 2, "the map has holopads");
  const a = pads[0];
  const b = pads.find((p) => p.getTurf()!.area !== a.getTurf()!.area)!;
  for (const p of pads) p.stat = 0;
  const human = (t: any, name: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", t);
    h.name = name;
    h.toChat = () => {};
    return h;
  };
  const caller = human(a.getTurf(), "Caller");
  const heardByCaller: string[] = [];
  caller.heardSpeech = (_s: any, t: string) => heardByCaller.push(t);
  const callee = human(b.getTurf()!.getStep(CARDINALS.find((d) => !b.getTurf()!.getStep(d)!.density)!), "Callee");
  const heardByCallee: string[] = [];
  callee.heardSpeech = (_s: any, t: string) => heardByCallee.push(t);

  // Dialing: off the pad, it says to stand on it; on it, the pads of the chosen area ring
  const areaB = b.getTurf()!.area.name;
  let offered: string[] = [];
  prompts.choose = async (_u: any, _t: string, o: string[]) => ((offered = o), areaB);
  caller.forceMove(a.getTurf()!.getStep(CARDINALS.find((d) => !a.getTurf()!.getStep(d)!.density)!));
  await a.uiAct(caller, "Holocall", {});
  assert.equal(a.screen, HolopadScreen.MustStandOnPad);
  caller.forceMove(a.getTurf());
  let said: string[] = [];
  b.say = (m: string) => said.push(m);
  await a.uiAct(caller, "Holocall", {});
  assert.ok(offered.includes(areaB) && !offered.includes(a.getTurf()!.area.name), "every area but its own");
  assert.equal(a.screen, HolopadScreen.Dialing);
  const HC = a.outgoingCall!;
  assert.ok(HC instanceof Holocall && HC.dialedHolopads.includes(b));
  assert.deepEqual(said, ["Incoming call."]);
  b.process();
  assert.equal(b.iconState, "holopad_ringing");
  assert.ok(b.uiData(callee).lines.some((l: any) => l.act === "connectcall" && l.label === `Answer call from ${a.getTurf()!.area.name}`));
  assert.equal(a.attackHand(caller), false, "no menu while calling out");

  // Answering: the caller's hologram at the far pad, and their eye with it
  await b.uiAct(callee, "connectcall", { call: HC.id });
  assert.equal(HC.connectedHolopad, b);
  const holo = HC.hologram!;
  assert.ok(holo && holo.getTurf() === b.getTurf() && holo.name === "Caller (Hologram)");
  assert.equal(holo.impersonation, caller);
  assert.equal(caller.remoteControl, HC.eye);
  assert.equal(caller.eye, HC.eye);
  assert.ok(caller.actions.some((x: any) => x.id === "end_holocall"));
  assert.ok(b.masters.get(caller) === holo && b.holorays.has(caller));
  assert.equal(b.activePowerUsage, 1 + 2 * 2, "a hologram and a call");

  // Steering: the eye moves the hologram, within the pad's area
  const step = CARDINALS.find((d) => {
    const T = b.getTurf()!.getStep(d);
    return T && T.area === b.getTurf()!.area;
  })!;
  HC.eye!.remoteMove(caller, step);
  assert.equal(holo.getTurf(), b.getTurf()!.getStep(step), "the hologram follows the eye");
  assert.equal(caller.getTurf(), a.getTurf(), "the caller stays on their pad");

  // Talking both ways: the room hears the caller through the hologram, the caller hears the room
  hearSay(caller, "hello there", "common", "say", 7);
  assert.ok(heardByCallee.includes("hello there"), "out of the hologram");
  hearSay(callee, "general kenobi", "common", "say", 7);
  assert.ok(heardByCaller.includes("general kenobi"), "into the caller's ears");

  // Hanging up with the button: the other end is told, and the caller gets their view back
  said = [];
  caller.useAction("end_holocall");
  assert.ok(HC.destroyed && holo.destroyed);
  assert.deepEqual(said, ["Caller disconnected."]);
  assert.equal(caller.remoteControl, null);
  assert.ok(!b.masters.has(caller) && !b.holoCalls.length && !a.outgoingCall);

  // The eye leaving the pad's area takes the hologram, and the call, with it
  const call2 = new Holocall(caller, a, [b]);
  call2.answer(b);
  const away = world.level(b.z)!.turfs.find((T: any) => T && T.area !== b.getTurf()!.area && Math.abs(T.x - b.x) <= 2 && Math.abs(T.y - b.y) <= 2)!;
  if (away) {
    call2.eye!.setEyeLoc(away);
    assert.ok(call2.destroyed, "out of the area");
  } else call2.disconnect(a);

  // Stepping off the pad ends it; so does nobody answering
  const call3 = new Holocall(caller, a, [b]);
  caller.forceMove(a.getTurf()!.getStep(CARDINALS.find((d) => !a.getTurf()!.getStep(d)!.density)!));
  assert.equal(call3.check(), false);
  assert.ok(call3.destroyed);
  caller.forceMove(a.getTurf());
  const call4 = new Holocall(caller, a, [b]);
  call4.callStartTime = world.time - 20100;
  const aSaid: string[] = [];
  a.say = (m: string) => aSaid.push(m);
  a.process();
  assert.ok(call4.destroyed && aSaid.includes("No answer received."));

  // An AI: looks at a pad, projects there, hears the room, and its hologram follows its eye
  const ai = world.spawn<any>("/mob/living/silicon/ai", world.level(b.z)!.turfs.find((T: any) => T && !T.density && T.area !== b.getTurf()!.area)!);
  ai.client = { toChat() {}, queueHud() {}, sendSound() {}, playSoundLocal() {} };
  const relayed: string[] = [];
  ai.toChat = (m: string) => relayed.push(m);
  b.attackAI(ai);
  assert.equal(ai.aiEye.getTurf(), b.getTurf());
  b.attackAI(ai);
  const aiHolo = b.masters.get(ai)!;
  assert.ok(aiHolo && ai.current === b);
  hearSay(callee, "are you there", "common", "say", 7);
  assert.ok(relayed.some((m) => m.includes("Relayed Speech") && m.includes("are you there")));
  ai.aiEye.setEyeLoc(b.getTurf()!.getStep(step));
  assert.equal(aiHolo.getTurf(), b.getTurf()!.getStep(step), "it follows the eye");
  ai.viewCore();
  assert.ok(aiHolo.destroyed && ai.current === null, "back to the core");

  // Recording: whoever started it, their words and the time between
  const disk = world.spawn<any>("/obj/item/disk/holodisk", a.getTurf());
  const recorder = human(a.getTurf(), "Recorder");
  recorder.putInHands(disk);
  assert.ok(a.attackBy(disk, recorder) && a.disk === disk);
  await a.uiAct(recorder, "record_start", {});
  assert.equal(a.screen, HolopadScreen.Recording);
  hearSay(recorder, "testing one two", "common", "say", 7);
  hearSay(caller, "not me", "common", "say", 7);
  await a.uiAct(recorder, "record_stop", {});
  const record = disk.record;
  assert.equal(record.callerName, "Recorder");
  assert.deepEqual(record.entries.filter((e: any) => e[0] === HoloRecordCommand.Say), [[HoloRecordCommand.Say, "testing one two"]]);
  assert.ok(record.callerImage.length >= 1);

  // Replaying it: a hologram of them says it again
  const spectator: string[] = [];
  callee.forceMove(a.getTurf()!.getStep(CARDINALS.find((d) => !a.getTurf()!.getStep(d)!.density)!));
  callee.heardSpeech = (_s: any, t: string) => spectator.push(t);
  await a.uiAct(recorder, "replay_start", {});
  assert.ok(spectator.includes("testing one two"));
  assert.ok(!a.replayMode, "over at the end of the recording");
  // Looped, with a pause at the end
  record.entries.push([HoloRecordCommand.Delay, 50]);
  spectator.length = 0;
  await a.uiAct(recorder, "loop_start", {});
  assert.ok(spectator.includes("testing one two") && a.replayMode && a.loopMode);
  assert.equal(a.lightRange, 2);
  await a.uiAct(recorder, "offset", {});
  assert.equal(a.replayHolo!.getTurf(), a.getTurf()!.getStep(CARDINALS[0]), "stood off to the north");
  await a.uiAct(recorder, "replay_stop", {});
  assert.ok(!a.replayMode && !a.replayHolo);

  // A copy onto another disk, and the preset disks: the first NAME renames as the caller starts "Unknown"
  const copy = world.spawn<any>("/obj/item/disk/holodisk", null);
  copy.attackBy(disk, recorder);
  assert.deepEqual(copy.record.entries, record.entries);
  const example = world.spawn<any>("/obj/item/disk/holodisk/example", null);
  assert.equal(example.record.callerName, "Unknown");
  assert.deepEqual(example.record.entries[0], [HoloRecordCommand.Rename, "Clown"]);
  assert.ok(example.record.entries.some((e: any) => e[0] === HoloRecordCommand.Language && e[1] === languageByPath("/datum/language/narsie")));
  assert.ok(example.record.entries.some((e: any) => e[0] === HoloRecordCommand.Preset && e[1] === "/datum/preset_holoimage/gorilla"));
  assert.ok(example.record.callerImage.length > 1, "a clown mannequin");
  const snowdin = world.spawn<any>("/obj/item/disk/holodisk/snowdin/overrun", null);
  assert.ok(!snowdin.record.entries.some((e: any) => e[1] === "I don't have to be told twice! Let's get the fuck out of here."), "'Say' isn't a command");

  // The tutorial pad: plays its disk for whoever comes near
  const spot = world.level(world.stationZ)!.turfs.find((T: any) => T && !T.density && T.isType("/turf/open/floor") && !T.isBlocked() && T !== a.getTurf())!;
  const tutorialDisk = world.spawn<any>("/obj/item/disk/holodisk/example", spot);
  const tutorial = world.spawn<any>("/obj/machinery/holopad/tutorial", spot);
  tutorial.stat = 0;
  assert.equal(tutorial.disk, tutorialDisk, "takes the disk mapped on it");
  assert.ok(!Holopad.holopads.has(tutorial), "off the network");
  const visitor = human(null, "Visitor");
  visitor.forceMove(spot);
  // The sensor tells the pad once the step is over
  await new Promise((r) => setImmediate(r));
  assert.ok(tutorial.replayMode, "it plays");
  tutorial.attackHand(visitor);
  assert.ok(!tutorial.replayMode, "and stops when used");
});
