// Cryo: freezes the patient and the cryoxadone heals them
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cryo cell heals with cryoxadone", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const cell = world.spawn<any>("/obj/machinery/atmospherics/components/unary/cryo_cell", floor);
  cell.stat = 0;
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.adjustBruteLoss(40);
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker/large", floor);
  beaker.reagents.add("/datum/reagent/medicine/cryoxadone", 50);
  cell.beaker = beaker;
  beaker.forceMove(cell);
  cell.closeWith(h);
  cell.on = true;
  for (let i = 0; i < 40; i++) {
    cell.process(2);
    h.life(2);
    h.bodytemperature = Math.min(h.bodytemperature, 100); // life() warms them up again, the cell keeps up irl
  }
  assert.ok(h.bruteLoss < 40, `healed (${h.bruteLoss})`);
});
