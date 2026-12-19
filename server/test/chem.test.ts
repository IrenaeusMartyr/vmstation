// Mixing chems and drinking them. Bicaridine should heal, beer should get you drunk
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("reactions and metabolism", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Reagents } = await import("../src/game/reagents/holder");
  await bootGame();
  const r = new Reagents(100);
  // Synthflesh: blood + carbon + styptic
  r.add("/datum/reagent/blood", 10);
  r.add("/datum/reagent/carbon", 10);
  r.add("/datum/reagent/medicine/styptic_powder", 10);
  console.log("after mix:", r.describe());
  assert.ok(r.has("/datum/reagent/medicine/synthflesh"), "synthflesh formed");
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor")) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.adjustBruteLoss(30);
  h.reagents.add("/datum/reagent/medicine/bicaridine", 10);
  h.reagents.add("/datum/reagent/consumable/ethanol/beer", 30);
  for (let i = 0; i < 5; i++) h.life(2);
  console.log("brute", h.getBruteLoss(), "drunk", h.drunkenness.toFixed(1), "nutrition", h.nutrition.toFixed(0));
  assert.ok(h.getBruteLoss() < 30, "bicaridine healed");
  assert.ok(h.drunkenness > 0, "beer is beer");
});
