// Notes, messages, memos and the watchlist (sql_message_system.dm): creating each with the original prompts, the
// note panel pages, editing, expiry, severity, secrecy, deletion, the age gate on stale notes, and what players and
// admins are shown when they connect
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("admin messages", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { prompts } = await import("../src/game/input");
  const { handleUIAction } = await import("../src/game/ui");
  const { runVerb } = await import("../src/game/verbs");
  const { settings } = await import("../src/config");
  const { db, MessageType, NoteSeverity, sqlTime } = await import("../src/database/db");
  const M = await import("../src/admin/messages");
  await bootGame();

  const floor = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const p: any = new Player("ck_admin", "ck_admin", "id_admin", null, "superadmin" as any);
  const chat: string[] = [];
  const windows: any[] = [];
  p.toChat = (m: string) => chat.push(m);
  p.openWindow = (w: any) => windows.push(w);
  const h: any = world.spawn("/mob/living/carbon/human", floor);
  h.userkey = "ck_admin";
  h.realName = h.name = "Ada Admin";
  h.client = p;
  p.mob = h;
  world.players.add(p);

  // Scripted answers to the prompts, in order
  let answers: (string | null)[] = [];
  const asked: string[] = [];
  const next = (q: string) => {
    asked.push(q);
    return answers.length ? answers.shift()! : null;
  };
  prompts.text = async (_u, _t, q) => next(q);
  prompts.alert = async (_u, q) => next(q);
  prompts.choose = async (_u, t) => next(t);
  const ui = (action: string, params: Record<string, unknown> = {}) => handleUIAction(p, "messages", action, params);
  const html = () => windows.at(-1).data.html as string;
  const target = `tgt${Date.now() % 100000}`;

  // The expiry format: in the future, optionally with a time
  assert.equal(M.parseExpiry("2000-01-01"), null, "in the past");
  assert.equal(M.parseExpiry("tomorrow"), null, "not a date");
  const nextYear = new Date().getFullYear() + 1;
  assert.equal(M.parseExpiry(`${nextYear}-3-4 05:06:07`), `${nextYear}-03-04 05:06:07`);
  assert.equal(M.parseExpiry(`${nextYear}-03-04`), `${nextYear}-03-04 00:00:00`);

  // Add note with no target: who, unknown userkey confirmation, text, secrecy, expiry, severity
  answers = [target, "Yes", "Griefed the bar", "No", "No", "High"];
  await ui("addnoteempty");
  assert.ok(asked.includes("Who would you like to create a note for?"));
  assert.ok(asked.some((q) => q.includes("has not been seen before")));
  let rows = await db.messagesFor(target);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, MessageType.Note);
  assert.equal(rows[0].severity, NoteSeverity.High);
  assert.equal(!!rows[0].secret, false);
  assert.equal(rows[0].adminuserkey, "ck_admin");
  assert.equal(windows.at(-1).title, "Manage player notes");
  assert.ok(html().includes("Griefed the bar"));
  assert.ok(html().includes("High Severity"));
  assert.ok(html().includes("/assets/notes/high_button.png"));
  assert.ok(chat.some((c) => c.includes("has created a note for")), "admins told");
  const noteId = rows[0].id;

  // Edit it: the edit log records the old and new text
  answers = ["Griefed the bar twice"];
  await ui("editmessage", { id: noteId });
  assert.equal((await db.message(noteId))!.text, "Griefed the bar twice");
  assert.ok(html().includes("Last edit by"));
  await ui("messageedits", { id: noteId });
  assert.ok(html().includes("Edited by ck_admin"));
  assert.ok(html().includes("from<br>Griefed the bar<br>to<br>Griefed the bar twice"));

  // Severity and secrecy
  answers = [NoteSeverity.Minor];
  await ui("editmessageseverity", { id: noteId });
  assert.equal((await db.message(noteId))!.severity, NoteSeverity.Minor);
  await ui("secretmessage", { id: noteId });
  assert.equal(!!(await db.message(noteId))!.secret, true);
  assert.ok(html().includes("<b>Secret</b>"));

  // Expiry: a bad date is refused, -1 clears it
  answers = ["2000-01-01"];
  await ui("editmessageexpiry", { id: noteId });
  assert.ok(chat.at(-1)!.includes("improperly formatted or not later than current server time"));
  answers = [`${nextYear}-01-01 00:00:00`];
  await ui("editmessageexpiry", { id: noteId });
  assert.equal((await db.message(noteId))!.expireTimestamp, `${nextYear}-01-01 00:00:00`);
  answers = ["-1"];
  await ui("editmessageexpiry", { id: noteId });
  assert.equal((await db.message(noteId))!.expireTimestamp, null);

  // A secret note is hidden from the player's own view, and that view has no links
  await ui("showmessageuserkeylinkless", { userkey: target });
  assert.ok(!html().includes("Griefed the bar"));
  assert.ok(!html().includes("Add note"));

  // A message for the player is shown when they connect, then marked sent
  await M.createMessage(p, MessageType.Message, { targetKey: target, text: "Please read the rules", secret: false, expiry: "" });
  const player: any = new Player(target, target, "id_t", null, null as any);
  const theirChat: string[] = [];
  player.toChat = (m: string) => theirChat.push(m);
  // A watchlist entry tells the admins when they connect
  await M.createMessage(p, MessageType.Watchlist, { targetKey: target, text: "Watch them", secret: true, expiry: "" });
  chat.length = 0;
  world.events.emit("playerConnected", player);
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(theirChat.some((c) => c.includes("Admin message left by") && c.includes("Please read the rules")));
  assert.ok(chat.some((c) => c.includes("has been on the watchlist since") && c.includes("Watch them")));
  rows = await db.messagesFor(target);
  assert.ok(rows.some((r) => r.type === MessageType.MessageSent), "marked sent");
  await ui("showmessageuserkey", { userkey: target });
  assert.ok(html().includes("Message has been sent"));
  assert.ok(html().includes("<h2>Watchlist</h2>"));

  // The watchlist page, filtered to the players online
  await ui("showwatch");
  assert.ok(html().includes("Watchlist entries") && html().includes("Watch them"));
  await ui("showwatchfilter");
  assert.ok(!html().includes("Watch them"), "the target is not online");

  // Memos: listed on their page and shown to admins when they connect
  answers = ["Remember the meeting"];
  await ui("addmemo");
  assert.ok(html().includes("Admin memos") && html().includes("Remember the meeting"));
  assert.ok((await M.getMessageOutput(MessageType.Memo, "ck_admin")).includes("Memo by"));

  // The index by first letter lists the target
  await ui("showmessages", { index: target[0] });
  assert.ok(html().includes(`'showmessageuserkey'`) && html().includes(target));

  // The age gate: a stale note fades out behind a "Show 1 hidden messages" link
  const old = new Date(Date.now() - (settings.game.noteStaleDays + 10) * 86_400_000);
  await db.createMessage({ type: MessageType.Note, targetuserkey: target, adminuserkey: "ck_admin", text: "Ancient history", timestamp: sqlTime(old), server: null, roundId: 0, secret: false, expireTimestamp: null, severity: null });
  await ui("showmessageuserkey", { userkey: target });
  assert.ok(html().includes("Show 1 hidden messages"));
  assert.ok(html().includes("opacity: 0.1"));
  await ui("showmessageuserkey", { userkey: target, showall: 1 });
  assert.ok(html().includes("Hide Old"));

  // Deleting asks first
  answers = ["No"];
  await ui("deletemessage", { id: noteId });
  assert.ok(await db.message(noteId));
  answers = ["Yes"];
  await ui("deletemessage", { id: noteId });
  assert.equal(await db.message(noteId), null);
  assert.ok(chat.some((c) => c.includes("has deleted a note for")));

  // Players need the config to see their own notes
  settings.game.seeOwnNotes = false;
  runVerb(player, "self_notes", {});
  assert.ok(theirChat.at(-1)!.includes("not enabled on this server"));
});
