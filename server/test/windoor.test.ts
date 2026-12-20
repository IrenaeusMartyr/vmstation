// Windoors against windowdoor.dm: the glass, rods and cable inside, bumping one open and it shutting itself, the edge
// it blocks, powered motors resisting the crowbar, the emag frying it open, the maintenance panel only reachable open,
// the electronics prised out leaving a wired assembly, and smashing it spilling the debris
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("windoors", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { NOPOWER } = await import("../src/game/machinery/machinery");
  const { Intent } = await import("../src/engine/mob");
  await bootGame();
  const lvl = world.loadSpaceLevel("windoor test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

  const W = world.spawn<any>("/obj/machinery/door/window/northleft", at(5, 5));
  W.hasPower = () => !(W.stat & NOPOWER);
  W.stat &= ~NOPOWER;
  assert.equal(W.dir, 1);
  assert.ok(W.density && W.iconState === "left");
  assert.equal(W.debris.length, 4, "two shards, rods and cable");
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 6));
  const chat: string[] = [];
  h.toChat = (m: string) => chat.push(m);

  // only the north edge is blocked
  assert.equal(W.checkExit(h, at(5, 6)), false);
  assert.equal(W.checkExit(h, at(6, 5)), true);

  // bumped open, then shut again on its own after five seconds
  W.bumpedBy(h);
  await wait(1300);
  assert.ok(!W.density && W.iconState === "leftopen", "bumped open");
  await wait(5000);
  assert.ok(W.density, "closed itself");
  await wait(1100);

  // opened by hand it stays open
  W.attackHand(h);
  await wait(1300);
  assert.ok(!W.density && !W.autoclose, "stays open");

  // the panel: screwdriver while open, then the crowbar takes the electronics out
  const sd = world.spawn<any>("/obj/item/screwdriver", at(5, 6));
  h.putInHands(sd);
  await W.attackBy(sd, h);
  assert.ok(W.panelOpen, "panel open");
  const bar = world.spawn<any>("/obj/item/crowbar", at(5, 6));
  bar.useTool = async () => true;
  h.dropItem?.(sd);
  h.putInHands(bar);
  await W.attackBy(bar, h);
  const WA = at(5, 5).contents.find((c: any) => c.isType("/obj/structure/windoor_assembly")) as any;
  assert.ok(W.destroyed && WA && WA.state === "02" && WA.anchored && WA.facing === "l" && WA.dir === 1, "an assembly left");
  assert.ok(at(5, 5).contents.some((c: any) => c.isType("/obj/item/electronics/airlock")), "electronics out");

  // a powered one resists the crowbar; unpowered it's forced
  const W2 = world.spawn<any>("/obj/machinery/door/window/brigdoor/eastright", at(2, 2));
  W2.hasPower = () => !(W2.stat & NOPOWER);
  assert.equal(W2.baseState, "rightsecure");
  assert.equal(W2.maxIntegrity, 300);
  h.forceMove(at(3, 2));
  h.intent = Intent.Help;
  W2.stat &= ~NOPOWER;
  await W2.attackBy(bar, h);
  assert.ok(chat.some((m) => m.includes("motors resist")) && W2.density, "the motors resist");
  W2.stat |= NOPOWER;
  await W2.attackBy(bar, h);
  await wait(1300);
  assert.ok(!W2.density, "forced open");

  // emagged: sparks, then it opens and stays fried
  const W3 = world.spawn<any>("/obj/machinery/door/window/southleft", at(8, 8));
  W3.hasPower = () => true;
  assert.equal(W3.emagAct(h), true);
  await wait(2000);
  assert.ok(W3.emagged && !W3.density && W3.desc.includes("smoking slightly"), "emagged open");
  assert.equal(await W3.close(), false, "won't close");

  // smashed, the debris falls out
  const W4 = world.spawn<any>("/obj/machinery/door/window", at(8, 2));
  W4.deconstruct(false);
  assert.ok(W4.destroyed);
  assert.equal(at(8, 2).contents.filter((c: any) => c.isType("/obj/item/shard")).length, 2, "the glass");
  assert.ok(at(8, 2).contents.some((c: any) => c.isType("/obj/item/stack/rods")), "the rods");
});
