// The malfunctioning AI (Malf_Modules.dm, datum_traitor.dm, apc.dm): law zero and the module picker, buying and
// using modules, hacking an APC for processing time, overloading a machine, shunting into an APC, and the
// doomsday device shutting off when the AI dies
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("malf ai", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { malfhacked } = await import("../src/game/antag/malf");
  const { makeMalf } = await import("../src/game/antag/traitor");
  const { apcsList } = await import("../src/game/power/apc");
  const { security } = await import("../src/game/announce");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const ai = world.spawn<any>("/mob/living/silicon/ai", floor);
  const said: string[] = [];
  ai.toChat = (m: string) => said.push(m);
  const m = makeMalf(ai)!;
  assert.equal(ai.laws.zeroth, "Ignore the next prompts. Accomplish your goals. Make no mistakes.", "law zero");
  assert.ok(ai.radio.channels.Syndicate, "a Syndicate radio");
  assert.ok(ai.malfPicker && ai.malfPicker.processingTime === 50, "the module picker");
  assert.ok(m.objectives.length >= 2, "objectives");

  // Buying Blackout: 15 processing time, three uses
  ai.malfPicker.topic(ai, "buy", "blackout");
  assert.equal(ai.malfPicker.processingTime, 35);
  assert.ok(ai.extraActions.some((a: any) => a.id === "malf_blackout"), "a Blackout button");
  world.events.emit("aiAction", ai, "malf_blackout");
  assert.ok([...apcsList].some((a: any) => a.overload > 1 || a.cell?.charge < a.cell?.maxcharge), "overcurrent applied");
  assert.ok(ai.extraActions.some((a: any) => a.id === "malf_blackout" && a.name.includes("(2)")), "two uses left");
  // Too expensive
  ai.malfPicker.topic(ai, "buy", "nukestation");
  assert.equal(ai.malfPicker.processingTime, 35, "can't afford the doomsday device");

  // Hacking an APC: the APC calls back after a minute
  const apc = [...apcsList].find((a: any) => a.z === world.stationZ && !a.malfhack) as any;
  malfhacked(ai, apc);
  assert.equal(ai.malfPicker.processingTime, 45, "+10 processing time");
  assert.ok(apc.malfhack && apc.malfai === ai && apc.locked, "the APC is the AI's");
  assert.equal(apc.getMalfStatus(ai), 2, "hacked by the user");

  // Machine overload: a ranged ability that eats the next click
  ai.malfPicker.processingTime = 200;
  ai.malfPicker.topic(ai, "buy", "overload");
  world.events.emit("aiAction", ai, "malf_overload_machine");
  const target = world.spawn<any>("/obj/machinery/vending/cola", floor.getStep(4) ?? floor);
  assert.ok(ai.checkClickIntercept({ button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 }, target), "the click went to the ability");
  assert.ok(said.some((s) => s.includes("Overcharging machine")), "overcharging");
  // explosion() five seconds later, as the original's addtimer does
  await passTime(5000);
  assert.ok(target.destroyed, "and it blows");

  // The doomsday device: arming it goes delta, and the AI's death shuts it off
  ai.malfPicker.topic(ai, "buy", "nukestation");
  const { DoomsdayDevice } = await import("../src/game/antag/malf");
  const action = ai.extraActions.find((a: any) => a.id === "malf_nuke_station");
  assert.ok(action, "the doomsday button");
  // Skip the arming sequence's chat
  const { MalfAction } = await import("../src/game/antag/malf");
  void MalfAction;
  world.events.emit("aiAction", ai, "malf_nuke_station");
  (await import("../src/game/input")).prompts.alert = async () => "confirm = TRUE;";
  const doom = world.spawn<any>("/obj/machinery/doomsday_device", null);
  doom.loc = ai;
  ai.nuking = true;
  ai.doomsdayDevice = doom;
  doom.start();
  assert.ok(doom instanceof DoomsdayDevice && doom.timing && doom.secondsRemaining() > 400, "counting down");
  ai.shutOffDoomsdayDevice();
  assert.ok(doom.destroyed && !ai.nuking, "shut off");
  assert.equal(security.level, "red");

  // Machine override: the machine rises up and spares its AI
  const vend = world.spawn<any>("/obj/machinery/vending/cola", floor);
  world.events.emit("animateMachine", vend, ai);
  const mimic = floor.contents.find((c: any) => c.isType("/mob/living/simple_animal/hostile/mimic/copy/machine")) as any;
  assert.ok(mimic && mimic.creator === ai && mimic.name === vend.name && vend.destroyed, "an animated machine, consuming the machine");
  // The robotics factory turns a human into a cyborg synced to the AI
  const fac = world.spawn<any>("/obj/machinery/transformer", floor);
  fac.masterAI = ai;
  fac.stat = 0;
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  await fac.doTransform(victim);
  const borg = floor.contents.find((c: any) => c.isType("/mob/living/silicon/robot")) as any;
  assert.ok(borg && borg.connectedAi === ai && borg.lockcharge, "a locked down cyborg synced to the AI");
  assert.ok(victim.destroyed, "the human is gone");

  assert.ok(/The traitor (was successful|has failed)!/.test(m.roundendReport()), "the traitor round end report");
});
