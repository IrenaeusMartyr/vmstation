// The E.X.P.E.R.I-MENTOR, techweb boosts and strange objects
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("experimentor", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const ex = await import("../src/game/research/experimentor");
  const rs = await import("../src/game/research/research");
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

  // The wrong experiment fails and leaves the item alone
  const scalpel = world.spawn<any>("/obj/item/scalpel/alien", at(0));
  u.putInHands(scalpel);
  exp.attackBy(scalpel, u);
  assert.equal(exp.loaded, scalpel, "loaded");
  const right = ex.reactionFor(scalpel.type);
  const wrong = right === ex.POKE ? ex.IRRADIATE : ex.POKE;
  exp.uiAct(u, "experiment", { n: wrong });
  assert.ok(!rs.station.boosted.has("alien_bio"), "no boost from a failure");
  // Too soon for another go
  exp.uiAct(u, "experiment", { n: right });
  assert.ok(!rs.station.boosted.has("alien_bio"), "cooling down");
  exp.recentlyExperimented = false;
  // The right one reveals hidden alien research
  if (!exp.loaded) {
    exp.loaded = scalpel;
    scalpel.forceMove(exp);
  }
  exp.uiAct(u, "experiment", { n: right });
  assert.ok(rs.station.boosted.has("alien_bio"), "alien biology boosted");
  const node = rs.boostableNodes("/obj/item/scalpel/alien").find((n: any) => n.id === "alien_bio")!;
  assert.ok(node.hidden && rs.nodeVisible(node), "and now visible on the console");

  // Relics: discovering one gives it a power
  exp.recentlyExperimented = false;
  if (exp.loaded) exp.ejectItem();
  const relic = world.spawn<any>("/obj/item/relic", at(0));
  assert.ok(relic instanceof ex.Relic);
  u.putInHands(relic);
  relic.attackSelf(u);
  assert.ok(!relic.revealed);
  exp.attackBy(relic, u);
  exp.uiAct(u, "experiment", { n: 7 });
  assert.ok(relic.revealed && relic.realProc && relic.name === relic.realName, "revealed");
  assert.ok(!exp.loaded, "ejected");
  // A revealed relic does its thing, then needs a rest
  relic.forceMove(u);
  u.putInHands(relic);
  relic.realProc = "flash";
  relic.attackSelf(u);
  assert.ok(relic.onCooldown, "used");

  // A failed experiment can't boost anything either way
  exp.recentlyExperimented = false;
  const before = rs.station.boosted.size;
  const wrench = world.spawn<any>("/obj/item/wrench", at(0));
  u.putInHands(wrench);
  exp.attackBy(wrench, u);
  exp.uiAct(u, "experiment", { n: ex.reactionFor(wrench.type) === ex.HEAT ? ex.COLD : ex.HEAT });
  assert.equal(rs.station.boosted.size, before);
});
