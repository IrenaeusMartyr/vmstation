// The fifteenth round of the featurefix ledger
import { before, describe, it } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

describe("fifteenth round", () => {
  let world: any;
  let Player: any;
  let at: (x: number, y: number) => any;
  const tick = (ms = 20) => new Promise((done) => setTimeout(done, ms));

  before(async () => {
    ({ world } = await import("../src/engine/world"));
    ({ Player } = await import("../src/net/player"));
    await (await import("../src/game/index")).bootGame();
    const lvl = world.loadSpaceLevel("fifteenth", "space", 40, 40, []);
    at = (x, y) => world.turfAt(x, y, lvl.z);
    for (let x = 2; x <= 35; x++) for (let y = 2; y <= 35; y++) world.changeTurf(at(x, y), "/turf/open/floor/plasteel");
  });

  const player = (name: string, rank: string | null = null) => {
    const p = new Player(name, name, `id_${name}`, null, rank);
    const got = { chat: [] as string[], sounds: [] as any[], windows: [] as any[], packets: [] as [string, any][] };
    Object.assign(p, {
      got, conn: { send() {}, leave() {} }, closeWindow() {}, updateWindow() {}, queueHud() {}, sendProgress() {},
      toChat: (m: string) => got.chat.push(m), send: (t: string, d: any) => got.packets.push([t, d]), openWindow: (w: any) => got.windows.push(w), sendSound: (s: any) => got.sounds.push(s),
    });
    world.players.add(p);
    return p;
  };
  const human = (x: number, y: number) => world.spawn("/mob/living/carbon/human", at(x, y));

  it("the AI sees the routes of the robots with its sensors on, bends and all", async () => {
    const { game } = await import("../src/game/hooks");
    const { toggleSensors } = await import("../src/game/huds");
    const ai = world.spawn("/mob/living/silicon/ai", at(5, 5));
    const borg = world.spawn("/mob/living/silicon/robot", at(7, 5));
    const bot = world.spawn("/mob/living/simple_animal/bot/cleanbot", at(10, 10));
    bot.setPath([at(11, 10), at(12, 10), at(12, 11)]);
    assert.equal(game.hudImages(ai), null, "sensors off");
    toggleSensors(ai);
    toggleSensors(borg);
    const marks = game.hudImages(ai)!;
    assert.deepEqual([at(11, 10), at(12, 10), at(12, 11)].map((T) => marks.get(T)?.[0].state), Array(3).fill("path_indicator"));
    assert.equal(marks.get(at(12, 10))![0].dir, 5, "the corner joins east to north");
    assert.equal(game.hudImages(borg), null, "which takes the advanced diagnostic HUD");
    for (const a of [ai, borg, bot]) a.qdel();
  });

  it("an AI starts under Asimov's laws, and no lawset is a language model's", async () => {
    const { typeExists } = await import("../src/engine/typetree");
    assert.equal(typeExists("/datum/ai_laws/default/llm"), false);
    const ai = world.spawn("/mob/living/silicon/ai", at(5, 5));
    assert.match(ai.laws.inherent[0], /You may not injure a human being/);
    ai.qdel();
  });

  it("suicide is in the IC tab", async () => {
    const { statTabsFor } = await import("../src/game/verbs");
    const p = player("sad");
    p.mob = human(9, 9);
    p.mob.client = p;
    assert.ok(statTabsFor(p).find((t: any) => t.name === "IC")!.verbs!.some((v: any) => /suicide/i.test(v.label)));
    world.players.delete(p);
  });

  it("a player sent to the lobby is shown it at once", async () => {
    const { returnToLobby } = await import("../src/game/lobby");
    const p = player("sentback");
    const body = human(9, 9);
    p.setMob(body);
    p.inLobby = false;
    p.got.packets.length = 0;
    returnToLobby(p);
    assert.ok(p.inLobby && !p.mob && !body.client && !p.ready);
    const lobby = p.got.packets.find(([, d]: any) => d?.inLobby);
    assert.ok(lobby, "the client hears that it's in the lobby");
    assert.ok(p.got.sounds.some((s: any) => s.channel === "buzz" && s.stop), "the ship's hum stops");
    world.players.delete(p);
  });

  it("a crayon draws where the floor was clicked", async () => {
    const H = human(15, 15);
    H.doAfter = async () => true;
    const crayon = world.spawn("/obj/item/toy/crayon/red", at(15, 15));
    H.putInHands(crayon);
    crayon.uiAct(H, "select_stencil", { item: "carp" });
    H.clickOn(at(16, 15), { button: "left", shift: false, ctrl: false, alt: false, px: 26, py: 4 });
    await tick();
    const art = at(16, 15).contents.find((c: any) => c.isType("/obj/effect/decal/cleanable/crayon"));
    assert.ok(art);
    assert.deepEqual([art.iconState, art.pixelX, art.pixelY], ["carp", 10, -12]);
    H.qdel();
  });

  it("the traitor panel opens from the admin panel", async () => {
    const { handleUIAction } = await import("../src/game/ui");
    const { SSticker } = await import("../src/game/ticker");
    const { Mind } = (await import("../src/game/mind")) as any;
    const boss = player("panelboss", "gamemaster");
    boss.mob = human(9, 9);
    boss.mob.client = boss;
    const M = human(10, 9);
    if (!M.mind) M.mind = new Mind(M);
    const phase = SSticker.phase;
    SSticker.phase = "playing";
    await handleUIAction(boss, "admin:panel", "traitor", { id: M.id });
    SSticker.phase = phase;
    assert.ok(!boss.got.chat.some((m: string) => /do not have the rights/.test(m)));
    assert.ok(boss.got.windows.length || boss.got.chat.includes("This mob has no mind!"));
    world.players.delete(boss);
    M.qdel();
  });

  it("every action of the admin panel has its rights written down", async () => {
    const fs = await import("node:fs");
    const source = fs.readFileSync(new URL("../src/admin/admin.ts", import.meta.url), "utf8");
    const table = source.slice(source.indexOf("const ACTION_RIGHTS"), source.indexOf("registerUI(\"admin\""));
    const handler = source.slice(source.indexOf("registerUI(\"admin\""));
    const missing = [...handler.slice(0, handler.indexOf("\n});")).matchAll(/^ {4}case "(\w+)":/gm)].map((m) => m[1]).filter((a) => !new RegExp(`\\b${a}:`).test(table));
    assert.deepEqual(missing, []);
  });

  it("what comes out of a bag or a hand is drawn beneath whoever stands there", () => {
    const H = human(20, 20);
    const bag = world.spawn("/obj/item/storage/backpack", at(20, 20));
    const I = world.spawn("/obj/item/toy/crayon/red", at(20, 20));
    H.putInHands(I);
    assert.ok(I.layer > H.layer, "over the hud while it's held");
    bag.attackBy(I, H);
    assert.equal(I.loc, bag);
    I.forceMove(at(20, 20));
    assert.equal(I.layer, 3);
    H.putInHands(I);
    H.dropItem(I);
    assert.ok(I.layer < H.layer);
    for (const a of [bag, I, H]) a.qdel();
  });

  it("the clown's PDA is slippery to those who run", () => {
    const pda = world.spawn("/obj/item/pda/clown", at(25, 25));
    const H = human(24, 25);
    H.moveIntent = "walk";
    H.step(4);
    assert.equal(H.lying, 0, "not to those who walk");
    H.forceMove(at(24, 25));
    H.moveIntent = "run";
    H.step(4);
    assert.ok(H.lying);
    H.qdel();
    pda.qdel();
  });

  it("walking into a hallway can be heard", async () => {
    const { enteredArea } = await import("../src/game/ambience");
    const areas = new Map<string, any>();
    for (const T of world.level(world.stationZ).turfs) if (T?.area.isType("/area/hallway") && !areas.has(T.area.type)) areas.set(T.area.type, T);
    const [one, two] = [...areas.values()];
    const p = player("walker");
    p.mob = world.spawn("/mob/living/carbon/human", one);
    p.mob.client = p;
    const real = Math.random;
    Math.random = () => 0.1;
    try {
      p.mob.forceMove(two);
      enteredArea(p.mob, one);
    } finally {
      Math.random = real;
    }
    const heard = p.got.sounds.filter((s: any) => s.channel === "ambience");
    assert.equal(heard.length, 1, "once a minute at most");
    assert.match(heard[0].file, /^sound\/ambience\/ambigen\d+$/);
    world.players.delete(p);
  });

  it("the ticket machine counts the tickets taken", () => {
    const machine = world.spawn("/obj/machinery/ticket_machine", at(28, 28));
    const said: string[] = [];
    machine.say = (m: string) => said.push(m);
    assert.equal(machine.maptext, "0");
    for (const n of ["1", "2"]) {
      const H = human(28, 27);
      machine.ready = true;
      machine.attackHand(H);
      assert.equal(machine.maptext, n);
      H.qdel();
    }
    machine.increment();
    assert.equal(machine.maptext, "2");
    assert.deepEqual(said, ["Customer #1, please!"]);
    machine.qdel();
  });

  it("the menu of something held lists only that", async () => {
    const { runVerb } = await import("../src/game/verbs");
    const p = player("holder");
    const H = human(30, 30);
    p.setMob(H);
    const I = world.spawn("/obj/item/toy/crayon/red", at(30, 30));
    const other = world.spawn("/obj/item/pen", at(30, 30));
    H.putInHands(I);
    p.got.packets.length = 0;
    runVerb(p, "context", { id: I.id });
    const menu = p.got.packets.find(([t]: any) => t === "context")![1];
    assert.deepEqual(menu.atoms.map((a: any) => a.id), [I.id]);
    H.dropItem(I);
    p.got.packets.length = 0;
    runVerb(p, "context", { id: I.id });
    assert.ok(p.got.packets[0][1].atoms.some((a: any) => a.id === other.id), "on the floor, the tile is listed");
    world.players.delete(p);
  });
});
