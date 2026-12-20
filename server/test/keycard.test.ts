// Two heads, two keycard devices: red alert and emergency maint access
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("keycard authentication", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { KeycardAuth, keycardState } = await import("../src/game/machinery/keycard_auth");
  const { security } = await import("../src/game/announce");
  const { Airlock } = await import("../src/game/machinery/airlock");
  const { JOBS } = await import("../src/game/jobs");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const a = world.spawn<any>("/obj/machinery/keycard_auth", floor);
  const b = world.spawn<any>("/obj/machinery/keycard_auth", floor);
  a.stat = 0; b.stat = 0;
  assert.ok(a instanceof KeycardAuth);
  const cap = world.spawn<any>("/mob/living/carbon/human", floor);
  const hop = world.spawn<any>("/mob/living/carbon/human", floor);
  for (const [m, job] of [[cap, "Captain"], [hop, "Head of Personnel"]] as const) {
    const id = world.spawn<any>("/obj/item/card/id", floor);
    id.access = [...JOBS.get(job)!.getAccess()];
    m.equipToSlot(id, "wear_id", true);
  }
  const grey = world.spawn<any>("/mob/living/carbon/human", floor);
  assert.equal(a.uiAct(grey, "red_alert"), false, "no access no alert");
  a.uiAct(cap, "red_alert");
  assert.ok(a.waiting);
  assert.equal(b.eventSource, a, "other device lit up");
  b.uiAct(hop, "auth_swipe");
  assert.equal(security.level, "red");
  await passTime(2300);
  assert.ok(!a.waiting && !b.eventSource, "reset after 2s");
  a.uiAct(cap, "emergency_maint");
  b.uiAct(hop, "auth_swipe");
  assert.ok(keycardState.emergencyAccess);
  const maint = [...world.atoms.values()].find((x: any) => x instanceof Airlock && x.getTurf()?.area?.type.startsWith("/area/maintenance")) as any;
  if (maint) assert.ok(maint.emergency, "maint doors on emergency access");
});
