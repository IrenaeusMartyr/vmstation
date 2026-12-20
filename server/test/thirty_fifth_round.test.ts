// The thirty-fifth round (docs/featurefix-ledger.md): every antagonist event in Create Antagonist and the original's
// Trigger Event verb; vehicles under their riders; containers that fill from a tank and pour into a cart without a
// swing; the empty lobby that waits and the empty round that calls the shuttle; the envirosuit's extinguisher sound;
// emotes in runechat; glass underfoot in an envirosuit; and restraints on the HUD, in the alerts and in the hand
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("thirty-fifth round", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { S2C } = await import("@vmstation/shared");
  const { defaultPreferences } = await import("../src/net/player");
  const { runVerb } = await import("../src/game/verbs");
  const { handleUIAction } = await import("../src/game/ui");
  const { SSevents } = await import("../src/game/events/events");
  const { SSticker } = await import("../src/game/ticker");
  const { Master } = await import("../src/controllers/master");
  const { SSshuttle, ShuttleMode } = await import("../src/game/shuttle/emergency");
  const { settings } = await import("../src/config");
  const { runEmote } = await import("../src/game/emote");
  await bootGame();
  const here = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && t.area.isType("/area/hallway") && !t.density) as any;
  const next = here.getStep(4) ?? here;

  const mkPlayer = (userkey: string) => {
    const chat: string[] = [];
    const p: any = { userkey, key: userkey, mob: null, chat, prefs: defaultPreferences(userkey), connected: true, inPanel: false, isAdmin: () => true, checkRights: () => true, isMentor: () => false, toChat: (m: string) => chat.push(m), openWindow: (w: any) => (p.window = w), closeWindow: () => (p.window = null), updateWindow: () => {}, queueHud: () => {}, sendSound: () => {}, playSoundLocal: () => {}, send: () => {} };
    return p;
  };

  // ---- Create Antagonist: every event that makes an antagonist, as well as the original's links ----
  const admin = mkPlayer("admin35");
  runVerb(admin, "one_click_antag", {});
  const panel: string = admin.window.data.html;
  for (const label of ["Make Traitors", "Make Revenant (Requires Ghost)", "Make Lone Operative (Requires Ghost)", "Make Space Ninja (Requires Ghost)", "Make Alien Infestation (Requires Ghosts)", "Make Devil (Requires Ghost)", "Make Morph (Requires Ghost)", "Make Nightmare (Requires Ghost)", "Make Slaughter Demon (Requires Ghost)", "Make Space Dragon (Requires Ghost)", "Make Sentient Disease (Requires Ghost)", "Make Fugitives (Requires Ghosts)", "Make Space Pirates (Requires Ghosts)", "Make Swarmer Shell (Requires Ghost)", "Make Obsessed", "Make Imposter Wizard (Requires Ghost and a Wizard)"]) {
    assert.ok(panel.includes(label), `the panel offers ${label}`);
  }
  // A link runs its event, and the admins hear who is making what
  const triggered: string[] = [];
  const trigger = SSevents.trigger.bind(SSevents);
  SSevents.trigger = (id: string) => (triggered.push(id), true);
  const hadMode = SSticker.mode;
  SSticker.mode ??= {} as any;
  await handleUIAction(admin, "oneclick:panel", "make", { antag: "lone_operative" });
  await handleUIAction(admin, "oneclick:panel", "make", { antag: "space_dragon" });
  assert.deepEqual(triggered, ["operative", "space_dragon"]);
  SSticker.mode = hadMode;
  SSevents.trigger = trigger;

  // Trigger Event: the normal events, then the wizard's, then the holidays', each forced through forceEvent
  runVerb(admin, "forceEvent", {});
  assert.equal(admin.window.title, "Force Random Event");
  const events: string = admin.window.data.html;
  const at = (name: string) => events.indexOf(`>${name}</a>`);
  assert.ok(at("Lone Operative") >= 0 && at("Meteor Wave: Normal") >= 0);
  assert.ok(at("Meteor Wave: Normal") < at("Fake Nuclear Explosion"), "the wizard's events after the normal ones");
  assert.ok(at("Fake Nuclear Explosion") < at("Visit by Santa"), "the holidays' last");
  const heading = (name: string) => events.indexOf(`<h3>${name}</h3>`);
  assert.ok(heading("Station events") < at("Meteor Wave: Normal") && at("Meteor Wave: Normal") < heading("Wizard events"), "each group under its heading");
  assert.ok(heading("Wizard events") < at("Fake Nuclear Explosion") && at("Fake Nuclear Explosion") < heading("Holiday events"));
  const forced: string[] = [];
  const forceEvent = SSevents.forceEvent.bind(SSevents);
  SSevents.forceEvent = async (_p: any, id: string) => (forced.push(id), true);
  await handleUIAction(admin, "forceevent", "force", { event: "operative" });
  assert.deepEqual(forced, ["operative"]);
  SSevents.forceEvent = forceEvent;

  // ---- vehicles: the janicart stays under its rider, a skateboard keeps its own layers, and an empty one goes back ----
  const rider = world.spawn<any>("/mob/living/carbon/human", here);
  const cart = world.spawn<any>("/obj/vehicle/ridden/janicart", here);
  assert.ok(cart.buckleMob(rider, true));
  for (const dir of [1, 2, 4, 8]) {
    cart.dir = dir;
    cart.handleLayer();
    assert.ok(cart.layer < rider.layer, `the janicart under its rider facing ${dir}`);
  }
  const scooter = world.spawn<any>("/obj/vehicle/ridden/scooter/skateboard", next);
  const rider2 = world.spawn<any>("/mob/living/carbon/human", next);
  assert.ok(scooter.buckleMob(rider2, true));
  scooter.dir = 2;
  scooter.handleLayer();
  assert.ok(scooter.layer > rider2.layer, "the skateboard's own south layer stands");
  scooter.unbuckleMob(rider2, true);
  assert.equal(scooter.layer, 3, "left empty, back to its own layer");
  cart.unbuckleMob(rider, true);

  // ---- buckets: filled at the water tank and poured into the cart and the mop bucket, never swung ----
  const swung: string[] = [];
  rider.doAttackAnimation = (A: any) => swung.push(A.name);
  const bucket = world.spawn<any>("/obj/item/reagent_containers/glass/bucket", here);
  rider.putInHands(bucket);
  const tank = world.spawn<any>("/obj/structure/reagent_dispensers/watertank", here);
  const jcart = world.spawn<any>("/obj/structure/janitorialcart", here);
  const mop = world.spawn<any>("/obj/structure/mopbucket", here);
  await bucket.meleeAttackChain(rider, tank);
  assert.equal(bucket.reagents.total, 20, "filled from the tank");
  await bucket.meleeAttackChain(rider, jcart);
  assert.equal(jcart.reagents.total, 20, "poured into the cart");
  await bucket.meleeAttackChain(rider, tank);
  await bucket.meleeAttackChain(rider, mop);
  assert.equal(mop.reagents.total, 20, "poured into the mop bucket");
  assert.deepEqual(swung, [], "no swing at any of them");
  assert.equal(tank.objIntegrity, tank.maxIntegrity);

  // ---- the empty lobby waits with its countdown at full, and goes as soon as someone is there ----
  const phase = SSticker.phase;
  SSticker.phase = "lobby";
  SSticker.setTimeLeft(5000);
  assert.equal(SSticker.holdEmptyLobby(), true, "nobody here: the world waits");
  assert.equal(Master.idle(), false, "except under the automated tests, which need its clock");
  assert.equal(SSticker.getTimeLeft(), settings.server.lobbyCountdownSeconds * 10, "and the countdown is back at full");
  const joiner = mkPlayer("joiner35");
  world.players.add(joiner);
  assert.equal(SSticker.holdEmptyLobby(), false, "somebody in the lobby: it runs");
  joiner.connected = false;
  assert.equal(SSticker.holdEmptyLobby(), true, "gone again: it waits");
  world.players.delete(joiner);

  // ---- a round nobody has played on for a minute calls the shuttle, whatever the threshold ----
  settings.game.emergencyShuttleAutocallThreshold = 0;
  SSticker.phase = "playing";
  const roundStart = SSticker.roundStartTime;
  SSticker.roundStartTime = world.time;
  SSshuttle.mode = ShuttleMode.Idle;
  SSshuttle.emergencyNoRecall = false;
  SSshuttle.fire();
  assert.equal(SSshuttle.emergencyNoRecall, false, "just started: not yet");
  world.time += 60000;
  SSshuttle.fire();
  assert.equal(SSshuttle.emergencyNoRecall, true, "a minute empty: called, and the recall jammed");
  SSshuttle.emergencyNoRecall = false;
  SSshuttle.mode = ShuttleMode.Idle;
  SSshuttle.timer = 0;
  SSticker.roundStartTime = roundStart;
  SSticker.phase = phase;

  // ---- the envirosuit's extinguisher sounds like an extinguisher ----
  const bones = world.spawn<any>("/mob/living/carbon/human", here);
  const suit = world.spawn<any>("/obj/item/clothing/under/plasmaman", here);
  const sounds: string[] = [];
  bones.playSound = (f: string) => sounds.push(f);
  bones.onFire = true;
  bones.fireStacks = 5;
  suit.autoExtinguish(bones);
  assert.ok(!bones.onFire, "put out");
  assert.deepEqual(sounds, ["sound/effects/extinguish.ogg"]);

  // ---- emotes over the emoter's head, in italics, for those who took them in ----
  const emoter = world.spawn<any>("/mob/living/carbon/human", here);
  const watcher = world.spawn<any>("/mob/living/carbon/human", next);
  const got: any[] = [];
  watcher.client = { toChat() {}, send: (k: string, d: any) => k === S2C.runechat && got.push(d), sendSound() {}, playSoundLocal() {}, queueHud() {}, openWindow() {}, updateWindow() {}, setViewRange() {}, sendFx() {}, muted: 0, prefs: {} };
  const lumcount = world.lumcount;
  world.lumcount = () => 1;
  runEmote(emoter, "me waves & smiles", true);
  assert.equal(got.at(-1)?.target, emoter.id);
  assert.equal(got.at(-1)?.text, "waves & smiles", "the words without the name, as plain text");
  assert.ok(got.at(-1)?.classes.includes("emote"));
  watcher.eyeBlind = 1;
  const seen = got.length;
  runEmote(emoter, "me waves", true);
  assert.equal(got.length, seen, "a blind watcher sees no visible emote");
  watcher.eyeBlind = 0;
  world.lumcount = lumcount;
  watcher.client = null;

  // ---- glass underfoot: an envirosuit covers the feet, as in the original ----
  const walker = world.spawn<any>("/mob/living/carbon/human", here);
  const shard = world.spawn<any>("/obj/item/shard", here);
  walker.equipToSlot(world.spawn<any>("/obj/item/clothing/under/plasmaman", here), "w_uniform", true);
  const brute = walker.getBruteLoss();
  shard.crossed(walker);
  assert.equal(walker.getBruteLoss(), brute, "no shoes, but the envirosuit's feet");
  walker.unequip(walker.slots.w_uniform, true);
  walker.setParalyzed?.(0);
  shard.crossed(walker);
  assert.ok(walker.getBruteLoss() > brute, "barefoot, it cuts");

  // ---- restraints ----
  const perp = world.spawn<any>("/mob/living/carbon/human", here);
  const cop = world.spawn<any>("/mob/living/carbon/human", here);
  cop.doMob = async () => true;
  const zipties = world.spawn<any>("/obj/item/restraints/handcuffs/cable/zipties", here);
  cop.putInHands(zipties);
  assert.equal(zipties.itemState, "cuff_white", "zipties show in the hand");
  assert.equal(world.spawn<any>("/obj/item/restraints/handcuffs/cable/blue", here).color, "#1919c8", "cable cuffs in their type's colour");
  assert.equal(world.spawn<any>("/obj/item/restraints/handcuffs/cable/blue", here).itemState, "coil_blue");
  await zipties.attack(perp, cop);
  assert.ok(perp.handcuffed?.isType("/obj/item/restraints/handcuffs/cable/zipties/used"));
  // The hand slots show the cuffs, and the alert is the template with the cuffs on it
  const hud = perp.hudData();
  assert.equal(hud.handcuffed, true);
  assert.deepEqual(hud.blockedHands, []);
  const alert = hud.alerts.find((a: any) => a.id === "handcuffed");
  assert.equal(alert?.state, "template");
  assert.equal(alert?.name, "Handcuffed");
  assert.match(alert?.desc ?? "", /Click the alert to free yourself/);
  assert.deepEqual(alert?.image?.map((i: any) => i.state), ["cuff_used"]);
  // A lost arm is blocked on the HUD
  perp.getBodypart("r_arm").dropLimb();
  assert.deepEqual(perp.hudData().blockedHands, ["r"]);

  // ---- a vendor shows a filled glass by its drink: the Shambler's Nuka Cola, the BODA's soda and cola ----
  const shamblers = world.spawn<any>("/obj/machinery/vending/cola/shamblers", here);
  shamblers.stat = 0;
  const sold = shamblers.uiData(cop).html as string;
  assert.match(sold, /data-state='nuka_colaglass'><\/span><\/td>\s*<td style="width: 100%"><b>Nuka Cola/, "the Nuka Cola glass");
  const soviet = world.spawn<any>("/obj/machinery/vending/sovietsoda", here);
  soviet.stat = 0;
  soviet.extendedInventory = true; // the cola is contraband
  const kvass = soviet.uiData(cop).html as string;
  assert.match(kvass, /data-state='glass_clear'><\/span><\/td>\s*<td style="width: 100%"><b>Soda Water/, "the soda water glass");
  assert.match(kvass, /data-state='glass_brown'><\/span><\/td>\s*<td style="width: 100%"><b>Space Cola/, "the cola glass");

  // ---- the ID console logs in on your own ID, with the target slot empty, and stays logged in as cards swap ----
  const { JOBS } = await import("../src/game/jobs");
  const idc = world.spawn<any>("/obj/machinery/computer/card", here);
  idc.stat = 0;
  const rd = world.spawn<any>("/obj/item/card/id", here);
  rd.access = [...JOBS.get("Research Director")!.access];
  for (const i of cop.held) if (i) cop.dropItemToGround(i);
  cop.putInHands(rd);
  await idc.uiAct(cop, "inserted_scan_id", {});
  assert.equal(idc.insertedScanId, rd);
  await idc.uiAct(cop, "auth", {});
  assert.equal(idc.authenticated, 1, "logged in with no target");
  assert.deepEqual(idc.regionAccess, [4], "on research");
  let screen = idc.uiData(cop).html as string;
  assert.ok(!screen.includes("{Log in}") && screen.includes("Target: --------") && screen.includes("Log Out"));
  const scientist = world.spawn<any>("/obj/item/card/id", here);
  scientist.access = [];
  cop.putInHands(scientist);
  await idc.uiAct(cop, "inserted_modify_id", {});
  assert.equal(idc.insertedModifyId, scientist);
  assert.ok((idc.uiData(cop).html as string).includes("Research"), "the card's research access to change");
  await idc.uiAct(cop, "inserted_modify_id", {});
  assert.equal(idc.insertedModifyId, null);
  assert.equal(idc.authenticated, 1, "still logged in once the target is out");
  assert.deepEqual(idc.regionAccess, [4], "with the same regions");
});
