// antagonists/brother and gamemodes/brother/traitor_bro.dm: an admin pairs two crewmembers, who share a team with its
// meeting area, objectives and surname-built name; the greeting names the other brothers; the mode's team count floors
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("blood brothers", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const { mindOf } = await import("../src/game/mind");
  const { BloodBrother, BrotherTeam } = await import("../src/game/antag/brothers");
  const { EscapeObjective, HijackObjective } = await import("../src/game/antag/objective");
  const { SSticker } = await import("../src/game/ticker");
  const { ExtendedMode } = await import("../src/game/gamemodes/extended");
  const { TraitorBrothersMode } = await import("../src/game/gamemodes/traitor");
  const { gameOptions } = await import("../src/game/gamemodes/game_options");
  await bootGame();
  SSticker.mode = new ExtendedMode();

  const floor: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const chat = new Map<any, string[]>();
  const human = (name: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", floor);
    h.userkey = name.toLowerCase().replace(/ /g, "");
    h.realName = h.name = name;
    const log: string[] = [];
    chat.set(h, log);
    h.toChat = (m: string) => log.push(m);
    mindOf(h);
    return h;
  };
  const admin = human("Admin Person");
  const abel = human("Abel Smith");
  const cain = human("Cain Jones");

  // admin_add: the admin chooses the brother from the living
  let offered: string[] = [];
  prompts.choose = async (_u: any, title: string, options: string[]) => {
    assert.equal(title, "Choose the blood brother.");
    offered = options;
    return "Cain Jones";
  };
  new BloodBrother().adminAdd(abel.mind, admin);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(offered.includes("Cain Jones") && !offered.includes("Abel Smith"), "not the new brother himself");
  const a = abel.mind.hasAntagDatum(BloodBrother)!;
  const c = cain.mind.hasAntagDatum(BloodBrother)!;
  assert.ok(a && c);
  const team = a.getTeam()!;
  assert.ok(team instanceof BrotherTeam && c.getTeam() === team);
  assert.deepEqual(team.members, [abel.mind, cain.mind], "each added once");
  assert.equal(team.name, "Smith & Jones");
  assert.equal(team.antagListingName(), "Smith &amp; Jones blood brothers");
  assert.ok(team.meetingArea, "a meeting area");
  assert.ok(team.objectives.some((O: any) => O instanceof EscapeObjective || O instanceof HijackObjective), "escape or hijack");
  assert.deepEqual(a.objectives, team.objectives);
  assert.equal(abel.mind.specialRole, "Blood Brother");
  assert.deepEqual(SSticker.mode!.brothers, [abel.mind, cain.mind]);

  // The greeting: the other brothers, the team's member name, the meeting area in memory
  assert.ok(chat.get(abel)!.some((m) => m.includes("You are the Blood Brother of Cain Jones.")));
  assert.ok(chat.get(cain)!.some((m) => m.includes("prove your blood brothers by completing your objectives together!")));
  assert.ok(chat.get(abel)!.some((m) => m.includes(`<B>Your designated meeting area:</B> ${team.meetingArea}`)));
  assert.ok(a.antagMemory.includes("<b>Meeting Area</b>"));
  assert.equal(a.antagPanelData(), "Conspirators : Cain Jones]", "the original's stray bracket");

  // The round end report
  const report = team.roundendReport();
  assert.ok(report.includes("The blood brothers of Smith &amp; Jones were:") && report.includes("Objective #1"));

  // Losing it
  abel.mind.removeAntagDatum(BloodBrother);
  assert.ok(chat.get(abel)!.some((m) => m.includes("You are no longer the Blood Brother!")));
  assert.equal(abel.mind.specialRole, null);
  assert.deepEqual(SSticker.mode!.brothers, [cain.mind]);

  // traitor+brothers: round(num_players() / BROTHER_SCALING_COEFF) floors
  const mode: any = new TraitorBrothersMode();
  const bsc = gameOptions.brotherScalingCoeff;
  assert.ok(bsc > 0, "BROTHER_SCALING_COEFF is set");
  // 1.6 teams' worth of players: one team, where Math.round would make two
  const players = Math.ceil(bsc * 1.6);
  mode.numPlayers = () => players;
  {
    let made = 0;
    mode.getPlayersForRole = () => Array.from({ length: 40 }, (_, i) => mindOf(human(`Bro ${i}`)));
    mode.antagCandidates = Array.from({ length: 50 }, () => ({}));
    mode.antagPick = (l: any[]) => l[0];
    mode.markAntagonist = () => {};
    const push = mode.preBrotherTeams.push.bind(mode.preBrotherTeams);
    mode.preBrotherTeams.push = (t: any) => (made++, push(t));
    try {
      mode.preSetup();
    } catch {
      // the traitor half may need more of a round than the test sets up
    }
    assert.equal(made, 1);
  }
});
