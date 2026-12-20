// antagonists/_common/antag_hud.dm: who sees which antag icons, the hidden HUDs, team HUDs, body transfers, the cooldown,
// the admin combo HUD, the wizard team and remove_all_antag
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("antag HUDs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { game } = await import("../src/game/hooks");
  const { mindOf } = await import("../src/game/mind");
  const { SSticker } = await import("../src/game/ticker");
  const { ExtendedMode } = await import("../src/game/gamemodes/extended");
  const { HeadRevolutionary, Revolutionary } = await import("../src/game/antag/revolution");
  const { makeTraitor, Traitor } = await import("../src/game/antag/traitor");
  const { BloodBrother, BrotherTeam } = await import("../src/game/antag/brothers");
  const { Wizard, Apprentice } = await import("../src/game/antag/wizard");
  const { AntagHudKind, antagHud, hasAntagHud } = await import("../src/game/antag/antag_hud");
  const { toggleComboHud } = await import("../src/admin/random_verbs");
  await bootGame();
  SSticker.mode = new ExtendedMode();

  const floors = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density));
  let next = 0;
  const human = (name: string, job = "Assistant") => {
    const h = world.spawn<any>("/mob/living/carbon/human", floors[next++ * 5]);
    h.userkey = name.toLowerCase().replace(/ /g, "");
    h.realName = h.name = name;
    h.toChat = () => {};
    mindOf(h).assignedRole = job;
    return h;
  };
  const icon = (viewer: any, target: any) => (game.hudOverlays(viewer, target) ?? []).find((o: any) => o.layer === 40.5)?.state ?? null;

  // The revolution's HUD is shared: members see each other, leaders in blue, and the crew sees nothing
  human("Cap Captain", "Captain");
  const hal = human("Hal Headrev");
  const headrev = mindOf(hal).addAntagDatum(new HeadRevolutionary())!;
  const rita = human("Rita Rev");
  mindOf(rita).addAntagDatum(new Revolutionary(), headrev.getTeam());
  const bob = human("Bob Bystander");
  assert.equal(icon(rita, hal), "rev_head");
  assert.equal(icon(hal, rita), "rev");
  assert.equal(icon(rita, rita), "rev", "their own icon too");
  assert.equal(icon(bob, hal), null, "not a member");
  assert.equal(hal.mind.antagHud, antagHud(AntagHudKind.Rev));
  assert.equal(hal.mind.antagHudIconState, "rev_head");

  // A hidden HUD: traitors see neither each other nor themselves
  const tom = human("Tom Traitor");
  const tess = human("Tess Traitor");
  makeTraitor(tom);
  makeTraitor(tess);
  assert.ok(tom.mind.hasAntagDatum(Traitor));
  assert.equal(icon(tom, tess), null);
  assert.equal(icon(tom, tom), null);
  assert.equal(tom.mind.antagHudIconState, "traitor");

  // The admin combo HUD shows every antag HUD and the advanced data HUDs, judged by the traitor HUD
  const admin = human("Ada Admin");
  const said: string[] = [];
  const player: any = { mob: admin, userkey: "adaadmin", prefs: { comboHudLighting: false }, checkRights: () => true, toChat: (m: string) => said.push(m) };
  assert.ok(!hasAntagHud(admin));
  toggleComboHud(player);
  assert.ok(hasAntagHud(admin));
  assert.equal(icon(admin, tom), "traitor");
  assert.equal(icon(admin, hal), "rev_head");
  assert.ok((game.hudOverlays(admin, bob) ?? []).some((o: any) => o.state === "hudno_id"), "the security HUD's ID icon");
  assert.ok(said.includes("You toggled your admin combo HUD ON."));
  toggleComboHud(player);
  assert.equal(icon(admin, tom), null);
  assert.ok(said.includes("You toggled your admin combo HUD OFF."));
  // Shown again within ADD_HUD_TO_COOLDOWN, the icons wait it out
  toggleComboHud(player);
  assert.ok(hasAntagHud(admin));
  assert.equal(icon(admin, tom), null, "still cooling down");
  toggleComboHud(player);

  // A body transfer: the HUDs follow the mind, but the team icon state (none) is set last on the body's one image
  const newTom = human("Tom Traitor");
  const oldTom = tom;
  tom.mind.transferTo(newTom);
  world.time += 2500;
  toggleComboHud(player);
  assert.equal(icon(admin, newTom), null, "blanked by the missing team icon");
  assert.ok(antagHud(AntagHudKind.Traitor).shows(admin, newTom), "though in the HUD");
  assert.equal(newTom.mind.antagHudIconState, "traitor");
  assert.equal(icon(admin, oldTom), "traitor", "the old body keeps its place, since the traitor datum moves the mind's body");
  toggleComboHud(player);
  // A revolutionary's datum takes the old body out of the HUD; the new body is blanked the same way
  const newRita = human("Rita Rev");
  rita.mind.transferTo(newRita);
  assert.ok(antagHud(AntagHudKind.Rev).shows(hal, newRita));
  assert.equal(icon(hal, newRita), null);
  assert.equal(icon(hal, rita), null);

  // Blood brothers: the team's own HUD, which its members see
  const abel = human("Abel Smith");
  const cain = human("Cain Jones");
  const team = new BrotherTeam();
  mindOf(abel).addAntagDatum(new BloodBrother(), team);
  mindOf(cain).addAntagDatum(new BloodBrother(), team);
  assert.equal(icon(abel, cain), "brother");
  assert.equal(icon(cain, abel), "brother");
  assert.equal(icon(bob, abel), null);
  assert.equal(abel.mind.teamAntagHudIconState, "brother");
  cain.mind.removeAntagDatum(BloodBrother);
  assert.equal(icon(abel, cain), null, "removal leaves the team HUD");
  assert.equal(cain.mind.antagHudIconState, "brother", "but never the hidden brother HUD");

  // The wizard's team, made for the first apprentice, with its own round end report
  const merlin = human("Merlin");
  const wiz = new Wizard();
  wiz.allowRename = false;
  wiz.moveToLair = false;
  mindOf(merlin).addAntagDatum(wiz);
  assert.equal(wiz.getTeam(), null, "solo");
  const appBody = human("Arthur");
  const app = new Apprentice(merlin);
  app.allowRename = false;
  app.moveToLair = false;
  // Re-joined by create_wiz_team() within ADD_HUD_TO_COOLDOWN, the wizard would wait it out
  world.time += 2500;
  wiz.createWizTeam();
  app.wizTeam = wiz.wizTeam;
  wiz.wizTeam!.addMember(mindOf(appBody));
  mindOf(appBody).addAntagDatum(app);
  assert.equal(app.getTeam(), wiz.wizTeam);
  assert.deepEqual(wiz.wizTeam!.members, [merlin.mind, appBody.mind]);
  assert.equal(icon(appBody, merlin), "wizard");
  assert.equal(icon(merlin, appBody), "apprentice");
  const report = wiz.wizTeam!.roundendReport();
  assert.ok(report.startsWith("<div class='panel redborder'><span class='header'>Wizards/witches of Merlin team were:</span>"));
  assert.ok(report.includes("<span class='header'>Merlin apprentices were:</span>"));
  assert.ok(report.includes("Arthur"));

  // A positronic brain's mind loses the six roles remove_all_antag knows
  world.events.emit("removeAllAntag", newTom);
  assert.ok(!newTom.mind.hasAntagDatum(Traitor));
  assert.equal(newTom.mind.specialRole, null);
});
