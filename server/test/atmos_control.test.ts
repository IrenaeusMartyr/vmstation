// atmos tank consoles read their sensor and drive the tank's injector and vent
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "MetaStation";

test("atmos control consoles", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const A = await import("../src/game/atmos/atmos_control");
  await bootGame();
  const con = [...world.atoms.values()].find((a) => a.type === "/obj/machinery/computer/atmos_control/tank/oxygen_tank") as any;
  assert.ok(con, "o2 tank console mapped");
  const u = world.spawn<any>("/mob/living/carbon/human", con.getTurf());
  const d = con.uiData();
  assert.equal(d.sensors.length, 1, "o2 sensor found");
  assert.ok(d.sensors[0].info.pressure > 1000, `o2 tank pressurized (${d.sensors[0].info.pressure})`);
  assert.ok(d.input && d.output, "injector and vent found");
  const was = d.input.on;
  con.uiAct(u, "input", {});
  assert.equal(con.input().on, !was);
  con.uiAct(u, "pressure", { value: 2000 });
  assert.equal(con.output().internalPressureBound, 2000);
  const mon = [...world.atoms.values()].find((a) => a instanceof A.AtmosControl && !(a as any).isTank) as any;
  if (mon) assert.ok(mon.uiData().sensors.length >= 3, "the big monitor sees several tanks");
});
