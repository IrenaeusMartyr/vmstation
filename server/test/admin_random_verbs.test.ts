// The randomverbs.dm admin verbs: subtle and headset messages, the narrates, godmode, mute and automute,
// rejuvenate, gib, check contents, view range, the shuttle, random events, the security level, the nuke, weather,
// zombie infection and cure, polymorph all, command reports and the command name, the tip and the right click menu
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("admin random verbs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { playersByUserkey } = await import("../src/net/room");
  const { prompts } = await import("../src/game/input");
  const { runVerb } = await import("../src/game/verbs");
  const { settings } = await import("../src/config");
  const { Trait } = await import("../src/engine/traits");
  const { Mute } = await import("../src/game/speech");
  const { security } = await import("../src/game/announce");
  const { commandName } = await import("../src/game/station_name");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { SSweather } = await import("../src/game/weather");
  const { SSticker } = await import("../src/game/ticker");
  const { getOrgan } = await import("../src/game/medical/organs");
  const { cmdAdminMute } = await import("../src/admin/random_verbs");
  await bootGame();

  const floor: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density))!;
  const admin: any = new Player("ck_admin", "ck_admin", "id_admin", null, "superadmin" as any);
  const adminChat: string[] = [];
  admin.toChat = (m: string) => adminChat.push(m);
  admin.openWindow = () => {};
  admin.send = () => {};
  const ah: any = world.spawn("/mob/living/carbon/human", floor);
  ah.userkey = "ck_admin";
  ah.realName = ah.name = "Ada Admin";
  ah.client = admin;
  admin.mob = ah;
  world.players.add(admin);

  const target: any = new Player("ck_bob", "ck_bob", "id_bob", null, null as any);
  const bobChat: string[] = [];
  target.toChat = (m: string) => bobChat.push(m);
  target.send = () => {};
  const bob: any = world.spawn("/mob/living/carbon/human", floor);
  bob.userkey = "ck_bob";
  bob.realName = bob.name = "Bob";
  bob.client = target;
  target.mob = bob;
  world.players.add(target);
  playersByUserkey.set("ck_bob", target);

  let answers: (string | null)[] = [];
  const next = () => (answers.length ? answers.shift()! : null);
  prompts.text = async () => next();
  prompts.alert = async () => next();
  prompts.choose = async () => next();
  prompts.num = async () => {
    const v = next();
    return v === null ? null : Number(v);
  };
  const run = async (verb: string, args: Record<string, unknown> = {}, ...a: (string | null)[]) => {
    answers = a;
    runVerb(admin, verb, args);
    await new Promise((r) => setTimeout(r, 10));
  };

  // Subtle message: a voice in their head, and the admins hear about it
  await run("cmd_admin_subtle_message", { id: bob.id }, "Repent");
  assert.ok(bobChat.at(-1)!.includes("You hear a voice in your head... <b>Repent"));
  assert.ok(adminChat.some((c) => c.includes("SubtleMessage: ck_admin/(Ada Admin) -&gt; ck_bob/(Bob) : Repent")));

  // Headset message: needs a headset
  await run("cmd_admin_headset_message", { id: bob.id }, "CentCom", "Hello");
  assert.ok(adminChat.at(-1)!.includes("not wearing a headset"));
  bob.equipToSlot(world.spawn("/obj/item/radio/headset", floor), "ears");
  await run("cmd_admin_headset_message", { id: bob.id }, "Syndicate", "Kill the captain");
  assert.ok(bobChat.at(-1)!.includes("Please stand by for a message from your benefactor.  Message as follows, agent. <span class='bold'>Kill the captain.</span>"));

  // Narrates: everyone, one person, everyone in range
  await run("cmd_admin_world_narrate", {}, "The stars go out.");
  assert.equal(bobChat.at(-1), "The stars go out.");
  await run("cmd_admin_direct_narrate", { id: bob.id }, "You feel watched.");
  assert.equal(bobChat.at(-1), "You feel watched.");
  await run("cmd_admin_local_narrate", { id: floor.id }, "7", "A chill runs through the room.");
  assert.equal(bobChat.at(-1), "A chill runs through the room.");

  // Godmode toggles the trait
  await run("cmd_admin_godmode", { id: bob.id });
  assert.ok(bob.hasTrait(Trait.Godmode));
  await run("cmd_admin_godmode", { id: bob.id });
  assert.ok(!bob.hasTrait(Trait.Godmode));

  // Mute toggles, and tells them; the automute only mutes
  cmdAdminMute(admin, "ck_bob", Mute.OOC);
  assert.ok(target.muted & Mute.OOC);
  assert.ok(bobChat.at(-1)!.includes("You have been muted from OOC by ck_admin."));
  cmdAdminMute(admin, "ck_bob", Mute.OOC);
  assert.ok(!(target.muted & Mute.OOC));
  cmdAdminMute(null, "ck_bob", Mute.Deadchat, true);
  assert.ok(target.muted & Mute.Deadchat);
  assert.ok(bobChat.at(-1)!.includes("SPAM AUTOMUTE"));

  // Rejuvenate heals
  bob.adjustBruteLoss(50);
  await run("cmd_admin_rejuvenate", { id: bob.id });
  assert.equal(bob.bruteLoss, 0);

  // Check contents lists what they carry
  adminChat.length = 0;
  await run("cmd_admin_check_contents", { id: bob.id });
  assert.ok(adminChat.some((c) => c.includes("headset")));

  // View range: a custom one, then back to the default
  await run("toggle_view_range", {}, "12");
  assert.equal(admin.viewRange, 12);
  await run("toggle_view_range");
  assert.equal(admin.viewRange, 7);

  // The emergency shuttle
  await run("admin_call_shuttle", {}, "Yes");
  assert.equal(SSshuttle.mode, "called");
  await run("admin_cancel_shuttle", {}, "Yes");
  assert.equal(SSshuttle.mode, "recalled");

  // Random events and the security level
  const before = settings.game.allowedRandomEvents;
  await run("toggle_random_events");
  assert.equal(settings.game.allowedRandomEvents, !before);
  await run("admin_change_sec_level", {}, "blue");
  assert.equal(security.level, "blue");

  // Command name and report
  await run("cmd_change_command_name", {}, "Nanotrasen Oversight");
  assert.equal(commandName(), "Nanotrasen Oversight");
  await run("cmd_admin_create_centcom_report", {}, "Report text", "No");
  assert.ok(adminChat.some((c) => c.includes("has created a command report")));

  // Weather on a chosen level
  const weather = SSweather.processing.size;
  await run("run_weather", {}, "/datum/weather/snow_storm", String(world.stationZ));
  assert.equal(SSweather.processing.size, weather + 1);

  // Zombie infection in every human, then the cure
  await run("mass_zombie_infection", {}, "Yes");
  assert.ok(getOrgan(bob, "zombie_infection"));
  await run("mass_zombie_cure", {}, "Yes");
  const cured = getOrgan(bob, "zombie_infection");
  assert.ok(!cured || cured.destroyed);

  // The tip of the round
  await run("show_tip", {}, "Wear your helmet");
  assert.equal(SSticker.selectedTip, "Wear your helmet");

  // A gibbed observer just leaves gibs; a living mob is gone
  const victim: any = world.spawn("/mob/living/carbon/monkey", floor);
  await run("cmd_admin_gib", { id: victim.id }, "No");
  assert.ok(victim.destroyed);

  // Respawn character: a ghost with no body in use comes back as a random human on the arrivals shuttle or a latejoin spot
  const { Observer } = await import("../src/game/mobs/observer");
  const { Human } = await import("../src/game/mobs/human");
  const { sendToLateJoin } = await import("../src/game/jobs");
  const ghost: any = world.spawn("/mob/dead/observer", floor);
  target.setMob(ghost);
  bob.client = null;
  assert.ok(target.mob instanceof Observer);
  await run("respawn_character", {}, "nobody");
  assert.ok(adminChat.at(-1)!.includes("There is no active key like that"));
  await run("respawn_character", {}, "ck_bob", "No", "No");
  await new Promise((r) => setTimeout(r, 30));
  const respawned: any = target.mob;
  assert.ok(respawned instanceof Human && respawned !== bob, "a new human");
  assert.ok(bobChat.includes("You have been fully respawned. Enjoy the game."));
  assert.ok(adminChat.some((c) => c.includes(`has respawned ck_bob as ${respawned.realName}.`)));
  // A fresh mind for a human is "Unassigned" (mind_initialize), so the original's Assistant fallback never applies
  assert.equal(respawned.mind?.assignedRole, "Unassigned");

  // SendToLateJoin puts a mob somewhere on the station's arrivals
  const lost: any = world.spawn("/mob/living/carbon/monkey", null);
  sendToLateJoin(lost);
  assert.ok(lost.getTurf(), "placed");

  // Random names and appearances: only before the round, and the verb toggles the config
  SSticker.phase = "lobby";
  await run("randomized_names", {}, "No");
  assert.equal(settings.game.forceRandomNames, true);
  await run("everyone_random", {}, "Yes");
  assert.equal(settings.game.forceRandomNamesAndAppearances, true);
  assert.ok(bobChat.some((c) => c.includes("has forced the players to have completely random identities!")));
  const { forceRandomCharacter } = await import("../src/game/preferences");
  target.prefs.realName = "Fixed Name";
  forceRandomCharacter(target);
  assert.notEqual(target.prefs.realName, "Fixed Name");
  await run("everyone_random");
  assert.equal(settings.game.forceRandomNamesAndAppearances, false);
  assert.equal(adminChat.at(-1), "Disabled.");
  SSticker.phase = "playing";
  await run("randomized_names");
  assert.ok(adminChat.at(-1)!.includes("the game's already started"));
  settings.game.forceRandomNames = false;

  // Manage Job Slots: add, remove, unlimit, limit and a custom count
  const { JOBS } = await import("../src/game/jobs");
  const { handleUIAction } = await import("../src/game/ui");
  const windows: any[] = [];
  admin.openWindow = (w: any) => windows.push(w);
  const cook = JOBS.get("Cook")!;
  const slots = cook.totalPositions;
  await run("cmd_admin_list_open_jobs");
  assert.equal(windows.at(-1).title, "Manage Free Slots");
  assert.ok(windows.at(-1).data.html.includes(`Cook:</td> <td>${cook.currentPositions}/${slots}`));
  const slot = async (action: string, ...a: string[]) => {
    answers = a;
    await handleUIAction(admin, "jobmanagement", action, { title: "Cook" });
  };
  await slot("addjobslot");
  assert.equal(cook.totalPositions, slots + 1);
  await slot("removejobslot");
  assert.equal(cook.totalPositions, slots);
  await slot("unlimitjobslot");
  assert.equal(cook.totalPositions, -1);
  assert.ok(windows.at(-1).data.html.includes("(unlimited)"));
  await slot("limitjobslot");
  assert.equal(cook.totalPositions, cook.currentPositions);
  await slot("customjobslot", "5");
  assert.equal(cook.totalPositions, 5);
  await slot("customjobslot");
  assert.equal(adminChat.at(-1), "Setting to amount of positions filled for the job");
  cook.totalPositions = slots;

  // Modify goals: add a custom goal, announce it, remove it
  const { stationGoals } = await import("../src/game/station_goals/goals");
  const goalCount = stationGoals.length;
  await run("modify_goals");
  assert.ok(windows.at(-1).data.html.includes("Add New Goal"));
  answers = ["/datum/station_goal", "Build a statue", "Build a statue of the captain."];
  // the panel's links carry the admin's token, as the original's do
  const goalToken = { admin_token: (await import("../src/admin/holder")).rawHrefToken(admin) };
  assert.ok(windows.at(-1).data.html.includes(goalToken.admin_token));
  await handleUIAction(admin, "goals", "add_station_goal", goalToken);
  assert.equal(stationGoals.length, goalCount + 1);
  const goal = stationGoals.at(-1)!;
  assert.equal(goal.getReport(), "Build a statue of the captain.");
  assert.ok(adminChat.some((c) => c.includes("created &quot;Build a statue&quot; station goal.")));
  assert.ok(windows.at(-1).data.html.includes("Build a statue - "));
  await handleUIAction(admin, "goals", "announce", { index: goalCount, ...goalToken });
  await handleUIAction(admin, "goals", "remove", { index: goalCount, ...goalToken });
  assert.equal(stationGoals.length, goalCount);

  // Modify traits: add from the list, then remove from one source or all of them
  await run("modify_traits", { id: respawned.id }, "Add", "TRAIT_NOBREATH");
  assert.ok(respawned.traits.hasFrom(Trait.NoBreath, "adminabuse"));
  respawned.traits.add(Trait.NoBreath, "other");
  await run("modify_traits", { id: respawned.id }, "Remove", "TRAIT_NOBREATH", "Specific", "adminabuse");
  assert.ok(respawned.traits.has(Trait.NoBreath) && !respawned.traits.hasFrom(Trait.NoBreath, "adminabuse"));
  await run("modify_traits", { id: respawned.id }, "Remove", "TRAIT_NOBREATH", "All");
  assert.ok(!respawned.traits.has(Trait.NoBreath));

  // The right click menu offers the mob verbs to admins
  const { adminContextItems } = await import("../src/game/verbs");
  const items = adminContextItems.flatMap((f) => f(admin, bob));
  for (const v of ["cmd_admin_subtle_message", "cmd_admin_headset_message", "cmd_admin_godmode", "cmd_admin_gib", "cmd_admin_explosion", "modify_traits"]) assert.ok(items.some((i) => i.verb === v), v);
});
