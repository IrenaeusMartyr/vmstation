// The extra random events: each one runs, and the simple ones do what they say
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("station events", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSevents, eventList } = await import("../src/game/events/events");
  // a new event starts on SSevents' next fire, as in the original; the tests run that by hand
  const { processRunningEvents } = await import("../src/game/events/round_event");
  const { stopTimedEvents } = await import("../src/game/events/round_event");
  const { diseasesOf, infect } = await import("../src/game/disease/disease");
  const { hasStatus } = await import("../src/game/status_effects");
  const SE = await import("../src/game/events/station_events");
  await bootGame();
  const ids = eventList().map((e) => e.id);
  for (const id of ["camera_failure", "processor_overload", "mice_migration", "spontaneous_appendicitis", "brain_trauma", "fake_virus", "disease_outbreak", "high_priority_bounty", "wormholes", "anomaly_grav", "anomaly_vortex", "vent_clog", "vent_clog_beer", "vent_clog_plasma_decon", "grey_tide", "sentience", "meteor_wave_meaty", "major_dust", "space_dust"]) assert.ok(ids.includes(id), `${id} registered`);

  // A crewmember with a client for the illness events
  const lvl = world.loadSpaceLevel("events test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const h = world.spawn<any>("/mob/living/carbon/human", world.turfAt(5, 5, lvl.z));
  h.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {}, sendFx: () => {} };
  h.userkey = "eventtester";
  h.toChat = () => {};

  SSevents.trigger("spontaneous_appendicitis");
  processRunningEvents();
  assert.ok(diseasesOf(h).some((i: any) => i.def.id === "appendicitis"), "appendicitis");
  // The fake virus picks from the player list
  (world.players as Set<any>).add(new Proxy({ mob: h, userkey: "eventtester", prefs: {} }, { get: (o: any, k) => (k in o ? o[k] : () => {}) }));
  SSevents.trigger("fake_virus");
  processRunningEvents();
  assert.ok(hasStatus(h, "fake_virus"), "imaginary symptoms");
  assert.ok(infect(h, "magnitis") && infect(h, "brainrot"), "the outbreak diseases exist");

  // Wormholes send you next to a random wormhole (possibly the same one)
  const w1 = world.spawn<any>("/obj/effect/portal/wormhole", world.turfAt(3, 3, lvl.z));
  const w2 = world.spawn<any>("/obj/effect/portal/wormhole", world.turfAt(15, 15, lvl.z));
  const crate = world.spawn<any>("/obj/item/crowbar", world.turfAt(3, 4, lvl.z));
  assert.ok(w1.teleport(crate), "went through");
  const near = (w: any) => Math.max(Math.abs(crate.x - w.x), Math.abs(crate.y - w.y)) <= 1;
  assert.ok(near(w1) || near(w2), "through the wormhole");
  w1.qdel();
  w2.qdel();

  // Everything else at least runs
  for (const id of ["camera_failure", "processor_overload", "mice_migration", "brain_trauma", "disease_outbreak", "high_priority_bounty", "anomaly_grav", "vent_clog", "grey_tide", "meteor_wave_meaty", "major_dust", "space_dust"]) assert.ok(SSevents.trigger(id), id);
  stopTimedEvents();
  assert.equal(typeof SE.triggerMigration, "function");

  const { eventsRunning } = await import("../src/game/events/events");
  const latest = () => eventsRunning().at(-1) as any;
  const runOut = (E: any) => {
    for (let i = 0; i < 200 && eventsRunning().includes(E); i++) E.process();
  };

  // High priority bounty: a new bounty worth three times its reward
  const { bounties } = await import("../src/game/cargo/bounties");
  const before = bounties.length;
  SSevents.trigger("high_priority_bounty");
  runOut(latest());
  assert.equal(bounties.length, before + 1, "a new bounty");
  assert.ok(bounties.at(-1)!.highPriority, "marked high priority");

  // Grey tide: the doors of the picked departments open and stay locked open
  SSevents.trigger("grey_tide");
  const tide = latest();
  assert.ok(tide.areasToOpen.length, "picked some departments");
  const doorArea = tide.areasToOpen.find((A: any) => A.turfs.some((T: any) => T.contents.some((c: any) => c.isType("/obj/machinery/door/airlock") && !c.criticalMachine)));
  runOut(tide);
  if (doorArea) {
    const door = doorArea.turfs.flatMap((T: any) => T.contents).find((c: any) => c.isType("/obj/machinery/door/airlock") && !c.criticalMachine && !c.emagged);
    assert.ok(door.locked && (door.operating || !door.density), "opened and bolted");
  }

  // Plasma decontamination: smoke from the vents turns plasma into nitrogen
  const { airOf } = await import("../src/game/atmos/air");
  const ventT = world.level(world.stationZ)!.turfs.find((t: any) => t?.isType("/turf/open/floor") && airOf(t) && !t.contents.some((c: any) => c.density))!;
  const vent = world.spawn<any>("/obj/machinery/atmospherics/components/unary/vent_scrubber", ventT);
  const air = airOf(ventT)!;
  air.gases.plasma = 50;
  SSevents.trigger("vent_clog_plasma_decon");
  const decon = latest();
  assert.ok(decon.vents.includes(vent), "our vent is on the list");
  runOut(decon);
  assert.ok(!air.gases.plasma, "the plasma is gone");

  // The anomaly events throw when there's nowhere to put one, and spawn it otherwise
  SSevents.trigger("anomaly_grav");
  const anomaly = latest();
  if (anomaly) {
    runOut(anomaly);
    assert.ok(anomaly.impactArea, "an area was picked");
  }
  stopTimedEvents();
});
