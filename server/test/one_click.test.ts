// admin/verbs/one_click_antag.dm and the ERT datums: willing crew become traitors from the panel; an emergency
// response team is customised, polled, and spawned at CentCom with its roles, outfits, names, team and mission
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("one click antag and ert", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Traitor } = await import("../src/game/antag/traitor");
  const { makeEmergencyResponseTeam, sendErt } = await import("../src/admin/one_click");
  const ert = await import("../src/game/antag/ert");
  const { handleUIAction } = await import("../src/game/ui");
  const { SSticker } = await import("../src/game/ticker");
  const { Trait } = await import("../src/engine/traits");
  const { settings } = await import("../src/config");
  const { defaultPreferences } = await import("../src/net/player");
  const { mindOf } = await import("../src/game/mind");
  await bootGame();
  const mkPlayer = (userkey: string, special: string[] = []) => {
    const chat: string[] = [];
    const p: any = { userkey, mob: null, chat, prefs: { ...defaultPreferences(userkey), beSpecial: special, gender: "male", species: "human", realName: `${userkey} Smith` }, roleBans: new Map(), isRoleBanned: () => false, connected: true, isAfk: () => false, playerAge: 1000, isAdmin: () => true, checkRights: () => true, windowFlash: () => {}, toChat: (m: string) => chat.push(m), openWindow: (w: any) => (p.window = w), closeWindow: () => (p.window = null), updateWindow: () => {}, queueHud: () => {}, sendSound: () => {}, playSoundLocal: () => {}, setViewRange: () => {}, notify: () => {}, send: () => {}, eyeTurf: () => null };
    p.setMob = (m: any) => {
      if (p.mob && p.mob.client === p) p.mob.client = null;
      p.mob = m;
      m.client = p;
      m.userkey = userkey;
      m.toChat = (msg: string) => chat.push(msg);
    };
    return p;
  };

  // The templates are the original's /datum/ert types
  assert.deepEqual(ert.ertTemplateTypes().sort(), ["/datum/ert/amber", "/datum/ert/blue", "/datum/ert/centcom_official", "/datum/ert/deathsquad", "/datum/ert/inquisition", "/datum/ert/janitor", "/datum/ert/red"].sort());
  const amber = ert.makeErtTemplate("/datum/ert/amber")!;
  assert.equal(amber.polldesc, "a Code Amber Nanotrasen Emergency Response Team");
  assert.equal(amber.leaderRole, ert.ErtCommander);
  assert.deepEqual(amber.roles, [ert.ErtSecurity, ert.ErtMedic, ert.ErtEngineer]);
  assert.equal(ert.makeErtTemplate("/datum/ert/blue")!.opendoors, false);

  // Three ghosts on an amber team: the leader is the last spawned, the rest take the roles in turn
  const ghosts = [mkPlayer("g1"), mkPlayer("g2"), mkPlayer("g3")];
  const settingsFor = (t: any) => ({ template: t, teamsize: t.teamsize, mission: t.mission, polldesc: t.polldesc, enforceHuman: true, openArmory: t.opendoors });
  assert.equal(await sendErt(settingsFor(amber), [...ghosts]), true);
  const mobs = ghosts.map((g) => g.mob);
  const datums = mobs.map((m: any) => m.mind.antagDatums[0]);
  assert.equal(datums.filter((d: any) => d instanceof ert.ErtCommander).length, 1, "one commander");
  assert.equal(datums.filter((d: any) => d instanceof ert.ErtMedic).length, 1, "numagents 2: the medic");
  assert.equal(datums.filter((d: any) => d instanceof ert.ErtEngineer).length, 1, "numagents 3: WRAP(3, 1, 4) is the engineer");
  const team = datums[0].getTeam();
  assert.ok(team instanceof ert.ErtTeam && datums.every((d: any) => d.getTeam() === team), "one team");
  assert.equal(team.mission!.explanationText, "Assist the station.");
  assert.ok(team.mission!.completed);
  for (const m of mobs) {
    const d = m.mind.antagDatums[0];
    assert.ok(m.realName.startsWith(`${d.role} `), "ranked names");
    assert.equal(m.mind.assignedRole, "Emergency Response Officer");
    assert.ok(m.slots.w_uniform, "dressed");
    assert.ok(d.objectives.includes(team.mission));
  }
  // leader is never set in the original, so even the commander is told to follow orders
  const commander = mobs[datums.findIndex((d: any) => d instanceof ert.ErtCommander)];
  assert.ok(ghosts.find((g) => g.mob === commander).chat.some((c: string) => c.includes("Follow orders given to you by your squad leader.Avoid civilian casualties when possible.")));

  // The deathsquad: commando names, disk verifying, and no civilian line
  const ds = mkPlayer("ds1");
  assert.equal(await sendErt(settingsFor(ert.makeErtTemplate("/datum/ert/deathsquad")!), [ds]), true);
  const officer = ds.mob.mind.antagDatums[0];
  assert.ok(officer instanceof ert.DeathsquadLeader);
  assert.equal(officer.getTeam()!.name, "Deathsquad");
  assert.ok(ds.mob.mind.traits.has(Trait.DiskVerifier));
  assert.ok(ds.chat.some((c: string) => c.includes("Leave no witnesses.")) && !ds.chat.some((c: string) => c.includes("Avoid civilian")));

  // The setup window shows the leader in their outfit; closing it calls the team off
  const boss = mkPlayer("boss");
  const setup = makeEmergencyResponseTeam(boss, "/datum/ert/deathsquad");
  assert.equal(boss.window.title, "Customize ERT");
  assert.ok(boss.window.data.preview.overlays.length > 3, "the dummy is dressed");
  world.events.emit("uiClosed", boss, boss.window.id);
  assert.equal(await setup, false);

  // No volunteers, no team
  assert.equal(await sendErt(settingsFor(amber), []), false);

  // The customise window: the CentCom official by default, a template change resets its settings, Ok sends it
  const admin = mkPlayer("admin");
  const official = mkPlayer("official1");
  const sent = makeEmergencyResponseTeam(admin);
  assert.ok(admin.window.data.html.includes("<b>/datum/ert/centcom_official</b>"));
  assert.ok(admin.window.data.html.includes(`Enforce human authority: <a href='#' data-act='human' data-p='{}'>${settings.game.enforceHumanAuthority ? "Yes" : "No"}</a>`));
  handleUIAction(admin, "ert", "template", { t: "/datum/ert/janitor" });
  assert.ok(admin.window.data.html.includes("Clean up EVERYTHING."));
  handleUIAction(admin, "ert", "template", { t: "/datum/ert/centcom_official" });
  handleUIAction(admin, "ert", "teamsize", { value: "1" });
  // Volunteer through the poll
  official.mob = world.spawn("/mob/dead/observer", world.turfAt(10, 10, world.stationZ)!);
  official.mob.client = official;
  world.players.add(official);
  handleUIAction(admin, "ert", "send", {});
  // The poll is a third of a second long here: it's answered before the server gets a tick in
  for (let i = 0; i < 100 && !official.window; i++) await Promise.resolve();
  const question = official.window?.data.html ?? "";
  assert.match(question, /a CentCom Official/, "the ghosts are asked");
  handleUIAction(official, "askuser", "button", { key: question.match(/data-key="([^"]+)"/)![1], button: 0 });
  assert.equal(await sent, true);
  const off = official.mob.mind.antagDatums[0];
  assert.ok(off instanceof ert.CentcomOfficial);
  assert.equal(off.getTeam(), null, "an official is not a team member");
  assert.ok(official.chat.some((c: string) => c.includes("You are a CentCom Official.")) && official.chat.some((c: string) => c.includes("Conduct a routine performance review of")));
  world.players.delete(official);

  // The panel: not before the round starts; willing crew become traitors
  const st = world.levelsWithTrait("station")[0];
  const t = world.turfAt(Math.round(st.width / 2), Math.round(st.height / 2), st.z)!;
  const crew = mkPlayer("crew1", ["Traitor"]);
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  h.job = "Assistant";
  crew.setMob(h);
  mindOf(h);
  world.players.add(crew);
  await handleUIAction(admin, "oneclick", "make", { antag: "traitors" });
  if (!SSticker.mode) {
    assert.ok(admin.chat.some((c: string) => c.includes("Not until the round starts!")));
    const { ExtendedMode } = await import("../src/game/gamemodes/extended");
    SSticker.mode = new ExtendedMode();
    await handleUIAction(admin, "oneclick", "make", { antag: "traitors" });
  }
  await passTime(0.5);
  assert.ok(h.mind?.hasAntagDatum(Traitor), "made a traitor");
});
