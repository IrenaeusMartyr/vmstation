// suit storage units: grab the eva suit, or cook your coworker
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("suit storage units", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SuitStorageUnit } = await import("../src/game/machinery/suit_storage");
  await bootGame();
  const units = [...world.atoms.values()].filter((a) => a instanceof SuitStorageUnit) as any[];
  const eva = units.find((u) => u.isType("/obj/machinery/suit_storage_unit/standard_unit"));
  assert.ok(eva, `box has eva units (${units.length} units)`);
  assert.ok(eva.items.suit && eva.items.helmet, "stocked");
  eva.stat = 0;
  const h = world.spawn<any>("/mob/living/carbon/human", eva.getTurf().getStep(2) ?? eva.getTurf());
  eva.uiAct(h, "door", {});
  assert.ok(eva.stateOpen);
  eva.uiAct(h, "dispense", { slot: "suit" });
  assert.ok(h.held.some((x: any) => x?.isType("/obj/item/clothing/suit/space")), "got the suit");
  // Empty it out and stuff a guy in
  for (const s of ["helmet", "mask", "storage"]) if (eva.items[s]) eva.uiAct(h, "dispense", { slot: s }), h.dropItem(h.getActiveHeld()), h.dropItem(h.getInactiveHeld());
  const victim = world.spawn<any>("/mob/living/carbon/human", eva.getTurf());
  eva.closeMachine(victim);
  assert.equal(victim.loc, eva);
  eva.uiAct(h, "uv", {});
  for (let i = 0; i < 7; i++) eva.cook();
  assert.ok(victim.getFireLoss() >= 50, `cooked (${victim.getFireLoss()})`);
  assert.ok(eva.stateOpen && victim.loc !== eva, "door opens at the end");
});
