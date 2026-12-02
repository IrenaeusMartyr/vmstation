// Pipenets on box (datum_pipeline.dm): every vent and scrubber finds its pipeline after SSair sets up the
// machinery, and with the atmos room's pumps running the distro carries gas to the vents
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("pipenets", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSair } = await import("../src/game/atmos/air");
  const { Pipeline } = await import("../src/game/atmos/atmosmachinery");
  await bootGame();
  const vents = [...world.atoms.values()].filter((a: any) => a.type.startsWith("/obj/machinery/atmospherics/components/unary/vent_pump") && a.z === world.stationZ) as any[];
  const hooked = vents.filter((v) => v.nodes[0] && v.parents[0] instanceof Pipeline);
  console.log(`pipelines ${SSair.networks.size}, vents ${vents.length}, hooked ${hooked.length}`);
  assert.ok(hooked.length / vents.length > 0.7, "most vents are on a pipe");
  // Vents report to their area over the radio and get named for it
  const named = hooked.filter((v) => /vent pump #\d+/.test(v.name));
  assert.ok(named.length / hooked.length > 0.7, "vents named by their areas");
  // A pipeline merges all the gas its components hold
  const p = hooked[0].parents[0];
  assert.ok(p.members.size > 0 && p.otherAirs.size > 0);
  for (let i = 0; i < 80; i++) SSair.fire();
  const releasing = hooked.filter((v) => v.pumpDirection === 1);
  const fed = releasing.filter((v) => v.airs[0].totalMoles() > 0);
  console.log(`release vents with gas in their pipe: ${fed.length}/${releasing.length}`);
  assert.ok(fed.length / releasing.length > 0.5, "distro is carrying gas");
});
