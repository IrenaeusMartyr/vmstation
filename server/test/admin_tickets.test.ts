// Adminhelp tickets and admin PMs, the banning and unbanning panels with IsBanned, and the game panel's verbs
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("admin tickets, bans and the game panel", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { playersByUserkey } = await import("../src/net/room");
  const { prompts } = await import("../src/game/input");
  const { runVerb } = await import("../src/game/verbs");
  const { holderTopic } = await import("../src/admin/topic");
  const { handleUIAction } = await import("../src/game/ui");
  const { adminHelp, ahelpTickets, AhelpState, cmdAdminPm, keywordsLookup } = await import("../src/admin/ahelp");
  const { isBanned, banPanel } = await import("../src/admin/sql_ban_system");
  const { SSticker } = await import("../src/game/ticker");
  const { settings } = await import("../src/config");
  await bootGame();

  const floors: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.isType("/turf/open/floor/plasteel") && !t.density && !t.contents.some((c: any) => c.density));
  const mk = (userkey: string, rank: string | null, name: string, floor: any) => {
    const p: any = new Player(userkey, userkey, `id_${userkey}`, null, rank as any);
    p.chat = [] as string[];
    p.windows = [] as any[];
    p.toChat = (m: string) => p.chat.push(m);
    p.openWindow = (w: any) => p.windows.push(w);
    p.updateWindow = () => {};
    p.send = () => {};
    p.sendSound = () => {};
    p.queueHud = () => {};
    const M: any = world.spawn("/mob/living/carbon/human", floor);
    M.userkey = userkey;
    M.realName = M.name = name;
    M.client = p;
    p.mob = M;
    world.players.add(p);
    playersByUserkey.set(userkey, p);
    return p;
  };
  const admin = mk("ckadmin", "superadmin", "Ada Admin", floors[0]);
  const bob = mk("ckbob", null, "Bob Smith", floors[5]);

  let answers: unknown[] = [];
  const next = () => (answers.length ? answers.shift()! : null);
  prompts.text = async () => next() as any;
  prompts.alert = async () => next() as any;
  prompts.choose = async () => next() as any;

  // adminhelp opens a ticket, the admins hear it with the name linked, and the verb goes away
  await adminHelp(bob, "Smith is griefing me");
  const t = bob.currentTicket;
  assert.ok(t, "ticket opened");
  assert.equal(t.state, AhelpState.Active);
  assert.ok(bob.adminhelpBlocked, "verb removed");
  assert.ok(admin.chat.some((m: string) => m.includes(`Ticket`) && m.includes("Smith") && m.includes("adminmoreinfo")), admin.chat.join("\n"));
  assert.ok(bob.chat.some((m: string) => m.includes("PM to-<b>Admins</b>")));
  assert.ok(keywordsLookup("bob smith").includes("adminplayerobservefollow"));
  // the stat panel lists it
  const tab = ahelpTickets.statEntry();
  assert.equal(tab.lines[0][1], "1");
  assert.ok(tab.lines.some(([k]) => k.startsWith(`#${t.id}.`)));

  // the admin replies: bob gets the big red text and the interaction is logged
  await cmdAdminPm(admin, bob, "What happened?");
  assert.ok(bob.chat.some((m: string) => m.includes("Administrator private message")));
  assert.ok(t.interactions.some((i: string) => i.includes("What happened?")));
  // bob replies back through the client topic
  answers = ["He hit me"];
  await handleUIAction(bob, "client", "topic", { priv_msg: "ckadmin" });
  assert.ok(admin.chat.some((m: string) => m.includes("Reply PM from-") && m.includes("He hit me")));

  // the ticket panel, then marked as IC issue from its link
  await holderTopic(admin, { ahelp: t.id, ahelp_action: "ticket" });
  assert.ok(admin.windows.at(-1)?.data?.html?.includes(`Admin Help Ticket #${t.id}`), JSON.stringify(admin.windows.at(-1)).slice(0, 300) + admin.chat.slice(-2).join("\n"));
  await holderTopic(admin, { ahelp: t.id, ahelp_action: "icissue" });
  assert.equal(t.state, AhelpState.Resolved);
  assert.equal(bob.currentTicket, null);
  assert.ok(bob.chat.some((m: string) => m.includes("marked as IC issue")));
  // reopening it puts it back
  await holderTopic(admin, { ahelp: t.id, ahelp_action: "reopen" });
  assert.equal(t.state, AhelpState.Active);
  await holderTopic(admin, { ahelp: t.id, ahelp_action: "reject" });
  assert.equal(t.state, AhelpState.Closed);
  assert.ok(!bob.adminhelpBlocked, "rejecting gives the verb back");
  await holderTopic(admin, { ahelp_tickets: AhelpState.Closed });
  assert.ok(admin.windows.at(-1).data.html.includes("Smith is griefing me"));

  // non-admins can't PM each other
  const carl = mk("ckcarl", null, "Carl", floors[7]);
  carl.currentTicket = null;
  await cmdAdminPm(bob, carl, "hi");
  assert.ok(!carl.chat.some((m: string) => m.includes("hi")));

  // the banning panel: a role ban on bob, then a server ban that IsBanned refuses
  await banPanel(admin, { playerKey: "ckbob" });
  const form = admin.windows.at(-1);
  assert.ok(JSON.stringify(form).includes("Banning Panel") || JSON.stringify(form).includes("radioban"), "ban panel opened");
  answers = ["Yes"];
  await holderTopic(admin, { keycheck: "1", keytext: "ckbob", radioduration: "permanent", radioseverity: "Minor", radioban: "role", reason: "being bad", intervaltype: "MINUTE", Clown: "1" });
  assert.ok(bob.isRoleBanned("Clown"), admin.chat.slice(-3).join("\n"));
  answers = ["Yes"];
  await holderTopic(admin, { keycheck: "1", keytext: "ckcarl", radioduration: "temporary", duration: "60", intervaltype: "MINUTE", radioseverity: "High", radioban: "server", reason: "griefing" });
  const refused = await isBanned("ckcarl", "ckcarl", "1.2.3.4", false);
  assert.ok(refused?.desc.includes("griefing"), JSON.stringify(refused) + admin.chat.slice(-3).join("\n"));
  assert.equal(await isBanned("ckbob", "ckbob", "1.2.3.5", false), null);
  assert.ok((await isBanned("Guest-123", "guest123", "1.2.3.6", false))?.desc.includes("Guests not allowed"));

  // the game panel and its toggles
  runVerb(admin, "Game", {});
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(admin.windows.at(-1).data.html.includes("Game Panel") || JSON.stringify(admin.windows.at(-1)).includes("Create Object"));
  const wasAi = settings.game.allowAi;
  runVerb(admin, "toggleAI", {});
  assert.equal(settings.game.allowAi, !wasAi);
  void SSticker;
});
