// Antagonist reputation (USE_ANTAG_REP): the ANTAG_REP config, reputation from jobs, the weighted antagonist raffle,
// what the roundstart logout report takes away, saving at round end, the admin's player panel operations, and the
// recent modes that make a mode less likely right after it was played
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("antag reputation", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { playersByUserkey } = await import("../src/net/room");
  const { prompts } = await import("../src/game/input");
  const { handleUIAction } = await import("../src/game/ui");
  const { gameOptions, parseGameOptions } = await import("../src/game/gamemodes/game_options");
  const { JOBS, equipRank, resetJobs } = await import("../src/game/jobs");
  const { Mind } = await import("../src/game/mind");
  const R = await import("../src/game/antag_rep");
  await bootGame();

  // ANTAG_REP entries: single-word titles only, as the original's keyed list splits at the first space
  const parsed = parseGameOptions("ANTAG_REP Captain 25\nANTAG_REP Head of Personnel 5\nUSE_ANTAG_REP");
  assert.equal(parsed.antagRep.get("captain"), 25);
  assert.equal(parsed.antagRep.size, 1);
  assert.equal(parsed.useAntagRep, true);

  // Jobs bank their reputation, or the config's
  assert.equal(JOBS.get("Assistant")!.getAntagRep(), 7);
  assert.equal(JOBS.get("Cook")!.getAntagRep(), 10);
  gameOptions.antagRep.set("cook", 3);
  assert.equal(JOBS.get("Cook")!.getAntagRep(), 3);
  gameOptions.antagRep.delete("cook");

  const floor: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const p: any = new Player("ck_rep", "ck_rep", "id_rep", null, null as any);
  p.send = () => {};
  p.toChat = () => {};
  R.antagRepChange.clear();
  const h: any = world.spawn("/mob/living/carbon/human", floor);
  equipRank(h, "Cook", false, p);
  assert.equal(R.antagRepChange.get("ck_rep"), 10);
  // ResetOccupations() forgets it for players back in the lobby
  p.inLobby = true;
  p.mind = new Mind("ck_rep");
  world.players.add(p);
  resetJobs();
  assert.equal(R.antagRepChange.get("ck_rep"), 0);
  world.players.delete(p);

  // The raffle: with reputation off it's a plain pick and nothing is spent
  gameOptions.useAntagRep = false;
  const a = new Mind("cka"), b = new Mind("ckb");
  R.antagRep.clear();
  R.antagRepChange.clear();
  const mode = {};
  const { GameMode } = await import("../src/game/gamemodes/game_mode");
  const pickFrom = (candidates: any[]) => (GameMode.prototype as any).antagPick.call(mode, candidates);
  pickFrom([a, b]);
  assert.equal(R.antagRepChange.size, 0);
  // With it on, banked reputation buys extra tickets, capped at MAX_TICKETS_PER_ROLL, and the winner spends them
  gameOptions.useAntagRep = true;
  R.antagRep.set("cka", 500);
  let aWins = 0;
  for (let i = 0; i < 400; i++) {
    R.antagRepChange.clear();
    const won = pickFrom([a, b]);
    if (won === a) {
      aWins++;
      assert.equal(R.antagRepChange.get("cka"), -gameOptions.maxTicketsPerRoll);
    } else assert.equal(R.antagRepChange.get("ckb"), -0);
  }
  // 200 tickets against 100: about two in three
  assert.ok(aWins > 220 && aWins < 310, `a won ${aWins} of 400`);

  // Round end: the changes are banked between 0 and ANTAG_REP_MAXIMUM, and saved
  R.antagRep.clear();
  R.antagRep.set("cka", 150);
  R.antagRepChange.clear();
  R.antagRepChange.set("cka", 100);
  R.antagRepChange.set("ckb", -50);
  R.antagRepChange.set("ckc", 30);
  R.collectAntagReputation();
  assert.equal(R.antagRep.get("cka"), gameOptions.antagRepMaximum);
  assert.equal(R.antagRep.get("ckb"), 0);
  assert.equal(R.antagRep.get("ckc"), 30);
  assert.equal(R.antagRepChange.size, 0);
  R.antagRep.clear();
  R.loadAntagReputation();
  assert.equal(R.antagRep.get("ckc"), 30, "loaded back");

  // The player panel operations
  const admin: any = new Player("ck_repadmin", "ck_repadmin", "id_ra", null, "superadmin" as any);
  const adminChat: string[] = [];
  admin.toChat = (m: string) => adminChat.push(m);
  admin.openWindow = () => {};
  admin.updateWindow = () => {};
  world.players.add(admin);
  const ah: any = world.spawn("/mob/living/carbon/human", floor);
  admin.mob = ah;
  ah.client = admin;
  p.mob = h;
  h.client = p;
  playersByUserkey.set("ck_rep", p);
  let answer: number | null = null;
  prompts.num = async () => answer;
  const op = (operation: string) => handleUIAction(admin, "admin", "modantagrep", { id: h.id, userkey: "ck_rep", operation });
  answer = 50;
  await op("set");
  assert.equal(R.antagRep.get("ck_rep"), 50);
  answer = 500;
  await op("add");
  assert.equal(R.antagRep.get("ck_rep"), gameOptions.antagRepMaximum);
  answer = 30;
  await op("subtract");
  assert.equal(R.antagRep.get("ck_rep"), gameOptions.antagRepMaximum - 30);
  await op("zero");
  assert.equal(R.antagRep.has("ck_rep"), false);
  assert.ok(adminChat.some((c) => c.includes("antagonist reputation (Set to 0)")));
  answer = 1000;
  await op("subtract");
  assert.equal(R.antagRep.has("ck_rep"), false, "nothing left is removed");
  gameOptions.useAntagRep = false;

  // Recent modes: the last three rounds' modes cut a mode's weight by REPEATED_MODE_ADJUST
  const RM = await import("../src/game/gamemodes/recent_modes");
  assert.deepEqual(parseGameOptions("REPEATED_MODE_ADJUST 45 30 10").repeatedModeAdjust, [45, 30, 10]);
  gameOptions.repeatedModeAdjust = [45, 30, 10];
  RM.savedModes.splice(0, 3, null, null, null);
  assert.equal(RM.repeatedModeWeight("traitor", 100), 100);
  RM.collectRoundtype("traitor");
  RM.collectRoundtype("cult");
  RM.collectRoundtype("traitor");
  assert.deepEqual(RM.savedModes, ["traitor", "cult", "traitor"]);
  assert.equal(RM.repeatedModeWeight("traitor", 100), 100 * (100 - 55) / 100);
  assert.equal(RM.repeatedModeWeight("cult", 100), 70);
  assert.equal(RM.repeatedModeWeight("changeling", 100), 100);
  RM.savedModes.splice(0, 3, null, null, null);
  RM.loadRecentModes();
  assert.deepEqual(RM.savedModes, ["traitor", "cult", "traitor"], "loaded back");
});
