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

  // The station charter: a standard name is approved at once and only once; any other waits for the admins
  const { prompts } = await import("../src/game/input");
  const { SSblackbox } = await import("../src/game/blackbox");
  const { handleUIAction } = await import("../src/game/ui");
  const floor = [...world.level(world.stationZ)!.turfs].find((t: any) => t && t.isType("/turf/open/floor") && !t.isBlocked()) as any;
  const cap = world.spawn<any>("/mob/living/carbon/human", floor);
  cap.name = cap.realName = "Cap Tain";
  const said: string[] = [];
  cap.toChat = (m: string) => said.push(m);
  const charter = world.spawn<any>("/obj/item/station_charter", floor);
  const answer = (t: string) => ((prompts as any).text = async () => t);
  const settle = () => new Promise((r) => setImmediate(r));
  answer("Stanford Station 42");
  charter.attackSelf(cap);
  await settle();
  assert.equal(sn.stationName(), "Stanford Station 42", "the standard format is approved");
  assert.match(said.join("|"), /automatically approved/);
  assert.equal(charter.name, "station charter for Stanford Station 42");
  assert.ok((SSblackbox.feedbackData("station_renames") as string[]).includes("Stanford Station 42"));
  charter.attackSelf(cap);
  await settle();
  assert.match(said.at(-1)!, /already been named/);
  // A custom name: sent to the admins, who can reject it
  const banner = world.spawn<any>("/obj/item/station_charter/flag", floor);
  answer("Honk World");
  banner.attackSelf(cap);
  await settle();
  assert.match(said.at(-1)!, /sent to your employers/);
  assert.ok(banner.responseTimerId);
  const adminP: any = { mob: cap, userkey: "adm", isAdmin: () => true, checkRights: () => true, toChat() {} };
  await handleUIAction(adminP, "charter", "reject_custom_name", { id: banner.id });
  assert.equal(banner.responseTimerId, null, "rejected");
  assert.equal(sn.stationName(), "Stanford Station 42");
  // Unrejected, it goes through after the approval time (a decisecond here rather than a minute)
  banner.approvalTime = 1;
  answer("Honk World");
  banner.attackSelf(cap);
  await settle();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(sn.stationName(), "Honk World");
  assert.equal(banner.name, "banner of Honk World");
  assert.ok(banner.used);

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
