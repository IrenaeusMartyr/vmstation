// Bees pollinate nearby trays and make honeycomb
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("bees", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSbees } = await import("../src/game/botany/bees");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const box = world.spawn<any>("/obj/structure/beebox/premade", floor);
  const tray = world.spawn<any>("/obj/machinery/hydroponics/constructable", floor);
  tray.myseed = world.spawn<any>("/obj/item/seeds/wheat", tray);
  for (let i = 0; i < 40; i++) SSbees.fire();
  assert.ok(tray.pollinated, "pollinated");
  assert.ok(box.honeycombs > 0, "honey");
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  box.attackHand(h);
  assert.ok(h.toxLoss > 0, "stung without a suit");
});
