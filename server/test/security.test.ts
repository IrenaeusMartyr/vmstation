// docs/SECURITY-TODO.md, item by item: each check here fails on the code as it was reviewed. The first test needs no
// game (settings, sign-in, sessions, addresses, logs); the second boots one for the input layer.
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawnSync } from "node:child_process";

process.env.VMSTATION_ENV = "testing";
// A real environment variable beats the settings files: the comms key for the cross-server checks
process.env.VMSTATION_COMMS_KEY = "security-test-comms-key";

const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));
const count = (s: string, ch: string) => s.split(ch).length - 1;

test("security: secrets, sign-in, sessions, addresses and logs", async () => {
  const config = await import("../src/config");
  // the game's modules load in the server's own order (nothing is booted)
  await import("../src/game/index");
  const { ROOT, secret, weakSessionSecret } = config;
  const serverDir = path.join(ROOT, "server");

  // ---- C1: the session secret has no usable default, and production refuses a weak one ----
  assert.equal(weakSessionSecret(""), "is not set");
  assert.ok(weakSessionSecret("change-me-in-.env.local"), "the old placeholder");
  assert.ok(weakSessionSecret("only-twenty-characters"), "too short");
  assert.equal(weakSessionSecret("a".repeat(32)), null);
  const envFile = fs.readFileSync(path.join(ROOT, ".env"), "utf8");
  assert.match(envFile, /^VMSTATION_SESSION_SECRET=\s*$/m, ".env ships no session secret");
  const boot = (sessionSecret: string) =>
    spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", "await import('./src/config.ts')"], {
      cwd: serverDir, encoding: "utf8", timeout: 6000000,
      env: { ...process.env, NODE_ENV: "production", VMSTATION_ENV: "production", VMSTATION_SESSION_SECRET: sessionSecret },
    });
  for (const bad of ["", "change-me-in-.env.local", "short"]) {
    const r = boot(bad);
    assert.notEqual(r.status, 0, `production must not start with the secret "${bad}"`);
    assert.match(r.stderr, /VMSTATION_SESSION_SECRET/);
  }
  assert.equal(boot("f".repeat(64)).status, 0, "and starts with a real one");

  // ---- C2: no placeholder admins ----
  assert.match(envFile, /^VMSTATION_ADMINS=\s*$/m, ".env names no admins");

  // ---- C3: admins are matched by Discord id (or exact username), never by userkey ----
  const { rankFor, signSession, verifySession, revokeSessions, issueTicket, takeTicket, signSeen, readSeen, discordAccountAgeDays, SESSION_SECONDS } = await import("../src/auth/session");
  const { settingsNameMatches } = await import("../src/admin/holder");
  const users = { spessmanmaster: "gamemaster", "123456789012345678": "admin" };
  assert.equal(rankFor({ discordId: "555", username: "sp.essmanmaster", userkey: "spessmanmaster" }, users), null, "a userkey that boils down to an admin's name is not that admin");
  assert.equal(rankFor({ discordId: "555", username: "SpessmanMaster", userkey: "whatever" }, users), "gamemaster", "the exact username");
  assert.equal(rankFor({ discordId: "123456789012345678", username: "anyone", userkey: "anyone" }, users), "admin", "the Discord id");
  assert.equal(rankFor({ discordId: "555", username: "123456789012345678", userkey: "123456789012345678" }, users), null, "an id entry is matched against ids only");
  assert.ok(!settingsNameMatches({ discordId: "555", username: "other", userkey: "spessmanmaster" } as any, "spessmanmaster"));
  assert.ok(settingsNameMatches({ discordId: "123456789012345678", username: "other", userkey: "x" } as any, "123456789012345678"));

  // ---- H10: the secrets are not in the settings object SDQL2's CFG and View Variables walk ----
  assert.ok(secret("session").length >= 16);
  const dumped = JSON.stringify(config.settings);
  for (const name of ["session", "commsKey"] as const) assert.ok(!dumped.includes(secret(name)), `settings must not hold the ${name} secret`);
  assert.ok(!("sessionSecret" in config.settings.auth) && !("password" in config.settings.database) && !("key" in config.settings.comms));
  const { procCallRefused, findGlobalProc } = await import("../src/admin/callproc");
  for (const f of ["auth/session.ts", "console/console.ts", "config.ts", "database/db.ts", "util/json.ts", "log.ts"]) assert.ok(procCallRefused(path.join(serverDir, "src", f)), f);
  assert.ok(procCallRefused("/etc/passwd"), "nothing outside the source tree");
  assert.ok(!procCallRefused(path.join(serverDir, "src/game/util.ts")));
  for (const proc of ["signSession", "issueTicket", "runConsoleLine", "readJson", "twitterize", "secret", "loadSettings"]) assert.equal(findGlobalProc(proc), null, `ProcCall must not find ${proc}()`);
  assert.ok(findGlobalProc("capitalize"), "ordinary procs are still found");

  // ---- H3: sessions are HS256 only, last a week, can be revoked, and reach scripts only as one-use tickets ----
  const who = { discordId: `77${Date.now()}`, userkey: "sec_session", name: "Sec", username: "sec", avatar: null };
  const token = signSession(who);
  const read = verifySession(token);
  assert.equal(read?.discordId, who.discordId);
  assert.equal(read!.exp - read!.iat, SESSION_SECONDS);
  assert.equal(SESSION_SECONDS, 7 * 24 * 3600);
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  assert.equal(verifySession(`${b64({ alg: "none", typ: "JWT" })}.${b64({ ...who, iat: now, exp: now + 3600 })}.`), null, "an unsigned token is no token");
  const jwt = (await import("jsonwebtoken")).default;
  assert.equal(verifySession(jwt.sign(who, "change-me-in-.env.local")), null, "nor one signed with the old public placeholder");
  assert.equal(verifySession(jwt.sign(who, secret("session"), { algorithm: "HS512" })), null, "nor another algorithm");
  const ticket = issueTicket(who);
  assert.notEqual(ticket, token, "the ticket is not the session token");
  assert.equal(takeTicket(ticket)?.userkey, "sec_session");
  assert.equal(takeTicket(ticket), null, "a ticket is good once");
  assert.equal(takeTicket("no-such-ticket"), null);
  const waiting = issueTicket(who);
  revokeSessions(who.discordId);
  assert.equal(verifySession(token), null, "signing out ends the sessions already issued");
  assert.equal(takeTicket(waiting), null, "and their tickets");
  assert.equal(verifySession(signSession(who))?.discordId, who.discordId, "a new sign-in works");

  // ---- L6: the accounts a browser has used are a signed list, not what the browser says ----
  assert.deepEqual(readSeen(signSeen([], "a")), ["a"]);
  assert.deepEqual(readSeen(signSeen(["a", "b"], "a")), ["b", "a"]);
  assert.deepEqual(readSeen(signSeen(["a", "b", "c", "d", "e"], "f")), ["b", "c", "d", "e", "f"], "the last five");
  assert.deepEqual(readSeen(jwt.sign({ seen: ["banned_guy"] }, "not-the-secret")), [], "a forged list is no list");
  assert.deepEqual(readSeen(undefined), []);

  // ---- F6: a minimum Discord account age, from the id itself; IPv6 bans by /64 ----
  const made = Date.UTC(2024, 0, 1);
  const snowflake = String(BigInt(made - 1420070400000) << 22n);
  assert.equal(Math.round(discordAccountAgeDays(snowflake, made + 3 * 86_400_000)), 3);
  assert.equal(discordAccountAgeDays("dev:tester"), Infinity, "dev logins have no age");
  const { clientIp, rewriteForwarding, ipGroup } = await import("../src/net/client_ip");
  assert.equal(ipGroup("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), ipGroup("2001:db8:1:2::1"));
  assert.notEqual(ipGroup("2001:db8:1:2::1"), ipGroup("2001:db8:1:3::1"));
  assert.equal(ipGroup("203.0.113.9"), "203.0.113.9");
  const { db } = await import("../src/database/db");
  const covers = (banIp: string, ip: string) => (db as any).ipCovers(banIp, ip) as boolean;
  assert.ok(covers("2001:db8:1:2::1", "2001:db8:1:2:ffff:ffff:ffff:ffff"), "an IPv6 ban covers the /64 it is in");
  assert.ok(!covers("2001:db8:1:2::1", "2001:db8:1:9::1"));
  assert.ok(covers("203.0.113.9", "203.0.113.9") && !covers("203.0.113.9", "203.0.113.10"), "IPv4 stays exact");

  // ---- C4: without the database, one userkey still belongs to one Discord account ----
  const wanted = `sectest${Date.now()}`;
  const first = await db.userkeyForDiscord("900000000000000001", wanted);
  const second = await db.userkeyForDiscord("900000000000000002", wanted);
  assert.equal(first, wanted);
  assert.notEqual(second, first, "a second account wanting the same key gets another");
  assert.equal(await db.userkeyForDiscord("900000000000000001", "somethingelse"), first, "and the first keeps its own");

  // ---- F1, F2, F3: one clientIp() for the routes and the websocket, per TRUST_PROXY mode ----
  const req = (peer: string, headers: Record<string, string>) => ({ socket: { remoteAddress: peer }, headers }) as unknown as http.IncomingMessage;
  const forged = { "cf-connecting-ip": "1.1.1.1", "x-forwarded-for": "2.2.2.2", "x-real-ip": "3.3.3.3" };
  const server = config.settings.server as { trustProxy: string };
  server.trustProxy = "";
  assert.equal(clientIp(req("9.9.9.9", { ...forged })), "9.9.9.9", "no proxy: headers from clients are ignored");
  server.trustProxy = "cloudflare";
  assert.equal(clientIp(req("9.9.9.9", { ...forged })), "9.9.9.9", "cloudflare: the header from a peer that is not Cloudflare is ignored");
  assert.equal(clientIp(req("173.245.48.5", { ...forged })), "1.1.1.1", "from Cloudflare's ranges it is believed");
  assert.equal(clientIp(req("::ffff:127.0.0.1", { ...forged })), "1.1.1.1", "and from this machine (the tunnel)");
  assert.equal(clientIp(req("173.245.48.5", { "cf-connecting-ip": "not an address" })), "173.245.48.5");
  server.trustProxy = "proxy";
  // a proxy on another machine is named in VMSTATION_TRUSTED_PROXIES (security_review.test.ts has the rest)
  (server as { trustedProxies?: string[] }).trustedProxies = ["10.0.0.0/8"];
  assert.equal(clientIp(req("10.0.0.2", { "x-forwarded-for": "6.6.6.6, 7.7.7.7" })), "7.7.7.7", "proxy: the last entry is the proxy's own, the first is the client's to write");
  assert.equal(clientIp(req("10.0.0.2", { "x-forwarded-for": "6.6.6.6", "x-real-ip": "8.8.4.4" })), "8.8.4.4");
  const rewritten = req("10.0.0.2", { "x-forwarded-for": "6.6.6.6, 7.7.7.7" });
  rewriteForwarding(rewritten);
  assert.deepEqual(rewritten.headers, { "x-real-ip": "7.7.7.7" }, "what colyseus reads is the same address");
  server.trustProxy = "";
  (server as { trustedProxies?: string[] }).trustedProxies = [];

  // ---- M2: per-address limits ----
  const { RateLimit } = await import("../src/net/rate_limit");
  const limit = new RateLimit(3, 1000);
  assert.deepEqual([1, 2, 3, 4].map(() => limit.take("a", 5000)), [true, true, true, false]);
  assert.ok(limit.take("b", 5000) && limit.take("a", 6001), "another address, and the next window");

  // ---- H4: the matchmaking routes take the game page's join and nothing else ----
  const { matchMaker } = await import("@colyseus/core");
  const { installMatchmakeGuard } = await import("../src/net/matchmake_guard");
  const web = http.createServer((_q, res) => res.end("reached"));
  installMatchmakeGuard(web, (_q, res) => res.end("the app"));
  assert.deepEqual(matchMaker.controller.exposedMethods, ["join"], "no create, joinOrCreate or reconnect from outside");
  assert.equal((matchMaker.controller.getCorsHeaders as (r?: unknown) => Record<string, string>)()["Access-Control-Allow-Origin"], new URL(config.settings.server.publicUrl).origin, "not any origin");
  await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
  const port = (web.address() as { port: number }).port;
  const post = (url: string, body: string) => fetch(`http://127.0.0.1:${port}${url}`, { method: "POST", body, headers: { "Content-Type": "application/json" } }).then((r) => r.status, () => 0);
  assert.equal(await post("/matchmake/join/station", "x".repeat(5000)), 413, "a join body over 4 KB");
  const statuses: number[] = [];
  for (let i = 0; i < 31; i++) statuses.push(await post("/matchmake/join/station", "{}"));
  assert.ok(statuses.slice(0, 29).every((s) => s === 200), "ordinary joins go through");
  assert.equal(statuses[30], 429, "thirty a minute from one address");
  await new Promise((r) => web.close(r));

  // ---- H2: the content security policy ----
  const { contentSecurityPolicy } = await import("../src/net/security_headers");
  const csp = contentSecurityPolicy(false, "https://play.example");
  assert.match(csp, /(^|; )script-src 'self'(;|$)/, "scripts from this origin only: no inline, no eval");
  for (const rule of ["default-src 'self'", "object-src 'none'", "frame-ancestors 'self'", "base-uri 'self'", "form-action 'self'", "connect-src 'self' ws://play.example wss://play.example"]) assert.ok(csp.includes(rule), rule);

  // ---- F5: admin music only from the hosts the owner chose, when they chose any ----
  const { hostAllowed } = await import("../src/net/public_address");
  assert.ok(hostAllowed("https://anything.example/a.mp3", []), "no list: any host");
  assert.ok(hostAllowed("https://rr3.googlevideo.com/x", ["*.googlevideo.com", "files.example.org"]) && hostAllowed("https://files.example.org/a.ogg", ["files.example.org"]));
  assert.ok(!hostAllowed("https://tracker.example/a.mp3", ["*.googlevideo.com"]) && !hostAllowed("https://evilgooglevideo.com/a", ["*.googlevideo.com"]));
  assert.ok(contentSecurityPolicy(false, "https://play.example", ["*.googlevideo.com"]).includes("media-src 'self' data: blob: https://*.googlevideo.com;"));

  // ---- H1: an apostrophe cannot close a single-quoted attribute ----
  const { escapeHtml } = await import("../src/engine/atom");
  const attack = "' onmouseover='alert(1)";
  assert.equal(escapeHtml(attack), "&#39; onmouseover=&#39;alert(1)");
  assert.equal(escapeHtml("`"), "&#96;");
  const clientDom: string = "../../client/src/ui/dom";
  assert.equal((await import(clientDom)).esc(attack), "&#39; onmouseover=&#39;alert(1)", "the client's esc()");
  const { href } = await import("../src/game/browse");
  assert.equal(count(href({ id: 5 } as any, { name: attack }), "'"), 6, "href(): only the three attributes' own quotes");
  // every naming prompt goes through the one reject_bad_name(): the loose one in game/util.ts is gone
  const naming = await import("../src/game/mobs/naming");
  assert.equal(naming.rejectBadName(attack), null, "= and ( are not name characters");
  assert.equal(naming.rejectBadName("<b>x</b> y"), null);
  assert.equal((await import("../src/game/util") as Record<string, unknown>).rejectBadName, undefined);
  for (const f of ["game/silicon/assembly.ts", "game/antag/nukeops.ts"]) assert.match(fs.readFileSync(path.join(serverDir, "src", f), "utf8"), /import \{ rejectBadName \} from "\.\.\/mobs\/naming"/, f);
  const { strippedInput } = await import("../src/game/util");
  assert.equal(strippedInput(attack, 64), "&#39; onmouseover=&#39;alert(1)", "the possessed blade's name is stripped_input()'s");

  // ---- F4: what the server fetches on an admin's word is on the public internet ----
  const { isPublicAddress, urlIsPublic } = await import("../src/net/public_address");
  for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "nonsense"]) assert.ok(!isPublicAddress(a), a);
  for (const a of ["8.8.8.8", "93.184.216.34", "2606:4700::1111"]) assert.ok(isPublicAddress(a), a);
  assert.ok(!(await urlIsPublic("http://127.0.0.1:3000/api/me")));
  assert.ok(!(await urlIsPublic("http://[::1]/")));
  assert.ok(!(await urlIsPublic("file:///etc/passwd")));
  assert.ok(!(await urlIsPublic("https://intranet.example/x", async () => ["10.0.0.5"])), "a name that resolves inside");
  assert.ok(!(await urlIsPublic("https://mixed.example/x", async () => ["93.184.216.34", "127.0.0.1"])));
  assert.ok(await urlIsPublic("https://music.example/x", async () => ["93.184.216.34"]));

  // ---- F4, H6: cross-server comms. The key goes in a header, to https only; with no key nothing is valid ----
  const { commsKeyValid, crossCommsOn, send2otherserver, worldTopic, registerWorldTopic, COMMS_KEY_HEADER } = await import("../src/net/world_topic");
  assert.ok(crossCommsOn() && commsKeyValid("security-test-comms-key"));
  assert.ok(!commsKeyValid("") && !commsKeyValid(undefined) && !commsKeyValid("security-test-comms-kez"));
  let ran = 0;
  registerWorldTopic("sectest", { requireCommsKey: true, log: false, run: () => void ran++ });
  assert.equal(worldTopic("sectest=1&key=", "1.2.3.4"), "Bad Key");
  assert.equal(worldTopic("sectest=1", "1.2.3.4", "security-test-comms-key"), undefined, "the key from its header");
  assert.equal(ran, 1);
  const calls: { url: string; key: string | undefined }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url: String(url), key: init?.headers?.[COMMS_KEY_HEADER] });
    return new Response("");
  }) as typeof fetch;
  config.settings.comms.crossServer = { Plain: "http://other.example:3000/topic", Safe: "https://safe.example/topic", Local: "http://localhost:3101/topic" };
  send2otherserver("Central", "hello", "Comms_Console");
  globalThis.fetch = realFetch;
  assert.deepEqual(calls.map((c) => new URL(c.url).host).sort(), ["localhost:3101", "safe.example"], "never to a plain http address");
  for (const c of calls) {
    assert.equal(c.key, "security-test-comms-key");
    assert.ok(!c.url.includes("security-test-comms-key"), "the key is not in the address");
  }
  // No key configured (the default): an empty key used to equal it
  delete process.env.VMSTATION_COMMS_KEY;
  config.reloadSettings();
  assert.ok(!crossCommsOn());
  assert.ok(!commsKeyValid("") && !commsKeyValid(undefined));
  assert.equal(worldTopic("sectest=1&key=", "1.2.3.4"), "Bad Key");
  assert.equal(ran, 1);

  // ---- M5: what players type cannot forge a log line or drive a terminal ----
  const { plainLine, tidyLogs, readLogFile, setRoundLog, roundLogDir, log, logAddress, LogCategory, ADDRESS_LOG } = await import("../src/log");
  assert.equal(plainLine("hi\n[12:00:00] ADMIN: forged\x1b[2J\x07\tend"), "hi\\n[12:00:00] ADMIN: forged[2J end");

  // ---- F5: addresses go to address.log, not game.log ----
  setRoundLog(990000 + (Date.now() % 9999));
  const dir = roundLogDir()!;
  log(LogCategory.Game, "line one\nline two");
  logAddress(LogCategory.Access, "sec_player connected", "203.0.113.77");
  await wait(300);
  const game = fs.readFileSync(path.join(dir, "game.log"), "utf8");
  assert.ok(game.includes("sec_player connected") && !game.includes("203.0.113.77"), "game.log has the line without the address");
  assert.equal(game.split("\n").filter(Boolean).length, 2, "a line break in a message does not start a new line");
  assert.ok(fs.readFileSync(path.join(dir, ADDRESS_LOG), "utf8").includes("sec_player connected (203.0.113.77)"));
  assert.match(fs.readFileSync(path.join(serverDir, "src/admin/server_verbs.ts"), "utf8"), /!f\.startsWith\(ADDRESS_LOG\) \|\| p\.checkRights\(R_BAN\)/, "the log browser shows it to BAN only");

  // ---- M8: old round folders are compressed, and deleted past the retention period ----
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vmsec-"));
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  for (const ago of [0, 5, 100]) {
    fs.mkdirSync(path.join(tmp, "logs", day(ago), "round-1"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "logs", day(ago), "round-1", "game.log"), `round of ${ago} days ago\n`);
  }
  const tidied = tidyLogs(path.join(tmp, "logs"), Date.now(), 30);
  assert.deepEqual(tidied.deleted, [day(100)]);
  assert.deepEqual(tidied.compressed, [path.join(day(5), "round-1", "game.log")]);
  assert.ok(fs.existsSync(path.join(tmp, "logs", day(0), "round-1", "game.log")), "the current rounds are left alone");
  assert.ok(!fs.existsSync(path.join(tmp, "logs", day(5), "round-1", "game.log")));
  assert.equal(readLogFile(path.join(tmp, "logs", day(5), "round-1", "game.log")), "round of 5 days ago\n", "and still read");
  assert.deepEqual(tidyLogs(path.join(tmp, "logs"), Date.now(), 0).deleted, [], "0 keeps everything");
  // DB_RETENTION_ROUNDS counts rounds, across days and by number
  const byRounds = path.join(tmp, "rounds");
  for (const round of [`${day(9)}/round-30`, `${day(1)}/round-9`, `${day(1)}/round-10`, `${day(0)}/round-11`]) fs.mkdirSync(path.join(byRounds, round), { recursive: true });
  assert.deepEqual(tidyLogs(byRounds, Date.now(), 0, 4).deleted, []);
  assert.deepEqual(tidyLogs(byRounds, Date.now(), 0, 2).deleted, [path.join(day(1), "round-9"), path.join(day(9), "round-30")]);
  assert.deepEqual(fs.readdirSync(byRounds).sort(), [day(1), day(0)], "a day with nothing left in it goes too");
  assert.deepEqual(tidyLogs(byRounds, Date.now(), 0, 0).deleted, [], "0 keeps everything");

  // ---- M4: the log browser's path check ----
  const { insideFolder } = await import("../src/admin/server_verbs");
  fs.mkdirSync(path.join(tmp, "logs-old"));
  fs.writeFileSync(path.join(tmp, "logs-old", "secret.log"), "x");
  fs.symlinkSync(path.join(tmp, "logs-old", "secret.log"), path.join(tmp, "logs", "link.log"));
  const root = path.join(tmp, "logs");
  assert.equal(insideFolder(root, "../logs-old/secret.log"), null, "a sibling folder whose name starts the same");
  assert.equal(insideFolder(root, "link.log"), null, "a link leading out");
  assert.equal(insideFolder(root, ""), null, "the folder itself is not a file in it");
  assert.equal(insideFolder(root, `${day(0)}/round-1/game.log`), fs.realpathSync(path.join(root, day(0), "round-1", "game.log")));
  fs.rmSync(tmp, { recursive: true, force: true });

  // ---- H11, L4: the installers ----
  const service = fs.readFileSync(path.join(ROOT, "build/install/install-service.sh"), "utf8");
  assert.match(service, /chown -R root:root "\$PREFIX"/, "the code is root's");
  assert.match(service, /ProtectSystem=strict\nReadWritePaths=\$PREFIX\/logs \$PREFIX\/server\/data\/runtime/);
  assert.ok(!/ln -sf? "\$PREFIX\/build\/vmstation\.mjs"/.test(service), "sudo vmstation is not a file the service can write");
  const setupDb = fs.readFileSync(path.join(ROOT, "build/setup-db.sh"), "utf8");
  assert.ok(!/GRANT ALL PRIVILEGES/.test(setupDb.replace(/REVOKE ALL PRIVILEGES/g, "")) && /GRANT SELECT, INSERT, UPDATE, DELETE ON vmstation\.\*/.test(setupDb));
  const badName = spawnSync("bash", [path.join(ROOT, "build/setup-db.sh"), "x'; DROP DATABASE vmstation; --"], { encoding: "utf8" });
  assert.equal(badName.status, 1, "a name that would end the quoted string is refused before any SQL runs");
});

