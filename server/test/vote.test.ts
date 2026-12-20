// controllers/subsystem/vote.dm and the map config it votes over: restart, game mode, map and custom votes; the
// delay between votes; non-voters counted for the default; the admin toggles; maps.txt and next_map.json
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("votes", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { prompts } = await import("../src/game/input");
  const { handleUIAction } = await import("../src/game/ui");
  const { settings, DATA } = await import("../src/config");
  const { SSvote, VoteMode } = await import("../src/game/vote");
  const { SSticker } = await import("../src/game/ticker");
  const maps = await import("../src/game/map_config");
  await bootGame();

  // maps.txt: six votable stations and two debug maps, Box the default
  const votable = ["Box Station", "MiniStation 2020", "MetaStation", "PubbyStation", "Delta Station", "Donutstation"];
  assert.deepEqual([...maps.maplist.keys()], [...votable, "Runtime Station", "MultiZ Debug"]);
  assert.deepEqual([...maps.maplist.values()].filter((VM) => VM.votable).map((VM) => VM.mapName), votable);
  assert.equal(maps.maplist.get("MiniStation 2020")!.configMaxUsers, 25);
  assert.equal(maps.defaultMap()!.mapName, "Box Station");
  assert.equal(maps.SSmapping.config.mapName, "Box Station");

  const floor: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const chats = new Map<any, string[]>();
  const windows = new Map<any, any>();
  const join = (name: string, rank: string | null) => {
    const p: any = new Player(name, name, `id_${name}`, null, rank as any);
    const log: string[] = [];
    chats.set(p, log);
    p.toChat = (m: string) => log.push(m);
    p.send = () => {};
    p.openWindow = (w: any) => windows.set(p, w.data.html);
    p.updateWindow = (_id: string, d: any) => windows.set(p, d.html);
    p.closeWindow = () => windows.delete(p);
    Object.defineProperty(p, "connected", { get: () => true });
    const m: any = world.spawn("/mob/living/carbon/human", floor);
    p.mob = m;
    m.client = p;
    m.userkey = name;
    world.players.add(p);
    return p;
  };
  const admin = join("votadmin", "superadmin");
  const bob = join("votbob", null);
  const carl = join("votcarl", null);
  const heard = (p: any, text: string) => chats.get(p)!.some((c) => c.includes(text));
  const click = async (p: any, vote: string) => {
    handleUIAction(p, "vote", "vote", { vote });
    await new Promise((r) => setTimeout(r, 5));
  };
  const finish = () => {
    world.time = (SSvote.startedTime ?? 0) + settings.game.votePeriod + 2000;
    SSvote.fire();
  };

  // The panel with nothing running: the votes a player may start
  handleUIAction(bob, "vote", "open", {});
  assert.ok(windows.get(bob).includes("<h2>Start a vote:</h2>") && windows.get(bob).includes(">Restart</a>"));
  assert.ok(!windows.get(bob).includes("Custom"), "custom votes are for admins");
  assert.ok(windows.get(admin) === undefined);

  // A restart vote: one vote each, the admin sits it out and counts for continuing
  await click(bob, "restart");
  assert.equal(SSvote.mode, VoteMode.Restart);
  assert.ok(heard(carl, "Restart vote started by votbob.") && heard(carl, "to place your votes."));
  assert.ok(carl.mob.actions.some((a: any) => a.id === "vote"), "a Vote! button");
  await click(bob, "1");
  await click(bob, "2");
  await click(carl, "1");
  assert.deepEqual([...SSvote.choices], [["Restart Round", 2], ["Continue Playing", 0]]);
  assert.ok(windows.get(carl).includes("Restart Round</a> (2 votes)"));
  world.time = SSvote.startedTime! + 10000;
  SSvote.fire();
  assert.ok(windows.get(bob).includes(`Time Left: ${Math.floor((settings.game.votePeriod - 10000) / 1000)} s`));
  // Admins online with +SERVER keep the server up
  finish();
  assert.ok(heard(carl, "<b>Restart Round:</b> 2"));
  assert.ok(heard(carl, "Vote Result: Restart Round"));
  assert.ok(heard(admin, "A restart vote has passed, but there are active admins on with +server"));
  assert.equal(SSvote.mode, null);
  assert.ok(!carl.mob.actions.some((a: any) => a.id === "vote"));
  assert.ok(!windows.has(bob), "the panel closes");

  // Too soon for another, unless you're an admin
  await click(bob, "gamemode");
  assert.ok(heard(bob, "A vote was initiated recently, you must wait"));
  assert.equal(SSvote.mode, null);

  // A game mode vote, saved for the next rounds and used now since we're in the lobby
  await click(admin, "gamemode");
  const options = [...SSvote.choices.keys()];
  assert.ok(options.includes("traitor") && options.at(-1) === "secret");
  const traitor = String(options.indexOf("traitor") + 1);
  await click(bob, traitor);
  await click(carl, traitor);
  finish();
  assert.ok(heard(bob, "Vote Result: traitor"));
  assert.equal(SSticker.modeChoice, "traitor");
  const modeFile = path.join(DATA, "runtime/mode.txt");
  assert.equal(fs.readFileSync(modeFile, "utf8"), "traitor");
  fs.rmSync(modeFile);

  // A map vote: the non-voters count for their preferred map, or the default
  await click(admin, "map");
  assert.deepEqual([...SSvote.choices.keys()], votable);
  carl.prefs.preferredMap = "MetaStation";
  await click(bob, String([...SSvote.choices.keys()].indexOf("MetaStation") + 1));
  finish();
  assert.ok(heard(bob, "Vote Result: MetaStation"));
  const nextMap = path.join(DATA, "runtime/next_map.json");
  assert.equal(JSON.parse(fs.readFileSync(nextMap, "utf8")).map_name, "MetaStation");
  assert.equal(maps.SSmapping.nextMapConfig!.mapName, "MetaStation");
  // The rotation leaves a voted map alone, once
  assert.equal(maps.maprotate(), false);
  assert.equal(maps.SSmapping.mapVoted, false);
  assert.equal(maps.loadMapConfig().mapName, "MetaStation", "next boot loads it");
  fs.rmSync(nextMap);

  // A custom vote from an admin: a question and up to ten options
  let answers: (string | null)[] = ["Pizza or tacos?", "pizza", "tacos", null];
  prompts.text = async () => answers.shift() ?? null;
  await click(admin, "custom");
  assert.equal(SSvote.question, "Pizza or tacos?");
  assert.deepEqual([...SSvote.choices.keys()], ["Pizza", "Tacos"]);
  await click(carl, "2");
  finish();
  assert.ok(heard(bob, "<b>Pizza or tacos?</b>") && heard(bob, "<b>Tacos:</b> 1") && heard(bob, "<b>Did not vote:</b>"));
  assert.ok(!heard(bob, "Vote Result: Tacos"), "custom votes declare no winner");

  // An admin can cancel a vote, and switch which votes players may start
  answers = [];
  await click(admin, "restart");
  await click(admin, "cancel");
  assert.equal(SSvote.mode, null);
  await click(admin, "toggle_restart");
  assert.equal(settings.game.allowVoteRestart, false);
  handleUIAction(bob, "vote", "open", {});
  assert.ok(windows.get(bob).includes("Restart (Disallowed)"));
  await click(bob, "restart");
  assert.equal(SSvote.mode, null);
  await click(admin, "toggle_restart");
});
