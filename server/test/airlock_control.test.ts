// Radio-controlled airlock cycling (airlock_control.dm, embedded_controller/airlock_controller.dm): the incinerator
// console's program commands its doors and dual-port vent over the airlock control frequency and listens to their
// status reports and the chamber sensor
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("incinerator airlock console", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const AC = await import("../src/game/machinery/airlock_control");
  const { Airlock } = await import("../src/game/machinery/airlock");
  const { DualPortVent } = await import("../src/game/atmos/binary_devices");
  await bootGame();

  const consoles = [...world.instancesOf(AC.AirlockController)].filter((c: any) => c.program) as any[];
  assert.ok(consoles.length >= 1, "mapped airlock consoles with programs");
  const find = (cls: any, pred: (a: any) => boolean) => [...world.instancesOf(cls)].find(pred) as any;
  const con = consoles.find((c) => find(Airlock, (a) => a.idTag === c.interiorDoorTag) && find(Airlock, (a) => a.idTag === c.exteriorDoorTag) && find(DualPortVent, (p) => p.mapId === c.airpumpTag));
  assert.ok(con, "a console with everything hooked up");
  const prog = con.program;
  const inner = find(Airlock, (a) => a.idTag === con.interiorDoorTag);
  const outer = find(Airlock, (a) => a.idTag === con.exteriorDoorTag);
  const pump = find(DualPortVent, (p) => p.mapId === con.airpumpTag);
  assert.ok(inner.radioConnection && outer.radioConnection, "the doors are on the radio");
  const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));
  const u = world.spawn<any>("/mob/living/carbon/human", inner.getTurf());
  // The program steps on each process; doors report back once they finish moving
  const step = async (n = 1) => {
    for (let i = 0; i < n; i++) {
      prog.sensorPressure = pressure;
      prog.process();
      await wait(900);
    }
  };
  let pressure = 101;
  // Cycle to the exterior: the interior shuts, then the pump siphons
  con.uiAct(u, "command", { command: "cycle_exterior" });
  await step(5);
  assert.equal(inner.density, true, "the interior door is shut");
  assert.equal(prog.state, 1, "depressurizing");
  assert.ok(pump.on && pump.pumpDirection === 0, "pump siphoning");
  assert.equal(prog.memory.pump_status, "siphon", "the pump reported in");
  // Drained: the exterior opens, bolted
  pressure = 0.5;
  await step(3);
  assert.equal(outer.density, false, "the exterior door opened");
  assert.ok(outer.locked, "and bolted open");
  assert.equal(prog.state, 2);
  await step(1);
  assert.ok(!pump.on, "pump off");
  // Cycle back in: exterior shuts, it drains (sanitized), pressurizes and opens the interior
  con.uiAct(u, "command", { command: "cycle_interior" });
  await step(5);
  assert.equal(outer.density, true, "exterior closed");
  assert.equal(prog.state, -1, "pressurizing");
  assert.ok(pump.on && pump.pumpDirection === 1, "pump releasing");
  pressure = 101;
  await step(3);
  assert.equal(inner.density, false, "interior open");
  assert.equal(prog.state, -2);
  assert.ok((con.uiData().html as string).includes("Chamber Pressurized"));

  // The sensor's button asks the console to cycle, over the radio
  const sensor = find(AC.AirlockSensor, (a) => a.masterTag === con.idTag);
  assert.ok(sensor, "its sensor");
  sensor.attackHand(u);
  assert.equal(prog.targetState, 2, "cycle requested");
});
