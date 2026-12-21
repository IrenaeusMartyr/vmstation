// The thirty-sixth round (docs/featurefix-ledger.md): a colour picker for the character's colours; the lobby's player
// counts in the stat panel; a wrenched-down canister let go of rather than dragged; ctrl-click letting go of what you
// pull; the shutters' animation; the alt-clicked tile's listing gone once you step away; Ian and Renault wandering;
// the extinguishers' safeties; the ash storm's wind kept to its own level; no pushing off a floor without gravity;
// a dead body's blur not carried over to the ghost; and a holodeck full of bees that no longer stalls the server
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";

process.env.VMSTATION_ENV = "testing";

test("thirty-sixth round", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { defaultPreferences } = await import("../src/net/player");
  const { handleUIAction } = await import("../src/game/ui");
  const { prompts } = await import("../src/game/input");
  const { SSticker } = await import("../src/game/ticker");
  const { statTabsFor } = await import("../src/game/verbs");
  const { clickOn } = await import("../src/game/click");
  const { Master } = await import("../src/controllers/master");
  const spacemove = await import("../src/game/mobs/spacemove");
  const { SSweather } = await import("../src/game/weather");
  const { AIStatus } = await import("../src/game/mobs/simple");
  const { ROOT } = await import("../src/config");
  await bootGame();
  const z = world.stationZ;
  const open = (t: any) => !!t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  /** A hallway floor with open floor for `r` tiles about it, `east` tiles to the east */
  const clearing = (r: number, east = r) => (world.level(z)!.turfs as any[]).find((t: any) => {
    if (!open(t) || !t.area?.isType("/area/hallway")) return false;
    for (let dx = -r; dx <= east; dx++) for (let dy = -r; dy <= r; dy++) if (!open(world.turfAt(t.x + dx, t.y + dy, z))) return false;
    return true;
  });
  const here: any = clearing(1, 4);
  const at = (t: any, dx: number, dy = 0) => world.turfAt(t.x + dx, t.y + dy, t.z) as any;
  const P = (o: any = {}) => ({ button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16, ...o });

  const mkPlayer = (userkey: string, admin = true) => {
    const chat: string[] = [];
    const sounds: any[] = [];
    const p: any = { userkey, key: userkey, mob: null, chat, sounds, prefs: defaultPreferences(userkey), connected: true, inLobby: false, inPanel: false, ready: false, isAdmin: () => admin, checkRights: () => admin, isMentor: () => false, toChat: (m: string) => chat.push(m), openWindow: (w: any) => (p.window = w), closeWindow: () => (p.window = null), updateWindow: () => {}, queueHud: () => {}, sendSound: (s: any) => sounds.push(s), playSoundLocal: () => {}, send: () => {}, onScreen: () => true };
    return p;
  };
  const players = world.players as unknown as Set<any>;

  // ---- the hair, eye and other colours are picked with a colour picker ----
  const dresser = mkPlayer("dresser36");
  const model = world.spawn<any>("/mob/living/carbon/human", here);
  model.client = dresser;
  dresser.mob = model;
  const asked = prompts.colour(model, "Character Preference", "Choose your character's hair colour:", "#a52");
  assert.equal(dresser.window.kind, "colorinput", "a colour picker, not a text box");
  assert.equal(dresser.window.data.value, "#aa5522", "starting on the colour there is, written out in full");
  await handleUIAction(dresser, "inputprompt", "text", { v: "#12ab34" });
  assert.equal(await asked, "#12ab34");
  const cancelled = prompts.colour(model, "Character Preference", "Choose your character's eye colour:", "#000");
  await handleUIAction(dresser, "inputprompt", "text", { v: null });
  assert.equal(await cancelled, null, "Cancel keeps the colour");
  const junk = prompts.colour(model, "Character Preference", "Choose your character's eye colour:", "#000");
  await handleUIAction(dresser, "inputprompt", "text", { v: "red" });
  assert.equal(await junk, null, "only a hex colour is taken");
  model.client = null;
  model.qdel();
  const windows = fs.readFileSync(path.join(ROOT, "client/src/game/windows.ts"), "utf8");
  assert.ok(windows.includes('registerWindow("colorinput"') && windows.includes('type: "color"'), "the client draws it with the browser's colour input");

  // ---- the lobby's stat panel: the mode, and before the round how many are in the lobby and ready ----
  const phase = SSticker.phase;
  SSticker.phase = "lobby";
  const waiting = [mkPlayer("lobby36a"), mkPlayer("lobby36b", false), mkPlayer("lobby36c", false)];
  for (const p of waiting) (p.inLobby = true), players.add(p);
  waiting[1].ready = true;
  const lines = (p: any) => Object.fromEntries(SSticker.statLines(p));
  const forAdmin = lines(waiting[0]);
  const lobbyCount = [...players].filter((x: any) => x.connected && x.inLobby && !x.inPanel).length;
  assert.equal(forAdmin["Players"], String(lobbyCount), "how many are in the lobby");
  assert.equal(forAdmin["Players Ready"], String([...players].filter((x: any) => x.connected && x.inLobby && !x.inPanel && x.ready).length), "and, for an admin, how many are ready");
  assert.ok("Game Mode" in forAdmin && "Time To Start" in forAdmin);
  const forPlayer = lines(waiting[1]);
  assert.ok("Players" in forPlayer && !("Players Ready" in forPlayer), "a player sees the count but not who is ready");
  // In the round, those with a living body see none of it
  SSticker.phase = "playing";
  const alive = mkPlayer("alive36", false);
  alive.mob = world.spawn<any>("/mob/living/carbon/human", here);
  const playing = lines(alive);
  // The mode shows to everyone now (2026-12-20 morefixes, a departure); the lobby count still only before the round
  assert.ok(!("Players" in playing) && "Game Mode" in playing, "a living player sees the mode, not the lobby count");
  alive.mob.qdel();
  SSticker.phase = phase;
  for (const p of waiting) players.delete(p);

  // ---- a canister wrenched to a port is let go of, not dragged along, and can't be pushed ----
  const puller = world.spawn<any>("/mob/living/carbon/human", at(here, 1));
  const can = world.spawn<any>("/obj/machinery/portable_atmospherics/canister/air", here);
  const port = world.spawn<any>("/obj/machinery/atmospherics/components/unary/portables_connector/visible", here);
  world.time += 100;
  assert.ok(puller.startPulling(can), "pulled while loose");
  assert.ok(can.connect(port) && can.anchored, "wrenched to the port");
  puller.forceMove(at(here, 1));
  puller.step(4);
  assert.equal(can.loc, here, "the canister stays on its port");
  assert.equal(puller.pulling, null, "and the pull is let go of (Move(): if(pulling.anchored) stop_pulling())");
  puller.forceMove(at(here, 1));
  puller.pushAM(can);
  assert.equal(can.loc, here, "nor can it be pushed off it");
  can.disconnect();
  assert.ok(puller.startPulling(can), "unwrenched, it can be pulled again");

  // ---- ctrl-click on what you are pulling lets go of it ----
  world.time += 100;
  assert.equal(puller.pulling, can);
  can.ctrlClick(puller);
  assert.equal(puller.pulling, null, "ctrl-clicking the pulled canister lets go");
  can.ctrlClick(puller);
  assert.equal(puller.pulling, can, "and again pulls it");
  puller.stopPulling();
  can.qdel();
  port.qdel();
  puller.qdel();

  // ---- shutters flick their opening and closing animation, with the blast door's sound ----
  const shutters = world.spawn<any>("/obj/machinery/door/poddoor/shutters", at(here, 2));
  const flicks: string[] = [];
  const sounds: string[] = [];
  shutters.flick = (s: string) => flicks.push(s);
  shutters.playSound = (s: string) => sounds.push(s);
  if (!shutters.density) await shutters.close();
  flicks.length = 0;
  const opening = shutters.open();
  assert.deepEqual(flicks, ["opening"], "the opening animation");
  assert.ok(sounds.includes("sound/machines/blastdoor.ogg"));
  for (let i = 0; i < 40 && shutters.operating; i++) Master.tick(), await new Promise((r) => setImmediate(r));
  await opening;
  assert.equal(shutters.density, false);
  shutters.qdel();

  // ---- the alt-clicked tile's listing goes once you step away from it ----
  const looker = world.spawn<any>("/mob/living/carbon/human", here);
  const watcher = mkPlayer("looker36");
  watcher.mob = looker;
  const tile = at(here, 1);
  world.spawn("/obj/item/crowbar", tile);
  tile.altClick(looker);
  assert.equal(looker.listedTurf, tile);
  assert.ok(statTabsFor(watcher).some((t: any) => t.name === tile.name && t.atoms?.length), "the tile's contents are listed");
  looker.forceMove(at(here, 3));
  assert.ok(!statTabsFor(watcher).some((t: any) => t.atoms?.length && t.name === tile.name), "two steps away, the listing is gone");
  assert.equal(looker.listedTurf, null, "listed_turf is cleared when it isn't next to us (TurfAdjacent())");
  looker.qdel();

  // ---- Ian and Renault wander, a step every turns_per_move times the npc pool runs ----
  for (const type of ["/mob/living/simple_animal/pet/dog/corgi/Ian", "/mob/living/simple_animal/pet/fox/Renault"]) {
    const pet = world.spawn<any>(type, here);
    assert.equal(pet.aiStatus, AIStatus.On, `${type} has its AI on`);
    assert.ok(pet.wander && !pet.stopAutomatedMovement);
    const steps: number[] = [];
    const step = pet.step.bind(pet);
    pet.step = (d: number) => (steps.push(d), step(d));
    pet.turnsSinceMove = 0;
    for (let i = 0; i < pet.turnsPerMove; i++) pet.handleAutomatedMovement();
    assert.equal(steps.length, 1, `${type} tries a step once every ${pet.turnsPerMove} turns, as in the original`);
    pet.qdel();
  }

  // ---- the extinguishers start with their safeties on ----
  const sprayer = world.spawn<any>("/mob/living/carbon/human", here);
  const box = world.spawn<any>("/obj/item/storage/toolbox/emergency", here);
  const mini = box.contents.find((c: any) => c.isType("/obj/item/extinguisher/mini"));
  assert.ok(mini && mini.safety === true && mini.iconState === "miniFE0", "the emergency toolbox's pocket extinguisher");
  const big = world.spawn<any>("/obj/item/extinguisher", here);
  assert.ok(big.safety === true && big.iconState === "fire_extinguisher0", "a fire extinguisher");
  sprayer.putInActiveHand(mini);
  world.time += 100;
  clickOn(sprayer, at(here, 4), P());
  assert.equal(mini.reagents.total, 30, "with the safety on it doesn't spray");
  mini.attackSelf(sprayer);
  assert.equal(mini.safety, false);
  world.time += 100;
  clickOn(sprayer, at(here, 4), P());
  assert.ok(mini.reagents.total < 30, "with it off it does");
  sprayer.qdel();
  box.qdel();
  big.qdel();

  // ---- the ash storm's wind is only heard on the storm's own level ----
  const ashZ = [...SSweather.eligibleZlevels].find(([, w]) => w.has("/datum/weather/ash_storm"))?.[0];
  assert.ok(ashZ, "lavaland has ash storms");
  const ashArea: any = [...world.areas.values()].find((A: any) => A.turfs.some((t: any) => t.z === ashZ && open(t)));
  const there = ashArea.turfs.find((t: any) => t.z === ashZ && open(t));
  // An area of the storm's level with a turf on the station too, as /area/ruin/unpowered has in deep space
  const elsewhere = at(here, 4);
  const stationArea = elsewhere.area;
  elsewhere.area = ashArea;
  const W: any = SSweather.runWeather("/datum/weather/ash_storm", [ashZ!]);
  const onLava = mkPlayer("lava36");
  const onStation = mkPlayer("station36");
  onLava.mob = world.spawn<any>("/mob/living/carbon/human", there);
  onStation.mob = world.spawn<any>("/mob/living/carbon/human", elsewhere);
  players.add(onLava);
  players.add(onStation);
  const wind = W.soundWo;
  wind.outputAtoms = [ashArea];
  wind.play("sound/weather/ashstorm/outside/weak_mid1.ogg");
  assert.equal(onLava.sounds.length, 1, "heard in the storm's area on lavaland");
  assert.equal(onStation.sounds.length, 0, "not by someone in the same area on another level");
  players.delete(onLava);
  players.delete(onStation);
  W.end();
  elsewhere.area = stationArea;
  onLava.mob.qdel();
  onStation.mob.qdel();

  // ---- with no gravity a floor gives nothing to push off from, and doesn't stop a drift; a wall does ----
  const gens = (world.level(z)!.turfs as any[]).flatMap((t: any) => (t ? t.contents : [])).filter((o: any) => o.isType("/obj/machinery/gravity_generator/main"));
  const settings = gens.map((g: any) => g.setting);
  for (const g of gens) g.setting = 0;
  const floaty: any = here;
  assert.ok(floaty && spacemove.noGravity(floaty), "the gravity is off");
  const floater = world.spawn<any>("/mob/living/carbon/human", floaty);
  assert.deepEqual([1, 2, 4, 8].map((d) => spacemove.processSpacemove(floater, d)), [false, false, false, false], "open floor all about: no moving");
  spacemove.newtonianMove(floater, 4);
  for (let i = 0; i < 40; i++) Master.tick();
  assert.ok(floater.x >= floaty.x + 3, "it drifts on over the floor");
  // Something loose and solid alongside can be pushed off from, and goes the other way
  floater.inertiaDir = 0;
  floater.forceMove(floaty);
  const crate = world.spawn<any>("/obj/structure/closet/crate", at(floaty, 0, 1));
  assert.ok(spacemove.processSpacemove(floater, 4), "pushing off a crate");
  assert.equal(crate.inertiaDir, 8, "sends the crate the other way");
  crate.qdel();
  for (const [i, g] of gens.entries()) g.setting = settings[i];
  floater.qdel();

  // ---- the dead body's blur isn't carried over under the ghost's hud ----
  const hud = fs.readFileSync(path.join(ROOT, "client/src/game/hud.ts"), "utf8");
  const set = hud.slice(hud.indexOf("  set(d: HudPacket) {"), hud.indexOf("  layout() {"));
  assert.ok(set.includes("this.data = { ...d };") && !set.includes("...this.data"), "a hud packet replaces the last, not merged into it");
  const ghost = world.spawn<any>("/mob/dead/observer", here);
  assert.ok(!("eyeBlur" in ghost.hudData()), "a ghost's hud has no eye_blurry, so the body's would have stayed");
  ghost.qdel();

  // ---- bees: what they see is the same, worked out once a look rather than once a tile ----
  const bee = world.spawn<any>("/mob/living/simple_animal/hostile/poison/bees/toxin", floaty);
  assert.ok(bee.searchObjects, "bees look at objects too, for their trays");
  const T = bee.getTurf();
  const R = bee.visionRange;
  const before: any[] = [];
  for (const t of world.turfsInRange(T, R)) if (world.inView(bee, t, R)) before.push(...t.contents);
  const expected = [...before.filter((A) => A.isType("/obj")), ...before.filter((A) => A.isType("/mob") && A !== bee)];
  assert.deepEqual(bee.listTargets().map((a: any) => a.id), expected.map((a: any) => a.id), "listTargets() as it was");
  // A bee with no home only looks through the tiles in sight when there's a box near enough to join
  const scans: number[] = [];
  const turfsInRange = world.turfsInRange.bind(world);
  (world as any).turfsInRange = function* (c: any, r: number) { scans.push(r); yield* turfsInRange(c, r); };
  bee.beehome = null;
  bee.handleAutomatedAction();
  const lonely = scans.length;
  const beebox = world.spawn<any>("/obj/structure/beebox", at(floaty, 1));
  scans.length = 0;
  bee.beehome = null;
  bee.handleAutomatedAction();
  (world as any).turfsInRange = turfsInRange;
  assert.equal(scans.length, lonely + 1, "with a box in reach it looks for it");
  beebox.qdel();
  bee.qdel();
  // An emagged holodeck's bee program
  const HC: any = (world.level(z)!.turfs as any[]).flatMap((t: any) => (t ? t.contents : [])).find((o: any) => o.isType("/obj/machinery/computer/holodeck"));
  if (HC) {
    HC.emagAct(null);
    const prog = HC.emagPrograms.find((p: any) => p.type.endsWith("/anthophila"));
    assert.ok(prog, "the emagged holodeck offers Anthophila");
    HC.loadProgram(world.areas.get(prog.type), true, true);
    for (let i = 0; i < 80; i++) Master.tick();
    const swarm = [...world.mobs].filter((m: any) => m.isType("/mob/living/simple_animal/hostile/poison/bees"));
    assert.ok(swarm.length > 10, "a swarm");
    const npc = (Master as any).subsystems.find((x: any) => x.name === "npcpool");
    const t0 = performance.now();
    npc.fire();
    const ms = performance.now() - t0;
    assert.ok(ms < 2000, `the npc pool runs the swarm in ${ms.toFixed(0)} ms`);
    HC.emergencyShutdown();
  }
});
