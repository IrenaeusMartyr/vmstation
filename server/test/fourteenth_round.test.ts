// The fourteenth round of the featurefix ledger
import { before, describe, it } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

describe("fourteenth round", () => {
  let world: any;
  let Player: any;
  let settings: any;
  let db: any;
  let at: (x: number, y: number) => any;
  const chats = new Map<any, string[]>();
  const sounds = new Map<any, any[]>();
  const tick = (ms = 20) => new Promise((done) => setTimeout(done, ms));

  before(async () => {
    ({ world } = await import("../src/engine/world"));
    ({ Player } = await import("../src/net/player"));
    ({ settings } = await import("../src/config"));
    ({ db } = await import("../src/database/db"));
    await (await import("../src/game/index")).bootGame();
    const lvl = world.loadSpaceLevel("fourteenth", "space", 40, 40, []);
    at = (x, y) => world.turfAt(x, y, lvl.z);
    for (let x = 2; x <= 35; x++) for (let y = 2; y <= 35; y++) world.changeTurf(at(x, y), "/turf/open/floor/plasteel");
  });

  const player = (name: string, rank: string | null = null) => {
    const p = new Player(name, name, `id_${name}`, null, rank);
    const chat: string[] = [];
    const heard: any[] = [];
    Object.assign(p, { conn: { send() {}, leave() {} }, toChat: (m: string) => chat.push(m), send() {}, openWindow() {}, closeWindow() {}, updateWindow() {}, queueHud() {}, sendSound: (s: any) => heard.push(s) });
    chats.set(p, chat);
    sounds.set(p, heard);
    world.players.add(p);
    return p;
  };

  it("admins are told about a proxy, and the service is asked once", async () => {
    const { getIpIntel, checkIpIntel } = await import("../src/admin/ipintel");
    const boss = player("boss", "gamemaster");
    const hidden = player("hidden");
    const asked: URL[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: URL) => (asked.push(new URL(url)), new Response(JSON.stringify({ status: "success", result: url.searchParams.get("ip") === "203.0.113.7" ? "0.987" : "0.1" })))) as any;
    const email = settings.auth.ipintel.email;
    try {
      hidden.ip = "203.0.113.7";
      settings.auth.ipintel.email = "";
      await checkIpIntel(hidden);
      assert.equal(asked.length, 0, "off without a contact address");

      settings.auth.ipintel.email = "owner@server.test";
      await checkIpIntel(hidden);
      assert.equal(asked[0].origin + asked[0].pathname, "https://check.getipintel.net/check.php");
      assert.equal(asked[0].searchParams.get("contact"), "owner@server.test");
      assert.match(chats.get(boss)!.join("\n"), /Proxy Detection: hidden IP intel rated 99% likely to be a Proxy\/VPN\./);
      assert.equal(chats.get(hidden)!.length, 0, "which is the admins' business");
      await checkIpIntel(hidden);
      assert.equal(asked.length, 1, "remembered");

      chats.get(boss)!.length = 0;
      hidden.ip = "203.0.113.8";
      await checkIpIntel(hidden);
      assert.equal(chats.get(boss)!.length, 0, "an ordinary address");
      for (const ip of ["127.0.0.1", "192.168.1.4", "::1", "fd00::1", "nonsense"]) assert.equal(await getIpIntel(ip), null);
      assert.equal(asked.length, 2, "nor is it asked about our own network");
    } finally {
      globalThis.fetch = real;
      settings.auth.ipintel.email = email;
      world.players.delete(boss);
      world.players.delete(hidden);
    }
  });

  it("a suspected alt: admins get the names, players only the suspicion", async () => {
    const { reportAltAccounts } = await import("../src/admin/alts");
    const boss = player("boss", "gamemaster");
    const bystander = player("bystander");
    const alt = player("newguy");
    const related = db.relatedAccountsIp;
    try {
      db.relatedAccountsIp = async () => ["flatmate"];
      await reportAltAccounts(alt, ["newguy"]);
      assert.match(chats.get(boss)!.join("\n"), /newguy has connected from the same address as flatmate/);
      assert.equal(chats.get(bystander)!.length, 0, "an address is shared by a household");

      chats.get(boss)!.length = 0;
      db.relatedAccountsIp = async () => [];
      await reportAltAccounts(alt, ["oldguy", "newguy"]);
      assert.match(chats.get(boss)!.join("\n"), /newguy has signed in from the same browser as oldguy/);
      assert.match(chats.get(bystander)!.join("\n"), /newguy is suspected to be somebody's alternate account/);
      assert.doesNotMatch(chats.get(bystander)!.join("\n"), /oldguy/);
      const told = chats.get(bystander)!.length;
      await reportAltAccounts(alt, ["oldguy", "newguy"]);
      assert.equal(chats.get(bystander)!.length, told, "once");
    } finally {
      db.relatedAccountsIp = related;
      for (const p of [boss, bystander, alt]) world.players.delete(p);
    }
  });

  it("a cluwne ban from the Banning Panel, with a honk for everybody", async () => {
    const { banPanel, banParseHref } = await import("../src/admin/sql_ban_system");
    const { prompts } = await import("../src/game/input");
    const { Trait } = await import("../src/engine/traits");
    const boss = player("boss", "gamemaster");
    const clown = player("clown");
    const bystander = player("bystander");
    const choose = prompts.alert;
    try {
      prompts.alert = async () => "Yes";
      for (const [p, x] of [[boss, 5], [clown, 8]] as const) {
        p.mob = world.spawn("/mob/living/carbon/human", at(x, 5));
        p.mob.client = p;
      }
      let html = "";
      boss.openWindow = (w: any) => (html = w.data.html);
      await banPanel(boss, { playerKey: "clown" });
      assert.match(html, /name='radioban' value='cluwne'/);
      await banParseHref(boss, { keycheck: "1", keytext: "clown", cidcheck: "1", lastconn: "1", radioduration: "temporary", duration: "10", intervaltype: "MINUTE", radioban: "cluwne", radioseverity: "minor", reason: "self-antagging", roleban_delimiter: "1" });
      const bans = await db.activeBans("clown", undefined, clown.discordId);
      const ban = bans.find((b: any) => b.reason === "self-antagging");
      assert.ok(ban && ban.kind === "cluwne" && ban.role === null, chats.get(boss)!.join("\n"));
      assert.ok(clown.mob.hasTrait(Trait.Cluwne) && clown.cluwneUntil > Date.now() + 9 * 60_000 && clown.cluwneUntil < Date.now() + 11 * 60_000);
      assert.ok(clown.connected, "and still here");
      for (const p of [boss, clown, bystander]) assert.ok(sounds.get(p)!.some((s) => s.file === "sound/items/airhorn2"), p.key);
      await db.liftBan(ban.id, "boss", null, null, 0);
    } finally {
      prompts.alert = choose;
      for (const p of [boss, clown, bystander]) world.players.delete(p);
    }
  });

  it("the admin panel's map works doors, devices and camera feeds", async () => {
    const { openPanel, closePanel } = await import("../src/admin/web_panel");
    const { handleInput } = await import("../src/net/input");
    const { runVerb } = await import("../src/game/verbs");
    const { C2S, S2C } = await import("@vmstation/shared");
    const { Camera } = await import("../src/game/machinery/camera");
    const { PanelCamera } = await import("../src/game/mobs/panel_camera");
    const P = player("paneladmin", "gamemaster");
    world.players.delete(P);
    const sent: [string, any][] = [];
    const opened: any[] = [];
    P.send = (kind: string, d: any) => sent.push([kind, d]);
    P.openWindow = (w: any) => opened.push(w);
    const door = world.spawn("/obj/machinery/door/airlock", at(20, 20));
    const apc = world.spawn("/obj/machinery/power/apc", at(22, 20));
    door.hasPower = () => true;
    door.stat = 0;
    const [one, two] = [at(25, 25), at(28, 25)].map((T, i) => Object.assign(world.spawn("/obj/machinery/camera", T), { network: ["round14"], cTag: `Feed ${i + 1}` }));
    openPanel(P);
    const eye = P.mob;
    assert.ok(eye instanceof PanelCamera);
    eye.forceMove(at(20, 21));
    let t = 0;
    const click = async (A: any, how: any = {}) => {
      eye.nextClick = eye.nextMove = 0;
      handleInput(P, C2S.click, { id: A.id, button: "left", ...how });
      await tick(50 + t++);
    };

    // A door: Shift opens it, Ctrl bolts it, a click has its window
    assert.ok(door.density);
    await click(door, { shift: true });
    await tick(1500);
    assert.equal(door.density, false, "open");
    await click(door, { ctrl: true });
    assert.ok(door.locked, "bolted");
    await click(door);
    assert.ok(opened.some((w) => w.id === `atom-${door.id}` && !w.readOnly), "its controls, to use and not only to look at");
    await click(apc);
    assert.ok(opened.some((w) => w.id === `atom-${apc.id}` && !w.readOnly));

    // What isn't a device lists what can be done to it, as before
    const menus = () => sent.filter(([k]) => k === "context").length;
    const before = menus();
    await click(at(19, 20));
    assert.equal(menus(), before + 1);

    // Cameras
    const feed = () => sent.filter(([k]) => k === S2C.adminPanel).at(-1)![1].feed;
    eye.forceMove(at(25, 24));
    await click(one);
    assert.equal(eye.getTurf(), one.getTurf(), "a click looks through it");
    assert.equal(feed().camera, "Feed 1");
    const { prompts } = await import("../src/game/input");
    const choose = prompts.choose;
    prompts.choose = async (_u: any, _t: string, options: string[]) => options.find((o) => o === "round14") ?? null;
    handleInput(P, C2S.ui, { id: "panel", action: "network", params: {} });
    await tick();
    prompts.choose = choose;
    assert.deepEqual(feed(), { network: "round14", camera: "Feed 1" });
    handleInput(P, C2S.ui, { id: "panel", action: "next_camera", params: {} });
    assert.equal(eye.getTurf(), two.getTurf());
    handleInput(P, C2S.ui, { id: "panel", action: "next_camera", params: {} });
    assert.equal(eye.getTurf(), one.getTurf(), "round to the first");
    assert.ok(one instanceof Camera);

    // With Admin AI Interact off a click only lists
    runVerb(P, "toggle_AI_interact", {});
    eye.forceMove(at(20, 21));
    const windows = opened.length;
    await click(door);
    assert.equal(opened.length, windows);
    closePanel(P);
  });

  it("the map editor is served from its files, packed ones unpacked by the browser", async () => {
    const express = (await import("express")).default;
    const { installMapEditorRoute } = await import("../src/net/map_editor");
    const app = express();
    installMapEditorRoute(app);
    const server = app.listen(0);
    try {
      const base = `http://127.0.0.1:${(server.address() as any).port}`;
      const page = await fetch(`${base}/map-editor`);
      if (page.status === 503) return; // build/build.sh hasn't made it here
      assert.match(await page.text(), /\/map-editor\/app\.js\?v=/);
      const list = (await (await fetch(`${base}/map-editor/files.json`)).json()) as { name: string; url: string }[];
      const maps = await fetch(base + list.find((f) => f.name === "maps")!.url);
      assert.match(maps.headers.get("cache-control")!, /immutable/);
      assert.ok(((await maps.json()) as any[]).length > 100);
      assert.equal((await fetch(`${base}/map-editor/../server/index.ts`)).status, 404);
    } finally {
      server.close();
    }
  });

  it("character setup opens from the OOC tab in the middle of a round", async () => {
    const { runVerb, statTabsFor } = await import("../src/game/verbs");
    const p = player("midround");
    const opened: any[] = [];
    p.openWindow = (w: any) => opened.push(w);
    p.mob = world.spawn("/mob/living/carbon/human", at(30, 30));
    p.mob.client = p;
    const ooc = statTabsFor(p).find((t: any) => t.name === "OOC");
    assert.ok(ooc!.verbs!.some((v: any) => v.name === "setup"));
    await runVerb(p, "setup", {});
    assert.equal(opened.length, 1);
    world.players.delete(p);
  });

  it("the AI's turrets leave silicons alone", () => {
    const turret = world.spawn("/obj/machinery/porta_turret/ai", at(34, 34)) as any;
    const borg = world.spawn("/mob/living/silicon/robot", at(34, 36)) as any;
    const stranger = world.spawn("/mob/living/silicon/robot/modules/syndicate", at(36, 34)) as any;
    const human = world.spawn("/mob/living/carbon/human", at(36, 36)) as any;
    assert.ok(borg.faction.includes("silicon"));
    assert.ok(turret.inFaction(borg));
    assert.ok(!turret.inFaction(human));
    assert.ok(stranger.faction.includes("Syndicate"));
    for (const a of [turret, borg, stranger, human]) a.destroy();
  });
});
