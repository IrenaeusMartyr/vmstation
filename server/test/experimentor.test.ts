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
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const u = world.spawn<any>("/mob/living/carbon/human", at(0));
  u.client = stub();
  u.userkey = "scientist";

  const exp = world.spawn<any>("/obj/machinery/rnd/experimentor", at(2));
  assert.ok(exp instanceof ex.Experimentor);
  exp.isOperational = () => true;
  // Nothing goes wrong in this test
  exp.badThingCoeff = 100;

  // Boosts go to the linked console's techweb: the experimentor finds one within three tiles
  const rdc = world.spawn<any>("/obj/machinery/computer/rdconsole", at(4));
  exp.uiAct(u, "topic", { function: "search" });
  assert.equal(exp.linkedConsole, rdc, "linked");
  const sci = SSresearch.scienceTech;

  // The wrong experiment fails and leaves the item alone
  const scalpel = world.spawn<any>("/obj/item/scalpel/alien", at(0));
  u.putInHands(scalpel);
  exp.attackBy(scalpel, u);
  assert.equal(exp.loadedItem, scalpel, "loaded");
  const right = exp.itemReactions.get(scalpel.type);
  const wrong = right === ex.Scantype.Poke ? ex.Scantype.Irradiate : ex.Scantype.Poke;
  const alienNodes = [...SSresearch.techwebBoostItems.get(scalpel.type)!.keys()];
  assert.ok(alienNodes.every((id) => sci.hiddenNodes.has(id)), "the alien nodes start hidden");
  exp.uiAct(u, "topic", { function: String(wrong), item: scalpel.id });
  assert.ok(alienNodes.every((id) => sci.hiddenNodes.has(id)), "no boost from a failure");
  // Too soon for another go
  exp.uiAct(u, "topic", { function: String(right), item: scalpel.id });
  assert.ok(alienNodes.every((id) => sci.hiddenNodes.has(id)), "cooling down");
  exp.recentlyExperimented = false;
  // The right one reveals the hidden alien research (pickweight over its reveal-only entries)
  if (!exp.loadedItem) {
    exp.loadedItem = scalpel;
    scalpel.forceMove(exp);
  }
  exp.uiAct(u, "topic", { function: String(right), item: scalpel.id });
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
  exp.uiAct(u, "topic", { function: "7", item: relic.id });
  assert.ok(relic.revealed && relic.realProc && relic.name === relic.realName, "revealed");
  assert.ok(!exp.loadedItem, "ejected");
  // A revealed relic does its thing, then needs a rest
  relic.forceMove(u);
  u.putInHands(relic);
  relic.realProc = "flash";
  relic.attackSelf(u);
  assert.ok(relic.cooldown, "used");

  // A failed experiment can't boost anything either way
  exp.recentlyExperimented = false;
  const before = sci.boostedNodes.size;
  const wrench = world.spawn<any>("/obj/item/wrench", at(0));
  u.putInHands(wrench);
  exp.attackBy(wrench, u);
  exp.uiAct(u, "topic", { function: String(exp.itemReactions.get(wrench.type) === ex.Scantype.Heat ? ex.Scantype.Cold : ex.Scantype.Heat), item: wrench.id });
  assert.equal(sci.boostedNodes.size, before);

  // Every item type got a reaction when the machine was built; relics always discover
  assert.equal(exp.itemReactions.get("/obj/item/relic"), ex.Scantype.Discover);
  assert.ok(exp.validItems["/obj/item/stock_parts/manipulator"] === 15, "parts weigh 15 in the transformations");
  assert.ok(!("/obj/item/stock_parts/cell/infinite" in exp.validItems), "banned");
  // RefreshParts adds onto what it had
  const coeff = exp.badThingCoeff;
  exp.refreshParts();
  assert.ok(exp.badThingCoeff > coeff, "it only ever grows");
  // A stale item ref fails the interface check
  exp.recentlyExperimented = false;
  const said: string[] = [];
  const origChat = u.toChat;
  u.toChat = (m: string) => said.push(m);
  const pen = world.spawn<any>("/obj/item/pen", at(0));
  u.putInHands(pen);
  exp.attackBy(pen, u);
  exp.uiAct(u, "topic", { function: "1", item: 0 });
  assert.ok(said.some((m) => m.includes("Interface failure")));
  // A forged discover on something that isn't a relic stops part way: the cooldown never ends
  exp.uiAct(u, "topic", { function: "7", item: pen.id });
  assert.equal(exp.loadedItem, pen, "still inside");
  assert.ok(exp.recentlyExperimented, "stuck");
  u.toChat = origChat;
  // Close shuts the window; the boost data reads the machine's own type, so it never shows
  assert.ok(!exp.uiData().html.includes("Research Boost Data"));
});
