// controllers/subsystem/job.dm DivideOccupations(): the overflow role first, one head and the AI, then each level with
// the heads checked first; the jobless role preference for those left over; check_preferences(); the popcap; and the
// antagonist who can't be turned away
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("job assignment", async () => {
  const { bootGame } = await import("../src/game/index");
  const { Player } = await import("../src/net/player");
  const { Mind } = await import("../src/game/mind");
  const { JoblessRole } = await import("@vmstation/shared");
  const { settings } = await import("../src/config");
  const { divideOccupations, resetJobs, checkPreferences, JOBS, jobState } = await import("../src/game/jobs");
  await bootGame();

  let n = 0;
  const said = new Map<unknown, string[]>();
  const player = (jobPrefs: Record<string, string> = {}, joblessRole = JoblessRole.BeRandomJob) => {
    const ck = `jobplayer${n++}`;
    const p: any = new Player(ck, ck, `id_${ck}`, null, null);
    said.set(p, []);
    p.toChat = (m: string) => said.get(p)!.push(m);
    p.inLobby = true;
    p.ready = true;
    p.prefs.jobPrefs = jobPrefs;
    p.prefs.joblessRole = joblessRole;
    p.mind = new Mind(ck);
    return p;
  };
  const divide = (players: any[]) => {
    resetJobs();
    return divideOccupations(players)!;
  };

  // The overflow role goes to everyone who wants it, before anything else
  const assistants = [player({ Assistant: "low" }), player({ Assistant: "low", Captain: "high" })];
  let jobs = divide(assistants);
  assert.deepEqual([...jobs.values()], ["Assistant", "Assistant"]);
  assert.equal(assistants[1].mind.assignedRole, "Assistant");

  // One head is filled from any level before the others; heads are checked first on each level
  const headLow = player({ Captain: "low", Botanist: "high" });
  jobs = divide([headLow]);
  assert.equal(jobs.get(headLow), "Captain", "FillHeadPosition ignores the higher non-head preference");
  const [a, b] = [player({ "Head of Personnel": "low", Botanist: "high" }), player({ "Chief Engineer": "high" })];
  jobs = divide([a, b]);
  assert.equal(jobs.get(b), "Chief Engineer");
  assert.equal(jobs.get(a), "Botanist", "the second head waits for its own level");

  // The AI from whoever wants it at any level
  const ai = player({ AI: "low", Botanist: "medium" });
  jobs = divide([ai]);
  assert.equal(jobs.get(ai), "AI");

  // Leftovers: the jobless role preference
  JOBS.get("Botanist")!.spawnPositions = 0;
  const toOverflow = player({ Botanist: "high" }, JoblessRole.BeOverflow);
  const toRandom = player({ Botanist: "high" }, JoblessRole.BeRandomJob);
  const toLobby = player({ Botanist: "high" }, JoblessRole.ReturnToLobby);
  resetJobs();
  JOBS.get("Botanist")!.spawnPositions = 0;
  jobs = divideOccupations([toOverflow, toRandom, toLobby])!;
  assert.equal(jobs.get(toOverflow), jobState.overflowRole);
  const random = jobs.get(toRandom)!;
  assert.ok(random && random !== jobState.overflowRole && !["Captain", "Head of Personnel", "Head of Security", "Chief Engineer", "Research Director", "Chief Medical Officer"].includes(random));
  assert.ok(!jobs.has(toLobby) && !toLobby.ready);
  assert.ok(said.get(toLobby)!.includes("<b>You have failed to qualify for any job you desired.</b>"));

  // An antagonist can't be sent back: a random job
  const antag = player({}, JoblessRole.ReturnToLobby);
  antag.prefs.jobPrefs = { Botanist: "high" };
  antag.mind.specialRole = "traitor";
  resetJobs();
  JOBS.get("Botanist")!.spawnPositions = 0;
  jobs = divideOccupations([antag])!;
  assert.ok(jobs.get(antag) && antag.ready);

  // check_preferences(): no jobs and return to lobby can't get any role
  const roller = player({}, JoblessRole.ReturnToLobby);
  roller.prefs.beSpecial = ["traitor"];
  assert.equal(checkPreferences(roller), false);
  assert.ok(!roller.ready && roller.ineligibleForRoles);
  roller.ready = true;
  jobs = divide([roller]);
  assert.ok(!jobs.has(roller) && !roller.mind.assignedRole);
  assert.equal(said.get(roller)!.filter((m) => m.includes("ineligible for any round start role")).length, 1, "told once");

  // The popcap: once that many have jobs, the rest are turned away
  settings.game.hardPopcap = 1;
  const capped = [player({ Assistant: "low" }), player({ Botanist: "high" }), player({ Cook: "high" })];
  jobs = divide(capped);
  settings.game.hardPopcap = 0;
  assert.equal(jobs.get(capped[0]), "Assistant");
  // The original rejects the player at the cap, then still offers them their jobs
  assert.ok(!capped[1].ready && jobs.get(capped[1]) === "Botanist");
  assert.ok(!capped[2].ready && jobs.get(capped[2]) === "Cook");
});
