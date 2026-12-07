// Antagonist events and cinematics: registration, the departmental uprising, cinematics holding watchers still
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("antag events and cinematics", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Separatist } = await import("../src/game/events/antag_events");
  const { SSevents, eventList } = await import("../src/game/events/events");
  const { playCinematic, cinematicLocked } = await import("../src/game/cinematic");
  await bootGame();
  const ids = eventList().map((e) => e.id);
  for (const id of ["abductor", "blob", "operative", "wiz_fake_explosion", "wiz_deprevolt", "pirates", "space_dragon", "nightmare", "morph", "spacevine", "portal_storm_syndicate", "portal_storm_narsie", "easter", "rabbitrelease"]) assert.ok(ids.includes(id), `${id} registered`);

  const lvl = world.loadSpaceLevel("antag events test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const mk = (job: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", world.turfAt(3, 3, lvl.z));
    h.ckey = `p_${job}`;
    h.job = job;
    h.toChat = () => {};
    return h;
  };
  const crew = ["Assistant", "Medical Doctor", "Station Engineer", "Scientist", "Cargo Technician", "Cook"].map(mk);
  SSevents.trigger("wiz_deprevolt");
  const seps = crew.filter((h: any) => h.mind?.hasAntagDatum(Separatist));
  assert.equal(seps.length, 1, "one department rose up");

  // A cinematic holds its watchers still until it's done
  const sent: any[] = [];
  crew[0].client = { sendFx: (f: any) => sent.push(f), sendSound: () => {} };
  const done = playCinematic("nuke_far", [crew[0]]);
  assert.ok(cinematicLocked.has(crew[0]), "locked while it plays");
  await done;
  assert.ok(!cinematicLocked.has(crew[0]), "free afterwards");
  let special = false;
  await playCinematic("fake", [crew[0]], () => (special = true)).catch(() => {});
  assert.ok(special, "the callback ran");
  assert.ok(sent.some((f) => f.kind === "cinematic" && f.steps?.[0]?.state === "intro_nuke"), "the screen was sent");
});
