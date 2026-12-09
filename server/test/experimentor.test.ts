// The E.X.P.E.R.I-MENTOR, techweb boosts and strange objects
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("experimentor", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const ex = await import("../src/game/research/experimentor");
  const { SSresearch } = await import("../src/game/research/techweb");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({}, { get: () => () => {} }) as any;
  const u = world.spawn<any>("/mob/living/carbon/human", at(0));
  u.client = stub();
  u.ckey = "scientist";

  const exp = world.spawn<any>("/obj/machinery/rnd/experimentor", at(2));
  assert.ok(exp instanceof ex.Experimentor);
  exp.isOperational = () => true;
  // Nothing goes wrong in this test
  exp.badThingCoeff = 100;

  // Boosts go to the linked console's techweb: the experimentor finds one within three tiles
  const rdc = world.spawn<any>("/obj/machinery/computer/rdconsole", at(4));
  exp.uiAct(u, "search", {});
  assert.equal(exp.linkedConsole, rdc, "linked");
  const sci = SSresearch.scienceTech;

  // The wrong experiment fails and leaves the item alone
  const scalpel = world.spawn<any>("/obj/item/scalpel/alien", at(0));
  u.putInHands(scalpel);
  exp.attackBy(scalpel, u);
  assert.equal(exp.loadedItem, scalpel, "loaded");
  const right = ex.reactionFor(scalpel.type);
  const wrong = right === ex.POKE ? ex.IRRADIATE : ex.POKE;
  const alienNodes = [...SSresearch.techwebBoostItems.get(scalpel.type)!.keys()];
  assert.ok(alienNodes.every((id) => sci.hiddenNodes.has(id)), "the alien nodes start hidden");
  exp.uiAct(u, "experiment", { n: wrong });
  assert.ok(alienNodes.every((id) => sci.hiddenNodes.has(id)), "no boost from a failure");
  // Too soon for another go
  exp.uiAct(u, "experiment", { n: right });
  assert.ok(alienNodes.every((id) => sci.hiddenNodes.has(id)), "cooling down");
  exp.recentlyExperimented = false;
  // The right one reveals the hidden alien research (pickweight over its reveal-only entries)
  if (!exp.loadedItem) {
    exp.loadedItem = scalpel;
    scalpel.forceMove(exp);
  }
  exp.uiAct(u, "experiment", { n: right });
  assert.equal(alienNodes.filter((id) => !sci.hiddenNodes.has(id)).length, 1, "one of its nodes, picked by weight, revealed");

  // Relics: discovering one gives it a power
  exp.recentlyExperimented = false;
  if (exp.loadedItem) exp.ejectItem();
  const relic = world.spawn<any>("/obj/item/relic", at(0));
  assert.ok(relic instanceof ex.Relic);
  u.putInHands(relic);
  relic.attackSelf(u);
  assert.ok(!relic.revealed);
  exp.attackBy(relic, u);
  exp.uiAct(u, "experiment", { n: 7 });
  assert.ok(relic.revealed && relic.realProc && relic.name === relic.realName, "revealed");
  assert.ok(!exp.loadedItem, "ejected");
  // A revealed relic does its thing, then needs a rest
  relic.forceMove(u);
  u.putInHands(relic);
  relic.realProc = "flash";
  relic.attackSelf(u);
  assert.ok(relic.onCooldown, "used");

  // A failed experiment can't boost anything either way
  exp.recentlyExperimented = false;
  const before = sci.boostedNodes.size;
  const wrench = world.spawn<any>("/obj/item/wrench", at(0));
  u.putInHands(wrench);
  exp.attackBy(wrench, u);
  exp.uiAct(u, "experiment", { n: ex.reactionFor(wrench.type) === ex.HEAT ? ex.COLD : ex.HEAT });
  assert.equal(sci.boostedNodes.size, before);
});
