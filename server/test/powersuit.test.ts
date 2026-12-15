// Powersuits: wear the unit, slot modules, deploy, fire the arm cannon off the suit cell, retract
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("powersuit deploys and retracts", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSresearch } = await import("../src/game/research/techweb");
  await bootGame();
  SSresearch.scienceTech.researchNodeId("powersuits", true, false, false);
  assert.ok(SSresearch.scienceTech.researchedDesigns.has("powersuit_unit"), "design unlocked");
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.doAfter = async () => true;
  h.doMob = async () => true;
  const unit = world.spawn<any>("/obj/item/powersuit", floor);
  for (const m of ["armor", "cannon", "servo"]) {
    const mod = world.spawn<any>(`/obj/item/powersuit_module/${m}`, floor);
    h.putInHand(mod, 0);
    unit.attackBy(mod, h);
  }
  assert.equal(unit.modules.length, 3);
  assert.ok(h.equipToSlot(unit, "back", true));
  assert.ok(h.actions.some((a: any) => a.name === "Powersuit Controls"), "worn on the back it has a HUD button");
  await unit.deploy(h);
  assert.ok(unit.deployed, "deployed");
  assert.equal(h.slots.wear_suit?.name, "powersuit chassis");
  assert.ok(h.getArmor("chest", "melee") >= 30, "armor module");
  const res = { blocked: false };
  world.events.emit("tryUnequip", h, h.slots.wear_suit, res);
  assert.ok(res.blocked, "sealed");
  unit.toggleCannon(h);
  assert.equal(h.getActiveHeld()?.name, "arm cannon");
  assert.equal(h.getActiveHeld().cell, unit.cell, "cannon runs off the suit cell");
  unit.process(1);
  unit.retract(h);
  assert.ok(!h.slots.wear_suit && !h.getActiveHeld(), "retracted");
  h.unequip(unit);
  assert.ok(!h.actions.some((a: any) => a.name === "Powersuit Controls"), "and the button goes with the unit");
});
