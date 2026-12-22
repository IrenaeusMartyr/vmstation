// The old station's own rounds within a round of the frontier (docs/2026-12-21-frontier.md): the station game's modes, for the
// people who signed on with it and for nobody else
import { after, test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_GAME = "frontier";
process.env.VMSTATION_MIMIC_PRODUCTION = "false";
process.env.VMSTATION_ALL_GHOST_ROLES = "false";
process.env.VMSTATION_NO_RUINS = "1";
process.env.VMSTATION_NO_AWAY = "1";
process.env.VMSTATION_NO_LAVALAND = "1";

after(() => void setTimeout(() => process.exit(), 200));

test("the station's trouble", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { settings } = await import("../src/config");
  const { Player } = await import("../src/net/player");
  const { SSticker } = await import("../src/game/ticker");
  const { Mind } = await import("../src/game/mind");
  const { resetJobs, JOBS } = await import("../src/game/jobs");
  const { modeTags } = await import("../src/game/gamemodes/game_mode");
  const { isStationLevel } = await import("../src/game/levels");
  const { FrontierMode } = await import("../src/game/frontier/round");
  const MU = await import("../src/game/frontier/muster");
  const TR = await import("../src/game/frontier/trouble");
  const F = await import("../src/game/frontier/factions");
  const { getActivePlayerCount } = await import("../src/game/events/round_event");
  const { priorityAnnounce } = await import("../src/game/announce");
  settings.game.frontierRivals = false;
  settings.game.frontierCamps = false;
  await bootGame();
  const heard = new Map<string, string[]>();
  const join = (key: string, faction: string, post: string) => {
    const p: any = new Player(key, key, `id_${key}`, null, null as any);
    p.inLobby = true;
    Object.defineProperty(p, "connected", { value: true, configurable: true });
    heard.set(key, []);
    p.toChat = (s: string) => void heard.get(key)!.push(s);
    p.send = () => {};
    p.sendSound = () => {};
    world.players.add(p);
    MU.musterAction(p, "muster", { faction, post });
    return p;
  };
  const jobs = [...JOBS.values()].filter((J) => !J.path.startsWith("/datum/job/frontier/") && !["AI", "Cyborg"].includes(J.title)).flatMap((J) => Array(J.spawnPositions < 0 ? 4 : Math.min(2, J.spawnPositions)).fill(J.title));
  const sign = () => jobs.slice(0, 40).forEach((t, i) => MU.musterAction([...world.players][i], "muster", { faction: "station", post: t }));
  const theirs = jobs.slice(0, 40).map((t, i) => join(`hand${i}`, "station", t));
  const ann = join("ann", "nanotrasen", "captain");
  const ship = [ann, join("cat", "syndicate", "captain"), join("dan", "lizard", "hand")];
  const all = [...theirs, ...ship];
  assert.ok(theirs.length > 25 && theirs.every((p) => MU.signedFor(p)), "a crew for the station");

  // ---- every mode there is can be laid under a round, and leaves the ships alone ----
  const seen: string[] = [];
  for (const tag of modeTags()) {
    if (tag === "frontier") continue;
    sign();
    ship.forEach((p, i) => MU.musterAction(p, "muster", { faction: ["nanotrasen", "syndicate", "lizard"][i], post: i < 2 ? "captain" : "hand" }));
    for (const p of all) {
      p.ready = true;
      p.mind = new Mind(p.userkey);
    }
    const M = TR.chooseRound(all, tag);
    if (M.configTag === tag) seen.push(tag);
    assert.ok(ship.every((p) => !p.mind.specialRole), `${tag}: nobody from a ship`);
    assert.ok(M.preSetup() && !M.requiredJobs.length, tag);
    SSticker.mode = M;
    const got = MU.assignPosts(all);
    for (const p of theirs) {
      const title = got.get(p);
      assert.ok(title || p.mind.assignedRole, `${tag}: ${p.userkey} has something to do`);
      assert.ok(!title || !p.mind.restrictedRoles.includes(title), `${tag}: ${title} isn't what ${p.mind.specialRole} can be`);
    }
    assert.deepStrictEqual(ship.map((p) => got.get(p)), [F.FACTIONS.nanotrasen.titles.captain, F.FACTIONS.syndicate.titles.captain, F.FACTIONS.lizard.titles.hand]);
    M.qdel();
    SSticker.mode = null;
    resetJobs();
    for (const p of all) p.mind = null;
  }
  for (const tag of ["traitor", "changeling", "cult", "wizard", "nuclear", "revolution", "extended"]) assert.ok(seen.includes(tag), `${tag} runs: ${seen}`);
  // With nobody on the station there is only the frontier
  for (const p of all) MU.musterAction(p, "muster_leave", {});
  assert.ok(TR.chooseRound(all, "secret") instanceof FrontierMode);

  // ---- a whole round of one ----
  sign();
  ship.forEach((p, i) => MU.musterAction(p, "muster", { faction: ["nanotrasen", "syndicate", "lizard"][i], post: i < 2 ? "captain" : "hand" }));
  SSticker.modeChoice = "traitor";
  await SSticker.setupRound();
  assert.strictEqual(SSticker.phase, "playing");
  const M = SSticker.mode!;
  assert.strictEqual(M.configTag, "traitor");
  assert.ok(theirs.every((p) => p.mob && isStationLevel(p.mob.z)), "the station's crew are on it");
  assert.ok(theirs.some((p) => (p.mob?.mind ?? p.mind)?.isAntag()), "and one of them isn't what they seem");
  assert.ok(ship.every((p) => !p.mob.mind.isAntag() && F.factionOfMob(p.mob)), "nobody on the ships is");
  assert.strictEqual(M.checkFinished(), false);
  M.process();
  assert.match(M.specialReport(), /Lantern Reach/);
  assert.strictEqual(getActivePlayerCount(true), theirs.length, "events count who is on the station");
  for (const h of heard.values()) h.length = 0;
  priorityAnnounce("The kettle is on fire.");
  assert.ok(heard.get("hand0")!.some((s) => s.includes("kettle")));
  assert.ok(!heard.get("ann")!.some((s) => s.includes("kettle")), "the ships don't hear about the kettle");
});
