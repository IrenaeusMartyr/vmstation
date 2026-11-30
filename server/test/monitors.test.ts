// Station alert, atmos alert and power monitor consoles
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("engineering consoles", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const M = await import("../src/game/machinery/monitors");
  await bootGame();
  const sa = [...world.atoms.values()].find((a) => a instanceof M.StationAlertConsole) as any;
  assert.ok(sa, "station alert console on box");
  const area = sa.getTurf().area;
  area.fireAlarm = true;
  await new Promise((r) => setTimeout(r, 2100));
  const g = sa.uiData().groups;
  assert.ok(g.find((x: any) => x.name === "Fire").areas.includes(area.name), "fire alarm listed");
  const { SSpower } = await import("../src/game/power/power");
  SSpower.rebuild();
  for (let i = 0; i < 3; i++) SSpower.fire();
  const pm = [...world.atoms.values()].find((a) => a instanceof M.PowerMonitor && a.z === world.stationZ && a.getTurf()?.area?.name === "Electrical Maintenance" && (a as any).net()) as any;
  assert.ok(pm, "a power monitor sits on a cable");
  const d = pm.uiData();
  console.log("power monitor:", d.apcs.length, "apcs, supply", d.supply, "demand", d.demand);
  assert.ok(d.connected && d.apcs.length > 10, "sees the station's apcs");
});
