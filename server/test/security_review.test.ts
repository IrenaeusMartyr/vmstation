// docs/SECURITY-REVIEW.md, item by item: each check here fails on the code as it was reviewed. The first test needs no
// game (the pipeline, sessions, addresses, the console, the service); the second boots one.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import http from "node:http";
import { spawnSync } from "node:child_process";

process.env.VMSTATION_ENV = "testing";

test("security review: the pipeline, sessions, addresses, the console and the service", async () => {
  const config = await import("../src/config");
  await import("../src/game/index");
  const { ROOT } = config;
  const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

  // ---- S2: the pipeline holds no more rights than each job needs and pins its actions ----
  for (const file of [".github/workflows/build.yml", ".github/workflows/audit.yml"]) {
    const yml = read(file);
    for (const [, action, ref] of yml.matchAll(/uses:\s*([^@\s]+)@(\S+)/g)) assert.match(ref, /^[0-9a-f]{40}$/, `${file}: ${action} is pinned to a commit`);
    assert.equal(yml.split("actions/checkout@").length, yml.split("persist-credentials: false").length, `${file}: checkout leaves no token behind`);
  }
  const build = read(".github/workflows/build.yml");
  assert.match(build, /^permissions: \{\}/m, "the workflow's default is no rights");
  assert.match(build, /--ignore-scripts/, "no install script runs in the job that builds");
  const publish = build.slice(build.indexOf("\n  publish:"));
  assert.match(publish, /contents: write/);
  assert.doesNotMatch(build.slice(0, build.indexOf("\n  publish:")), /contents: write/, "the job that builds can't write");
  assert.doesNotMatch(publish, /npm |build\.sh|actions\/checkout/, "the job that publishes runs nothing from the repository or npm");

  // ---- S3: the proxy's header counts only from the proxy, and the header to read can be chosen ----
  const { clientIp } = await import("../src/net/client_ip");
  const req = (peer: string, headers: Record<string, string>) => ({ socket: { remoteAddress: peer }, headers }) as unknown as http.IncomingMessage;
  const server = config.settings.server;
  server.trustProxy = "proxy";
  server.trustedProxies = [];
  server.proxyHeader = "x-real-ip";
  assert.equal(clientIp(req("203.0.113.7", { "x-real-ip": "1.2.3.4" })), "203.0.113.7", "a client that reaches the port itself can't name its address");
  assert.equal(clientIp(req("127.0.0.1", { "x-real-ip": "1.2.3.4" })), "1.2.3.4", "a proxy on this machine can");
  server.trustedProxies = ["10.1.0.0/16", "2001:db8::5"];
  assert.equal(clientIp(req("10.1.2.3", { "x-real-ip": "1.2.3.4" })), "1.2.3.4", "and one in VMSTATION_TRUSTED_PROXIES");
  assert.equal(clientIp(req("::ffff:10.1.2.3", { "x-real-ip": "1.2.3.4" })), "1.2.3.4");
  assert.equal(clientIp(req("2001:db8::5", { "x-real-ip": "1.2.3.4" })), "1.2.3.4");
  assert.equal(clientIp(req("10.2.0.1", { "x-real-ip": "1.2.3.4" })), "10.2.0.1", "but not another");
  // a proxy that sets X-Forwarded-For alone passes on the client's own X-Real-IP: that proxy's hosts read the other
  const passedOn = { "x-real-ip": "6.6.6.6", "x-forwarded-for": "5.5.5.5" };
  assert.equal(clientIp(req("127.0.0.1", passedOn)), "6.6.6.6");
  server.proxyHeader = "x-forwarded-for";
  assert.equal(clientIp(req("127.0.0.1", passedOn)), "5.5.5.5", "VMSTATION_PROXY_HEADER=x-forwarded-for reads its last entry only");
  server.trustProxy = "";
  server.trustedProxies = [];
  server.proxyHeader = "x-real-ip";
  assert.match(read(".env"), /VMSTATION_TRUSTED_PROXIES=/);
  assert.match(read(".env"), /VMSTATION_PROXY_HEADER=/);

  // ---- S9: a page "links to" an object only through a link the server wrote ----
  const { linksIn, href } = await import("../src/game/browse");
  const { escapeHtml } = await import("../src/engine/atom");
  assert.deepEqual(linksIn(`<p>${escapeHtml('my message: "src":1234')}</p>`), [], "a player's own text that says \"src\":1234");
  assert.deepEqual(linksIn(`<p>${escapeHtml(`data-act='topic' data-p='{"src":1234}'`)}</p>`), [], "or that spells out a whole link");
  assert.deepEqual(linksIn(`<a ${href({ id: 77 } as any, { a: 1 })}>x</a>`), [77], "a link from href()");

  // ---- S10: no semver with the slow regular expression, and the audit says so from moderate ----
  const pkg = JSON.parse(read("package.json"));
  assert.ok(pkg.overrides?.semver, "semver is overridden");
  const lock = JSON.parse(read("package-lock.json"));
  for (const [where, p] of Object.entries<any>(lock.packages)) {
    if (!where.endsWith("node_modules/semver")) continue;
    const [major, minor, patch] = String(p.version).split(".").map(Number);
    assert.ok(major !== 7 || minor > 8 || (minor === 8 && patch >= 6), `${where} ${p.version} has GHSA-rfgr-cjwv-66j6`);
  }
  assert.match(read(".github/workflows/audit.yml"), /--audit-level=moderate/);

  // ---- S11: youtube-dl reads no configuration, and the 6to4 and Teredo forms of private addresses are private ----
  assert.match(read("server/src/admin/server_verbs.ts"), /"--ignore-config"/);
  const { isPublicAddress } = await import("../src/net/public_address");
  assert.ok(!isPublicAddress("2002:7f00:1::1"), "6to4 for 127.0.0.1");
  assert.ok(!isPublicAddress("2002:a9fe:a9fe::1"), "6to4 for the cloud metadata address");
  assert.ok(!isPublicAddress("2001:0:4136:e378:8000:63bf:3fff:fdd2"), "Teredo");
  assert.ok(isPublicAddress("2001:4860:4860::8888"), "but not the rest of 2001::/16");
  assert.match(read(".env"), /YOUTUBEDL_PROXY[^]*private/, ".env says the proxy is the real guard");

  // ---- S12: a session has a last day, 30 days after signing in, however often it is renewed ----
  const { signSession, verifySession, SESSION_MAX_SECONDS } = await import("../src/auth/session");
  assert.equal(SESSION_MAX_SECONDS, 30 * 24 * 3600);
  const now = Math.floor(Date.now() / 1000);
  const session = { discordId: "sr_session", userkey: "srsession", name: "x", avatar: null };
  const fresh = verifySession(signSession({ ...session }))!;
  assert.ok(fresh && Math.abs(fresh.signedInAt! - now) <= 2, "signing in sets the time");
  const renewed = verifySession(signSession({ ...fresh }))!;
  assert.equal(renewed.signedInAt, fresh.signedInAt, "renewing keeps it");
  const old = verifySession(signSession({ ...session, signedInAt: now - 29 * 24 * 3600 }))!;
  assert.ok(old, "29 days in, still good");
  assert.ok(old.exp <= now - 29 * 24 * 3600 + SESSION_MAX_SECONDS + 2, "and it runs out on the 30th day, not seven days on");
  assert.equal(verifySession(signSession({ ...session, signedInAt: now - 31 * 24 * 3600 })), null, "31 days in, signed in again");
  assert.match(read("server/src/auth/routes.ts"), /SESSION_MAX_SECONDS/, "the routes stop renewing at the last day");

  // ---- S13: `sudo vmstation` prints no control characters but the line break ----
  const line = read("build/vmstation.mjs").match(/^const printable = .*$/m)?.[0];
  assert.ok(line, "printable()");
  const printable = vm.runInNewContext(`${line}; printable`) as (text: string) => string;
  assert.equal(printable("ok\u001b[2J\u001b]0;owned\u0007\u001b[31mred\u001b[0m\r\nnext\u0000\u009b"), "ok]0;ownedred\nnext");
  assert.equal(printable("plain text\n"), "plain text\n");

  // ---- S14: the service is shut in ----
  const unit = read("build/install/install-service.sh");
  for (const d of ["RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6", "ProtectProc=invisible", "ProtectClock=true", "ProtectHostname=true", "ProtectKernelLogs=true", "RestrictNamespaces=true", "RestrictRealtime=true", "SystemCallArchitectures=native", "SystemCallFilter=@system-service", "UMask=0027"]) assert.ok(unit.includes(`\n${d}\n`), d);
  assert.ok(!/^MemoryDenyWriteExecute=true/m.test(unit), "Node needs to write and run its own code");
});

