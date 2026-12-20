// The server, debug and mapping verbs: Deadmin and Readmin, Create AI Triumvirate, Unfreeze Everyone, the debug
// mapping verbs behind Debug verbs - Enable, Disable all communication verbs, Count Objects, Debug Z-Levels, Manipulate
// Organs, smite's puzzle, Possess Obj and Release Obj, the beaker panel and the spawn cookie link
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("admin server and mapping verbs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { prompts } = await import("../src/game/input");
  const { runVerb, statTabsFor } = await import("../src/game/verbs");
  const { holderTopic } = await import("../src/admin/topic");
  const { SSticker } = await import("../src/game/ticker");
  const { sayState, handleSay } = await import("../src/game/speech");
  await bootGame();

  const floors: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.isType("/turf/open/floor/plasteel") && !t.density && !t.contents.some((c: any) => c.density));
  const admin: any = new Player("ckadmin", "ckadmin", "id_admin", null, "superadmin" as any);
  const chat: string[] = [];
  const windows: any[] = [];
  admin.toChat = (m: string) => chat.push(m);
  admin.openWindow = (w: any) => windows.push(w);
  admin.updateWindow = () => {};
  admin.closeWindow = () => {};
  admin.send = () => {};
  admin.sendSound = () => {};
  admin.queueHud = () => {};
  const ah: any = world.spawn("/mob/living/carbon/human", floors[0]);
  ah.userkey = "ckadmin";
  ah.realName = ah.name = "Ada Admin";
  ah.client = admin;
  admin.mob = ah;
  world.players.add(admin);
  const bob: any = world.spawn("/mob/living/carbon/human", floors[40]);
  bob.realName = bob.name = "Bob";

  let answers: unknown[] = [];
  const next = () => (answers.length ? answers.shift()! : null);
  prompts.text = async () => next() as any;
  prompts.alert = async () => next() as any;
  prompts.choose = async () => next() as any;
  prompts.num = async () => next() as any;
  const run = async (name: string, args: Record<string, unknown> = {}) => {
    runVerb(admin, name, args);
    await new Promise((r) => setTimeout(r, 20));
  };
  const tabVerbs = () => statTabsFor(admin).flatMap((t: any) => (t.verbs ?? []).map((v: any) => v.name ?? v));

  // Deadmin, then Readmin from the held rank
  await run("deadmin");
  assert.equal(admin.rank, null);
  assert.ok(chat.some((m) => m.includes("You are now a normal player.")));
  await run("readmin");
  assert.equal(admin.rank, "superadmin");

  // Create AI Triumvirate only in the lobby
  SSticker.phase = "lobby";
  await run("triple_ai");
  assert.equal(SSticker.triai, true);
  await run("triple_ai");
  assert.equal(SSticker.triai, false);

  // Unfreeze Everyone resets the move and click delays
  ah.nextMove = world.time + 100000;
  ah.nextClick = world.time + 100000;
  await run("fix_next_move");
  assert.equal(ah.nextMove, 1);
  assert.equal(ah.nextClick, 0);

  // The debug mapping verbs only show once enabled
  assert.ok(!tabVerbs().some((v: string) => String(v).includes("count_objects_all") || String(v).includes("Count Objects All")));
  await run("enable_debug_verbs");
  const shown = JSON.stringify(statTabsFor(admin));
  assert.ok(shown.includes("Count Objects All"), "the mapping verbs appear");
  assert.ok(!shown.includes("Debug verbs - Enable"), "the enable verb goes away");

  // Count Objects All tells the world
  const broadcast: string[] = [];
  const oldBroadcast = world.broadcast;
  (world as any).broadcast = (m: string) => broadcast.push(m);
  answers = ["/mob/living/carbon/human"];
  await run("count_objects_all");
  assert.ok(broadcast.some((m) => /There are \d+ objects of type \/mob\/living\/carbon\/human in the game world/.test(m)), broadcast.join("\n"));
  (world as any).broadcast = oldBroadcast;

  // Debug Z-Levels lists every level
  await run("debug_z_levels");
  assert.ok(chat.some((m) => m.includes("<b>World</b>:") && m.includes("<table border='1'>")));

  // Disable all communication verbs: say stops
  await run("disable_communication");
  assert.equal(sayState.disabled, true);
  handleSay(admin, "hello", "say");
  assert.ok(chat.at(-1)!.includes("Speech is currently admin-disabled."));
  await run("disable_communication");
  assert.equal(sayState.disabled, false);

  // Manipulate Organs: add an implant, then drop it in a case
  answers = ["add implant", ":tracking"];
  await run("manipulate_organs", { id: bob.id });
  assert.ok(bob.implants.some((I: any) => I.type === "/obj/item/implant/tracking"), "the implant went in");
  answers = ["drop organ/implant", bob.implants.map((I: any) => `${I.name} (${I.type})`).find((k: string) => k.includes("tracking"))];
  await run("manipulate_organs", { id: bob.id });
  assert.ok(!bob.implants.some((I: any) => I.type === "/obj/item/implant/tracking"));
  assert.ok(bob.getTurf().contents.some((A: any) => A.type === "/obj/item/implantcase" && A.imp?.type === "/obj/item/implant/tracking"), "dropped into a case");

  // Possess Obj and Release Obj
  const toolbox: any = world.spawn("/obj/item/storage/toolbox/mechanical", floors[2]);
  await run("possess_obj", { id: toolbox.id });
  assert.equal(ah.controlObject, toolbox);
  assert.equal(ah.loc, toolbox);
  assert.equal(ah.realName, toolbox.name);
  ah.clientMove(1);
  await run("release_obj");
  assert.equal(ah.controlObject, null);
  assert.equal(ah.realName, "Ada Admin");
  assert.equal(ah.loc, toolbox.getTurf());

  // The beaker panel: a beaker of water, raised past its volume
  await holderTopic(admin, { beakerpanel: "spawncontainer", container: JSON.stringify({ container: "/obj/item/reagent_containers/glass/beaker", reagents: [{ reagent: "/datum/reagent/water", volume: 80 }] }) });
  const beaker: any = ah.getTurf().contents.find((A: any) => A.type === "/obj/item/reagent_containers/glass/beaker");
  assert.ok(beaker, "the beaker spawned");
  assert.equal(beaker.reagents.total, 80);
  assert.equal(beaker.reagents.maxVolume, 80);
  // and a grenade with two beakers and a timer
  await holderTopic(admin, { beakerpanel: "spawngrenade", containers: JSON.stringify([{ container: "/obj/item/reagent_containers/glass/beaker", reagents: [] }, { container: "/obj/item/reagent_containers/glass/beaker", reagents: [] }]), grenadetype: "normal", grenadedata: JSON.stringify({ "grenade-timer": "30" }) });
  const grenade: any = ah.getTurf().contents.find((A: any) => A.type === "/obj/item/grenade/chem_grenade");
  assert.equal(grenade.beakers.length, 2);
  assert.equal(grenade.detTime, 30);

  // Spawn cookie
  const bobClient: any = new Player("ckbob", "ckbob", "id_bob", null, null as any);
  const bobChat: string[] = [];
  bobClient.toChat = (m: string) => bobChat.push(m);
  bobClient.send = () => {};
  bobClient.sendSound = () => {};
  bob.client = bobClient;
  bobClient.mob = bob;
  bob.toChat = (m: string) => bobChat.push(m);
  await holderTopic(admin, { adminspawncookie: bob.id });
  assert.ok(bob.held.some((I: any) => I?.type === "/obj/item/reagent_containers/food/snacks/cookie"), "the cookie is in hand");
  assert.ok(bobChat.some((m) => m.includes("You received the <b>best cookie</b>!")));

  // Smite: the puzzle
  answers = ["Puzzle"];
  await holderTopic(admin, { adminsmite: bob.id });
  assert.ok(bob.loc?.isType?.("/obj/structure/puzzle_element/prison") || bob.loc?.isType?.("/obj/structure/puzzle_element"), `imprisoned in ${bob.loc?.type}`);
  assert.equal(bob.notransform, true);
});
