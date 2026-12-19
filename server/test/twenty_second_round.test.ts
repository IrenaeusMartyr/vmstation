// The twenty-second round's list: consequences. What each thing does once it has happened
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("twenty-second round", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  await bootGame();

  const clear = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => clear(t) && [1, 2, 4, 8].every((d) => clear(t.getStep(d))));
  const human = () => world.spawn<any>("/mob/living/carbon/human", here);

  // ---- exhaustion ----
  const H = human();
  const heard: string[] = [];
  H.toChat = (m: string) => void heard.push(m);
  H.getBodypart("chest").receiveDamage(0, 0, 60);
  assert.ok(!H.isParalyzed(), "tired isn't exhausted");
  for (const BP of H.bodyparts) BP.receiveDamage(0, 0, 60);
  assert.ok(H.getStaminaLoss() >= H.maxHealth);
  assert.ok(H.isParalyzed() && H.incapacitated() && H.lying, "exhausted people can't keep going");
  assert.ok(!H.isParalyzed(false), "without a paralysis of their own");
  assert.equal(heard.filter((m) => m.includes("too exhausted")).length, 1, "and are told once");
  H.life(2);
  assert.ok(H.isParalyzed(), "nothing comes back for ten seconds after a blow");
  H.stamRegenStartTime = world.time;
  H.life(2);
  assert.equal(H.getStaminaLoss(), 0, "then all of it does");
  assert.ok(!H.isParalyzed() && !H.lying, "and they get up");
  H.traits.add(Trait.StunImmune, "test");
  for (const BP of H.bodyparts) BP.receiveDamage(0, 0, 60);
  assert.ok(!H.isParalyzed(), "those who can't be stunned keep going");

  const mouse = world.spawn<any>("/mob/living/simple_animal/mouse", here);
  mouse.adjustStaminaLoss(500);
  assert.equal(mouse.getStaminaLoss(), 0, "only carbons tire");

  // ---- who sees and hears what happens ----
  const lvl = world.loadSpaceLevel("messages test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const watcher = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  const seen: string[] = [];
  watcher.client = { toChat: (m: string) => void seen.push(m) };
  const shows = (what: () => void) => {
    seen.length = 0;
    what();
    return [...seen];
  };
  const lumcount = world.lumcount;
  const wrench = world.spawn<any>("/obj/item/wrench", at(7, 5));
  assert.deepEqual(shows(() => wrench.visibleMessage("It spins.", undefined, "Something spins.")), ["It spins."]);
  world.lumcount = () => 0;
  assert.deepEqual(shows(() => wrench.visibleMessage("It spins.", undefined, "Something spins.")), ["Something spins."], "in the dark it is only heard");
  assert.deepEqual(shows(() => wrench.visibleMessage("It spins.")), [], "or not noticed at all");
  assert.deepEqual(shows(() => watcher.visibleMessage("Watcher waves.", "You wave.")), ["You wave."], "what you do yourself you know about");
  world.lumcount = lumcount;
  const box = world.spawn<any>("/obj/item/storage/box", at(7, 5));
  wrench.forceMove(box);
  assert.deepEqual(shows(() => wrench.visibleMessage("It spins.")), [], "nobody sees into a box");
  wrench.forceMove(at(7, 5));
  watcher.eyeBlind = 50;
  assert.deepEqual(shows(() => wrench.visibleMessage("It spins.", undefined, "Something spins.")), ["Something spins."], "the blind hear it");
  watcher.eyeBlind = 0;
  assert.deepEqual(shows(() => wrench.audibleMessage("It creaks.")), ["It creaks."]);
  for (let y = 1; y <= 20; y++) world.changeTurf(at(6, y), "/turf/closed/wall");
  assert.deepEqual(shows(() => wrench.audibleMessage("It creaks.")), [], "a wall is in the way");
  watcher.client = null;
});

