// Station alert, atmos alert and power monitor consoles (station_alert.dm, atmos_alert.dm, monitor.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("engineering consoles", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const M = await import("../src/game/machinery/monitors");
  const { firealert, firereset } = await import("../src/game/atmos/firealarm");
  const { SSmachines } = await import("../src/controllers/subsystems");
  await bootGame();
  const sa = [...world.atoms.values()].find((a) => a instanceof M.StationAlertConsole) as any;
  assert.ok(sa, "station alert console on box");
  const area = sa.getTurf().area;
  const source = sa;
  firealert(area, source);
  assert.ok(sa.uiData().alarms.Fire.includes(area.name), "fire alarm listed");
  assert.equal(sa.iconScreen, "alert:2");
  firereset(area, source);
  assert.ok(!sa.uiData().alarms.Fire.includes(area.name), "cleared with its source");
  // The atmos alert console hears the air alarms on the radio
  const aa = [...world.atoms.values()].find((a) => a instanceof M.AtmosAlertConsole) as any;
  assert.ok(aa, "atmos alert console");
  const { Signal } = await import("../src/game/radio_frequency");
  aa.receiveSignal(new Signal({ zone: "Test Zone", alert: "severe" }));
  assert.deepEqual(aa.uiData().priority, ["Test Zone"]);
  // The power monitor reads its powernet after a few machine ticks
  for (let i = 0; i < 4; i++) SSmachines.fire();
  const pm = [...world.atoms.values()].find((a) => a instanceof M.PowerMonitor && a.z === world.stationZ && (a as any).getPowernet()) as any;
  assert.ok(pm, "a power monitor on a powernet");
  const d = pm.uiData();
  console.log("power monitor:", d.areas.length, "apcs, supply", d.supply, "demand", d.demand);
  assert.ok(d.attached && d.areas.length > 10, "sees the station's APCs");
});
