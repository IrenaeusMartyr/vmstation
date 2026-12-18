// The flight suit (flightsuit.dm): locking, deploying, flying, momentum and landing
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("flight suit", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && t.area.isType("/area/hallway") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (free(t) && [1, 2, 3, 4, 5, 6].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  assert.ok(here);
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  for (const s of ["back", "shoes", "wear_suit", "head"]) if (h.slots[s]) { const i = h.slots[s]; h.unequip(i, true); i.qdel(); }
  const suit = world.spawn<any>("/obj/item/clothing/suit/space/hardsuit/flightsuit/full", here);
  assert.ok(suit.pack?.assembled && suit.shoes, "comes with an assembled pack and shoes");
  h.equipToSlot(suit, "wear_suit", true);
  assert.equal(suit.extendFlightpack(), false, "must lock first");
  suit.toggleHelmet();
  assert.notEqual(h.slots.head, suit.helmet, "helmet needs the lock too");
  assert.ok(suit.lockSuit());
  assert.ok(suit.extendFlightpack() && h.slots.back === suit.pack);
  assert.ok(suit.extendFlightshoes() && h.slots.shoes === suit.shoes);
  assert.equal(suit.unlockSuit(), false, "can't unlock with things deployed");
  const pack = suit.pack;
  assert.ok(pack.enableFlight());
  assert.ok((h.movementType & 2) && suit.shoes.active);
  // Steps build momentum
  for (let i = 0; i < 5; i++) pack.interceptUserMove(4);
  assert.equal(pack.momentumX, 100);
  assert.ok(pack.momentumSpeed >= 1);
  // Drifting carries you
  const x0 = h.x;
  pack.momentumDrift();
  await passTime(0.5);
  const { Master } = await import("../src/controllers/master");
  for (let i = 0; i < 20; i++) Master.tick();
  assert.ok(h.x > x0, "drifted east");
  // Too fast to land safely, then the emergency shutoff
  pack.adjustMomentum(400, 0);
  assert.equal(pack.disableFlight(false), false);
  pack.disableFlight(false);
  assert.ok(!pack.flight && !(h.movementType & 2), "landed");
  // Boost needs flight
  assert.equal(pack.activateBooster(), false);
  suit.retractFlightpack();
  suit.retractFlightshoes();
  assert.ok(suit.unlockSuit());
});
