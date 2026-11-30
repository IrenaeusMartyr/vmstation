// Incinerator airlock consoles, sensors and the dual-port vent
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("incinerator airlock console", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const inc = await import("../src/game/atmos/incinerator");
  await bootGame();

  // The mapped consoles find their doors, pump and sensor
  const consoles = [...world.atoms.values()].filter((a) => a instanceof inc.AirlockController) as any[];
  assert.ok(consoles.length >= 1, "mapped airlock consoles");
  const con = consoles.find((c) => c.door(c.interiorDoorTag) && c.door(c.exteriorDoorTag) && c.pump() && c.sensorPressure() !== null);
  assert.ok(con, "a console with everything hooked up");
  const pump = con.pump();
  const inner = con.door(con.interiorDoorTag);
  const outer = con.door(con.exteriorDoorTag);
  const stub = () => new Proxy({}, { get: () => () => {} }) as any;
  const u = world.spawn<any>("/mob/living/carbon/human", inner.getTurf());
  u.client = stub();
  con.stat = 0;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const settle = async () => {
    for (let i = 0; i < 20 && (inner.operating || outer.operating); i++) await wait(100);
  };

  // Pretend the chamber is at one atmosphere, then cycle to the exterior: interior shuts, pump siphons
  let pressure = 101;
  con.sensorPressure = () => pressure;
  con.uiAct(u, "cycle_exterior");
  await settle();
  con.runProgram();
  assert.equal(inner.density, true, "the interior door is shut");
  assert.equal(con.state, 1, "depressurizing");
  assert.equal(pump.status, "siphon", "pump siphoning");
  // Once it's drained, the exterior opens and the pump stops
  pressure = 0.5;
  con.runProgram();
  await settle();
  con.runProgram();
  assert.equal(outer.density, false, "the exterior door opened");
  assert.ok(outer.locked, "and bolted open");
  assert.equal(con.state, 2);
  con.runProgram();
  assert.equal(pump.status, "off");
  // Cycle back in: exterior shuts, it drains again (sanitized), then pressurizes and opens the interior
  con.uiAct(u, "cycle_interior");
  await settle();
  for (let i = 0; i < 3; i++) con.runProgram();
  assert.equal(outer.density, true, "exterior closed");
  assert.equal(con.state, -1, "pressurizing");
  assert.equal(pump.status, "release", "pump releasing");
  pressure = 101;
  con.runProgram();
  await settle();
  con.runProgram();
  assert.equal(inner.density, false, "interior open");
  assert.equal(con.state, -2);
  assert.ok((con.uiData().html as string).includes("Chamber Pressurized"));

  // The sensor's button asks the console to cycle
  const sensor = [...world.atoms.values()].find((a: any) => a instanceof inc.AirlockSensor && a.masterTag === con.idTag) as any;
  assert.ok(sensor, "its sensor");
  sensor.attackHand(u);
  assert.equal(con.targetState, 2, "cycle requested");
});
