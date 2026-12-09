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
  assert.ok(eva.suit && eva.helmet, "stocked");
  eva.stat = 0;
  const h = world.spawn<any>("/mob/living/carbon/human", eva.getTurf().getStep(2) ?? eva.getTurf());
  eva.uiAct(h, "door", {});
  assert.ok(eva.stateOpen);
  const suit = eva.suit;
  eva.uiAct(h, "dispense", { item: "suit" });
  assert.ok(!eva.suit && suit.loc === eva.loc && suit.isType("/obj/item/clothing/suit/space"), "the suit comes out onto its tile");
  // Empty it out and stuff a guy in
  for (const s of ["helmet", "mask", "storage"]) eva.uiAct(h, "dispense", { item: s });
  const victim = world.spawn<any>("/mob/living/carbon/human", eva.getTurf());
  eva.closeMachine(victim);
  assert.equal(victim.loc, eva);
  assert.ok(!eva.uiAct(h, "uv", {}), "the safeties stop it with someone inside");
  // the safety wire cut, the service light comes on and it'll cook
  eva.wires.cut("Safety");
  assert.ok(!eva.safeties);
  assert.ok(eva.uiAct(h, "uv", {}));
  assert.ok(eva.uv && eva.locked);
  for (let i = 0; i < 6; i++) eva.cook();
  assert.ok(victim.getFireLoss() >= 60, `cooked (${victim.getFireLoss()})`);
  assert.ok(eva.stateOpen && !eva.uv && !eva.locked && victim.loc !== eva, "door opens at the end");
});
