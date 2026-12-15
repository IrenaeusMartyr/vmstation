// Portable atmospherics (portable/*.dm): scrubbers filter the room into their tank, pumps fill a held tank, and
// canisters connect to ports, release through their valve and burst when broken
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("portable pumps, scrubbers and canisters", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { PortablePump, PortableScrubber } = await import("../src/game/atmos/portable");
  const { airOf } = await import("../src/game/atmos/air");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked() && airOf(t) && !t.contents.some((c: any) => c.type.includes("atmospherics"))) { floor = t; break; }
  const air = airOf(floor)!;
  air.gases.plasma = 20;
  const s = world.spawn<any>("/obj/machinery/portable_atmospherics/scrubber", floor);
  assert.ok(s instanceof PortableScrubber);
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  await s.uiAct(h, "power", {});
  for (let i = 0; i < 10; i++) s.processAtmos(); // 40% of the room per tick, like the original
  assert.ok((air.gases.plasma ?? 0) < 1, `plasma scrubbed (${air.gases.plasma})`);
  assert.ok(s.airContents.gases.plasma > 19.8, "into the scrubber");
  assert.ok((air.gases.o2 ?? 0) > 1, "oxygen left alone");

  // Pump: with a tank in and the direction set in, the pump's gas goes into the tank
  const p = world.spawn<any>("/obj/machinery/portable_atmospherics/pump", floor);
  assert.ok(p instanceof PortablePump);
  p.airContents.merge(s.airContents.remove(s.airContents.totalMoles()));
  const tank = world.spawn<any>("/obj/item/tank/internals/plasma", floor);
  tank.air.gases = {};
  h.putInHand(tank, h.activeHand);
  p.attackBy(tank, h);
  assert.equal(p.holding, tank);
  await p.uiAct(h, "direction", {});
  await p.uiAct(h, "pressure", { pressure: 500 });
  await p.uiAct(h, "power", {});
  p.processAtmos();
  assert.ok(Math.abs(tank.air.pressure() - 500) < 5, `tank filled to 500 kPa (${tank.air.pressure()})`);

  // Canisters: wrench onto a connector port to join the pipe network
  const port = world.spawn<any>("/obj/machinery/atmospherics/components/unary/portables_connector", floor, { dir: 2 });
  await Promise.resolve();
  const can = world.spawn<any>("/obj/machinery/portable_atmospherics/canister/oxygen", floor);
  assert.ok(can.airContents.gases.o2 > 100, "a full oxygen canister");
  const wrench = world.spawn<any>("/obj/item/wrench", floor);
  h.putInHand(wrench, h.activeHand);
  can.attackBy(wrench, h);
  assert.equal(can.connectedPort, port, "connected");
  assert.equal(port.connectedDevice, can);
  assert.ok(can.anchored, "anchored to the port");
  can.attackBy(wrench, h);
  assert.ok(!can.connectedPort && !can.anchored, "disconnected");
  // The valve (a passive gate) releases gas into the room up to the release pressure
  const before = air.totalMoles();
  await can.uiAct(h, "pressure", { pressure: "max" });
  await can.uiAct(h, "valve", {});
  can.processAtmos();
  assert.ok(air.totalMoles() > before, "released into the room");
  // Breaking it dumps everything
  can.objBreak();
  assert.ok(can.airContents.totalMoles() < 0.01 && !can.density, "broken open");
});
