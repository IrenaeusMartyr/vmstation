// Atmos tank consoles read their sensor and drive the tank's injector and vent
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "MetaStation";

test("atmos control consoles", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const A = await import("../src/game/atmos/atmos_control");
  const { SSair } = await import("../src/game/atmos/air");
  const { VentPump, OutletInjector } = await import("../src/game/atmos/unary_devices");
  await bootGame();
  // Sensors report every air tick; the injector and vent report when they're set up and when commanded
  SSair.fire();
  const con = [...world.atoms.values()].find((a) => a.type === "/obj/machinery/computer/atmos_control/tank/oxygen_tank") as any;
  assert.ok(con, "o2 tank console mapped");
  const u = world.spawn<any>("/mob/living/carbon/human", con.getTurf());
  const d = con.uiData();
  assert.equal(d.sensors.length, 1, "o2 sensor found");
  assert.ok(d.sensors[0].info.pressure > 1000, `o2 tank pressurized (${d.sensors[0].info.pressure})`);
  assert.ok(d.input && d.output, "injector and vent found");
  const injector = [...world.instancesOf(OutletInjector)].find((i: any) => i.mapId === con.inputTag) as any;
  const vent = [...world.instancesOf(VentPump)].find((v: any) => v.idTag === con.outputTag) as any;
  assert.ok(injector && vent, "the tank's injector and vent exist");
  const was = !!injector.on;
  con.uiAct(u, "input", {});
  assert.equal(!!injector.on, !was, "injector toggled by radio");
  con.uiAct(u, "pressure", { value: 2000 });
  assert.equal(vent.internalPressureBound, 2000, "vent set by radio");
  await passTime(300);
  assert.equal(con.uiData().input.on, !was, "the console heard the injector's status");
  const mon = [...world.atoms.values()].find((a) => a instanceof A.AtmosControl && !(a instanceof A.TankControl)) as any;
  if (mon) assert.ok(mon.uiData().sensors.length >= 3, "the big monitor sees several tanks");
});
