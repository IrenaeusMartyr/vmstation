// The syndicate bomb (syndicatebomb.dm): timer settings, wrench bolting, and wire defusal
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("syndicate bomb", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  const user = world.spawn<any>("/mob/living/carbon/human", floor);
  const hold = (p: string) => { const old = user.getActiveHeld(); if (old) { user.unequip(old, true); old.qdel(); } const i = world.spawn<any>(p, floor); user.putInHand(i, user.activeHand); return i; };
  const bomb = world.spawn<any>("/obj/machinery/syndicatebomb/training", floor);
  assert.ok(bomb.payload?.isType("/obj/item/bombcore/training"), "loaded with a training core");
  // Timer: clamped to the 90 second minimum
  bomb.uiAct(user, "settimer", { value: 10 });
  assert.equal(bomb.timerSet, 90);
  bomb.uiAct(user, "settimer", { value: 120 });
  assert.equal(bomb.timerSet, 120);
  // Wrench it down, start it
  bomb.attackBy(hold("/obj/item/wrench"), user);
  assert.ok(bomb.anchored);
  bomb.uiAct(user, "start", {});
  assert.ok(bomb.active, "ticking");
  // Open the panel and find the activate wire: cutting it defuses
  bomb.attackBy(hold("/obj/item/screwdriver"), user);
  assert.ok(bomb.openPanel);
  hold("/obj/item/wirecutters");
  const color = bomb.colors[bomb.wireOrder.indexOf("activate")];
  bomb.uiAct(user, "cut", { color });
  assert.equal(bomb.active, false, "defused");
  // Cut the rest and pry out the core
  for (const w of bomb.wireOrder) if (!bomb.cut.has(w)) bomb.uiAct(user, "cut", { color: bomb.colors[bomb.wireOrder.indexOf(w)] });
  bomb.attackBy(hold("/obj/item/crowbar"), user);
  assert.equal(bomb.payload, null, "payload removed");
});

test("the bomb beacon", async () => {
  const { world } = await import("../src/engine/world");
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  const user = world.spawn<any>("/mob/living/carbon/human", floor);
  const beacon = world.spawn<any>("/obj/item/sbeacondrop/bomb", floor);
  assert.equal(beacon.droptype, "/obj/machinery/syndicatebomb", "the typetree sets the payload");
  beacon.attackSelf(user);
  assert.ok(floor.contents.some((c: any) => c.type === "/obj/machinery/syndicatebomb"), "a bomb arrived");
});
