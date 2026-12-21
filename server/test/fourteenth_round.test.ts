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

    // What isn't a device, with no window of its own, is examined, and the menu is left to the right button
    // (2026-12-20-morefixes)
    const menus = () => sent.filter(([k]) => k === "context").length;
    const before = menus();
    await click(at(19, 20));
    assert.equal(menus(), before, "no menu on a left click");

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
    for (const a of [turret, borg, stranger, human]) a.qdel();
  });

  it("clicks past the limits are ignored, and the admins hear of it", async () => {
    const { clickOverLimit } = await import("../src/net/click_limiter");
    const boss = player("clickboss", "gamemaster");
    const p = player("clicker");
    const { secondClickLimit, minuteClickLimit } = settings.game;
    try {
      Object.assign(settings.game, { secondClickLimit: 3, minuteClickLimit: 0 });
      assert.deepEqual([1, 2, 3, 4].map(() => clickOverLimit(p)), [false, false, false, true]);
      Object.assign(settings.game, { secondClickLimit: 0, minuteClickLimit: 2 });
      const q = player("clicker2");
      assert.deepEqual([1, 2, 3, 4].map(() => clickOverLimit(q)), [false, false, true, true]);
      assert.equal(chats.get(boss)!.filter((m) => /per-minute click limit/.test(m)).length, 1, "once a minute");
      assert.deepEqual([1, 2, 3, 4].map(() => clickOverLimit(boss)), [false, false, false, false]);
    } finally {
      Object.assign(settings.game, { secondClickLimit, minuteClickLimit });
    }
  });

  it("with a whitelist only those on it and admins get in", async () => {
    const { isBanned } = await import("../src/admin/sql_ban_system");
    settings.auth.whitelist = ["friend", "1234"];
    try {
      assert.equal(await isBanned("friend", "friend", "203.0.113.9", false, "99"), null);
      assert.equal(await isBanned("Byid", "byid", "203.0.113.9", false, "1234"), null);
      assert.equal((await isBanned("stranger", "stranger", "203.0.113.9", false, "77"))!.reason, "whitelist");
      assert.equal(await isBanned("headmin", "headmin", "203.0.113.9", true, "78"), null);
    } finally {
      settings.auth.whitelist = [];
    }
  });

  it("nothing lives, walks or bleeds while it's held mid-transformation", async () => {
    const { SSmobs } = await import("../src/controllers/subsystems");
    const { playCinematic } = await import("../src/game/cinematic");
    const p = player("heldstill");
    const H = world.spawn("/mob/living/carbon/human", at(10, 30)) as any;
    H.client = p;
    p.mob = H;
    let lived = 0;
    H.life = () => lived++;
    let steps = 0;
    H.relayMove = () => steps++;
    H.notransform = true;
    for (const m of [...world.mobs]) if (m !== H) world.mobs.delete(m);
    SSmobs.fire();
    H.clientMove(4);
    assert.deepEqual([lived, steps], [0, 0]);
    H.notransform = false;
    SSmobs.fire();
    H.clientMove(4);
    assert.deepEqual([lived, steps], [1, 1]);
    const playing = playCinematic("nuke_far", [H]);
    assert.ok(H.notransform);
    await playing;
    assert.ok(!H.notransform);
    world.players.delete(p);
    H.qdel();
  });

  it("a monkey's blood comes back, and too little of it suffocates", () => {
    const M = world.spawn("/mob/living/carbon/monkey", at(12, 30)) as any;
    M.bloodVolume = 300;
    M.handleBlood();
    assert.ok(Math.abs(M.bloodVolume - 300.1) < 1e-9);
    assert.equal(M.oxyLoss, 5);
    M.bodytemperature = 100;
    M.handleBlood();
    assert.ok(Math.abs(M.bloodVolume - 300.1) < 1e-9, "not in cryo");
    M.qdel();
  });

  it("shields change how they throw and where they're worn, and the blast cannon says what it is", () => {
    const H = world.spawn("/mob/living/carbon/human", at(14, 30)) as any;
    const tele = world.spawn("/obj/item/shield/riot/tele", at(14, 30)) as any;
    assert.ok(!tele.slotFlags);
    tele.attackSelf(H);
    assert.deepEqual([tele.throwSpeed, tele.slotFlags], [2, 1 << 10]);
    tele.attackSelf(H);
    assert.deepEqual([tele.throwSpeed, tele.slotFlags], [3, 0]);
    const energy = world.spawn("/obj/item/shield/energy", at(14, 30)) as any;
    energy.attackSelf(H);
    assert.equal(energy.throwSpeed, 2);
    assert.equal((world.spawn("/obj/item/shield/energy/bananium", at(14, 30)) as any).clumsyCheck, false);
    const cannon = world.spawn("/obj/item/gun/blastcannon", at(14, 30)) as any;
    cannon.bomb = world.spawn("/obj/item/transfer_valve", cannon);
    cannon.updateIcon();
    assert.equal(cannon.name, "blast cannon");
    cannon.attackSelf(H);
    assert.equal(cannon.name, "pipe gun");
    H.qdel();
  });

  it("looks and boards chosen as they're made", () => {
    const looks = new Set(Array.from({ length: 40 }, () => world.spawn("/obj/item/storage/firstaid/toxin", at(16, 30)).iconState));
    assert.deepEqual([...looks].sort(), ["antitoxfirstaid", "antitoxfirstaid2", "antitoxin"]);
    const boards = Array.from({ length: 30 }, () => world.spawn("/obj/item/circuitboard/machine/thermomachine", at(16, 30)) as any);
    for (const b of boards) assert.ok(b.build.endsWith(b.name.startsWith("Freezer") ? "/freezer" : "/heater"), b.name);
    assert.equal(new Set(boards.map((b) => b.name)).size, 2);
    assert.equal(world.spawn("/obj/item/storage/backpack/duffelbag/clown/syndie", at(16, 30)).slowdown, 0);
  });

  it("a readied ability has its pointer, and a mob without one the default", () => {
    const M = world.spawn("/mob/living/carbon/human", at(18, 30)) as any;
    M.client = {};
    const pointers: (string | null)[] = [];
    M.client = { setMousePointer: (icon: string | null) => pointers.push(icon) };
    M.clickIntercept = { rangedMousepointer: "icons/effects/judicial_target", interceptClickOn: () => false };
    M.updateMousePointer();
    M.clickIntercept = null;
    M.updateMousePointer();
    assert.deepEqual(pointers, ["icons/effects/judicial_target", null]);
    M.client = null;
    M.qdel();
  });

  it("the AI can't track an agent's card or a ninja's hood", async () => {
    const { canTrack } = await import("../src/game/mobs/silicon");
    const H = world.spawn("/mob/living/carbon/human", at(18, 32)) as any;
    const without = canTrack(H, null);
    const card = world.spawn("/obj/item/card/id/syndicate", at(18, 32)) as any;
    H.equipToSlot(card, "wear_id", true);
    assert.equal(canTrack(H, null), false);
    H.unequip(card, true);
    assert.equal(canTrack(H, null), without);
    const hood = world.spawn("/obj/item/clothing/head/helmet/space/space_ninja", at(18, 32)) as any;
    H.equipToSlot(hood, "head", true);
    assert.equal(H.slots.head, hood);
    assert.equal(canTrack(H, null), false);
    H.qdel();
  });

  it("a locked flight suit takes twice as long to strip", () => {
    const H = world.spawn("/mob/living/carbon/human", at(20, 30)) as any;
    const suit = world.spawn("/obj/item/clothing/suit/space/hardsuit/flightsuit/full", at(20, 30)) as any;
    const loose = suit.stripDelay;
    H.equipToSlot(suit, "wear_suit", true);
    assert.ok(suit.lockSuit());
    assert.equal(suit.stripDelay, suit.lockedStripDelay);
    assert.ok(suit.unlockSuit());
    assert.equal(suit.stripDelay, loose);
    H.qdel();
  });

  it("flags have the original's bits", async () => {
    const H = world.spawn("/mob/living/carbon/human", at(20, 32)) as any;
    // SLOWS_WHILE_IN_HAND
    const before = H.species.movementDelay(H);
    const minigun = world.spawn("/obj/item/gun/ballistic/minigun", at(20, 32)) as any;
    assert.ok(minigun.slowdown > 0);
    H.held[0] = minigun;
    assert.ok(Math.abs(H.species.movementDelay(H) - before - minigun.slowdown) < 1e-9);
    H.held[0] = null;
    // HANDS: a hardsuit covers the gloves, so they leave no material
    const { forensics, addFibers } = await import("../src/game/forensics");
    H.slots.wear_suit = world.spawn("/obj/item/clothing/suit/space/hardsuit/engine", H);
    H.slots.gloves = world.spawn("/obj/item/clothing/gloves/color/black", H);
    const touched = world.spawn("/obj/item/wrench", at(20, 32));
    for (let i = 0; i < 80; i++) addFibers(touched, H);
    assert.ok(![...forensics(touched).fibers].some((f) => f.includes("pair of")), [...forensics(touched).fibers].join());
    // SURGICAL_TOOL, ACCESS_MECH_SCIENCE and ACCESS_MECH_ENGINE
    assert.ok((world.spawn("/obj/item/scalpel", at(20, 32)) as any).itemFlags & (1 << 12));
    const mech = world.spawn("/obj/mecha/working/ripley", at(22, 32)) as any;
    assert.deepEqual(mech.internalsReqAccess, [304, 303, 300]);
    mech.qdel();
    H.qdel();
  });
});
