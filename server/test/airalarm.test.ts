// Air alarms (airalarm.dm): thresholds, the area alert, modes driving the area's vents and scrubbers, locking
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("air alarms", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { AirAlarm, AALARM_MODE_PANIC, AALARM_MODE_OFF, AALARM_MODE_FLOOD } = await import("../src/game/atmos/airalarm");
  const { VentPump, Scrubber } = await import("../src/game/atmos/unary_devices");
  const { airOf } = await import("../src/game/atmos/air");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  // An alarm in a room that has vents and scrubbers
  const alarm = [...world.instancesOf(AirAlarm)].find((a: any) => {
    const area = a.getTurf()?.area;
    return area && area.turfs.some((t: any) => t.contents.some((c: any) => c instanceof VentPump)) && area.turfs.some((t: any) => t.contents.some((c: any) => c instanceof Scrubber));
  }) as any;
  assert.ok(alarm, "an alarm with vents and scrubbers in its area");
  const area = alarm.getTurf().area;
  const vents = area.turfs.flatMap((t: any) => t.contents.filter((c: any) => c instanceof VentPump));
  const scrubbers = area.turfs.flatMap((t: any) => t.contents.filter((c: any) => c instanceof Scrubber));
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(vents[0].name.includes("vent pump #"), "vents are numbered by area");

  // Normal air: nominal. Plasma: danger, and the area alert
  alarm.process();
  assert.equal(alarm.dangerLevel, 0, "nominal");
  airOf(alarm.getTurf())!.set("plasma", 5);
  alarm.process();
  assert.equal(alarm.dangerLevel, 2, "plasma is dangerous");
  assert.equal(area.atmosAlarm, true, "the area's alarm is up");
  assert.equal(alarm.iconState, "alarm1", "red");
  airOf(alarm.getTurf())!.set("plasma", 0);

  // Locked until an ID with access is swiped
  const user = world.spawn<any>("/mob/living/carbon/human", alarm.getTurf());
  user.toChat = () => {};
  alarm.locked = true;
  assert.equal(await alarm.uiAct(user, "mode", { mode: AALARM_MODE_OFF }), false, "locked");
  alarm.locked = false;
  // Modes drive every vent and scrubber in the area
  await alarm.uiAct(user, "mode", { mode: AALARM_MODE_PANIC });
  assert.ok(vents.every((v: any) => !v.on), "panic: vents off");
  assert.ok(scrubbers.every((s: any) => s.on && !s.scrubbing && s.widenet), "panic: scrubbers siphoning wide");
  await alarm.uiAct(user, "mode", { mode: 1 });
  assert.ok(vents.every((v: any) => v.on && v.externalPressureBound === 101.325) && scrubbers.every((s: any) => s.scrubbing && s.filterTypes.join() === "co2"), "filtering again");
  // Flood needs the safeties off
  await alarm.uiAct(user, "mode", { mode: AALARM_MODE_FLOOD });
  assert.notEqual(alarm.mode, AALARM_MODE_FLOOD, "no flood without an emag");
  alarm.emagAct(user);
  await alarm.uiAct(user, "mode", { mode: AALARM_MODE_FLOOD });
  assert.ok(alarm.mode === AALARM_MODE_FLOOD && scrubbers.every((s: any) => !s.on) && vents.every((v: any) => v.pressureChecks === 2), "flood");
  // Per-device control and thresholds
  await alarm.uiAct(user, "power", { id_tag: vents[0].idTag, val: 0 });
  assert.equal(vents[0].on, false, "one vent off");
  prompts.num = async () => 500;
  await alarm.uiAct(user, "threshold", { env: "pressure", var: "max2" });
  assert.equal(alarm.tlv.pressure.max2, 500);
  // What the window shows
  const data = alarm.uiData(user);
  assert.ok(data.environment_data[0].name === "Pressure" && data.vents.length === vents.length && data.scrubbers.length === scrubbers.length, "the readings and the devices");
  assert.equal(data.thresholds[0].settings.find((t: any) => t.val === "max2").selected, 500);
  assert.equal(data.modes.at(-1).name, "Flood - Shuts off scrubbers and opens vents", "listed once emagged");

  // The server room's alarm doesn't check anything
  const server = world.spawn<any>("/obj/machinery/airalarm/server", alarm.getTurf());
  airOf(server.getTurf())!.temperature = 80;
  server.process();
  assert.equal(server.dangerLevel, 0, "cold is fine in the server room");
});
