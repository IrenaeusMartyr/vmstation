// Malf AI: buy blackout, use it, lights go out. zeroth law is the garbled malf one
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("malf ai", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { makeMalf } = await import("../src/game/antag/malf");
  const { Light } = await import("../src/game/machinery/lights");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const ai = world.spawn<any>("/mob/living/silicon/ai", floor);
  const m = makeMalf(ai);
  assert.ok(ai.laws.zeroth?.startsWith("ERROR"), "malf zeroth");
  assert.ok(ai.extraActions.some((a: any) => a.id === "malf_shop"));
  m.buy("blackout");
  assert.equal(m.processing, 35);
  world.events.emit("aiAction", ai, "malf_use_blackout");
  const lights = [...world.atoms.values()].filter((a: any) => a instanceof Light && a.z === world.stationZ) as any[];
  assert.ok(lights.length && lights.every((l) => l.status !== 0), "lights out");
  assert.ok(m.report().includes("malfunctioning AI"));
});
