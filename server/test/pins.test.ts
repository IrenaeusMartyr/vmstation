// firing pins: mindshield pins need a mindshield
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("firing pins", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const gun = world.spawn<any>("/obj/item/gun/energy/laser", floor);
  const r1 = { blocked: false };
  world.events.emit("gunTrigger", gun, h, r1);
  assert.ok(!r1.blocked, "standard pin fires");
  const pin = world.spawn<any>("/obj/item/firing_pin/implant/mindshield", floor);
  const gun2 = world.spawn<any>("/obj/item/gun/energy/laser", floor);
  h.putInHand(pin, h.activeHand);
  pin.afterAttack(gun2, h, true); // already has a pin, refused
  assert.ok(!pin.destroyed);
  h.traits.add(Trait.Mindshield);
  const r2 = { blocked: false };
  world.events.emit("gunTrigger", gun2, h, r2);
  assert.ok(!r2.blocked);
});
