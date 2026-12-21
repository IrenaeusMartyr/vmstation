// docs/2026-12-20-morefixes.md: a ghost staying after its player disconnects, the pizza box, the hand slots, the
// starving alert, the empty round's shuttle, the spawners' question, and ghosts offered a mob or a spawner
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("2026-12-20 morefixes", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  const { Player } = await import("../src/net/player");
  const { handleInput } = await import("../src/net/input");
  const { SSticker } = await import("../src/game/ticker");
  await bootGame();
  const z = world.stationZ;
  const free = (t: any) => !!t && t.isType("/turf/open/floor/plasteel") && !t.density && !t.contents.length;
  const here: any = (world.level(z)!.turfs as any[]).find((t: any) => free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t.x + dx, t.y, t.z))));
  assert.ok(here);
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const clean = () => {
    for (let dx = 0; dx <= 4; dx++) for (const c of [...at(dx).contents]) if (!c.isMob?.()) c.qdel();
  };
  /** A connected player whose windows are kept */
  const player = (key: string, rank: any = null) => {
    const p: any = new Player(key, key, `id_${key}`, null, rank);
    p.windows = [] as any[];
    p.chat = [] as string[];
    p.conn = { send: (type: string, payload: any) => (type === "ui:open" ? p.windows.push(payload) : undefined), leave() {} };
    p.toChat = (m: string) => p.chat.push(m);
    p.sendSound = () => {};
    p.windowFlash = () => {};
    p.inLobby = false;
    world.players.add(p);
    return p;
  };
  const ticks = async (n: number) => {
    for (let i = 0; i < n; i++) {
      Master.tick();
      await new Promise((r) => setImmediate(r));
    }
  };

  // ---- 1. a ghost stays when its player disconnects, as in the original (observer/Logout()) ----
  {
    const p = player("ck_leaver");
    const ghost = world.spawn<any>("/mob/dead/observer", at(0));
    p.setMob(ghost);
    p.conn = null;
    const { game } = await import("../src/game/hooks");
    game.playerDisconnected(p);
    await ticks(3);
    assert.ok(!ghost.destroyed && world.mobs.has(ghost), "the ghost is still there");
    assert.equal(ghost.userkey, "ck_leaver", "and still theirs, to come back to");
    // Gone only when its player moves on to another mob
    p.conn = { send() {}, leave() {} };
    const monkey = world.spawn<any>("/mob/living/carbon/monkey", at(1));
    p.setMob(monkey);
    await ticks(2);
    assert.ok(ghost.destroyed, "a ghost left behind for another mob is deleted");
    world.players.delete(p);
    monkey.qdel();
  }

  // ---- 3 and 5. the hands: an empty hand takes the pizza out, the empty part of the other hand swaps to it ----
  {
    const p = player("ck_pizza");
    const h = world.spawn<any>("/mob/living/carbon/human", at(0));
    p.setMob(h);
    const box = world.spawn<any>("/obj/item/pizzabox/margherita", at(0));
    const pizza = box.pizza;
    assert.ok(pizza, "a margherita box has its pizza");
    h.putInHands(box);
    box.attackSelf(h);
    assert.ok(box.open);
    const boxHand = h.activeHand === 0 ? "l_hand" : "r_hand";
    h.swapHand();
    await ticks(1);
    assert.equal(h.getInactiveHeld(), box);
    // The empty part of the hand holding the box: the box's hand becomes the active one
    handleInput(p, "click", { id: 0, button: "left", slot: boxHand, slotOnly: true });
    assert.equal(h.getActiveHeld(), box, "the empty part of the hand swaps to it");
    h.swapHand();
    await ticks(1);
    // The box itself, with the other hand empty: attack_hand() takes the pizza out
    handleInput(p, "click", { id: 0, button: "left", slot: boxHand });
    await ticks(1);
    assert.equal(h.getActiveHeld(), pizza, "the pizza is in the empty hand");
    assert.equal(box.pizza, null);
    assert.ok(p.chat.some((m: string) => m.includes("You take pizza margherita out of pizza box.")));
    // A plain item in the other hand still moves across
    pizza.qdel();
    box.qdel();
    const wrench = world.spawn<any>("/obj/item/wrench", at(0));
    h.putInHand(wrench, 1 - h.activeHand);
    h.nextMove = 0;
    h.nextClick = 0;
    handleInput(p, "click", { id: 0, button: "left", slot: boxHand });
    await ticks(1);
    assert.equal(h.getActiveHeld(), wrench, "an item in the other hand moves across");
    world.players.delete(p);
    wrench.qdel();
    h.qdel();
    clean();
  }

  // ---- 6. one starving alert, not two ----
  {
    const h = world.spawn<any>("/mob/living/carbon/human", at(0));
    h.nutrition = 20;
    h.species.handleDigestion(h);
    const alerts = h.alerts().filter((a: any) => a.id === "nutrition");
    assert.equal(alerts.length, 1, `one nutrition alert: ${JSON.stringify(alerts)}`);
    assert.equal(alerts[0].state, "starving");
    h.qdel();
  }

  // ---- 12. a spawner with no mob_name asks by its own name ----
  {
    const { MobSpawn } = await import("../src/game/mob_spawn");
    const comms = world.spawn<any>("/obj/effect/mob_spawn/human/lavaland_syndicate/comms", at(2));
    assert.ok(comms instanceof MobSpawn);
    assert.equal(comms.becomeName(), "Syndicate Comms Agent");
    const cow = world.spawn<any>("/obj/effect/mob_spawn/cow", at(3));
    assert.equal(cow.becomeName(), "a cow", "a plain sleeper asks by the mob it makes");
    const golem = world.spawn<any>("/obj/effect/mob_spawn/human/golem", at(4));
    assert.equal(golem.becomeName(), "a free golem", "mob_name first");
    cow.qdel();
    golem.qdel();

    // ---- 16. a ghost clicks the spawner (or picks it in the Spawners Menu) and says yes ----
    const phase = SSticker.phase;
    SSticker.phase = "playing" as any;
    const p = player("ck_spawned");
    const ghost = world.spawn<any>("/mob/dead/observer", at(1));
    p.setMob(ghost);
    handleInput(p, "verb", { name: "spawners" });
    const menu = p.windows.find((w: any) => w.kind === "spawners_menu");
    assert.ok(menu?.data.spawners.some((s: any) => s.name === comms.name), `the spawner is in the menu: ${comms.name} ${JSON.stringify(menu?.data)} ${p.windows.map((w: any) => w.kind)}`);
    const { mobSpawners } = await import("../src/game/mob_spawn");
    const left = mobSpawners().get(comms.name)!.length;
    handleInput(p, "ui", { id: "spawners", action: "spawn", params: { name: comms.name } });
    await ticks(1);
    const ask = p.windows.find((w: any) => w.kind === "alert" && w.data?.ui === "mobspawn");
    assert.ok(ask, "asked whether to become it");
    assert.match(ask.data.message, /^Become Syndicate Comms Agent\?/);
    handleInput(p, "ui", { id: ask.data.ui, action: ask.data.action, params: { ...ask.data.extra, [ask.data.arg]: "Yes" } });
    await ticks(2);
    assert.ok(p.mob && p.mob !== ghost && p.mob.isType("/mob/living/carbon/human"), `the ghost is the agent now: ${p.mob?.type}`);
    assert.equal(mobSpawners().get(comms.name)?.length ?? 0, left - 1, "and a spawner is used up");
    const agent = p.mob;
    world.players.delete(p);
    agent.qdel();
    comms.qdel();
    SSticker.phase = phase;
    clean();
  }

  // ---- 16. an admin offers a mob to the ghosts, and one says yes ----
  {
    const { offerControl } = await import("../src/admin/vv_mob");
    const admin = player("ck_offerer", "gamemaster");
    const p = player("ck_taker");
    const ghost = world.spawn<any>("/mob/dead/observer", at(0));
    p.setMob(ghost);
    const monkey = world.spawn<any>("/mob/living/carbon/monkey", at(1));
    const done = offerControl(admin, monkey);
    await ticks(1);
    const ask = p.windows.find((w: any) => typeof w.id === "string" && w.id.startsWith("askuser:"));
    assert.ok(ask, "the ghost is asked");
    assert.match(ask.data.html, /Do you want to play as/);
    // The Yes link, as the client sends it
    const key = /data-key="([^"]+)"/.exec(ask.data.html)![1];
    handleInput(p, "ui", { id: "askuser", action: "button", params: { key, button: "0" } });
    for (let i = 0; i < 400 && p.mob === ghost; i++) await ticks(1);
    assert.equal(await done, true, "someone took it");
    assert.equal(p.mob, monkey, "the ghost who said yes has the monkey");
    world.players.delete(admin);
    world.players.delete(p);
    monkey.qdel();
  }

  // ---- 2. putting a bun and a steak together makes a burger, and a bun and a cheese wedge stay a custom burger ----
  {
    const p = player("ck_cook");
    const h = world.spawn<any>("/mob/living/carbon/human", at(0));
    p.setMob(h);
    const bun = world.spawn<any>("/obj/item/reagent_containers/food/snacks/bun", at(0));
    const steak = world.spawn<any>("/obj/item/reagent_containers/food/snacks/meat/steak/plain", at(0));
    h.putInHand(steak, h.activeHand);
    h.putInHand(bun, 1 - h.activeHand);
    h.nextMove = h.nextClick = 0;
    h.clickOn(bun, { button: "left" });
    for (let i = 0; i < 100 && !h.held.some((I: any) => I?.isType("/obj/item/reagent_containers/food/snacks/burger/plain")); i++) await ticks(1);
    const burger = h.held.find((I: any) => I?.isType("/obj/item/reagent_containers/food/snacks/burger/plain"));
    assert.ok(burger, `a burger in hand: ${h.held.map((I: any) => I?.type)} ${p.chat.join(" | ")}`);
    assert.ok(bun.destroyed && steak.destroyed, "made from them");
    assert.ok(p.chat.some((m: string) => m.includes("You make Burger.") || m.includes("You make burger.")), p.chat.join(" | "));
    burger.qdel();
    // Two recipes that fit (a red crayon lies by the cook): the player is asked which
    const { prompts } = await import("../src/game/input");
    const choose = prompts.choose;
    let asked: string[] = [];
    prompts.choose = (async (_u: any, _t: string, options: string[]) => ((asked = options), options.find((o) => /red/i.test(o)) ?? null)) as any;
    const bun2 = world.spawn<any>("/obj/item/reagent_containers/food/snacks/bun", at(0));
    const steak2 = world.spawn<any>("/obj/item/reagent_containers/food/snacks/meat/steak/plain", at(0));
    const crayon = world.spawn<any>("/obj/item/toy/crayon/red", at(1));
    h.putInHand(steak2, h.activeHand);
    h.putInHand(bun2, 1 - h.activeHand);
    h.nextMove = h.nextClick = 0;
    h.clickOn(bun2, { button: "left" });
    for (let i = 0; i < 100 && !h.held.some((I: any) => I?.isType("/obj/item/reagent_containers/food/snacks/burger/red")); i++) await ticks(1);
    prompts.choose = choose;
    assert.equal(asked.length, 2, `asked between two: ${asked}`);
    assert.ok(h.held.some((I: any) => I?.isType("/obj/item/reagent_containers/food/snacks/burger/red")), `a red burger: ${asked} ${h.held.map((I: any) => I?.type)}`);
    assert.ok(crayon.destroyed, "the crayon went into it");
    for (const I of h.held) I?.qdel();
    // Nothing to make: a bun takes a cheese wedge as a custom ingredient, as in the original
    const bun3 = world.spawn<any>("/obj/item/reagent_containers/food/snacks/bun", at(0));
    const cheese = world.spawn<any>("/obj/item/reagent_containers/food/snacks/cheesewedge", at(0));
    h.putInHand(cheese, h.activeHand);
    h.putInHand(bun3, 1 - h.activeHand);
    h.nextMove = h.nextClick = 0;
    h.clickOn(bun3, { button: "left" });
    await ticks(2);
    assert.ok(!h.held.some((I: any) => I?.isType("/obj/item/reagent_containers/food/snacks/burger/plain")), "no burger from a cheese wedge alone");
    for (const I of h.held) I?.qdel();
    world.players.delete(p);
    h.qdel();
    clean();
  }

  // ---- 13, 14, 15. the web admin panel's map: placing what's spawned, a left click, Emag, dragging a ghost into a mob ----
  {
    const { openPanel, closePanel } = await import("../src/admin/web_panel");
    const { prompts } = await import("../src/game/input");
    const panel = player("ck_panel", "gamemaster");
    world.players.delete(panel);
    const sent: [string, any][] = [];
    panel.conn = { send: (type: string, payload: any) => (sent.push([type, payload]), type === "ui:open" ? panel.windows.push(payload) : undefined), leave() {} };
    openPanel(panel);
    const camera = panel.mob;
    assert.ok(camera, "the panel has its camera");
    camera.forceMove(at(2));
    assert.ok(panel.watching, "the map is open");
    // 13: a type picked in the Spawn window goes where the map is clicked
    handleInput(panel, "ui", { id: "admin", action: "spawn", params: { type: "/obj/item/wrench", count: 1 } });
    assert.ok(camera.placing, "waiting for a click on the map");
    assert.ok(!at(4).contents.some((c: any) => c.isType("/obj/item/wrench")));
    handleInput(panel, "click", { id: at(4).id, button: "left" });
    const wrench = at(4).contents.find((c: any) => c.isType("/obj/item/wrench"));
    assert.ok(wrench, "the wrench is where the map was clicked");
    assert.equal(camera.placing, null, "and that's all");
    // 14: a plain left click on it examines it, and doesn't open the menu
    sent.length = 0;
    panel.chat.length = 0;
    handleInput(panel, "click", { id: wrench.id, button: "left" });
    assert.ok(panel.chat.some((m: string) => m.includes("wrench")), `examined: ${panel.chat.join(" | ")}`);
    assert.ok(!sent.some(([t]) => t === "context"), "no menu on a left click");
    // Emag, from the menu
    const locker = world.spawn<any>("/obj/structure/closet/secure_closet", at(3));
    locker.locked = true;
    const { runVerb } = await import("../src/game/verbs");
    runVerb(panel, "admin_emag", { id: locker.id });
    assert.ok(locker.broken && !locker.locked, "the locker is emagged");
    // 15: a ghost dragged onto a mob on the map
    const p = player("ck_dragged_panel");
    const ghost = world.spawn<any>("/mob/dead/observer", at(1));
    p.setMob(ghost);
    const monkey = world.spawn<any>("/mob/living/carbon/monkey", at(2));
    const alert = prompts.alert;
    prompts.alert = (async () => "Yes") as any;
    handleInput(panel, "drag", { from: ghost.id, to: monkey.id });
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    prompts.alert = alert;
    assert.equal(p.mob, monkey, "the dragged ghost's player has the monkey");
    closePanel(panel);
    world.players.delete(p);
    monkey.qdel();
    locker.qdel();
    clean();
  }

  // ---- 8. the follow links a ghost is sent can be clicked ----
  {
    const { followLink } = await import("../src/game/mobs/observer");
    const fs = await import("node:fs");
    const path = await import("node:path");
    // Every (F) in the code goes through followLink(), whose link the chat sends to the ghost's "follow"
    const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : d.name.endsWith(".ts") ? [path.join(dir, d.name)] : []));
    const handMade = walk((await import("node:url")).fileURLToPath(new URL("../src", import.meta.url))).filter((f) => /\(F\)<\/a>/.test(fs.readFileSync(f, "utf8")) && !f.endsWith(path.join("mobs", "observer.ts")) && !f.endsWith("sentient_disease.ts"));
    assert.deepEqual(handMade, [], "no follow link made by hand");
    const h = world.spawn<any>("/mob/living/carbon/human", at(0));
    assert.match(followLink(h), new RegExp(`data-action='ui' data-ui='ghost' data-act='follow' data-id='${h.id}'`));
    const p = player("ck_listener");
    const ghost = world.spawn<any>("/mob/dead/observer", at(1));
    p.setMob(ghost);
    const { hear } = await import("../src/game/speech");
    hear(ghost, h, null, "hello", [], null);
    assert.ok(p.chat.some((m: string) => m.startsWith(followLink(h))), `a ghost hears with the link first: ${p.chat.join(" | ")}`);
    // And sees an emote with it too (a departure)
    p.chat.length = 0;
    const emoter = player("ck_emoter");
    emoter.setMob(h);
    h.emote("wave", true);
    assert.ok(p.chat.some((m: string) => m.startsWith(followLink(h)) && m.includes("waves")), `a ghost sees an emote with the link: ${p.chat.join(" | ")}`);
    world.players.delete(emoter);
    world.players.delete(p);
    ghost.qdel();
    h.qdel();
  }

  // ---- 7. a round with nobody alive on it calls the shuttle, even with the dead watching ----
  {
    const { SSshuttle } = await import("../src/game/shuttle/emergency");
    const { ShuttleMode } = await import("../src/game/shuttle/shuttle");
    const phase = SSticker.phase;
    SSticker.phase = "playing" as any;
    const p = player("ck_lastdead");
    const ghost = world.spawn<any>("/mob/dead/observer", at(0));
    p.setMob(ghost);
    const emergency: any = SSshuttle.emergency;
    assert.ok(emergency, "there is an emergency shuttle");
    const was = (SSshuttle as any).mode;
    (SSshuttle as any).lastOccupied = world.time;
    (SSshuttle as any).checkAutoEvac();
    assert.equal((SSshuttle as any).mode, was, "not straight away");
    // Someone alive on the station keeps it from coming
    const alive = player("ck_alive");
    const h = world.spawn<any>("/mob/living/carbon/human", at(1));
    alive.setMob(h);
    world.time += 700;
    (SSshuttle as any).checkAutoEvac();
    assert.equal((SSshuttle as any).mode, was, "the living keep the round going");
    // The last one dies: a minute later the shuttle is on its way, past recalling
    h.death();
    world.time += 700;
    (SSshuttle as any).checkAutoEvac();
    assert.equal((SSshuttle as any).mode, ShuttleMode.Call, "called once nobody is alive");
    assert.ok((SSshuttle as any).emergencyNoRecall, "and can't be recalled");
    world.players.delete(p);
    world.players.delete(alive);
    SSticker.phase = phase;
  }
  // ---- the Lost Radio stands in the DJ station's kitchen, where its chair was, and its songs reach the client ----
  {
    const radio: any = [...world.atoms.values()].find((a: any) => a.type === "/obj/machinery/jukebox/lost_radio");
    assert.ok(radio, "the lost radio is placed");
    const T = radio.getTurf();
    assert.ok(!T.contents.some((c: any) => c.isType("/obj/structure/chair")), "its chair is gone");
    const microwave = [...T.area.turfs].flatMap((t: any) => t.contents).find((c: any) => c.isType("/obj/machinery/microwave"));
    assert.ok(microwave && Math.max(Math.abs(microwave.x - T.x), Math.abs(microwave.y - T.y)) <= 3, "beside the microwave");
    // The client's YouTube player is sent a referrer, without which YouTube refuses to play (error 153)
    const fs = await import("node:fs");
    const client = fs.readFileSync(new URL("../../client/src/game/sound.ts", import.meta.url), "utf8");
    assert.equal(client.match(/referrerPolicy = YOUTUBE_REFERRER/g)?.length, 2, "both YouTube players send a referrer");
  }
  // ---- a ghost crossing a bananium floor makes no sound; the living squeak ----
  {
    const T = at(2);
    const floor: any = world.changeTurf(T, "/turf/open/floor/mineral/bananium");
    let squeaks = 0;
    floor.playSound = () => void squeaks++;
    const ghost = world.spawn<any>("/mob/dead/observer", at(1));
    ghost.forceMove(floor);
    assert.equal(squeaks, 0, "a ghost is silent");
    const h = world.spawn<any>("/mob/living/carbon/human", at(3));
    world.time += 30;
    h.forceMove(floor);
    assert.equal(squeaks, 1, "the living squeak");
    ghost.qdel();
    h.qdel();
  }
  // ---- the hotel's staff open what the hotel's map gives their cards: the security locker, the fridges, the booze ----
  {
    const lvl: any = world.loadSpaceLevel("hotel test", "space", 120, 120, [["RandomRuins/SpaceRuins/spacehotel.json", 5, 5]]);
    const all = (p: string) => lvl.turfs.flatMap((t: any) => (t ? t.contents.filter((c: any) => c.isType(p)) : []));
    const wake = (type: string) => {
      const sleeper: any = all(type).find((s: any) => s.type === type);
      const t = sleeper.getTurf();
      sleeper.create(null);
      return t.contents.find((c: any) => c.isType("/mob/living/carbon/human"));
    };
    const officer = wake("/obj/effect/mob_spawn/human/hotel_staff/security");
    const staff = wake("/obj/effect/mob_spawn/human/hotel_staff");
    const one = (p: string) => all(p).find((o: any) => o.type === p);
    // req_access = null on the map: its own codes apply (a port fix)
    assert.deepEqual(one("/obj/structure/closet/secure_closet/security").reqAccess, [203]);
    assert.ok(one("/obj/structure/closet/secure_closet/security").allowed(officer), "the officer opens the security locker");
    assert.ok(!one("/obj/structure/closet/secure_closet/security").allowed(staff), "the staff don't");
    assert.ok(one("/obj/structure/closet/secure_closet/freezer/kitchen").allowed(staff), "the staff open the kitchen freezer");
    // only req_access_txt on the map: off the station it applies too (a departure)
    for (const p of ["/obj/structure/closet/secure_closet/freezer/fridge", "/obj/structure/closet/secure_closet/freezer/meat", "/obj/machinery/vending/boozeomat"]) {
      assert.deepEqual(one(p).reqAccess, [200], p);
      assert.ok(one(p).allowed(staff), `the staff open the ${one(p).name}`);
    }
    // A station map's req_access = null now applies, as in the original
    const turret: any = [...world.atoms.values()].find((a: any) => a.type === "/obj/machinery/turretid" && a.z === world.stationZ && a.reqAccessTxt === "65");
    if (turret) assert.deepEqual(turret.reqAccess, [65], "the minisat's turret control reads the map's code, as in the original");
  }
  // ---- objects talk as speech: a console's words show over it with runechat, and in the chat ----
  {
    clean();
    const p = player("ck_runechat");
    const sent: [string, any][] = [];
    const send = p.conn.send;
    p.conn.send = (type: string, payload: any) => (sent.push([type, payload]), send(type, payload));
    const h = world.spawn<any>("/mob/living/carbon/human", at(0));
    p.setMob(h);
    const tele: any = world.spawn("/obj/machinery/computer/teleporter", at(2));
    tele.say("Calibration complete.");
    assert.ok(sent.some(([t, d]) => t === "runechat" && JSON.stringify(d).includes("Calibration complete.")), "runechat over the console");
    assert.ok(p.chat.some((m: string) => m.includes("Calibration complete.") && m.includes("beeps")), "and the line in the chat");
    // Runechat made better (departures): what's held shows over who holds it, in its own colour and size
    const rc = () => sent.filter(([t]) => t === "runechat").map(([, d]) => d);
    const holder = world.spawn<any>("/mob/living/carbon/human", at(1));
    const pen: any = world.spawn("/obj/item/pen", at(1));
    assert.ok(holder.putInActiveHand(pen));
    sent.length = 0;
    pen.say("Click.");
    const held = rc().find((d) => d.text === "Click.");
    assert.equal(held?.target, holder.id, "over the one holding it");
    assert.ok(held.classes.includes("small"), "small, as a thing's words are");
    // As current tgstation: five seconds, a yell is bold, the colour comes from the voice, emotes are italic emotes
    assert.equal(rc().find((d) => d.text === "Click.")?.lifespan, 50);
    const { speak: say, applyMessageEmphasis } = await import("../src/game/speech");
    sent.length = 0;
    say(holder, "help me!!");
    const yell = rc().find((d) => d.text === "Help me!!");
    assert.ok(yell?.classes.includes("yell"), "a yell is bold");
    const { colorizeString } = await import("../src/game/runechat");
    assert.equal(yell.color, colorizeString(holder.getVoice()), "coloured by the voice");
    sent.length = 0;
    holder.emote("wave");
    const waved = rc().find((d) => d.classes.includes("emote"));
    assert.ok(waved?.classes.includes("italics"), "an emote is in italics");
    // No emotes over heads for those who turned them off
    p.prefs.seeRcEmotes = false;
    sent.length = 0;
    holder.emote("wave");
    assert.ok(!rc().some((d) => d.classes.includes("emote")), "see_rc_emotes off");
    p.prefs.seeRcEmotes = true;
    // A language the listener knows that shows its icon: draconic, which common speakers see the icon of
    const { languageIconFor } = await import("../src/game/languages");
    assert.equal(languageIconFor("galactic_common", h), null, "no icon for common, understood");
    assert.ok(languageIconFor("draconic", h), "an icon for draconic");
    // Emphasis, in the chat as in runechat
    assert.equal(applyMessageEmphasis("a |big| +bold+ _under_ ^small^ \\|not\\|"), "a <i>big</i> <b>bold</b> <u>under</u> <small>small</small> |not|");
    // a whisper is in italics
    const { speak } = await import("../src/game/speech");
    sent.length = 0;
    speak(holder, "psst", "whisper");
    assert.ok(rc().find((d) => d.text === "Psst")?.classes.includes("italics"), "a whisper is in italics");
    sent.length = 0;
    speak(holder, "hello there");
    assert.ok(!rc().find((d) => d.text === "Hello there")?.classes.includes("italics"), "speech isn't");
    world.players.delete(p);
    tele.qdel();
    pen.qdel();
    holder.qdel();
    h.qdel();
  }
  // ---- the glowstick's Toggle Light button is the glowstick, colour and all (item_action/ApplyIcon()) ----
  {
    clean();
    const h = world.spawn<any>("/mob/living/carbon/human", at(0));
    h.toChat = () => {};
    const stick = world.spawn<any>("/obj/item/flashlight/glowstick", at(0));
    assert.ok(h.putInActiveHand(stick));
    const button = () => h.actionButtons().find((a: any) => a.name === "Toggle Light");
    assert.ok(button(), "the glowstick gives its button");
    assert.equal(button().color, stick.color, "the button is the glowstick's colour");
    stick.attackSelf(h);
    assert.ok(stick.on, "cracked");
    assert.equal(button().state, stick.iconState, "the lit sprite");
    assert.equal(button().color, stick.color);
    h.qdel();
    stick.qdel();
  }
  // ---- a wielded fire axe breaks a reinforced window in one blow, as in the original; plasma glass holds ----
  {
    clean();
    const h = world.spawn<any>("/mob/living/carbon/human", at(0));
    h.toChat = () => {};
    const axe = world.spawn<any>("/obj/item/twohanded/fireaxe", at(0));
    assert.ok(h.putInActiveHand(axe));
    axe.wield(h);
    assert.ok(axe.wielded, "wielded");
    const rwindow = world.spawn<any>("/obj/structure/window/reinforced/fulltile", at(1));
    axe.afterAttack(rwindow, h, true);
    assert.ok(rwindow.destroyed, "the reinforced window is gone");
    const plasma = world.spawn<any>("/obj/structure/window/plasma/reinforced/fulltile", at(1));
    axe.afterAttack(plasma, h, true);
    assert.ok(!plasma.destroyed, "plasma glass holds");
    plasma.qdel();
    h.qdel();
    axe.qdel();
    clean();
  }
  // ---- 28. the drunk alert, as current tgstation shows it, and status alerts drawn with the icon state that exists ----
  {
    clean();
    const h = world.spawn<any>("/mob/living/carbon/human", at(0));
    h.toChat = () => {};
    const { Carbon } = await import("../src/game/mobs/human");
    h.drunkenness = 20;
    (Carbon as any).handleDrunkennessHook(h);
    assert.equal(h.screenAlerts.get("drunk"), "/obj/screen/alert/drunk", "drunk");
    h.drunkenness = 2;
    (Carbon as any).handleDrunkennessHook(h);
    assert.ok(!h.screenAlerts.has("drunk"), "sobered up");
    const { applyStatus, statusAlerts } = await import("../src/game/status_effects");
    applyStatus(h, "ichorial_stain");
    const stain = statusAlerts(h).find((a: any) => a.id === "status_ichorial_stain");
    assert.equal(stain?.state, "ichoral_stain", "the stain's icon state is the one in the dmi");
    h.qdel();
  }
  // ---- 29. everyone sees the game mode in the status panel (a departure) ----
  {
    const { SSticker } = await import("../src/game/ticker");
    const p = player("ck_statmode");
    const h = world.spawn<any>("/mob/living/carbon/human", at(0));
    p.setMob(h);
    const hide = SSticker.hideMode;
    SSticker.hideMode = true;
    assert.deepEqual(SSticker.statLines(p).find(([k]) => k === "Game Mode"), ["Game Mode", "Secret"], "hidden: Secret");
    SSticker.hideMode = false;
    assert.ok(SSticker.statLines(p).some(([k]) => k === "Game Mode"), "shown to the living");
    SSticker.hideMode = hide;
    world.players.delete(p);
    h.qdel();
  }
  // ---- 30. the holodeck's Thunderdome plays its song to whoever is inside (a departure) ----
  {
    const c = [...world.atoms.values()].find((a: any) => a.type === "/obj/machinery/computer/holodeck") as any;
    assert.ok(c?.linked, "a holodeck");
    c.stat = 0;
    const p = player("ck_dome");
    const sounds: any[] = [];
    p.sendSound = (pkt: any) => sounds.push(pkt);
    p.prefs.hearAmbience = true;
    const h = world.spawn<any>("/mob/living/carbon/human", c.linked.turfs.find((t: any) => !t.density));
    p.setMob(h);
    c.currentCd = 0;
    const dome = c.programCache.find((x: any) => x.type === "/area/holodeck/rec_center/thunderdome");
    assert.ok(dome, "the Thunderdome program");
    c.uiAct(h, "load_program", { type: dome.type });
    assert.ok(c.program.type.endsWith("/thunderdome"), "loaded");
    const song = sounds.find((s) => s.channel === "holodeck_music" && !s.stop);
    assert.ok(song && song.loop && /THUNDERDOME/.test(song.file), "the song loops");
    sounds.length = 0;
    h.forceMove(c.getTurf());
    c.process(2);
    assert.ok(sounds.some((s) => s.channel === "holodeck_music" && s.stop), "stops on leaving");
    c.emergencyShutdown();
    world.players.delete(p);
    h.qdel();
  }
  // ---- 31. whoever carries a potted plant looks like the plant (the tactical component) ----
  {
    clean();
    const h = world.spawn<any>("/mob/living/carbon/human", at(0));
    const viewer = world.spawn<any>("/mob/living/carbon/human", at(2));
    h.toChat = () => {};
    const plant = world.spawn<any>("/obj/item/twohanded/required/kirbyplants", at(0));
    const { game } = await import("../src/game/hooks");
    const look = () => game.viewerAppearance(viewer, h, h.appearance()) as any;
    assert.notEqual(look().state, plant.iconState, "a person");
    assert.ok(h.putInActiveHand(plant), "picked up");
    assert.equal(look().state, plant.iconState, "looks like the plant");
    assert.equal(look().icon, plant.icon);
    h.dropItemToGround(plant);
    assert.notEqual(look().state, plant.iconState, "a person again once it's put down");
    h.qdel();
    viewer.qdel();
    clean();
  }
});
