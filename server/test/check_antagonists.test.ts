// Check Antagonists (modules/admin/check_antagonists.dm): the antagonist listing grouped by team and category with the
// mode's own antagonists first, each antagonist's listing name, status and commands, the revolution's heads of staff
// and the nuclear disk report, the Round Status page, and the window's actions
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("check antagonists", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSticker } = await import("../src/game/ticker");
  const { SSshuttle, ShuttleMode } = await import("../src/game/shuttle/emergency");
  const { gameOptions } = await import("../src/game/gamemodes/game_options");
  const GM = await import("../src/game/gamemodes/game_mode");
  const { handleUIAction } = await import("../src/game/ui");
  const { mindOf } = await import("../src/game/mind");
  const { makeTraitor } = await import("../src/game/antag/traitor");
  const { makeChangeling } = await import("../src/game/antag/changeling");
  const { HeadRevolutionary, Revolutionary } = await import("../src/game/antag/revolution");
  const { NukeOp } = await import("../src/game/antag/nukeops");
  const { Devil } = await import("../src/game/antag/devil");
  const CA = await import("../src/admin/check_antagonists");
  await bootGame();

  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
      floor = t;
      break;
    }
  }
  assert.ok(floor, "an open floor");
  const stub = () => new Proxy({ roleBans: new Map(), prefs: { beSpecial: [], actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  const human = (name: string, job = "Assistant", client = true) => {
    const h = world.spawn<any>("/mob/living/carbon/human", floor);
    if (client) h.client = stub();
    h.userkey = `userkey${h.id}`;
    h.realName = name;
    h.name = name;
    const m = mindOf(h);
    m.assignedRole = job;
    m.userkey = h.userkey;
    return h;
  };

  // An admin to drive the window
  const windows = new Map<string, any>();
  const adminChat: string[] = [];
  const admin = new Proxy(
    {
      key: "TestAdmin",
      userkey: "testadmin",
      mob: null,
      isAdmin: () => true,
      checkRights: () => true,
      openWindow: (w: any) => windows.set(w.id, w),
      closeWindow: (id: string) => windows.delete(id),
      toChat: (m: string) => adminChat.push(m),
    } as any,
    { get: (o, k) => (k in o ? o[k] : () => null) },
  );
  const page = () => windows.get("checkantags:panel")?.data.html as string;

  // Not before the round starts
  SSticker.phase = "lobby" as any;
  assert.equal(CA.roundStatusHtml(), null, "the game hasn't started");

  const mode = GM.pickMode("revolution") as any;
  SSticker.mode = mode;
  SSticker.phase = "playing" as any;
  SSticker.roundStartedAt = Date.now() - 125_000;

  // A traitor, a changeling, a devil, a revolution with a captain to overthrow, and a nuclear team
  const traitor = makeTraitor(human("Tom Traitor"))!;
  const ling = makeChangeling(human("Lenny Ling", "Assistant", false))!;
  const devilBody = human("Dan Devil");
  const devil = mindOf(devilBody).addAntagDatum(new Devil())!;
  human("Cap Captain", "Captain");
  const headrevBody = human("Hal Headrev");
  const headrev = mindOf(headrevBody).addAntagDatum(new HeadRevolutionary())!;
  const revBody = human("Rita Rev");
  mindOf(revBody).addAntagDatum(new Revolutionary(), headrev.getTeam());
  const opBody = human("Oscar Op");
  const op = new NukeOp();
  op.sendToSpawnpoint = false;
  mindOf(opBody).addAntagDatum(op);
  const disk = world.spawn<any>("/obj/item/disk/nuclear", null);
  opBody.putInHands(disk);

  // The listing hooks
  assert.ok(traitor.antagListingName().includes(">Tom Traitor</a>"), "the name links to the player panel");
  assert.equal(traitor.antagListingStatus(), "", "alive and connected");
  assert.equal(ling.antagListingStatus(), "(No client)");
  assert.ok(ling.antagListingName().endsWith(`(${ling.changelingID})`), "the changeling ID");
  assert.ok(devil.antagListingName().endsWith(`(${devil.truename})`), "the devil's true name");
  assert.ok(headrev.antagListingName().endsWith("(Leader)"));
  const cmds = traitor.antagListingCommands();
  assert.ok(cmds[0].includes(">PM<") && cmds[1].includes(">FLW<") && cmds[2].includes(">Show Objective<"));
  assert.ok(traitor.antagListingEntry().startsWith("<tr><td>") && traitor.antagListingEntry().endsWith("</td></tr>"));
  assert.ok(op.getTeam()!.antagListingName().endsWith(" Syndicates"), "the nuclear team's name");

  // The whole listing: the revolution first as the mode's own antagonists, then the rest
  const listing = CA.buildAntagListing();
  const revAt = listing.indexOf("<b>Revolution</b>");
  assert.ok(revAt === 0, "the revolution is at the top during a revolution");
  assert.ok(listing.indexOf("Hal Headrev") < listing.indexOf("Rita Rev"), "the leaders first");
  assert.ok(listing.includes("<b>Heads of Staff</b>") && listing.includes(">Cap Captain</a>"), "the heads of staff");
  assert.ok(listing.includes("<b>Nuclear Disk(s)</b>") && listing.includes(`carried by <a`) && listing.includes(`>${opBody.realName}</a>`), "the disk report");
  assert.ok(listing.includes("<b>Traitors</b>") && listing.includes("<b>Changelings</b>"), "solo antagonists by category");
  assert.ok(listing.indexOf("<b>Changelings</b>") < listing.indexOf("<b>Traitors</b>"), "sorted by category");

  // Dead and destroyed bodies
  const traitorBody = traitor.owner!.current as any;
  traitorBody.death();
  assert.equal(traitor.antagListingStatus(), "<font color=red>(DEAD)</font>");
  traitor.owner!.current = null;
  assert.equal(traitor.antagListingStatus(), "<font color=red>(Body destroyed)</font>");
  assert.ok(traitor.antagListingName().includes("data-act='vvmind'"), "no body: the mind's variables");
  traitor.owner!.current = traitorBody;

  // The Round Status window
  await handleUIAction(admin, "checkantags", "refresh", {});
  assert.ok(page().includes("Current Game Mode: <B>revolution</B>"), "the mode");
  assert.ok(page().includes("Round Duration: <B>2 minutes"), "the duration");
  assert.ok(page().includes("Call Shuttle"), "the shuttle is idle");
  assert.ok(page().includes("Players:|"), "the player counts");

  // Calling the shuttle, then sending it back
  SSshuttle.mode = ShuttleMode.Idle;
  await handleUIAction(admin, "checkantags", "call_shuttle", { which: 1 });
  if (SSshuttle.emergency) {
    assert.equal(SSshuttle.mode, "called", "called");
    assert.ok(page().includes("Send Back") && page().includes("ETA:"), "the ETA and Send Back");
    await handleUIAction(admin, "checkantags", "edit_shuttle_time", { value: "90" });
    assert.equal(SSshuttle.timeLeft(), 90, "the timer edited");
    await handleUIAction(admin, "checkantags", "call_shuttle", { which: 2 });
    assert.equal(SSshuttle.mode, "recalled", "sent back");
  }

  // The continuous round settings
  const tag = mode.configTag;
  const wasContinuous = gameOptions.continuous.has(tag);
  await handleUIAction(admin, "checkantags", "toggle_continuous", {});
  assert.equal(gameOptions.continuous.has(tag), !wasContinuous, "continuous toggled");
  if (!gameOptions.continuous.has(tag)) await handleUIAction(admin, "checkantags", "toggle_continuous", {});
  if (!gameOptions.midroundAntag.has(tag)) await handleUIAction(admin, "checkantags", "toggle_midround_antag", {});
  assert.ok(page().includes("creating replacement antagonists"), "midround antagonists on");
  await handleUIAction(admin, "checkantags", "alter_midround_time_limit", { value: "45" });
  assert.equal(gameOptions.midroundAntagTimeCheck, 45);
  await handleUIAction(admin, "checkantags", "alter_midround_life_limit", { value: "50" });
  assert.equal(gameOptions.midroundAntagLifeCheck, 0.5);
  assert.ok(page().includes("45 minutes into round") && page().includes("50% of crew alive"));
  const ends = mode.roundEndsWithAntagDeath;
  await handleUIAction(admin, "checkantags", "toggle_noncontinuous_behavior", {});
  assert.equal(mode.roundEndsWithAntagDeath, !ends);

  // Delaying the round end needs a reason
  await handleUIAction(admin, "checkantags", "delay_round_end", { value: "testing" });
  assert.ok(SSticker.delayEnd && SSticker.adminDelayNotice === "testing", "delayed");
  assert.ok(page().includes("End Round Normally"));
  await handleUIAction(admin, "checkantags", "delay_round_end", {});
  assert.ok(!SSticker.delayEnd && SSticker.adminDelayNotice === null, "undelayed");

  // Ending the round takes two confirmations
  await handleUIAction(admin, "checkantags", "end_round", {});
  assert.ok(windows.get("checkantags:confirm")?.data.html.includes("are you SURE"), "first confirmation");
  await handleUIAction(admin, "checkantags", "end_round", { step: -1 });
  assert.ok(!SSticker.forceEnding && !windows.has("checkantags:confirm"), "decided against it");
  await handleUIAction(admin, "checkantags", "end_round", { step: 1 });
  assert.ok(windows.get("checkantags:confirm")?.data.html.includes("Final Confirmation"), "the final confirmation");
  await handleUIAction(admin, "checkantags", "end_round", { step: 2 });
  assert.ok(SSticker.forceEnding, "ending");
  SSticker.forceEnding = false;

  // Show Objective: the owner's traitor panel
  await handleUIAction(admin, "checkantags", "objectives", { antag: traitor.id });
  const panel = windows.get("traitorpanel:panel");
  assert.ok(panel && panel.data.html.includes("<i><b>Objectives</b></i>:<br><B>1</B>: "), "the traitor panel with the objectives");

  // Without rights nothing happens
  const nobody = new Proxy({ isAdmin: () => true, checkRights: () => false, toChat: (m: string) => adminChat.push(m) } as any, { get: (o, k) => (k in o ? o[k] : () => null) });
  await handleUIAction(nobody, "checkantags", "toggle_noncontinuous_behavior", {});
  assert.equal(mode.roundEndsWithAntagDeath, !ends, "refused");
  assert.ok(adminChat.some((m) => m.includes("You do not have the rights")));
});
