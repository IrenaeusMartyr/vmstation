// The extra random events: each one runs, and the simple ones do what they say
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("station events", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSevents, eventList } = await import("../src/game/events/events");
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
  h.client = { openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {}, sendFx: () => {} };
  h.ckey = "eventtester";
  h.toChat = () => {};

  SSevents.trigger("spontaneous_appendicitis");
  assert.ok(diseasesOf(h).some((i: any) => i.def.id === "appendicitis"), "appendicitis");
  SSevents.trigger("fake_virus");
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
});
