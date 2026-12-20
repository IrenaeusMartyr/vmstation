// Monkey mode: patient zero's hidden strain, turning into a monkey, spreading it with bites, the :k hivemind
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("monkey mode", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const M = await import("../src/game/antag/monkey");
  const { mindOf } = await import("../src/game/mind");
  const { modeTags } = await import("../src/game/gamemodes/game_mode");
  const { diseasesOf, forceContractDisease, HIDDEN_SCANNER } = await import("../src/game/disease/disease");
  const { JungleFever } = await import("../src/game/disease/transformations");
  await bootGame();
  assert.ok(modeTags().includes("monkey"));
  const lvl = world.loadSpaceLevel("monkey test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const fever = (m: any) => diseasesOf(m).find((D: any) => D instanceof JungleFever) as any;
  const chat: string[] = [];
  const mkClient = (log: string[]) => ({ openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: (m: string) => log.push(m), setViewRange: () => {}, roleBans: new Map(), isRoleBanned: () => false, setMob(m: any) { m.client = this; } });
  const zero = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  zero.userkey = "zero";
  zero.client = mkClient(chat);
  zero.toChat = (m: string) => chat.push(m);
  const a = M.addMonkeyLeader(mindOf(zero))!;
  assert.ok(a instanceof M.MonkeyLeader, "patient zero");
  assert.ok(fever(zero), "infected");
  assert.ok(fever(zero).visibilityFlags & HIDDEN_SCANNER, "patient zero's strain is hidden");
  assert.ok(zero.contents.some((c: any) => c.isType("/obj/item/organ/heart/freedom")), "heart of freedom");

  // An ordinary carrier shows on scanners and turns into a monkey at stage five
  const victim = world.spawn<any>("/mob/living/carbon/human", at(6, 5));
  victim.userkey = "victim";
  victim.client = mkClient([]);
  victim.toChat = () => {};
  forceContractDisease(victim, new JungleFever(), false);
  const D = fever(victim);
  assert.ok(D && !(D.visibilityFlags & HIDDEN_SCANNER), "visible on scanners");
  D.stage = 5;
  D.stageAct();
  await passTime(2500);
  const monkey: any = [...world.mobs].find((m: any) => m.userkey === "victim");
  assert.ok(monkey?.isType("/mob/living/carbon/monkey"), "turned into a monkey");
  assert.ok(fever(monkey), "the monkey keeps the fever");
  assert.ok(M.isMonkey(monkey), "and joins the monkeys");

  // The monkey's bite infects a human
  const human = world.spawn<any>("/mob/living/carbon/human", at(7, 5));
  human.toChat = () => {};
  world.events.emit("monkeyBite", monkey, human);
  assert.ok(fever(human), "bitten and infected");

  // :k reaches the leader
  chat.length = 0;
  const res = { handled: false };
  world.events.emit("hivemindSay", zero, "ook", res, "monkey");
  assert.ok(res.handled && chat.some((c) => c.includes("Monkey Leader")), "monkey hivemind");

  // The round end report
  const extra: string[] = [];
  world.events.emit("roundEndReport", extra);
  assert.ok(extra.join("").includes("Monkey Minor Victory"), "the monkeys live on");
});