test("security: the input layer", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { settings } = await import("../src/config");
  const { Player } = await import("../src/net/player");
  const { C2S, CloseCode } = await import("@vmstation/shared");
  const { handleInput, MESSAGE_BUDGETS } = await import("../src/net/input");
  const { handleUIAction } = await import("../src/game/ui");
  const { browse, href } = await import("../src/game/browse");
  const { runVerb } = await import("../src/game/verbs");
  const { prompts } = await import("../src/game/input");
  const { own } = await import("../src/game/util");
  const { refused, refusalsOf, REFUSAL_THRESHOLD } = await import("../src/game/refusals");
  await bootGame();
  const lvl = world.loadSpaceLevel("security test", "space", 24, 24, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  // A wall from top to bottom at x = 10: the player is west of it
  for (let y = 1; y <= 24; y++) world.changeTurf(at(10, y), "/turf/closed/wall");
  const player = (key: string, discordId = `id_${key}`, rank: any = null) => {
    const p: any = new Player(key, key, discordId, null, rank);
    p.sent = [] as [string, any][];
    p.conn = { send: (t: string, d: any) => p.sent.push([t, d]), leave: (code: number) => (p.left = code) };
    p.opened = [] as any[];
    p.openWindow = (w: any) => p.opened.push(w);
    world.players.add(p);
    return p;
  };
  const p = player("sec_player");
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  p.setMob(h);
  const pen = (x: number, y: number) => world.spawn<any>("/obj/item/pen", at(x, y));

  // ---- H7: a Topic only from a page the server sent, to an object in reach ----
  const heard: string[] = [];
  const near = pen(5, 6);
  const far = pen(20, 20);
  near.topic = (_u: unknown, l: Record<string, string>) => void heard.push(`near ${l.a}`);
  far.topic = () => void heard.push("far");
  const topic = (src: any, extra: Record<string, unknown> = {}) => handleUIAction(p, "byond:sec", "topic", { src: src.id, ...extra });
  await topic(near, { a: 1 });
  await topic(far);
  assert.deepEqual(heard, [], "no page links to them: any object's topic() used to be callable by id");
  browse(h, `<a ${href(near, { a: 1 })}>one</a> <a ${href(far, {})}>two</a>`, "sec");
  await topic(near, { a: 1 });
  assert.deepEqual(heard, ["near 1"], "a link on an open page, to something next to the player");
  await topic(far);
  assert.deepEqual(heard, ["near 1"], "linked, but out of reach");
  h.incapacitated = () => true;
  await topic(near, { a: 2 });
  assert.deepEqual(heard, ["near 1"], "nor while incapacitated");
  delete h.incapacitated;
  near.forceMove(at(20, 21));
  await topic(near, { a: 3 });
  assert.deepEqual(heard, ["near 1"], "nor once it is far away");
  assert.ok((refusalsOf(p).get("topics on objects no page of theirs links to") ?? 0) >= 2 && (refusalsOf(p).get("topics on objects out of reach") ?? 0) >= 2);
  // the mind device takes its text only from the one it asked, about the target it asked about
  const victim = world.spawn<any>("/mob/living/carbon/human", at(20, 18));
  const heardInHead: string[] = [];
  victim.toChat = (m: string) => heardInHead.push(m);
  const device = world.spawn<any>("/obj/item/abductor/mind_device", at(20, 22));
  await handleUIAction(p, "abductor_device", "message", { device: device.id, target: victim.id, text: "obey" });
  assert.deepEqual(heardInHead, [], "a device lying across the map is nobody's to speak through");

  // ---- H8: examine, the right-click menu, pointing and the mouse events need the thing in sight ----
  const examined: unknown[] = [];
  h.examinate = (t: unknown) => void examined.push(t);
  const hidden = pen(13, 5);
  const seen = pen(7, 5);
  runVerb(p, "examine", { id: hidden.id });
  assert.deepEqual(examined, [], "behind the wall: every id used to be examinable");
  runVerb(p, "examine", { id: seen.id });
  assert.deepEqual(examined, [seen]);
  const locker = world.spawn<any>("/obj/structure/closet", at(6, 6));
  const inside = pen(6, 6);
  inside.forceMove(locker);
  runVerb(p, "examine", { id: inside.id });
  assert.deepEqual(examined, [seen], "nor what is shut in a locker beside you");
  const held = pen(5, 5);
  h.putInHands(held);
  runVerb(p, "examine", { id: held.id });
  assert.deepEqual(examined, [seen, held], "your own things are yours to look at");
  p.sent.length = 0;
  runVerb(p, "context", { id: hidden.id });
  assert.ok(!p.sent.some(([t]: [string]) => t === "context"), "no menu for a tile out of sight");
  runVerb(p, "context", { id: seen.id });
  assert.ok(p.sent.some(([t]: [string]) => t === "context"));
  let pointedAt: unknown = null;
  h.pointed = (t: unknown) => void (pointedAt = t);
  runVerb(p, "point", { id: hidden.id });
  assert.equal(pointedAt, null);
  handleInput(p, C2S.mouseDown, { id: hidden.id });
  handleInput(p, C2S.drag, { from: hidden.id, to: h.id });
  handleInput(p, C2S.drag, { from: seen.id, to: hidden.id });
  assert.equal(refusalsOf(p).get("mouse events on something out of sight"), 1);
  assert.equal(refusalsOf(p).get("drags of something out of sight"), 2);

  // ---- H9: a prompt's answer is one of its options, and no longer than asked ----
  const answer = (v: unknown) => handleUIAction(p, "inputprompt", "pick", { v });
  let asked = prompts.choose(h, "Which network?", ["ss13", "mine"]);
  await answer("rd");
  assert.equal(await asked, null, "an option that was never offered (the AI's hidden camera networks)");
  asked = prompts.choose(h, "Which file?", ["game.log"]);
  await answer("../../../.env.local");
  assert.equal(await asked, null);
  asked = prompts.choose(h, "Which network?", ["ss13", "mine"]);
  await answer("mine");
  assert.equal(await asked, "mine");
  const typed = prompts.text(h, "Name", "Name?", 8);
  await answer("x".repeat(5000));
  assert.equal((await typed)?.length, 8, "max_length is the server's to keep");
  const flags = prompts.bitfield(h, "Rights", { A: 1, B: 2, C: 4 }, 1, 350, 350, undefined, 2);
  await handleUIAction(p, "listpicker", "submit", { src: p.opened.at(-1).id, button: 1, B: "1", C: "1", constructor: "1" });
  assert.equal(await flags, 3, "B was allowed; C is locked off and A locked on, whatever the page sent");
  assert.equal(own({ Juggernaut: 1 }, "constructor"), undefined, "an answer indexes a record's own keys only");
  assert.equal(own({ Juggernaut: 1 }, "Juggernaut"), 1);

  // ---- M1: the lighting packet holds what this eye's picture needs, not the neighbourhood ----
  const lamp = (x: number, y: number) => Object.assign(pen(x, y), { lightRange: 4, lightPower: 1, lightColor: "#ffffff" });
  // the test level is open space, which is lit everywhere: make it a place where lights matter
  const area = at(5, 5).area;
  const wasDynamic = area.dynamicLighting;
  area.dynamicLighting = true;
  lamp(7, 8);
  // range 4, six tiles past the wall: its light stops short of the wall's own corners
  lamp(16, 8);
  world.changeTurf(at(18, 5), "/turf/closed/wall");
  const eye = at(5, 5);
  const sight = world.visibleMask(5, 5, lvl.z, 7, 7);
  const whole = p.lightingAround(eye.x - 7, eye.y + 7, 15, 15, eye.z, null);
  const mine = p.lightingAround(eye.x - 7, eye.y + 7, 15, 15, eye.z, sight);
  const has = (L: any, x: number, y: number) => L.sources.some((s: any) => s.x === x && s.y === y);
  const opaqueAt = (L: any, x: number, y: number) => L.opaque[(L.y0 - y) * L.w + (x - L.x0)];
  assert.ok(has(whole, 16, 8) && has(whole, 7, 8) && opaqueAt(whole, 18, 5) === "1", "the whole neighbourhood, as it was sent to everyone");
  assert.ok(has(mine, 7, 8), "a lamp in the room");
  assert.ok(!has(mine, 16, 8), "a lamp carried about behind the wall is not sent");
  assert.equal(opaqueAt(mine, 18, 5), "0", "nor whether a tile out of sight is open or shut");
  assert.equal(opaqueAt(mine, 10, 5), "1", "the wall in sight still stops light");
  // a gap in the wall: the far lamp's light now reaches tiles in sight, so it is sent
  world.changeTurf(at(10, 8), "/turf/open/floor/plasteel");
  assert.ok(has(p.lightingAround(eye.x - 7, eye.y + 7, 15, 15, eye.z, world.visibleMask(5, 5, lvl.z, 7, 7)), 16, 8));
  world.changeTurf(at(10, 8), "/turf/closed/wall");
  area.dynamicLighting = wasDynamic;

  // ---- L7: the internals button needs a body that can act ----
  let toggled = 0;
  h.toggleInternals = () => void toggled++;
  h.incapacitated = () => true;
  handleInput(p, C2S.hud, { action: "internals" });
  assert.equal(toggled, 0);
  delete h.incapacitated;
  handleInput(p, C2S.hud, { action: "internals" });
  assert.equal(toggled, 1);

  // ---- M7: a run of refusals reaches the admins ----
  const watcher = player("sec_watcher", "id_w", "superadmin");
  const adminChat: string[] = [];
  watcher.toChat = (m: string) => adminChat.push(m);
  const cheat = player("sec_cheat");
  const t0 = Date.now();
  for (let i = 1; i < REFUSAL_THRESHOLD; i++) assert.equal(refused(cheat, "clicks on something out of sight", t0), false);
  assert.equal(adminChat.filter((m) => m.includes("sec_cheat")).length, 0);
  assert.equal(refused(cheat, "clicks on something out of sight", t0), true);
  assert.ok(adminChat.some((m) => m.includes("sec_cheat") && m.includes("possibly a modified client")), adminChat.join("\n"));
  assert.equal(refused(cheat, "clicks on something out of sight", t0 + 1000), false, "told once, not thirty times");

  // ---- M2: budgets per kind of message ----
  const flood = player("sec_flood");
  for (let i = 0; i < MESSAGE_BUDGETS[C2S.verb] + 1; i++) handleInput(flood, C2S.verb, { name: "no_such_verb" });
  assert.equal(refusalsOf(flood).get("messages over the rate limit"), 1, "the sixteenth verb in a second");

  // ---- L2: the population cap holds for a join sent straight to the server ----
  const { SSticker } = await import("../src/game/ticker");
  const lobbyChat: string[] = [];
  const late = player("sec_late");
  late.toChat = (m: string) => lobbyChat.push(m);
  late.inLobby = true;
  const { hardPopcap } = settings.game;
  settings.game.hardPopcap = 1;
  assert.equal(SSticker.queuedPlayers.length, 0, "nobody is queued");
  await SSticker.joinLate(late, "Assistant");
  assert.ok(lobbyChat.some((m) => m.includes("Server is full.")), lobbyChat.join("\n"));
  assert.ok(late.inLobby && !late.mob);
  settings.game.hardPopcap = hardPopcap;

  // ---- H4, H5, C4: the room. No ticket, no seat; a ticket is spent by its join; a key has one account ----
  const { StationRoom, playersByUserkey, dropExpiredGuildMembers, reportBannedAccounts } = await import("../src/net/room");
  const { issueTicket } = await import("../src/auth/session");
  const { game } = await import("../src/game/hooks");
  const context = () => ({ ip: "203.0.113.5", headers: {} }) as any;
  await assert.rejects(StationRoom.onAuth("", {} as any, context()), /not signed in/);
  await assert.rejects(StationRoom.onAuth("", { token: "made-up" } as any, context()), /not signed in/);
  const joiner = { discordId: "800000000000000001", userkey: "sec_joiner", name: "Joiner", username: "joiner", avatar: null };
  const ticket = issueTicket(joiner);
  const firstTry = context();
  assert.equal((await StationRoom.onAuth("", { token: ticket } as any, firstTry)).session.userkey, "sec_joiner");
  assert.equal((await StationRoom.onAuth("", { token: ticket } as any, firstTry)).session.userkey, "sec_joiner", "colyseus retrying the same request");
  await assert.rejects(StationRoom.onAuth("", { token: ticket } as any, context()), /not signed in/, "but the ticket is spent for anyone else");
  playersByUserkey.set("sec_owned", player("sec_owned", "800000000000000002"));
  await assert.rejects(StationRoom.onAuth("", { token: issueTicket({ ...joiner, discordId: "800000000000000003", userkey: "sec_owned" }) } as any, context()), /belongs to another account/);
  playersByUserkey.delete("sec_owned");
  // a dropped connection holds no seat: a kicked or banned player used to walk back in on it
  let heldSeat = false;
  const leaving = player("sec_leaving");
  const socket = { player: leaving };
  leaving.conn = socket;
  StationRoom.prototype.onLeave.call({ allowReconnection: () => void (heldSeat = true) } as any, socket as any);
  assert.ok(!heldSeat && leaving.conn === null);

  // ---- F7, H3, L1, L5: the sign-in routes over http ----
  const express = (await import("express")).default;
  const cookieParser = (await import("cookie-parser")).default;
  const { installAuthRoutes } = await import("../src/auth/routes");
  const { verifySession } = await import("../src/auth/session");
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  installAuthRoutes(app);
  const web = http.createServer(app);
  await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(web.address() as { port: number }).port}`;
  const publicUrl = settings.server.publicUrl;
  settings.server.publicUrl = "https://play.example";
  const crossSite = await fetch(`${base}/auth/logout`, { method: "POST", headers: { Origin: "https://evil.example" } });
  assert.equal(crossSite.status, 403, "a POST from another site is refused");
  const signIn = await fetch(`${base}/auth/dev`, { method: "POST", headers: { Origin: "https://play.example", "Content-Type": "application/json" }, body: JSON.stringify({ name: "sec_http" }) });
  assert.equal(signIn.status, 200);
  const cookies = signIn.headers.getSetCookie();
  const sessionCookie = cookies.find((c) => c.startsWith("__Host-vmstation_session="));
  assert.ok(sessionCookie, `behind https the cookie has the __Host- prefix: ${cookies.join(" | ")}`);
  for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) assert.ok(sessionCookie.includes(flag), flag);
  assert.ok(cookies.some((c) => c.startsWith("__Host-vm_seen=") && c.includes("HttpOnly")), "the signed list of accounts seen");
  const cookieHeader = cookies.map((c) => c.split(";")[0]).join("; ");
  const tokenRes = await fetch(`${base}/api/token`, { headers: { Cookie: cookieHeader } });
  const { token: wsTicket } = (await tokenRes.json()) as { token: string };
  assert.equal(tokenRes.headers.get("cache-control"), "no-store");
  assert.equal(verifySession(wsTicket), null, "a script is handed a one-use ticket, never the session token");
  assert.ok(!wsTicket.includes("."), "not a JWT at all");
  assert.equal((await fetch(`${base}/api/token`)).status, 401);
  const me = (await (await fetch(`${base}/api/me`, { headers: { Cookie: cookieHeader } })).json()) as Record<string, unknown>;
  assert.deepEqual(Object.keys(me).sort(), ["avatar", "ban", "discordId", "name", "rank", "signedIn", "userkey", "username"], "and /api/me says no more than the page needs");
  settings.auth.discord.clientId = "123";
  const toDiscord = await fetch(`${base}/auth/discord`, { redirect: "manual" });
  assert.ok(toDiscord.headers.getSetCookie().some((c) => c.startsWith("__Host-oauth_state=") && c.includes("Secure") && c.includes("HttpOnly")), "the oauth state cookie is secure too");
  settings.auth.discord.clientId = "";
  // signing out ends the session everywhere, not only in this browser
  const sessionToken = decodeURIComponent(sessionCookie.split(";")[0].split("=").slice(1).join("="));
  assert.equal(verifySession(sessionToken)?.userkey, "sechttp");
  assert.equal((await fetch(`${base}/auth/logout`, { method: "POST", headers: { Cookie: cookieHeader, Origin: "https://play.example" } })).status, 200);
  assert.equal(verifySession(sessionToken), null);
  // a failed sign-in comes back with a code; the wording is the page's own
  const failed = await fetch(`${base}/auth/discord/callback?code=x&state=y`, { redirect: "manual" });
  assert.equal(failed.headers.get("location"), "/signin?error=state");
  // sixty requests a minute to the sign-in routes from one address
  let limited = 0;
  for (let i = 0; i < 70; i++) if ((await fetch(`${base}/api/token`)).status === 429) limited++;
  assert.ok(limited >= 5, `the sign-in routes are rate limited (${limited} refused)`);
  settings.server.publicUrl = publicUrl;
  await new Promise((r) => web.close(r));

  // ---- L6: an account on the browser's signed list that is banned is reported ----
  const banInfo = game.banInfo;
  game.banInfo = async (userkey: string) => (userkey === "sec_banned" ? ({ kind: "server" } as any) : null);
  adminChat.length = 0;
  await reportBannedAccounts(p, ["sec_other", "sec_banned"]);
  assert.ok(adminChat.some((m) => m.includes("sec_player has a cookie from a banned account! (Matched: sec_banned)")), adminChat.join("\n"));
  game.banInfo = banInfo;
  // and the browser is no longer told its own address
  const { chatOutputOf } = await import("../src/game/chat_output");
  p.ip = "203.0.113.99";
  p.sent.length = 0;
  chatOutputOf(p).sendClientData();
  assert.ok(!JSON.stringify(p.sent).includes("203.0.113.99"));

  // ---- L3: a Discord server membership check that has run out drops the player, connected or not ----
  assert.deepEqual(dropExpiredGuildMembers(), [], "the gate is off");
  settings.auth.discord.guild.id = "111111111111111111";
  const dev = player("sec_dev", "dev:sec_dev");
  const dropped = dropExpiredGuildMembers();
  assert.ok(dropped.includes("sec_player") && !dropped.includes("sec_dev"), dropped.join(", "));
  assert.equal(p.left, CloseCode.Kicked);
  assert.equal(dev.left, undefined);
  settings.auth.discord.guild.id = "";
});
