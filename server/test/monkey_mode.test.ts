// Monkey mode: patient zero's hidden strain, turning into a monkey, spreading it with bites, the :k hivemind
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("monkey mode", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const M = await import("../src/game/antag/monkey");
  const { modes } = await import("../src/game/gamemodes/modes");
  await bootGame();
  assert.ok(modes.has("monkey"));
  const lvl = world.loadSpaceLevel("monkey test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const chat: string[] = [];
  const mkClient = (log: string[]) => ({ openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, queueHud: () => {}, toChat: (m: string) => log.push(m), setViewRange: () => {}, setMob(m: any) { m.client = this; } });
  const zero = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  zero.ckey = "zero";
  zero.client = mkClient(chat);
  zero.toChat = (m: string) => chat.push(m);
  const a = M.addMonkey(zero, true)!;
  assert.ok(a && a.leader, "patient zero");
  assert.ok(M.hasFever(zero), "infected");
  const scan: string[] = [];
  world.events.emit("healthScan", zero, scan);
  assert.equal(scan.length, 0, "patient zero's strain is hidden");
  assert.ok(zero.contents.some((c: any) => c.isType("/obj/item/organ/heart/freedom")), "heart of freedom");

  // A second, ordinary carrier turns into a monkey at stage five
  const victim = world.spawn<any>("/mob/living/carbon/human", at(6, 5));
  victim.ckey = "victim";
  victim.toChat = () => {};
  M.contractFever(victim);
  const scan2: string[] = [];
  world.events.emit("healthScan", victim, scan2);
  assert.ok(scan2.join(" ").includes("Jungle Fever"), "visible on scanners");
  // force stage 5
  // Keep patient zero human for the rest of the test
  M.cureFever(zero);
  const { Master } = await import("../src/controllers/master");
  const sub = Master.subsystems.find((s: any) => s.name === "Jungle Fever") as any;
  for (let i = 0; i < 400 && !victim.loc?.isType?.("/mob/living/carbon/monkey"); i++) sub.fire();
  const monkey = victim.loc;
  assert.ok(monkey?.isType("/mob/living/carbon/monkey"), "turned into a monkey");
  assert.ok(M.hasFever(monkey), "the monkey keeps the fever");

  // The monkey's bite infects a human
  const human = world.spawn<any>("/mob/living/carbon/human", at(7, 5));
  human.toChat = () => {};
  world.events.emit("monkeyBite", monkey, human);
  assert.ok(M.hasFever(human), "bitten and infected");

  // :k reaches the leader
  chat.length = 0;
  const res = { handled: false };
  world.events.emit("hivemindSay", zero, "ook", res, "monkey");
  assert.ok(res.handled && chat.some((c) => c.includes("Monkey Leader")), "monkey hivemind");
});