test("security review: the game", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { settings, ROOT } = await import("../src/config");
  const { Player } = await import("../src/net/player");
  const { playersByUserkey } = await import("../src/net/room");
  const { handleUIAction } = await import("../src/game/ui");
  const { AdminDatum, hrefToken, rawHrefToken, checkAdminHref } = await import("../src/admin/holder");
  const { rankNamed } = await import("../src/admin/rights");
  const { adminPanelData } = await import("../src/admin/admin");
  const { db } = await import("../src/database/db");
  const { REF, locate, sealed, vvEditVar } = await import("../src/admin/view_variables");
  const { sdql2Query } = await import("../src/admin/sdql2/query");
  const { investigateLog, investigateLines, InvestigateSubject } = await import("../src/game/investigate");
  const { plainText } = await import("../src/game/util");
  await bootGame();
  const lvl = world.loadSpaceLevel("security review", "space", 12, 12, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const u = `${Date.now() % 1e8}`;
  const mk = (userkey: string, rank?: string) => {
    const p: any = new Player(userkey, userkey, `id_${userkey}`, null, null);
    p.chat = [] as string[];
    p.windows = [] as any[];
    p.toChat = (m: string) => p.chat.push(m);
    p.openWindow = (w: any) => p.windows.push(w);
    p.closeWindow = () => {};
    p.updateWindow = () => {};
    p.send = () => {};
    p.sendSound = () => {};
    world.players.add(p);
    playersByUserkey.set(userkey, p);
    if (rank) new AdminDatum(rankNamed(rank)!, userkey, true).associate(p);
    return p;
  };
  const gm = mk(`srgm${u}`, "gamemaster");
  const other = mk(`srother${u}`, "gamemaster");
  const mod = mk(`srmod${u}`, "moderator");
  const chat = (p: any) => p.chat.join("\n");

  // ---- S4: SDQL2 and View Variables don't reach the database or the settings ----
  assert.ok(sealed(db) && sealed(settings) && !sealed(gm));
  assert.equal(locate(REF(db)), null, "no View Variables reference finds the database");
  assert.equal(locate(REF(settings)), null);
  assert.equal(vvEditVar(settings, "devLogin", true), false, "the settings can't be edited");
  assert.equal(vvEditVar(db, "pool", null), false, "nor the database");
  const horn = world.spawn<any>("/obj/item/bikehorn", at(2, 2));
  horn.name = `srhorn${u}`;
  const sdql = async (map: string) => {
    gm.windows.length = 0;
    await sdql2Query(gm, `SELECT /obj/item/bikehorn WHERE name == "srhorn${u}" MAP ${map}`);
    return String(gm.windows[gm.windows.length - 1]?.data?.html ?? "");
  };
  assert.equal(await sdql("global._abs(-5)"), "5<br>", "global. still finds the game's procs");
  for (const map of ["global.db", "global.db.pool", "global.settings", "global.settings.server", "global.secret"]) {
    const out = await sdql(map);
    assert.ok(!/Database|AppSettings|server|password|\/datum/.test(out), `${map} finds nothing: ${out}`);
  }

  // ---- S5: an admin link is taken only with the token the server put in it ----
  assert.notEqual(rawHrefToken(gm), rawHrefToken(other), "each admin has their own");
  assert.equal(rawHrefToken(null), rawHrefToken(mk(`srplayer${u}`)), "and links written for every admin carry the global one");
  assert.ok(checkAdminHref(gm, { admin_token: rawHrefToken(gm) }) && checkAdminHref(gm, { admin_token: rawHrefToken() }));
  assert.ok(!checkAdminHref(gm, { admin_token: rawHrefToken(other) }), "not another admin's");
  gm.windows.length = 0;
  gm.chat.length = 0;
  await handleUIAction(gm, "holder", "topic", { ahelp_tickets: 1 });
  assert.equal(gm.windows.length, 0, "a holder link with no token does nothing");
  assert.match(chat(gm), /clicked an href with no authorization key/, "and the admins are told");
  await handleUIAction(gm, "holder:ahelp_list1", "topic", { ahelp_tickets: 1, admin_token: "0".repeat(32) });
  assert.equal(gm.windows.length, 0, "nor one with a wrong token, from the holder's windows either");
  assert.match(chat(gm), /clicked an href with a bad authorization key/);
  await handleUIAction(gm, "holder", "topic", hrefToken({ ahelp_tickets: 1 }));
  assert.equal(gm.windows.length, 1, "a link the server wrote works");
  await handleUIAction(gm, "vv", "topic", { Vars: horn.id });
  assert.equal(gm.windows.length, 1, "View Variables too");
  await handleUIAction(gm, "vv", "topic", hrefToken({ Vars: horn.id }));
  assert.equal(gm.windows.length, 2);
  const verbsBefore = gm.windows.length;
  await handleUIAction(gm, "adminverbs", "invoke", { verb: "one_click_antag" });
  assert.equal(gm.windows.length, verbsBefore, "an admin verb with no token");
  await handleUIAction(gm, "adminverbs", "invoke", { verb: "one_click_antag", admin_token: adminPanelData(gm).adminToken });
  assert.equal(gm.windows.length, verbsBefore + 1, "the Verbs tab sends the panel's token");
  // what the server writes carries it: the ticket list's links, and the forms of the admin windows
  assert.match(gm.windows[0].data.html, new RegExp(`admin_token&quot;:&quot;${rawHrefToken()}`));
  const { pollManagementPanel } = await import("../src/admin/poll_management");
  pollManagementPanel(gm);
  assert.match(gm.windows[gm.windows.length - 1].data.html, new RegExp(`name='admin_token' value='${rawHrefToken()}'`));
  // and a message keeps its place in the chat
  const chatSource = fs.readFileSync(path.join(ROOT, "client/src/game/chat.ts"), "utf8");
  assert.match(chatSource, /unpositioned\(entry\)/);

  // ---- S7: ADMIN alone makes no antagonists ----
  mod.chat.length = 0;
  gm.chat.length = 0;
  await handleUIAction(mod, "oneclick", "make", { antag: "traitors" });
  await handleUIAction(gm, "oneclick", "make", { antag: "traitors" });
  assert.doesNotMatch(chat(mod), /Not until the round starts/, "a moderator's request isn't looked at");
  assert.match(chat(gm), /Not until the round starts/, "a game master's is");

  // ---- S8: only an activated crystal makes lightgeists ----
  const crystal = world.spawn<any>("/obj/machinery/anomalous_crystal/helpers", at(5, 5));
  const gp = mk(`srghost${u}`);
  const ghost = world.spawn<any>("/mob/dead/observer", at(5, 6));
  gp.setMob(ghost);
  await handleUIAction(gp, "lightgeist", "join", { crystal: crystal.id, choice: "Yes" });
  assert.equal(gp.mob, ghost, "an inactive crystal");
  crystal.readyToDeploy = true;
  await handleUIAction(gp, "lightgeist", "join", { crystal: crystal.id, choice: "Yes" });
  assert.equal(gp.mob?.type, "/mob/living/simple_animal/hostile/lightgeist", "an active one");

  // ---- S6: a name is plain text, and the investigate log escapes its own ----
  const named = world.spawn<any>("/obj/item/pen", at(3, 3));
  named.name = "<u id=zz>x</u>";
  assert.equal(named.name, "u id=zzx/u", "markup is taken out of a name as it is set");
  const mob = world.spawn<any>("/mob/living/carbon/human", at(3, 4));
  mob.name = "<b>bold</b>";
  assert.ok(!mob.name.includes("<"), "a mob's too");
  assert.equal(plainText(" <i>a\u0007</i>\n ", 10), "ia/i", "what the pen, the cak and the beacon take");
  const lab = world.spawn<any>("/obj/item/pen", at(4, 4));
  lab.name = `Tom & "Jerry" ${u}`;
  investigateLog(lab, "did a thing", InvestigateSubject.Records);
  const logged = investigateLines(InvestigateSubject.Records)!.find((l) => l.includes(u))!;
  assert.match(logged, /Tom &amp; &quot;Jerry&quot;/, "the log line's name is escaped");
  // every one-line message that names something escapes the name
  const raw = spawnSync("bash", ["-c", "grep -rnE '(toChat|visibleMessage|broadcast|audibleMessage|investigateLog)\\(' src | grep -E '\\$\\{[A-Za-z_.]*\\.(name|realName|desc)\\}' | grep -v messageAdmins"], { cwd: path.join(ROOT, "server"), encoding: "utf8" }).stdout;
  assert.equal(raw.trim(), "", `messages with a raw name:\n${raw}`);
});
