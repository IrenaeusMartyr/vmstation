// The thermoelectric generator with its two circulators, and the gas miners
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("teg and gas miners", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { airOf } = await import("../src/game/atmos/air");
  await bootGame();
  const lvl = world.loadSpaceLevel("teg test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;

  // Generator facing south, the hot circulator east of it facing west, the cold one west of it facing east
  const teg = world.spawn<any>("/obj/machinery/power/generator", at(10, 10), { dir: 2 });
  const hot = world.spawn<any>("/obj/machinery/atmospherics/components/binary/circulator", at(11, 10), { dir: 8 });
  const cold = world.spawn<any>("/obj/machinery/atmospherics/components/binary/circulator/cold", at(9, 10), { dir: 4 });
  // Pipes on each circulator's inlet and outlet
  for (const [x, y] of [[11, 11], [11, 9], [9, 11], [9, 9]]) world.spawn<any>("/obj/machinery/atmospherics/pipe/simple/general/visible", at(x, y), { dir: 1 });
  // Machinery placed after the air subsystem started is set up once the placing is done (setup_template_machinery)
  await Promise.resolve();
  teg.findCircs();
  assert.equal(teg.hotCirc, hot, "hot circulator linked");
  assert.equal(teg.coldCirc, cold, "cold circulator linked");
  assert.ok(hot.nodes.every(Boolean) && cold.nodes.every(Boolean), "circulators piped in");
  // Hot, high-pressure gas on the hot inlet and cold gas on the cold inlet
  const [, hotIn] = hot.airs;
  const [, coldIn] = cold.airs;
  hotIn.gases = { plasma: 200 };
  hotIn.temperature = 2000;
  coldIn.gases = { n2: 200 };
  coldIn.temperature = 80;
  teg.powernet = { newavail: 0, load: 0, avail: 0, surplus: () => 0 };
  teg.processAtmos();
  assert.ok(teg.lastgen > 0, `generated energy (${teg.lastgen})`);
  assert.ok(hot.lastPressureDelta > 0 && cold.lastPressureDelta > 0, "gas pushed through both");
  assert.ok(hot.airs[0].temperature < 2000 && hot.airs[0].temperature > 80, "hot loop cooled");
  teg.process(2);
  assert.ok(teg.powernet.newavail > 0, "power put onto the grid");
  assert.match(teg.uiData().html, /Output:/);

  // A circulator with no pressure difference does nothing
  hotIn.gases = {};
  const before = teg.lastgen;
  teg.processAtmos();
  assert.equal(teg.lastgen, before, "no flow, no power");

  // Gas miners pump their gas into the room, and stop when they're venting to space or over pressure
  const miner = world.spawn<any>("/obj/machinery/atmospherics/miner/oxygen", at(5, 5));
  // Miners need power: a cable node under them, or a powered area
  at(5, 5).area.requiresPower = false;
  const air = airOf(at(5, 5))!;
  const o2 = air.get("o2");
  miner.process(2);
  assert.ok(air.get("o2") > o2, "oxygen mined");
  air.gases = { o2: 1e6 };
  miner.process(2);
  assert.ok(miner.broken && /PRESSURE/.test(miner.brokenMessage), "stops over pressure");
  world.changeTurf(at(5, 5), "/turf/open/space");
  miner.process(2);
  assert.ok(/SPACE/.test(miner.brokenMessage), "won't vent to space");
});
