// Game modes: the mode list, each mode's antagonist selection and round result, and the ticker starting a round
// with the mode it picked
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("game modes", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { JoblessRole } = await import("@vmstation/shared");
  const { Mind, minds } = await import("../src/game/mind");
  const { dataCore } = await import("../src/game/datacore");
  const GM = await import("../src/game/gamemodes/game_mode");
  const { SpecialRole } = await import("../src/game/antag/roles");
  const { Changeling, changelingRound } = await import("../src/game/antag/changeling");
  const { Devil } = await import("../src/game/antag/devil");
  const { NukeOp, NukeOpLeader, ClownOperativeLeader, NukeResult, OperativeRole, nuclearRound } = await import("../src/game/antag/nukeops");
  const { stationGoals, GOAL_TYPES } = await import("../src/game/station_goals/goals");
  const { gameOptions } = await import("../src/game/gamemodes/game_options");
  const { SSticker } = await import("../src/game/ticker");
  const { englishList, pickNTake } = await import("../src/game/util");
  await bootGame();

  // Helpers: a readied lobby player with a mind, wanting every antagonist role
  const lvl = world.loadSpaceLevel("modes test", "space", 30, 30, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  let n = 0;
  const lobbyPlayer = (roles: string[] = Object.values(SpecialRole)) => {
    const ck = `modeplayer${n++}`;
    const p: any = new Player(ck, ck, `id_${ck}`, null, null);
    p.conn = { send: () => {} };
    p.toChat = () => {};
    p.sendSound = () => {};
    p.openWindow = () => {};
    p.inLobby = true;
    p.ready = true;
    p.prefs.beSpecial = roles;
    p.mind = new Mind(ck);
    minds.push(p.mind);
    return p;
  };
  /** Gives a lobby player's mind a body, as the ticker would */
  const embody = (p: any, x: number, y: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(x, y));
    h.toChat = () => {};
    h.mind = p.mind;
    p.mind.current = h;
    h.userkey = p.userkey;
    return h;
  };

  // Utility helpers
  assert.equal(englishList(["a", "b", "c"]), "a, b and c");
  assert.equal(englishList([]), "nothing");
  const bag = [1, 2, 3];
  const took = pickNTake(bag);
  assert.ok(took && bag.length === 2 && !bag.includes(took), "pick_n_take removes what it picks");

  // Every original mode registers under its config tag
  for (const tag of ["extended", "secret_extended", "traitor", "traitorbro", "traitorchan", "internal_affairs", "changeling", "nuclear", "clownops", "revolution", "cult", "clockwork_cult", "wizard", "monkey", "devil", "devil_agents", "meteor", "sandbox", "gang"]) {
    assert.ok(GM.modeTags().includes(tag), `${tag} registered`);
  }
  assert.equal(GM.pickMode("nonexistent").configTag, "extended", "unknown tags fall back to extended");

  // Changeling: scaled count, team mode, and the latejoin cap
  {
    const mode = GM.pickMode("changeling");
    const ready = Array.from({ length: 16 }, () => lobbyPlayer());
    assert.ok(mode.canStart(ready), "changeling can start with 16 players");
    assert.ok(mode.preSetup());
    const lings = ready.filter((p) => p.mind.specialRole === SpecialRole.Changeling);
    // CHANGELING_SCALING_COEFF 6 by default: max(1, min(round(16/12)+2, round(16/6))) = 2, round() flooring
    assert.equal(lings.length, Math.max(1, Math.min(Math.floor(16 / 12) + 2, Math.floor(16 / 6))));
    lings.forEach((p, i) => embody(p, 2 + i, 2));
    mode.postSetup(false);
    for (const p of lings) {
      const datum = p.mind.hasAntagDatum(Changeling);
      assert.ok(datum?.teamMode, "roundstart changelings are in team mode");
    }
    changelingRound.teamObjectiveType = null;
  }

  // Nuclear: operatives are pulled from the job pool, the first leads, and all share one team
  {
    const mode = GM.pickMode("nuclear");
    const ready = Array.from({ length: 30 }, () => lobbyPlayer());
    assert.ok(mode.canStart(ready), "nuclear can start with 30 players");
    assert.ok(mode.preSetup());
    const ops = ready.filter((p) => p.mind.assignedRole === OperativeRole.Nuclear);
    assert.equal(ops.length, 3, "one operative per ten players");
    assert.ok(ops.every((p) => p.mind.specialRole === OperativeRole.Nuclear));
    ops.forEach((p, i) => embody(p, 2 + i, 6));
    mode.postSetup(false);
    const leader = ops.map((p) => p.mind.hasAntagDatum(NukeOpLeader)).find(Boolean);
    assert.ok(leader, "a leader");
    const team = nuclearRound.team;
    assert.ok(team && ops.every((p) => p.mind.hasAntagDatum(NukeOp)?.nukeTeam === team), "one team");
    // With the disk safe on the station and no evacuation, the crew wins
    for (const p of ops) p.mind.current.death();
    assert.ok(team!.operativesDead(), "operatives dead");
    assert.equal(team!.getResult(), NukeResult.CrewWin);
    const result = mode.setRoundResult();
    assert.equal(result.modeResult, "loss - evacuation - disk secured");
    assert.equal(result.newsReport, GM.NewsReport.OperativesKilled);
    // A nuke going off on the station ends it
    mode.onNukeExplosion(0);
    assert.ok(mode.stationWasNuked && mode.checkWin(), "station nuked");
    nuclearRound.team = null;
  }

  // Clown ops: clown roles and the clown leader datum
  {
    const mode = GM.pickMode("clownops");
    const ready = Array.from({ length: 30 }, () => lobbyPlayer());
    assert.ok(mode.canStart(ready) && mode.preSetup());
    const ops = ready.filter((p) => p.mind.assignedRole === OperativeRole.Clown);
    assert.equal(ops.length, 3, "clown operatives");
    ops.forEach((p, i) => embody(p, 2 + i, 8));
    mode.postSetup(false);
    assert.ok(ops.some((p) => p.mind.hasAntagDatum(ClownOperativeLeader)), "a clown leader");
    nuclearRound.team = null;
  }

  // Devil agents: at least three devils, each racing a rival
  {
    const mode = GM.pickMode("devil_agents");
    const ready = Array.from({ length: 25 }, () => lobbyPlayer());
    assert.ok(mode.canStart(ready) && mode.preSetup());
    const devils = ready.filter((p) => p.mind.specialRole === SpecialRole.Devil);
    assert.ok(devils.length >= 3, "three or more devils");
    devils.forEach((p, i) => embody(p, 2 + i, 10));
    mode.postSetup(false);
    for (const p of devils) assert.ok(p.mind.hasAntagDatum(Devil)?.ascendable, "roundstart devils can ascend");
    const objectiveCount = devils.reduce((sum, p) => sum + p.mind.hasAntagDatum(Devil).objectives.length, 0);
    assert.ok(objectiveCount >= devils.length * 2 - devils.length, "devils have objectives");
  }

  // Gang: two gangs of two bosses below forty players
  {
    const mode = GM.pickMode("gang");
    assert.equal(mode.probability, gameOptions.probabilities.get("gang") ?? 2, "gang's default weight");
    const ready = Array.from({ length: 20 }, () => lobbyPlayer());
    assert.ok(mode.canStart(ready) && mode.preSetup());
    const bosses = ready.filter((p) => p.mind.specialRole === SpecialRole.Gangster);
    assert.equal(bosses.length, 4, "two bosses for each of two gangs");
    bosses.forEach((p, i) => embody(p, 2 + i, 12));
    mode.postSetup(false);
    const { gangs } = await import("../src/game/antag/gang");
    assert.equal(gangs.length, 2);
    assert.ok(gangs.every((g) => g.bosses.length === 2), "every gang has its bosses");
  }

  // Clockwork cult: the round can't end while the Ark stands
  {
    const { clockState } = await import("../src/game/antag/clockcult");
    const mode = GM.pickMode("clockwork_cult");
    const ark = clockState.ark;
    clockState.ark = { destroyed: false } as any;
    assert.equal(mode.checkFinished(), false, "the Ark keeps the round going");
    clockState.ark = ark;
    clockState.gatewayActivated = true;
    assert.equal(mode.setRoundResult().newsReport, GM.NewsReport.ClockSummon);
    clockState.gatewayActivated = false;
    assert.equal(mode.setRoundResult().newsReport, GM.NewsReport.CultFailure);
  }

  // Announced extended authorizes every station goal at once
  {
    stationGoals.length = 0;
    GM.pickMode("extended").generateStationGoals();
    assert.equal(stationGoals.length, GOAL_TYPES.length, "every goal");
    stationGoals.length = 0;
    GM.pickMode("secret_extended").generateStationGoals();
    assert.equal(stationGoals.length, 1, "secret extended stays within the budget");
    stationGoals.length = 0;
  }

  // The ticker: a forced mode that can't start sends everyone back to the lobby
  for (const p of [...world.players]) world.players.delete(p);
  const players = Array.from({ length: 3 }, () => lobbyPlayer());
  for (const p of players) {
    p.mind = null;
    world.players.add(p);
  }
  SSticker.phase = "lobby";
  SSticker.modeChoice = "nuclear";
  await SSticker.setupRound();
  assert.equal(SSticker.phase, "lobby", "not enough players for nuclear");
  assert.ok(players.every((p) => p.inLobby && !p.mind), "nobody left the lobby");

  // A forced extended round starts: the crew spawn with records, and the mode is set up
  for (const p of players) p.prefs.joblessRole = JoblessRole.BeOverflow;
  SSticker.modeChoice = "extended";
  await SSticker.setupRound();
  assert.equal(SSticker.phase, "playing");
  assert.equal(SSticker.mode?.configTag, "extended");
  assert.ok(SSticker.mode?.gamemodeReady && SSticker.setupDone, "post_setup ran");
  for (const p of players) {
    assert.ok(!p.inLobby && dataCore.locked.some((L) => L.fields.mindref === p.mob?.mind), "spawned with a crew record");
    assert.ok(SSticker.joinedPlayers.has(p.userkey), "joined the round");
  }
  assert.equal(GM.joinedPlayerCount(), players.length, "the modes see who joined");
  assert.ok(GM.roundInProgress());
  assert.equal(SSticker.lobbyPacket(players[0]).mode, "extended", "announced modes are public");
});
