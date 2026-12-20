// The thirtieth round: game time in deciseconds wherever the original has them, papers written in markdown alone,
// the admin panel's Verbs tab with the secrets, game panel and one-click antagonists as verbs, and the CentCom reply menu
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("thirtieth round", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { subtypesOf } = await import("../src/engine/typetree");
  const { Player } = await import("../src/net/player");
  const { playersByUserkey } = await import("../src/net/room");
  const { prompts } = await import("../src/game/input");
  const { runVerb, statTabsFor } = await import("../src/game/verbs");
  const { handleUIAction } = await import("../src/game/ui");
  const { panelVerbs } = await import("../src/admin/verb_panel");
  const { pollCandidates } = await import("../src/game/ghost_poll");
  const { playCinematic } = await import("../src/game/cinematic");
  const { displayTimeText } = await import("../src/game/util");
  const paperwork: Record<string, unknown> = await import("../src/game/items/paperwork");
  const { passTime } = await import("./helpers/game_time");
  await bootGame();

  const floor: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density))!;
  const HTML = /<\/?[a-z][^>]*>/i;

  // ---- papers are markdown alone ----
  assert.equal(paperwork.paperFromHtml, undefined, "there is no HTML converter for papers");
  const html: string[] = [];
  for (const type of subtypesOf("/obj/item/paper")) {
    const P = world.spawn<any>(type, floor);
    if (typeof P.info === "string" && HTML.test(P.info)) html.push(type);
    P.destroy?.();
  }
  assert.deepEqual(html, [], "no paper starts with HTML in it");

  // ---- game time ----
  assert.equal(displayTimeText(300), "30 seconds", "times are shown from deciseconds");
  let polled: unknown = null;
  void pollCandidates("Test?", null, { pollTime: 5000 }, []).then((r) => (polled = r));
  await passTime(4000);
  assert.equal(polled, null, "a poll's time is in deciseconds");
  await passTime(1000);
  assert.deepEqual(polled, [], "and it closes once that much game time has passed");

  const watcher: any = world.spawn("/mob/living/carbon/human", floor);
  const frames: any[] = [];
  watcher.client = { sendFx: (f: any) => frames.push(f), sendSound: () => {}, send: () => {}, toChat: () => {} };
  void playCinematic("malf", [watcher]);
  await new Promise((r) => setImmediate(r));
  const cine = frames.find((f) => f.kind === "cinematic");
  assert.ok(cine, "the cinematic is sent");
  assert.equal(cine.steps[0].ms, 7600, "the client plays the original's 76 deciseconds in milliseconds");
  watcher.client = null;

  // ---- the admin panel's verbs ----
  const admin: any = new Player("ck_admin30", "ck_admin30", "id_admin30", null, "superadmin" as any);
  const adminChat: string[] = [];
  const windows: any[] = [];
  admin.toChat = (m: string) => adminChat.push(m);
  admin.openWindow = (w: any) => windows.push(w);
  admin.updateWindow = () => {};
  admin.send = () => {};
  const ah: any = world.spawn("/mob/living/carbon/human", floor);
  ah.userkey = "ck_admin30";
  ah.client = admin;
  admin.mob = ah;
  world.players.add(admin);

  const listed = panelVerbs(admin);
  const restore = listed.find((v) => v.name === "secret_power");
  assert.ok(restore, "the secrets are verbs in the panel");
  assert.ok(restore!.category.startsWith("Secrets: "), "filed under their section of the secrets menu");
  assert.ok(listed.some((v) => v.category === "Game Panel"), "so are the game panel's buttons");
  assert.ok(listed.some((v) => v.category === "Create Antagonist" && v.name === "one_click_traitors"), "and the one-click antagonists");
  assert.ok(listed.some((v) => v.name === "cmd_admin_centcom_announcement") && listed.some((v) => v.name === "cmd_admin_classified_report"), "with the command announcement and the classified report");
  const statVerbs = statTabsFor(admin).flatMap((t) => t.verbs ?? []).map((v) => v.name);
  assert.ok(!statVerbs.includes("secret_power") && !statVerbs.includes("one_click_traitors"), "the panel's own verbs stay out of the stat panel");
  assert.ok(statVerbs.includes("admin_verb_panel"), "which has the verb that opens the panel");
  await runVerb(admin, "admin_verb_panel", {});
  const panel = windows.at(-1);
  assert.equal(panel.kind, "adminpanel", "the verb opens the admin panel");
  assert.equal(panel.data.openTab.tab, "Verbs", "on its Verbs tab");
  assert.ok(panel.data.verbs.some((v: any) => v.name === "secret_power"), "which lists the verbs");

  // ---- the CentCom reply ----
  const comms = world.spawn<any>("/obj/machinery/computer/communications", floor);
  const bobPlayer: any = new Player("ck_bob30", "ck_bob30", "id_bob30", null, null as any);
  const bobChat: string[] = [];
  bobPlayer.toChat = (m: string) => bobChat.push(m);
  bobPlayer.send = () => {};
  bobPlayer.sendSound = () => {};
  bobPlayer.inLobby = false;
  const bob: any = world.spawn("/mob/living/carbon/human", floor);
  bob.userkey = "ck_bob30";
  bob.realName = bob.name = "Bob";
  bob.client = bobPlayer;
  bobPlayer.mob = bob;
  bob.equipToSlot(world.spawn("/obj/item/radio/headset", floor), "ears");
  world.players.add(bobPlayer);
  playersByUserkey.set("ck_bob30", bobPlayer);

  let answers: (string | null)[] = [];
  const offered: string[][] = [];
  prompts.text = async () => answers.shift() ?? null;
  prompts.alert = async () => answers.shift() ?? null;
  prompts.choose = async (_u: any, _m: string, options: readonly string[]) => {
    offered.push([...options]);
    return answers.shift() ?? null;
  };
  const reply = async (...a: string[]) => {
    answers = a;
    await handleUIAction(admin, "admin", "centcomreply", { id: bob.id });
  };

  await reply("Headset", "Stand by");
  assert.deepEqual(offered.at(-1), ["Headset", "Announcement", "Report"], "the reply asks how to answer");
  assert.ok(bobChat.some((m) => m.includes("Central Command") && m.includes("Stand by")), "over the headset");

  const heard = bobChat;
  heard.length = 0;
  const before = comms.messages.length;
  await reply("Announcement", "Your request is approved.");
  assert.ok(heard.some((m) => m.includes("Your request is approved.")), "with an announcement to the crew");
  assert.equal(comms.messages.length, before + 1, "which is printed at the consoles too");
  assert.ok(!comms.messages.at(-1).title.startsWith("Classified"), "unclassified");

  heard.length = 0;
  await reply("Report", "**Denied.**");
  assert.ok(!heard.some((m) => m.includes("Denied")), "or with a report the crew doesn't hear");
  const report = comms.messages.at(-1);
  assert.ok(report.title.startsWith("Classified"), "printed classified at the consoles");
  assert.equal(report.content, "**Denied.**", "as markdown");
  assert.ok(heard.some((m) => m.includes("A report has been downloaded")), "and the crew is told one came in");
  assert.ok(adminChat.some((m) => m.includes("classified command report")), "the admins see how it was answered");
});
