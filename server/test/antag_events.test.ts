// Antagonist events and cinematics: registration, the departmental uprising, cinematics holding watchers still
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("antag events and cinematics", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Separatist, Nation } = await import("../src/game/events/antag_events");
  const { mindOf } = await import("../src/game/mind");
  const { eventsRunning } = await import("../src/game/events/events");
  const { SSevents, eventList } = await import("../src/game/events/events");
  const { playCinematic } = await import("../src/game/cinematic");
  const { processRunningEvents } = await import("../src/game/events/round_event");
  const { passTime } = await import("./helpers/game_time");
  await bootGame();
  const ids = eventList().map((e) => e.id);
  for (const id of ["abductor", "blob", "operative", "wiz_fake_explosion", "wiz_deprevolt", "pirates", "space_dragon", "nightmare", "morph", "spacevine", "portal_storm_syndicate", "portal_storm_narsie", "easter", "rabbitrelease"]) assert.ok(ids.includes(id), `${id} registered`);

  const lvl = world.loadSpaceLevel("antag events test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const mk = (job: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", world.turfAt(3, 3, lvl.z));
    h.userkey = `p_${job}`;
    mindOf(h).assignedRole = job;
    h.toChat = () => {};
    return h;
  };
  const crew = ["Assistant", "Medical Doctor", "Station Engineer", "Scientist", "Cargo Technician", "Cook"].map(mk);
  SSevents.trigger("wiz_deprevolt");
  // a new event starts on SSevents' next fire, as in the original; here there's no round, so its processing runs by hand
  processRunningEvents();
  const seps = crew.filter((h: any) => h.mind?.hasAntagDatum(Separatist));
  assert.equal(seps.length, 1, "one department rose up");
  const nation = seps[0].mind.hasAntagDatum(Separatist).getTeam();
  assert.ok(nation instanceof Nation && nation.members.length === 1, "the separatists are one nation");

  // Portal storm: two stormtroopers and ten shocktroops come through, then it ends
  const countTroops = () => [...world.mobs].filter((m: any) => m.isType("/mob/living/simple_animal/hostile/syndicate") && m.z === world.stationZ).length;
  const troopsBefore = countTroops();
  SSevents.trigger("portal_storm_syndicate");
  const storm = eventsRunning().at(-1) as any;
  for (let i = 0; i < 100 && eventsRunning().includes(storm); i++) storm.process();
  assert.ok(!eventsRunning().includes(storm), "the storm passed");
  assert.equal(countTroops() - troopsBefore, 12, "every hostile and boss came through");

  // Ghost role events: no volunteers is reported to the admins
  const adminChat: string[] = [];
  const admin: any = new Proxy({ userkey: "admin", prefs: {}, mob: null, toChat: (m: string) => adminChat.push(m), isAdmin: () => true, checkRights: () => true }, { get: (o: any, k) => (k in o ? o[k] : () => {}) });
  (world.players as Set<any>).add(admin);
  SSevents.trigger("operative");
  processRunningEvents();
  // nobody answers the thirty second ghost poll
  await passTime(31000);
  assert.ok(adminChat.some((m) => m.includes("lone operative cannot be spawned due to lack of players signing up.")), "not enough players");
  (world.players as Set<any>).delete(admin);

  // The creature ghost roles: a volunteer is put in the new body, which has the antag role
  const { runGhostRole, volunteers } = await import("./helpers/ghost_role");
  for (const [id, path, role] of [
    ["space_dragon", "/mob/living/simple_animal/hostile/megafauna/dragon/space_dragon", "Space Dragon"],
    ["morph", "/mob/living/simple_animal/hostile/morph", "Morph"],
  ] as const) {
    const ev = await runGhostRole(id, volunteers(`${id}_ghost`));
    const M = ev.spawnedMobs[0];
    assert.ok(M?.isType(path), `${id} spawned`);
    assert.equal(M.userkey, `${id}_ghost`, `${id}: the volunteer is in it`);
    assert.equal(mindOf(M).specialRole, role);
    assert.ok(mindOf(M).antagDatums.length, `${id}: an antagonist`);
  }
  // The nightmare only appears in the dark; the test station may have none
  const nm = await runGhostRole("nightmare", volunteers("nightmare_ghost"));
  if (nm.status === 2 /* MapError */) assert.equal(nm.spawnedMobs.length, 0);
  else {
    assert.equal(nm.spawnedMobs[0].species.id, "nightmare");
    assert.equal(mindOf(nm.spawnedMobs[0]).specialRole, "Nightmare");
  }

  // A cinematic holds its watchers still until it's done
  const sent: any[] = [];
  crew[0].client = { sendFx: (f: any) => sent.push(f), sendSound: () => {}, playSoundLocal: () => {} };
  const done = playCinematic("nuke_far", [crew[0]]);
  assert.ok(crew[0].notransform, "locked while it plays");
  await done;
  assert.ok(!crew[0].notransform, "free afterwards");
  let special = false;
  await playCinematic("fake", [crew[0]], () => (special = true)).catch(() => {});
  assert.ok(special, "the callback ran");
  assert.ok(sent.some((f) => f.kind === "cinematic" && f.steps?.[0]?.state === "intro_nuke"), "the screen was sent");
});
