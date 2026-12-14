// admin/team_panel.dm: Check Teams lists every team; a custom team is created, renamed, given a member, an
// objective (with a custom antagonist datum for the member) and a forced HUD, messaged, then emptied and deleted
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("team panel", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { prompts } = await import("../src/game/input");
  const { handleUIAction } = await import("../src/game/ui");
  const { mindOf } = await import("../src/game/mind");
  const { SSticker } = await import("../src/game/ticker");
  const { checkTeams } = await import("../src/admin/team_panel");
  const { allTeams, CustomAntag } = await import("../src/game/antag/antag");
  await bootGame();

  const floor: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const p: any = new Player("tmadmin", "tmadmin", "id_tmadmin", null, "superadmin" as any);
  const chat: string[] = [];
  let html = "";
  p.toChat = (m: string) => chat.push(m);
  p.send = () => {};
  p.openWindow = (w: any) => (html = w.data.html);
  Object.defineProperty(p, "connected", { get: () => true });
  const adminMob: any = world.spawn("/mob/living/carbon/human", floor);
  adminMob.toChat = (m: string) => chat.push(m);
  p.mob = adminMob;
  adminMob.client = p;
  world.players.add(p);
  const act = async (action: string, match = "") => {
    const m = html.match(new RegExp(`data-act='${action}' data-p='([^']*)'[^>]*>${match}`));
    assert.ok(m, `a ${action} link ${match}`);
    await handleUIAction(p, "teampanel", action, JSON.parse(m![1].replace(/&quot;/g, '"').replace(/&#39;/g, "'")));
  };

  // Not before the round starts
  SSticker.phase = "lobby" as any;
  let alerted = "";
  prompts.alert = async (_u: any, prompt: string) => ((alerted = prompt), "OK");
  await checkTeams(p);
  assert.equal(alerted, "The game hasn't started yet!");
  SSticker.phase = "playing" as any;
  await checkTeams(p);
  assert.ok(html.includes("Create Team"));

  // A custom team
  const answers: (string | null)[] = ["Bandits"];
  prompts.text = async () => answers.shift() ?? null;
  await act("create_team");
  const T = allTeams.at(-1)!;
  assert.equal(T.name, "Bandits");
  assert.equal(T.type, "/datum/team/custom");
  assert.ok(html.includes("<h3>Bandits - /datum/team/custom</h3>") && html.includes(">Force HUD<"));
  answers.push("Outlaws");
  await act("rename_team", "Rename");
  assert.equal(T.name, "Outlaws");

  // A member, then a custom objective: the member gets a custom antagonist datum on the team
  const robber: any = world.spawn("/mob/living/carbon/human", floor);
  robber.realName = robber.name = "Rob Ber";
  robber.userkey = "robber";
  const said: string[] = [];
  robber.toChat = (m: string) => said.push(m);
  const mind = mindOf(robber);
  prompts.choose = async (_u: any, _t: string, options: string[]) => options.find((o) => o.startsWith("Rob Ber")) ?? options.find((o) => o === "custom") ?? null;
  await act("add_member", "Add Member");
  assert.deepEqual(T.members, [mind]);
  answers.push("Rob the vault", "Highwayman");
  await act("add_objective", "Add Objective");
  assert.equal(T.objectives.length, 1);
  assert.equal(T.objectives[0].explanationText, "Rob the vault");
  const datum = mind.antagDatums.find((A) => A instanceof CustomAntag)!;
  assert.ok(datum && datum.getTeam() === T && datum.name === "Highwayman");
  assert.ok(datum.objectives.includes(T.objectives[0]));

  // Force HUD: the members wear the chosen icon
  prompts.choose = async (_u: any, _t: string, options: string[]) => (options.includes("hudtraitor") ? "hudtraitor" : null);
  await act("command", "Force HUD");
  assert.equal(mind.antagHudIconState, "hudtraitor");

  // A message to the team
  answers.push("Ride at dawn.");
  await act("communicate", "Communicate");
  assert.ok(said.includes("Ride at dawn."));

  // The objective comes off every member's datum; a team with members can't be deleted
  await act("remove_objective", "Remove");
  assert.equal(T.objectives.length, 0);
  assert.equal(datum.objectives.length, 0);
  await act("delete_team", "Delete");
  assert.ok(chat.includes("Team has members left, remove them first and make sure you know what you're doing."));
  assert.ok(allTeams.includes(T));
  await act("remove_member", "Remove Member");
  assert.equal(T.members.length, 0);
  await act("delete_team", "Delete");
  assert.ok(!allTeams.includes(T));
});
