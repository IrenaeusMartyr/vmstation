// The tachyon-doppler arrays and the smoke machine
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("doppler arrays and the smoke machine", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { EAST, WEST } = await import("@vmstation/shared");
  const sci = await import("../src/game/machinery/science_machines");
  const { SSresearch } = await import("../src/game/research/techweb");
  const { explosion } = await import("../src/game/explosion");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const u = world.spawn<any>("/mob/living/carbon/human", at(0));
  u.client = stub();
  u.userkey = "scientist";

  // A research array facing east hears a bomb to the east, and sells the data once
  const arr = world.spawn<any>("/obj/machinery/doppler_array/research/science", at(0));
  assert.ok(arr instanceof sci.ResearchDopplerArray);
  arr.stat &= ~1;
  arr.dir = EAST;
  const epicenter = world.turfAt(here.x + 40, here.y, here.z) as any;
  const before = (SSresearch.scienceTech.researchPoints["General Research"] ?? 0);
  arr.senseExplosion(epicenter, 5, 10, 20, 0.1, 5, 10, 20);
  assert.equal(arr.messageLog.length, 1, "logged");
  assert.ok(arr.messageLog[0].includes(`grid (${epicenter.x},${epicenter.y})`));
  assert.ok((SSresearch.scienceTech.researchPoints["General Research"] ?? 0) > before, "points for the bomb");
  const after = (SSresearch.scienceTech.researchPoints["General Research"] ?? 0);
  arr.nextAnnounce = 0;
  arr.senseExplosion(epicenter, 5, 10, 20, 0.1, 5, 10, 20);
  assert.equal((SSresearch.scienceTech.researchPoints["General Research"] ?? 0), after, "the same bomb twice is worth nothing");
  // Facing away, it hears nothing
  arr.nextAnnounce = 0;
  arr.dir = WEST;
  arr.senseExplosion(epicenter, 5, 10, 20, 0.1, 5, 10, 20);
  assert.equal(arr.messageLog.length, 2);
  // The real explosion reaches it through the event
  arr.dir = EAST;
  arr.nextAnnounce = 0;
  explosion(epicenter, 0, 0, 1);
  // The explosion waits a tick before it goes off
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(arr.messageLog.length, 3, "heard a real explosion");

  // Smoke machine: fill it, switch it on, and it puffs
  const sm = world.spawn<any>("/obj/machinery/smoke_machine", at(2));
  assert.ok(sm instanceof (await import("../src/game/reagents/chemistry_machinery/smoke_machine")).SmokeMachine);
  sm.stat = 0;
  sm.isOperational = () => true;
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", at(2));
  beaker.reagents.add("/datum/reagent/water", 30);
  beaker.amountPerTransferFromThis = 30;
  sm.attackBy(beaker, u);
  assert.equal(sm.reagents.total, 30, "filled");
  sm.uiAct(u, "power", {});
  assert.ok(sm.on);
  sm.process(2);
  assert.ok(at(2).contents.some((c: any) => c.isType("/obj/effect/particle_effect/smoke")), "smoke");
  assert.ok(sm.reagents.total < 30, "used some up");
  sm.uiAct(u, "purge", {});
  sm.process(2);
  assert.ok(!sm.on, "switches off when empty");
});
