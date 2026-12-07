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
  const { playersByCkey } = await import("../src/net/room");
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
  ah.ckey = "ck_admin";
  ah.realName = ah.name = "Ada Admin";
  ah.client = admin;
  admin.mob = ah;
  world.players.add(admin);

  const target: any = new Player("ck_bob", "ck_bob", "id_bob", null, null as any);
  const bobChat: string[] = [];
  target.toChat = (m: string) => bobChat.push(m);
  target.send = () => {};
  const bob: any = world.spawn("/mob/living/carbon/human", floor);
  bob.ckey = "ck_bob";
  bob.realName = bob.name = "Bob";
  bob.client = target;
  target.mob = bob;
  world.players.add(target);
  playersByCkey.set("ck_bob", target);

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
  const weather = SSweather.active.size;
  await run("run_weather", {}, "snow_storm", String(world.stationZ));
  assert.equal(SSweather.active.size, weather + 1);

  // Zombie infection in every human, then the cure
  await run("mass_zombie_infection", {}, "Yes");
  assert.ok(getOrgan(bob, "zombie_infection"));
  await run("mass_zombie_cure", {}, "Yes");
  const cured = getOrgan(bob, "zombie_infection");
  assert.ok(!cured || cured.destroyed);

  // The tip of the round
  await run("show_tip", {}, "Wear your helmet");
  assert.equal(SSticker.tip, "Wear your helmet");

  // A gibbed observer just leaves gibs; a living mob is gone
  const victim: any = world.spawn("/mob/living/carbon/monkey", floor);
  await run("cmd_admin_gib", { id: victim.id }, "No");
  assert.ok(victim.destroyed);

  // The right click menu offers the mob verbs to admins
  const { adminContextItems } = await import("../src/game/verbs");
  const items = adminContextItems.flatMap((f) => f(admin, bob));
  for (const v of ["cmd_admin_subtle_message", "cmd_admin_headset_message", "cmd_admin_godmode", "cmd_admin_gib", "cmd_admin_explosion"]) assert.ok(items.some((i) => i.verb === v), v);
});
