// The station name (names.dm station_name/new_station_name) and night shift (SSnightshift, APC night lighting)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("station name and night shift", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const sn = await import("../src/game/station_name");
  const ns = await import("../src/game/nightshift");
  const { setSecurityLevel } = await import("../src/game/announce");
  await bootGame();

  // A random name: name, suffix and an id, e.g. "Exodus Station Tau"
  for (let i = 0; i < 20; i++) {
    const n = sn.newStationName();
    assert.ok(n.split(" ").length >= 3, n);
  }
  const first = sn.stationName();
  assert.equal(sn.stationName(), first, "picked once");
  sn.setStationName("NSS Testing");
  assert.equal(sn.stationName(), "NSS Testing");

  // Night shift: every station APC dims its lights
  const apc: any = [...world.atoms.values()].find((a: any) => a.isType("/obj/machinery/power/apc") && a.z === world.stationZ && a.area?.turfs.some((t: any) => t.contents.some((c: any) => c.isType("/obj/machinery/light"))));
  const light: any = apc.area.turfs.flatMap((t: any) => t.contents).find((c: any) => c.isType("/obj/machinery/light"));
  ns.setNightShiftMode("On");
  assert.ok(ns.SSnightshift.active && apc.nightshiftLights && light.nightshiftEnabled, "night shift on");
  if (light.on) {
    assert.equal(light.lightPower, 0.45);
    assert.equal(light.lightColor, "#FFDDCC");
  }
  ns.setNightShiftMode("Off");
  assert.ok(!apc.nightshiftLights && !light.nightshiftEnabled, "and off");
  assert.equal(ns.SSnightshift.canFire, false, "admin override stops the automatic switching");

  // The automatic check: night time turns it on, red alert keeps it off
  ns.SSnightshift.active = false;
  const realTime = world.time;
  (world as any).time = realTime + 432000; // midnight, station time
  ns.SSnightshift.checkNightshift();
  assert.ok(ns.SSnightshift.active, "midnight is night");
  setSecurityLevel("red");
  ns.SSnightshift.checkNightshift();
  assert.ok(!ns.SSnightshift.active, "not at red alert");
  (world as any).time = realTime;

  // The APC's own switch, with its ten second breaker
  const ai = world.spawn<any>("/mob/living/carbon/human", apc.getTurf());
  ai.hasUnlimitedAccess = () => true;
  ai.toChat = () => {};
  apc.lastNightshiftSwitch = -Infinity;
  apc.uiAct(ai, "toggle_nightshift", {});
  assert.ok(apc.nightshiftLights, "APC switch");
  apc.uiAct(ai, "toggle_nightshift", {});
  assert.ok(apc.nightshiftLights, "breaker still cycling");
});
