// cables make powernets, apcs keep the lights on
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("powernets build and apcs run", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSpower, Apc, Smes } = await import("../src/game/power/power");
  const { Master } = await import("../src/controllers/master");
  await bootGame();
  for (let i = 0; i < 100; i++) Master.tick();
  console.log("nets", SSpower.nets.length, "cables", SSpower.cables.size);
  const apcs = [...world.atoms.values()].filter((a) => a instanceof Apc) as InstanceType<typeof Apc>[];
  const smes = [...world.atoms.values()].filter((a) => a instanceof Smes) as InstanceType<typeof Smes>[];
  console.log("apcs", apcs.length, "on net", apcs.filter((a) => a.terminal?.powernet).length, "smes", smes.length, smes.map((s) => [!!s.powernet, !!s.terminal, Math.round(s.charge)]));
  const a = apcs.find((x) => x.terminal?.powernet);
  console.log("sample apc", a?.name, "charge", a && Math.round(a.cellCharge), "/", a?.cellMax, "load", a?.lastused, "net avail", a?.terminal?.powernet?.avail);
  assert.ok(SSpower.nets.length > 0);
  assert.ok(apcs.length > 5);
});
