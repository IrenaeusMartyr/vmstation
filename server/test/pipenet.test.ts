// pipenets on box: vents and scrubbers find their pipes, and the distro carries gas after atmos runs a bit
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("pipenets", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { pipenet, nodesOf } = await import("../src/game/atmos/pipenet");
  const { SSmachines } = await import("../src/controllers/subsystems");
  await bootGame();
  const vents = [...world.atoms.values()].filter((a: any) => a.type.startsWith("/obj/machinery/atmospherics/components/unary/vent_pump") && a.z === world.stationZ) as any[];
  const hooked = vents.filter((v) => nodesOf(v)[0]);
  console.log(`pipelines ${pipenet.pipelines.length}, vents ${vents.length}, hooked ${hooked.length}`);
  assert.ok(hooked.length / vents.length > 0.7, "most vents are on a pipe");
  // run atmos for a bit and see if the distro got anything
  for (let i = 0; i < 60; i++) SSmachines.fire();
  const releasing = hooked.filter((v) => v.pumpDirection === 1);
  const fed = releasing.filter((v) => nodesOf(v)[0]!.air.totalMoles() > 0);
  console.log(`release vents with gas in their pipe: ${fed.length}/${releasing.length}`);
  assert.ok(fed.length / releasing.length > 0.5, "distro is carrying gas");
});
