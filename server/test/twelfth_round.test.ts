// The twelfth round's finds: what rides a shuttle turns and reconnects with it, escape pod storage, auguries for ghosts,
// bomb spawners, ghost polls that ask in a window and heed bans, age limits on jobs and antagonists, and smaller things
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("twelfth round", async (ctx) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { settings } = await import("../src/config");
  const { Player } = await import("../src/net/player");
  const { mindOf } = await import("../src/game/mind");
  const { SSticker } = await import("../src/game/ticker");
  await bootGame();

  const floors = world.level(world.stationZ)!.turfs.filter((t: any) => t?.isType("/turf/open/floor") && !t.density && !t.contents.length && t.area.type.startsWith("/area/hallway"));
  let used = 0;
  const floor = (): any => floors[(used += 3)];
  const human = (at: any = floor(), name = "Testy McTest") => {
    const h = world.spawn<any>("/mob/living/carbon/human", at);
    h.name = h.realName = name;
    h.chat = [];
    h.toChat = (m: string) => h.chat.push(m);
    return h;
  };
  const player = (key: string, mob: any = null) => {
    const p: any = new Player(key, key, `id_${key}`, null, null);
    p.windows = [];
    p.chat = [];
    p.send = () => {};
    p.sendSound = () => {};
    p.toChat = (m: string) => p.chat.push(m);
    p.openWindow = (w: any) => p.windows.push(w);
    p.inLobby = false;
    world.players.add(p);
    if (mob) p.setMob(mob);
    return p;
  };
  const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

  await ctx.test("things aboard a shuttle turn with it", () => {
    const at = floor();
    const sign = world.spawn<any>("/obj/structure/sign/warning", at);
    sign.dir = 1;
    sign.pixelX = 0;
    sign.pixelY = 32;
    sign.afterShuttleMove(at, 90);
    assert.equal(sign.dir, 4, "north becomes east");
    assert.deepEqual([sign.pixelX, sign.pixelY], [32, 0], "and it hangs on the wall to the east");
    const H = human(at);
    H.dir = 1;
    H.pixelY = 5;
    H.shuttleRotate(180);
    assert.equal(H.dir, 2);
    assert.equal(H.pixelY, 5, "a mob keeps its offsets");
  });

  await ctx.test("escape pod storage", async () => {
    const { PodStorage } = await import("../src/game/shuttle/pod_storage");
    const { setSecurityLevel } = await import("../src/game/announce");
    const at = floor();
    const pod = world.spawn<any>("/obj/item/storage/pod", at);
    assert.ok(pod instanceof PodStorage);
    const H = human(at);
    assert.equal(pod.canInteract(H), false);
    assert.match(H.chat.join(), /only unlock during a Red or Delta/);
    setSecurityLevel("red");
    assert.equal(pod.canInteract(H), true);
    setSecurityLevel("green");
    assert.equal(pod.canInteract(H), false);
    pod.afterShuttleMove(at, 0);
    assert.equal(pod.canInteract(H), true, "open for good once launched");
  });

  await ctx.test("auguries and bomb spawners", async () => {
    const { SSaugury, AuguryAction } = await import("../src/game/gamemodes/augury");
    const { actionsOf } = await import("../src/game/action");
    const ghost = world.spawn<any>("/mob/dead/observer", floor());
    const p = player("augur", ghost);
    const started = SSticker.phase;
    SSticker.phase = "playing";
    const rock = world.spawn<any>("/obj/item/stack/sheet/metal", floor());
    // more than any meteor or rod a random event may send meanwhile
    SSaugury.registerDoom(rock, 10000);
    SSaugury.fire();
    const action = actionsOf(ghost).find((a) => a instanceof AuguryAction) as any;
    assert.ok(action, "a ghost is offered to follow it");
    action.activate();
    SSaugury.fire();
    assert.equal(ghost.orbiting, rock);
    rock.qdel();
    // whatever a random event sent meanwhile goes too
    for (const doom of [...(SSaugury as any).doombringers.keys()]) SSaugury.unregisterDoom(doom);
    SSaugury.fire();
    assert.ok(!actionsOf(ghost).some((a) => a instanceof AuguryAction), "and not once it's gone");
    SSticker.phase = started;
    world.players.delete(p);

    const at = floor();
    world.spawn("/obj/effect/spawner/newbomb/timer/syndicate", at);
    const valve = at.contents.find((c: any) => c.isType("/obj/item/transfer_valve"));
    assert.ok(valve?.tankOne.air.gases.plasma > 0 && valve.tankTwo.air.gases.o2 > 0);
    assert.ok(valve.attachedDevice.isType("/obj/item/assembly/timer"));
    valve.qdel();
  });

  await ctx.test("ghost polls", async () => {
    const { pollGhostCandidates } = await import("../src/game/ghost_poll");
    const { SpecialRole } = await import("../src/game/antag/roles");
    const { handleUIAction } = await import("../src/game/ui");
    const ghosts = ["willing", "unwilling", "banned", "uninterested"].map((k) => player(k, world.spawn<any>("/mob/dead/observer", floor())));
    const [willing, unwilling, banned, uninterested] = ghosts;
    for (const g of ghosts) Object.defineProperty(g, "connected", { value: true });
    for (const g of [willing, unwilling, banned]) g.prefs.beSpecial = [SpecialRole.Blob];
    uninterested.prefs.beSpecial = [];
    banned.roleBans.set("Blob", { until: 0, reason: "" });
    const poll = pollGhostCandidates("Blob?", SpecialRole.Blob, { beSpecialFlag: SpecialRole.Blob, pollTime: 10000, ignoreCategory: "shade" });
    const press = (g: any, button: number) => handleUIAction(g, "askuser", "button", { key: g.windows[0].id, button });
    assert.equal(willing.windows.length, 1);
    assert.equal(willing.windows[0].title, "Please answer in 10 seconds!");
    assert.match(willing.windows[0].data.html, /Yes.*No.*Never for this round/);
    press(willing, 0);
    press(unwilling, 2);
    assert.equal(banned.windows.length + uninterested.windows.length, 0, "the banned and those who opted out aren't asked");
    assert.deepEqual(await poll, [willing]);
    const again = pollGhostCandidates("Blob?", null, { pollTime: 1000, ignoreCategory: "shade" });
    assert.equal(unwilling.windows.length, 1, "never for this round");
    assert.deepEqual(await again, [], "silence is no");
    for (const g of ghosts) world.players.delete(g);
  });

  await ctx.test("age limits", async () => {
    const { isJobUnavailable, JobAvailability } = await import("../src/game/lobby");
    const { JOBS } = await import("../src/game/jobs");
    const p = player("newbie");
    p.prefs.realName = "New Bie";
    p.exp = new Proxy({}, { get: () => 100000 });
    p.playerAge = 3;
    assert.notEqual(isJobUnavailable(p, "Captain"), JobAvailability.AccountAge, "off by default");
    settings.game.useAgeRestrictionForJobs = true;
    assert.equal(isJobUnavailable(p, "Captain"), JobAvailability.AccountAge);
    assert.equal(isJobUnavailable(p, "Cook"), JobAvailability.Available);
    p.playerAge = 14;
    assert.notEqual(isJobUnavailable(p, "Captain"), JobAvailability.AccountAge);
    p.playerAge = -1;
    assert.notEqual(isJobUnavailable(p, "Captain"), JobAvailability.AccountAge, "nothing to go by without a database");
    settings.game.useAgeRestrictionForJobs = false;
    // A full Assistant job is kept for the new until everything else is full
    const assistant = JOBS.get("Assistant")!;
    const [positions, current] = [assistant.totalPositions, assistant.currentPositions];
    assistant.totalPositions = assistant.currentPositions = 5;
    p.playerAge = 3;
    assert.equal(isJobUnavailable(p, "Assistant"), JobAvailability.Available);
    p.playerAge = 100;
    assert.equal(isJobUnavailable(p, "Assistant"), JobAvailability.SlotFull);
    [assistant.totalPositions, assistant.currentPositions] = [positions, current];
    world.players.delete(p);
  });

  await ctx.test("the modes ask for the ages the preferences list", async () => {
    const { ENEMY_MINIMUM_AGE, SpecialRole } = await import("../src/game/antag/roles");
    const age = async (file: string, cls: string) => new ((await import(`../src/game/gamemodes/${file}`)) as any)[cls]().enemyMinimumAge;
    assert.equal(await age("traitor", "TraitorMode"), ENEMY_MINIMUM_AGE[SpecialRole.Traitor]);
    assert.equal(await age("changeling", "ChangelingMode"), ENEMY_MINIMUM_AGE[SpecialRole.Changeling]);
    assert.equal(await age("nuclear", "NuclearMode"), ENEMY_MINIMUM_AGE[SpecialRole.Operative]);
    assert.equal(await age("revolution", "RevolutionMode"), ENEMY_MINIMUM_AGE[SpecialRole.Rev]);
    assert.equal(await age("cult", "CultMode"), ENEMY_MINIMUM_AGE[SpecialRole.Cultist]);
    assert.equal(await age("clock_cult", "ClockworkCultMode"), ENEMY_MINIMUM_AGE[SpecialRole.ServantOfRatvar]);
  });

  await ctx.test("security has the crematorium on PubbyStation", async () => {
    const { JOBS } = await import("../src/game/jobs");
    const { SSmapping } = await import("../src/game/map_config");
    const { ACCESS } = await import("../src/game/access");
    const name = SSmapping.config.mapName;
    assert.ok(!JOBS.get("Warden")!.getAccess().includes(ACCESS.crematorium));
    SSmapping.config.mapName = "PubbyStation";
    for (const title of ["Head of Security", "Warden", "Security Officer"]) assert.ok(JOBS.get(title)!.getAccess().includes(ACCESS.crematorium), title);
    assert.ok(!JOBS.get("Detective")!.getAccess().includes(ACCESS.crematorium));
    SSmapping.config.mapName = name;
  });

  await ctx.test("a straight jacket takes its time", async () => {
    const H = human();
    let delay = 0;
    let done = false;
    H.doAfter = async (ds: number) => ((delay = ds), done);
    H.visibleMessage = (_m: string, self: string) => H.toChat(self);
    const jacket = world.spawn<any>("/obj/item/clothing/suit/straight_jacket", H.loc);
    H.putInActiveHand(jacket);
    assert.equal(await H.putOn(jacket, "wear_suit"), false);
    assert.equal(delay, 50);
    assert.ok(H.chat.some((m: string) => /You start putting on/.test(m)));
    done = true;
    assert.equal(await H.putOn(jacket), true);
    assert.equal(H.getSlot("wear_suit"), jacket);
  });

  await ctx.test("examining", () => {
    const mouse = world.spawn<any>("/mob/living/simple_animal/mouse", floor());
    const H = human(mouse.loc);
    assert.ok(!mouse.examine(H).join().includes("appear"));
    mouse.death();
    if (!mouse.destroyed) assert.match(mouse.examine(H).join(), /Upon closer examination, \w+ appears? to be dead\./);
    const corgi = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", floor());
    corgi.death();
    assert.match(corgi.examine(H).join(), /Upon closer examination, \w+ appears? to be dead\./);
    const borg = world.spawn<any>("/mob/living/silicon/robot", floor());
    const ghost = world.spawn<any>("/mob/dead/observer", floor());
    assert.match(borg.examine(ghost).join(), /has the following laws:/);
    assert.ok(!borg.examine(H).join().includes("has the following laws"));
  });

  await ctx.test("small things", async () => {
    const at = floor();
    const H = human(at);
    // Move To Top
    const a = world.spawn<any>("/obj/item/wrench", at);
    const b = world.spawn<any>("/obj/item/crowbar", at);
    assert.ok(at.contents.indexOf(b) > at.contents.indexOf(a));
    const version = a.moveVersion;
    a.moveToTop();
    assert.equal(at.contents.at(-1), a);
    assert.equal(a.loc, at);
    assert.ok(a.moveVersion > version, "and the clients hear of it");
    // Buckled to a chair
    const chair = world.spawn<any>("/obj/structure/chair", at);
    chair.buckleMob(H, true);
    H.relayMove(1);
    assert.ok(H.chat.some((m: string) => /You can't move while buckled to/.test(m)), H.chat.join("\n"));
    assert.equal(H.loc, at);
    chair.unbuckleMob(H, true);
    // A sparker is disabled with a screwdriver
    const sparker = world.spawn<any>("/obj/machinery/sparker", at);
    await sparker.attackBy(world.spawn<any>("/obj/item/screwdriver", at), H);
    assert.equal(sparker.disabled, true);
    assert.equal(sparker.iconState, "migniter-d");
    // An extinguisher cabinet knows when its extinguisher is gone
    const cabinet = world.spawn<any>("/obj/structure/extinguisher_cabinet", at);
    assert.ok(cabinet.storedExtinguisher);
    cabinet.storedExtinguisher.qdel();
    assert.equal(cabinet.storedExtinguisher, null);
    // Fake solars make no power
    assert.equal(world.spawn<any>("/obj/machinery/power/solar/fake", at).process(), "PROCESS_KILL");
  });

  await ctx.test("sound emitter", async () => {
    const { handleUIAction } = await import("../src/game/ui");
    const ghost = world.spawn<any>("/mob/dead/observer", floor());
    const p = player("soundman", ghost);
    p.checkRights = () => true;
    const heard: any[] = [];
    p.sendSound = (s: any) => heard.push(s);
    const emitter = world.spawn<any>("/obj/effect/sound_emitter", ghost.loc);
    emitter.attackGhost(ghost);
    assert.match(p.windows.at(-1).data.html, /No file chosen!/);
    emitter.soundFile = "sound/machines/ping";
    emitter.mode = "direct";
    handleUIAction(p, "sound_emitter", "play", { id: emitter.id });
    await wait(10);
    assert.deepEqual(heard.map((s) => s.file), ["sound/machines/ping"]);
    emitter.range = "radius";
    emitter.playRadius = 3;
    ghost.forceMove(world.turfAt(emitter.x + 5, emitter.y, emitter.z));
    emitter.activate(p);
    assert.equal(heard.length, 1, "out of its radius");
    const before = emitter.loc;
    emitter.singularityAct();
    assert.ok(!emitter.destroyed && emitter.loc === before);
    world.players.delete(p);
  });

  await ctx.test("Ratvar's servants against Nar'Sie, and the Eminence", async () => {
    const { addServant, clockState } = await import("../src/game/antag/clockcult");
    const { Eminence } = await import("../src/game/antag/clock_apps");
    const servant = human();
    mindOf(servant);
    addServant(servant, true);
    world.events.emit("narsieAct", servant, true, false, 100);
    assert.ok(!servant.destroyed);
    assert.ok(Math.abs(servant.getBruteLoss() - 35) < 1, `${servant.getBruteLoss()}`);
    assert.ok(servant.reagents.has("/datum/reagent/toxin/heparin"));
    const em = world.spawn<any>("/mob/camera/eminence", floor());
    assert.ok(em instanceof Eminence);
    const heard: string[] = [];
    em.toChat = (m: string) => heard.push(m);
    const stranger = human(undefined, "Some Stranger");
    em.hear(stranger, "Some Stranger says hello");
    em.hear(servant, "a servant speaks");
    clockState.ratvarApproaches = true;
    em.hear(stranger, "Some Stranger says hello");
    clockState.ratvarApproaches = false;
    assert.deepEqual(heard, ["<i>Some Stranger says something, but you can't understand any of it...</i>", "a servant speaks", "Some Stranger says hello"]);
    em.ratvarAct();
    assert.equal(em.name, "Radiance");
    assert.equal(em.resize, 2);
  });

  await ctx.test("ghosts have no notes", async () => {
    const { runVerb } = await import("../src/game/verbs");
    const p = player("noteless", world.spawn<any>("/mob/dead/observer", floor()));
    p.mob.toChat = p.toChat;
    runVerb(p, "memory", {});
    assert.match(p.chat.join(), /You have no mind to store memory!/);
    world.players.delete(p);
  });
});
