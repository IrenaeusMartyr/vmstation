// The macro made pipe types load now: hidden ones under floors, visible ones on top, coloured
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("pipes load", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Pipe } = await import("../src/game/atmos/atmosmachinery");
  await bootGame();
  const pipes = [...world.atoms.values()].filter((a) => a instanceof Pipe && a.z === world.stationZ) as any[];
  assert.ok(pipes.length > 1500, `pipes on box: ${pipes.length}`);
  const supply = pipes.find((p) => p.type === "/obj/machinery/atmospherics/pipe/simple/supply/hidden");
  assert.ok(supply, "supply pipe");
  assert.equal(supply.color.toLowerCase(), "#0000ff");
  assert.ok(pipes.some((p) => p.level === 2 && p.invisibility === 0), "visible pipes render");
  assert.ok(pipes.some((p) => p.level === 1 && p.invisibility > 0), "hidden pipes hide under floors");
});
