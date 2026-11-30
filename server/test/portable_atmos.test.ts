// portable scrubbers eat plasma, portable pumps fill tanks
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("portable pumps and scrubbers", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { PortablePump, PortableScrubber } = await import("../src/game/atmos/portable");
  const { airOf } = await import("../src/game/atmos/air");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked() && airOf(t)) { floor = t; break; }
  const air = airOf(floor)!;
  air.gases.plasma = 20;
  const s = world.spawn<any>("/obj/machinery/portable_atmospherics/scrubber", floor);
  assert.ok(s instanceof PortableScrubber);
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  s.uiAct(h, "power", {});
  for (let i = 0; i < 10; i++) s.process(); // 40% of the room per tick, like the original
  assert.ok((air.gases.plasma ?? 0) < 1, `plasma scrubbed (${air.gases.plasma})`);
  assert.ok(s.air.gases.plasma > 19.8, "into the scrubber");
  assert.ok((air.gases.o2 ?? 0) > 1, "oxygen left alone");
  // pump: tank in, direction in = suck the pump's air into the tank... set it up: pump holds the scrubbed plasma
  const p = world.spawn<any>("/obj/machinery/portable_atmospherics/pump", floor);
  assert.ok(p instanceof PortablePump);
  p.air.merge(s.air.remove(s.air.totalMoles()));
  const tank = world.spawn<any>("/obj/item/tank/internals/plasma", floor);
  tank.air.gases = {};
  h.putInHand(tank, h.activeHand);
  p.attackBy(tank, h);
  assert.equal(p.holding, tank);
  p.uiAct(h, "direction", {}); // in: pump -> tank
  p.uiAct(h, "pressure", { value: 500 });
  p.uiAct(h, "power", {});
  p.process();
  assert.ok(Math.abs(tank.air.pressure() - 500) < 5, `tank filled to 500 kPa (${tank.air.pressure()})`);
});
