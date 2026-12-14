// goonchat's server half (browserOutput.dm): the chat loading in and being sent the client's details and the IC
// filter's regex, the ping answered with a pong, the admin music volume clamped, admin music by http(s) only and
// double-encoded, the saved connection history checked against the bans, SSping's pangs (soft for the idle), the
// restart notice, the chat's topic calls through the input handler, and the IC filter warning naming its regex
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("chat output", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { C2S, S2C } = await import("@vmstation/shared");
  const { handleInput } = await import("../src/net/input");
  const { game } = await import("../src/game/hooks");
  const { icFilter } = await import("../src/game/ic_filter");
  const { chatOutputOf, SSping, chatRoundRestart } = await import("../src/game/chat_output");
  await bootGame();

  const p: any = new Player("ck_chatter", "ck_chatter", "id_chat", null, null as any);
  p.ip = "10.0.0.7";
  const sent: [string, any][] = [];
  p.conn = { send: (t: string, d: any) => sent.push([t, d]) };
  world.players.add(p);
  const ehjax = () => sent.filter(([t]) => t === S2C.chatEhjax).map(([, d]) => d as string);
  const C = chatOutputOf(p);
  assert.equal(chatOutputOf(p), C, "one per client");

  // ---- doneLoading: the client's details, then the regexes ----
  icFilter.regex = /\b(lol)\b/i;
  handleInput(p, C2S.chatTopic, { proc: "doneLoading", params: {} });
  await new Promise((r) => setImmediate(r));
  assert.ok(C.loaded);
  const [clientData, regexes] = ehjax().map((d) => JSON.parse(d));
  assert.deepEqual(clientData, { clientData: { userkey: "ck_chatter", ip: "10.0.0.7", compid: "" } });
  assert.deepEqual(regexes, { syncRegex: { show_filtered_ic_chat: ["\\b(lol)\\b", "ig", "<span class='boldwarning'>$1</span>"] } });
  sent.length = 0;
  C.doneLoading();
  assert.equal(sent.length, 0, "only once");

  // ---- ping: pong ----
  await C.topic("ping", {});
  assert.deepEqual(ehjax(), ["pong"]);
  sent.length = 0;

  // ---- the admin music volume: the chat's slider sets the preference, clamped, and the client is told ----
  assert.equal(p.prefs.adminMusicVolume, 25, "the chat's default");
  await C.topic("setMusicVolume", { volume: "250" });
  assert.equal(p.prefs.adminMusicVolume, 100, "clamped");
  assert.deepEqual(sent.filter(([t]) => t === S2C.clientPrefs).map(([, d]) => d.adminMusicVolume), [100]);
  await C.topic("setMusicVolume", { volume: "" });
  assert.equal(p.prefs.adminMusicVolume, 100, "blank changes nothing");
  await C.topic("setMusicVolume", { volume: "0" });
  assert.equal(p.prefs.adminMusicVolume, 0, "0 mutes it");
  sent.length = 0;

  // ---- admin music: http(s) only, encoded twice ----
  C.sendMusic("ftp://example.com/a.mp3");
  assert.equal(sent.length, 0, "not http");
  C.sendMusic("https://example.com/a b.mp3", { pitch: 1.5, start: 3, end: 9 });
  const music = JSON.parse(ehjax()[0]);
  assert.equal(music.adminMusic, encodeURIComponent(encodeURIComponent("https://example.com/a b.mp3")));
  assert.ok(music.musicRate === 1.5 && music.musicSeek === 3 && music.musicHalt === 9);
  sent.length = 0;
  C.stopMusic();
  assert.deepEqual(ehjax(), ["stopMusic"]);
  sent.length = 0;

  // ---- the saved connection history against the bans ----
  const adminChat: string[] = [];
  const admin: any = new Player("ck_watcher", "ck_watcher", "id_w", null, "superadmin" as any);
  admin.toChat = (m: string) => adminChat.push(m);
  admin.conn = { send() {} };
  world.players.add(admin);
  const checkBan = game.checkBan;
  game.checkBan = async (userkey: string) => (userkey === "ck_banned" ? "banned" : null);
  await C.topic("analyzeClientData", { cookie: "none" });
  assert.ok(C.cookieSent && !adminChat.length, "nothing saved");
  await C.topic("analyzeClientData", { cookie: JSON.stringify({ connData: [{ userkey: "ck_banned", ip: "1.2.3.4", compid: "" }, { userkey: "ck_chatter", ip: "10.0.0.7", compid: "" }] }) });
  assert.ok(adminChat.some((m) => m.includes("has a cookie from a banned account! (Matched: ck_banned, 1.2.3.4, )")), adminChat.join("\n"));
  assert.equal(C.connectionHistory.length, 2);
  adminChat.length = 0;
  await C.topic("analyzeClientData", { cookie: JSON.stringify({ connData: [{ userkey: "ck_banned" }] }) });
  assert.equal(adminChat.length, 0, "malformed history is let go");
  game.checkBan = checkBan;

  // ---- SSping: pang, softPang for whoever's been idle ----
  sent.length = 0;
  p.lastInput = Date.now();
  SSping.fire();
  assert.deepEqual(ehjax(), ["pang"]);
  sent.length = 0;
  p.lastInput = Date.now() - 5000;
  SSping.fire();
  assert.deepEqual(ehjax(), ["softPang"]);
  sent.length = 0;
  const fresh: any = new Player("ck_fresh", "ck_fresh", "id_f", null, null as any);
  const freshSent: string[] = [];
  fresh.conn = { send: (t: string) => freshSent.push(t) };
  world.players.add(fresh);
  SSping.fire();
  assert.equal(freshSent.length, 0, "not loaded, not panged");

  // ---- the restart ----
  sent.length = 0;
  chatRoundRestart();
  assert.deepEqual(ehjax(), ["roundrestart"]);

  // ---- the IC filter's warning carries its regex's name for the chat to apply ----
  const floor = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const H: any = world.spawn("/mob/living/carbon/human", floor);
  const chat: string[] = [];
  H.toChat = (m: string) => chat.push(m);
  H.client = p;
  const { livingSay } = await import("../src/game/speech");
  livingSay(H, "lol");
  assert.ok(chat.some((m) => m.includes(`<span replaceRegex='show_filtered_ic_chat'>"lol"</span>`)), chat.join("\n"));
  icFilter.regex = null;
});
