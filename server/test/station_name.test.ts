// The station name (names.dm station_name/new_station_name). The night shift is removed on purpose
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("station name", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const sn = await import("../src/game/station_name");
  const { Master } = await import("../src/controllers/master");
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
  await passTime(200);
  assert.equal(sn.stationName(), "Honk World");
  assert.equal(banner.name, "banner of Honk World");
  assert.ok(banner.used);

  // There is no night shift: no APC switch, and the lights keep their brightness
  const apc: any = [...world.atoms.values()].find((a: any) => a.isType("/obj/machinery/power/apc") && a.z === world.stationZ);
  assert.ok(!("nightshiftLights" in apc) && !("toggleNightshiftLights" in apc), "APCs have no night lighting");
  assert.ok(!Master.subsystems.some((ss: any) => ss.name === "Night Shift"), "nothing dims the lights at night");
});
