// R&D servers (research/server.dm): mine() reads the turf's own temperature var, not the air, and the controller
// halts them
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("rnd servers", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { airOf } = await import("../src/game/atmos/air");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked() && airOf(t)) { floor = t; break; }
  const s = world.spawn<any>("/obj/machinery/rnd/server", floor);
  airOf(floor)!.temperature = 400;
  assert.equal(s.mine(), 2, "hot air makes no difference");
  floor.temperature = 294.15;
  assert.equal(s.mine(), 1.5, "half a point per degree over 20C, by the turf");
  assert.equal(s.currentTemp, 294.15);
  floor.temperature = 400;
  assert.equal(s.mine(), 0, "never below nothing");
  floor.temperature = 293.15;
  // It never heats the room: produce_heat() is never called
  airOf(floor)!.temperature = 293.15;
  s.process(2);
  assert.equal(airOf(floor)!.temperature, 293.15);
  const c = world.spawn<any>("/obj/machinery/computer/rdservercontrol", floor);
  const rd = world.spawn<any>("/mob/living/carbon/human", floor);
  rd.client = new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  c.allowed = () => false;
  c.uiAct(rd, "topic", { toggle: s.id });
  assert.ok(!s.researchDisabled, "Access Denied.");
  c.objFlags |= 1;
  c.uiAct(rd, "topic", { toggle: s.id });
  assert.ok(s.researchDisabled && !s.working, "an emagged controller lets anyone");
});
