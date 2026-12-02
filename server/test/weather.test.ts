// Weather (datums/weather): stages, damage, protected areas and the screen tint
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("weather", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSweather } = await import("../src/game/weather");
  await bootGame();
  // Stage timers would race a loaded machine, so the test advances stages itself
  SSweather.dsToMs = 1e7;
  let hall: any = null;
  let maint: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor")) continue;
    if (!hall && t.area.isType("/area/hallway") && !t.contents.some((c: any) => c.density)) hall = t;
    if (!maint && t.area.isType("/area/maintenance")) maint = t;
    if (hall && maint) break;
  }
  const stub = new Proxy({}, { get: () => () => {} }) as any;
  const out = world.spawn<any>("/mob/living/carbon/human", hall);
  out.client = stub;
  const safe = world.spawn<any>("/mob/living/carbon/human", maint);
  safe.client = stub;

  // The floor is lava: anyone on the bare floor burns
  const lava = SSweather.run("floor_is_lava")!;
  assert.ok(lava.areas.has(hall.area));
  lava.start();
  assert.equal(lava.stage, 2, "main stage");
  assert.ok(out.screens().includes("weather:lava"), "the view is tinted");
  const burn = out.getFireLoss();
  SSweather.fire();
  assert.ok(out.getFireLoss() > burn, "the floor is lava");
  lava.windDown();
  lava.end();
  assert.ok(!SSweather.active.has(lava));

  // Radiation storm: maintenance is shielded
  const rad = SSweather.run("rad_storm")!;
  assert.ok(rad.areas.has(hall.area) && !rad.areas.has(maint.area), "maintenance is protected");
  rad.start();
  const r = Math.random;
  Math.random = () => 0.01;
  SSweather.fire();
  Math.random = r;
  assert.ok(out.radiation > 0 && safe.radiation === 0, "irradiated in the open, safe in maint");
  rad.end();
  out.client = safe.client = null;
});