test("what things are made of, and what they set off", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { mindOf } = await import("../src/game/mind");
  const { circleRangeTurfs } = await import("../src/game/util");
  const { makeCultist, isCultist } = await import("../src/game/antag/cult");
  const { XenoAntag, XenoTeam } = await import("../src/game/antag/xeno");
  const { EMAGGED, CAN_BE_HIT } = await import("../src/engine/obj");
  await bootGame();
  const lvl = world.loadSpaceLevel("consequences test", "space", 30, 30, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;

  // ---- what containers come with ----
  const inside = (type: string): string[] => world.spawn<any>(type, at(3, 3)).contents.map((I: any) => I.type);
  assert.ok(inside("/obj/item/storage/box/actionfigure").every((t) => t.startsWith("/obj/item/toy/prize/") || t.startsWith("/obj/item/toy/figure")), "action figures");
  assert.equal(inside("/obj/item/storage/box/actionfigure").length, 4);
  const kit = world.spawn<any>("/obj/item/storage/box/wall_flash", at(3, 3));
  const frame = kit.contents.find((I: any) => I.isType("/obj/item/wallframe/flasher"));
  const remote = kit.contents.find((I: any) => I.isType("/obj/item/assembly/control/flasher"));
  assert.ok(frame.mapId && frame.mapId === remote.mapId, "the remote works the flasher it came with");
  assert.ok(frame.examine(world.spawn<any>("/mob/living/carbon/human", at(3, 3))).join().includes(String(frame.mapId)), "and the frame shows its channel");
  const belt = world.spawn<any>("/obj/item/storage/belt/wands/full", at(3, 3));
  assert.ok(belt.contents.length && belt.contents.every((W: any) => W.charges === W.maxCharges), "the wands are charged");

  // ---- things the type data had lost ----
  const nugget = world.spawn<any>("/obj/item/reagent_containers/food/snacks/nugget", at(3, 3));
  assert.deepEqual(Object.keys(nugget.tastes), ['"chicken"'], "nuggets taste of something like chicken");
  const plate = world.spawn<any>("/obj/item/clockwork/component/replicant_alloy/replication_plate", at(3, 3));
  assert.ok(Object.keys(plate.servantOfRatvarMessages).includes('"Put this in a slab and get back to work."'));

  // ---- flags set on the map ----
  const rigged = world.spawn<any>("/obj/machinery/computer/arcade/battle", at(4, 4), { setObjFlags: "EMAGGED;!CAN_BE_HIT" });
  assert.ok(rigged.objFlags & EMAGGED && !(rigged.objFlags & CAN_BE_HIT));

  // ---- minds and what becomes of them ----
  const larvae = [1, 2].map(() => world.spawn<any>("/mob/living/carbon/alien/larva", at(5, 5)));
  const [one, two] = larvae.map((L) => mindOf(L).hasAntagDatum(XenoAntag));
  assert.ok(one && two, "whoever becomes a xenomorph is an antagonist");
  assert.ok(one.getTeam() instanceof XenoTeam && one.getTeam() === two.getTeam(), "all on one team");
  assert.equal(one.getTeam()!.members.length, 2);
  assert.ok(one.getTeam()!.roundendReport().includes("The Aliens were:"));

  const cultist = world.spawn<any>("/mob/living/carbon/human", at(6, 6));
  cultist.client = new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, roleBans: new Map() } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  assert.ok(makeCultist(cultist) && isCultist(cultist));
  cultist.client = null;
  const borg = world.spawn<any>("/mob/living/silicon/robot", at(6, 6));
  cultist.mind.transferTo(borg);
  world.events.emit("mobLogin", borg, new Proxy({} as any, { get: () => () => {} }));
  assert.ok(!isCultist(borg), "silicons don't serve the Geometer of Blood");

  // ---- circles and paths ----
  const circle = circleRangeTurfs(at(15, 15), 3);
  assert.ok(circle.includes(at(18, 15)) && !circle.includes(at(18, 18)), "a circle has no corners");
  const bot = world.spawn<any>("/mob/living/simple_animal/bot/cleanbot", at(10, 10));
  for (let y = 1; y <= 30; y++) if (y !== 10) world.changeTurf(at(12, y), "/turf/closed/wall");
  world.spawn<any>("/mob/living/carbon/human", at(12, 10));
  assert.ok(bot.getPathTo(at(14, 10), 120).length > 0, "people don't stand in a bot's way");
  world.spawn<any>("/obj/structure/girder", at(12, 10));
  assert.equal(bot.getPathTo(at(14, 10), 120).length, 0, "girders do");
});
