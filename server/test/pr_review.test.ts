// docs/PR-REVIEW.md, finding by finding: each check here fails on the code as it was reviewed. The database is a
// fake pool that answers like MariaDB, or fails like one that has gone away.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.VMSTATION_ENV = "testing";

/** A pool with the player table's two unique keys, the connection log, the bans and the preferences */
function fakePool() {
  const players = new Map<string, { discordId: string; preferences?: string }>();
  const connections = new Set<string>();
  const state = { down: false, failPrefs: false, raceOnInsert: null as null | { userkey: string; discordId: string } };
  const pool = {
    async query(sql: string, params: any[] = []): Promise<[any]> {
      if (state.down) throw new Error("connect ECONNREFUSED");
      if (/SELECT userkey FROM \S*player`? WHERE discord_id/.test(sql)) return [[...players].filter(([, p]) => p.discordId === params[0]).map(([userkey]) => ({ userkey }))];
      if (/SELECT 1 FROM \S*player`? WHERE userkey/.test(sql)) return [players.has(params[0]) ? [{ 1: 1 }] : []];
      if (/INSERT INTO \S*player`? /.test(sql)) {
        // another first sign-in takes the key between the look and the INSERT
        if (state.raceOnInsert) players.set(state.raceOnInsert.userkey, { discordId: state.raceOnInsert.discordId });
        state.raceOnInsert = null;
        if (players.has(params[0]) || [...players.values()].some((p) => p.discordId === params[1])) throw new Error("Duplicate entry");
        players.set(params[0], { discordId: params[1] });
        return [{ insertId: 0 }];
      }
      if (/FROM \S*connection_log`? WHERE userkey/.test(sql)) return [connections.has(params[0]) ? [{ 1: 1 }] : []];
      if (/DATEDIFF/.test(sql)) return [players.has(params[0]) ? [{ days: 12 }] : []];
      if (/SELECT preferences/.test(sql)) {
        if (state.failPrefs) throw new Error("Lost connection to server during query");
        const p = players.get(params[0]);
        return [p ? [{ preferences: p.preferences ?? null }] : []];
      }
      if (/FROM \S*ban`? /.test(sql)) return [[]];
      return [[]];
    },
    async end() {},
  };
  return { pool, players, connections, state };
}

test("PR review: the database, the settings and the installer", async () => {
  const config = await import("../src/config");
  await import("../src/game/index");
  const { db, DatabaseUnavailable } = await import("../src/database/db");
  const { game } = await import("../src/game/hooks");
  const { settings, ROOT } = config;
  const fake = fakePool();
  (db as any).pool = fake.pool;
  try {
    // ---- 1: a userkey is handed out only once its row is read back as this account's ----
    fake.players.set("bob", { discordId: "111" });
    fake.state.down = true;
    await assert.rejects(db.userkeyForDiscord("222", "bob"), DatabaseUnavailable, "a lookup that failed is not \"nobody has it\"");
    fake.state.down = false;
    assert.equal(await db.userkeyForDiscord("111", "bob"), "bob", "the owner keeps theirs");
    fake.state.raceOnInsert = { userkey: "bob2", discordId: "333" };
    assert.equal(await db.userkeyForDiscord("222", "bob"), "bob3", "a key taken in a race goes to whoever took it, and the next one is looked for");
    assert.equal(fake.players.get("bob3")?.discordId, "222");
    assert.equal(await db.userkeyForDiscord("222", "bob"), "bob3", "and is this account's from then on");

    // ---- 2: a ban list that can't be read keeps everyone out, and the admins hear of it ----
    fake.state.down = true;
    await assert.rejects(db.bansMatching("someone", "203.0.113.9", null, "Server", "444"), DatabaseUnavailable);
    await assert.rejects(db.activeBans("someone", "203.0.113.9", "444"), DatabaseUnavailable);
    const refused = await game.checkBan("someone", "203.0.113.9", "Someone", false, "444");
    assert.match(String(refused), /can't check its ban list/, "the join is refused");
    assert.equal(await game.banInfo("someone", "203.0.113.9", "444"), null, "the web pages only show nothing");
    fake.state.down = false;
    assert.equal(await game.checkBan("someone", "203.0.113.9", "Someone", false, "444"), null, "with the database back, no ban, no refusal");

    // ---- 4: signing in is not connecting: the panic bunker and the first-connection notice ----
    fake.players.set("newcomer", { discordId: "555" });
    assert.equal(await db.playerSeen("newcomer"), false, "a row made by signing in doesn't count");
    assert.equal(await db.playerAge("newcomer"), -1, "so the first connection is told to the admins");
    const bunker = settings.game.panicBunker;
    settings.game.panicBunker = true;
    try {
      assert.equal(await game.checkBan("newcomer", "203.0.113.10", "Newcomer", false, "555"), settings.game.panicBunkerMessage, "the bunker turns them away");
      fake.connections.add("newcomer");
      assert.equal(await db.playerSeen("newcomer"), true);
      assert.equal(await db.playerAge("newcomer"), 12);
      assert.equal(await game.checkBan("newcomer", "203.0.113.10", "Newcomer", false, "555"), null, "and lets them in once they have played");
      fake.state.down = true;
      assert.match(String(await game.checkBan("newcomer", "203.0.113.10", "Newcomer", false, "555")), /can't check/, "a bunker that can't look refuses");
      fake.state.down = false;
    } finally {
      settings.game.panicBunker = bunker;
    }

  } finally {
    (db as any).pool = null;
  }

  // ---- 3: an enabled database that can't be reached stops the boot instead of using the file store ----
  const { enabled } = settings.database;
  const connect = db.connect;
  settings.database.enabled = true;
  (db as any).connect = async () => false;
  db.connectAttempts = 2;
  db.connectRetryMs = 1;
  try {
    await assert.rejects(db.init(), /not starting on the file store/);
    assert.equal(db.enabled, false);
  } finally {
    settings.database.enabled = enabled;
    (db as any).connect = connect;
  }

  // ---- 5: a setting taken out of the files is gone after a reload ----
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vmstation-env-"));
  try {
    fs.writeFileSync(path.join(dir, ".env"), "VMSTATION_PR_REVIEW_KEY=old\nVMSTATION_PR_REVIEW_KEPT=yes\n");
    config.loadEnvFiles("testing", dir);
    assert.equal(process.env.VMSTATION_PR_REVIEW_KEY, "old");
    fs.writeFileSync(path.join(dir, ".env"), "VMSTATION_PR_REVIEW_KEPT=yes\n");
    config.loadEnvFiles("testing", dir);
    assert.equal(process.env.VMSTATION_PR_REVIEW_KEY, undefined, "the removed key is gone");
    assert.equal(process.env.VMSTATION_PR_REVIEW_KEPT, "yes");
    process.env.VMSTATION_PR_REVIEW_REAL = "from the environment";
    config.loadEnvFiles("testing", dir);
    assert.equal(process.env.VMSTATION_PR_REVIEW_REAL, "from the environment", "a real environment variable is never touched");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    delete process.env.VMSTATION_PR_REVIEW_REAL;
    // the real files again
    config.loadEnvFiles(config.ENVIRONMENT);
  }

  // ---- 9: the installer gives an installed .env.local back to the service's group ----
  const installer = fs.readFileSync(path.join(ROOT, "build/install/install-service.sh"), "utf8");
  const afterChown = installer.slice(installer.indexOf('chown -R root:root "$PREFIX"'));
  assert.match(afterChown, /elif \[ -f "\$PREFIX\/\.env\.local" \]; then\s*\n(\s*#.*\n)?\s*chown root:"\$USER_NAME" "\$PREFIX\/\.env\.local"\s*\n\s*chmod 0640 "\$PREFIX\/\.env\.local"/);
});

test("PR review: the join and the round", async () => {
  const { world } = await import("../src/engine/world");
  const { StationRoom, playersByUserkey } = await import("../src/net/room");
  const { game } = await import("../src/game/hooks");
  const { SSticker } = await import("../src/game/ticker");
  const { globalProc } = await import("../src/engine/datum");
  const { db, PREFS_UNREADABLE } = await import("../src/database/db");
  const { bootGame } = await import("../src/game/index");
  await bootGame();

  const fake = fakePool();
  (db as any).pool = fake.pool;
  try {
    // ---- 7: saved preferences that can't be read are never saved over ----
    const { loadPrefs, savePreferences } = await import("../src/game/preferences");
    const { Player } = await import("../src/net/player");
    const saves: unknown[] = [];
    const savePrefs = db.savePrefs;
    (db as any).savePrefs = async (_u: string, S: unknown) => void saves.push(S);
    try {
      fake.players.set("keeper", { discordId: "666", preferences: JSON.stringify({ slots: [{ realName: "Kept Name" }] }) });
      fake.state.failPrefs = true;
      assert.equal(await db.loadPrefs("keeper"), PREFS_UNREADABLE, "a failed read is not \"no preferences\"");
      const keeper: any = new Player("keeper", "Keeper", "666", null, null);
      keeper.toChat = () => {};
      await loadPrefs(keeper);
      assert.deepEqual(saves, [], "the random character isn't saved over the savefile");
      savePreferences(keeper);
      assert.deepEqual(saves, [], "nor anything changed later in the round");
      fake.state.failPrefs = false;
      fake.players.get("keeper")!.preferences = "{not json";
      assert.equal(await db.loadPrefs("keeper"), PREFS_UNREADABLE, "nor is a savefile that isn't JSON");
      fake.players.set("fresh", { discordId: "777" });
      assert.equal(await db.loadPrefs("fresh"), null, "a new player has none");
      const fresh: any = new Player("fresh", "Fresh", "777", null, null);
      fresh.toChat = () => {};
      await loadPrefs(fresh);
      assert.ok(saves.length > 0, "and their first character is saved");
    } finally {
      (db as any).savePrefs = savePrefs;
    }
  } finally {
    (db as any).pool = null;
  }

  // ---- 6: the address is known before the player is loaded, which records the connection with it ----
  const loadPlayer = game.loadPlayer;
  let loadedWith: string | null = null;
  game.loadPlayer = async (p) => {
    loadedWith = p.ip;
    throw new Error("the database is not answering");
  };
  try {
    const session = { discordId: "900000000000000009", userkey: "pr_joiner", name: "Joiner", username: "joiner", avatar: null };
    const client = { send() {}, leave() {} };
    await assert.rejects(StationRoom.prototype.onJoin.call({} as any, client as any, {} as any, { session, ip: "198.51.100.7", seen: [] } as any), /can't read your records/, "7: a player whose records can't be read doesn't join");
    assert.equal(loadedWith, "198.51.100.7");
    assert.ok(!playersByUserkey.has("pr_joiner"), "and leaves nothing half made behind");
  } finally {
    game.loadPlayer = loadPlayer;
  }

  // ---- 8: a setup that throws goes back to the lobby ----
  const chooseMode = (SSticker as any).chooseMode;
  (SSticker as any).chooseMode = () => {
    throw new Error("no log folder");
  };
  try {
    await SSticker.setupRound();
    assert.equal(SSticker.phase, "lobby", "not stuck in setup");
  } finally {
    (SSticker as any).chooseMode = chooseMode;
  }

  // ---- 8: a round-end listener that throws stops neither the others nor the reboot ----
  const events = ["roundEnd", "declareCompletion", "collectData"];
  const kept = new Map(events.map((ev) => [ev, world.events.listeners(ev)]));
  for (const ev of events) world.events.removeAllListeners(ev);
  const addTimer = globalProc.addTimer;
  const endRound = db.endRound;
  const timers: unknown[] = [];
  const heard: string[] = [];
  (globalProc as any).addTimer = (...a: unknown[]) => void timers.push(a);
  (db as any).endRound = async () => {};
  world.events.on("roundEnd", () => {
    throw new Error("a broken listener");
  });
  world.events.on("roundEnd", () => void heard.push("roundEnd"));
  world.events.on("declareCompletion", () => void heard.push("declareCompletion"));
  const phase = SSticker.phase;
  try {
    SSticker.endRound("testing");
    assert.equal(timers.length, 1, "the reboot is set");
    assert.deepEqual(heard, ["roundEnd", "declareCompletion"], "and the other listeners ran");
  } finally {
    (globalProc as any).addTimer = addTimer;
    (db as any).endRound = endRound;
    for (const ev of events) {
      world.events.removeAllListeners(ev);
      for (const l of kept.get(ev)!) world.events.on(ev, l as (...a: unknown[]) => void);
    }
    SSticker.phase = phase;
  }
});
