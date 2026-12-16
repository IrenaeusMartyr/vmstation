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
  const fit = (id: string) => {
    const mod = world.spawn<any>(`/obj/item/powersuit_module/${id}`, floor);
    h.putInHand(mod, 0);
    unit.attackBy(mod, h);
    return mod;
  };
  for (const id of ["armor", "cannon", "servo", "magnet", "thruster", "medical"]) fit(id);
  assert.equal(unit.modules.length, 6);
  const spare = fit("nanite");
  assert.ok(spare.loc === h && unit.modules.length === 6, "only six fit");
  h.dropItemToGround(spare);
  assert.ok(h.equipToSlot(unit, "back", true));
  assert.ok(h.actions.some((a: any) => a.name === "Powersuit Controls"), "worn on the back it has a HUD button");

  // It goes on over what's worn, and keeps it
  const wear = (path: string, slot: string) => {
    const item = world.spawn<any>(path, floor);
    h.equipToSlot(item, slot, true);
    return item;
  };
  const coat = wear("/obj/item/clothing/suit/toggle/labcoat", "wear_suit");
  const shoes = wear("/obj/item/clothing/shoes/sneakers/black", "shoes");
  const tank = wear("/obj/item/tank/internals/emergency_oxygen", "s_store");
  await unit.deploy(h);
  assert.ok(unit.deployed, "deployed");
  const { chassis, helmet, boots } = unit.parts;
  assert.equal(h.slots.wear_suit?.name, "powersuit chassis");
  assert.equal(h.slots.head, helmet, "the chassis raises its own helmet");
  assert.ok(coat.loc === unit && shoes.loc === unit, "the unit holds the rest");
  assert.equal(h.slots.s_store, tank, "the tank stays to hand");
  const sealed = (item: any) => {
    const res = { blocked: false };
    world.events.emit("tryUnequip", h, item, res);
    return res.blocked;
  };
  assert.ok([chassis, helmet, boots, unit].every(sealed), "sealed");

  // Each module does its part and can be switched off
  assert.ok(h.getArmor("chest", "melee") >= 60, "armor module");
  assert.equal(chassis.slowdown, 0, "servos");
  const { HudType } = await import("../src/game/huds");
  assert.ok(helmet.datahuds.includes(HudType.Medical));
  const drain = unit.drain;
  for (const id of ["armor", "servo", "medical"]) unit.uiAct(h, "module", { id });
  assert.equal(h.getArmor("chest", "melee"), 30);
  assert.ok(chassis.slowdown === 1 && !helmet.datahuds.includes(HudType.Medical));
  assert.equal(unit.drain, drain - 7, "and stops using power");
  unit.uiAct(h, "module", { id: "armor" });
  unit.uiAct(h, "module", { id: "magnet" });
  assert.ok(boots.magpulse && boots.negatesGravity() && boots.slowdown === 2);
  unit.uiAct(h, "module", { id: "thruster" });
  assert.ok(chassis.suitJetpack.on, "thrusters, on the suit's tank");
  unit.uiAct(h, "helmet", {});
  assert.ok(!h.slots.head && helmet.loc === chassis, "the helmet comes down");
  unit.uiAct(h, "helmet", {});
  unit.toggleCannon(h);
  assert.equal(h.getActiveHeld()?.name, "arm cannon");
  assert.equal(h.getActiveHeld().cell, unit.cell, "cannon runs off the suit cell");
  assert.match(unit.uiData().html, /arm cannon module<\/b> <span class='good'>on/);
  unit.process(1);

  // An electromagnetic pulse takes it all down for a while, but not the suit
  unit.empAct(1);
  assert.ok(unit.deployed && unit.drain === 1 && !h.getActiveHeld());
  assert.equal(h.getArmor("chest", "melee"), 30);
  unit.uiAct(h, "module", { id: "servo" });
  assert.equal(chassis.slowdown, 1, "still rebooting");
  assert.ok(!chassis.suitJetpack.on && !boots.magpulse);

  unit.uiAct(h, "retract", {});
  assert.ok(!unit.deployed && chassis.destroyed && !h.slots.head, "retracted");
  assert.ok(h.slots.wear_suit === coat && h.slots.shoes === shoes && h.slots.s_store === tank, "dressed as before");

  // Flat: it opens by itself
  await unit.deploy(h);
  unit.cell.charge = 1;
  unit.process(2);
  assert.ok(!unit.deployed && h.slots.wear_suit === coat);

  h.unequip(unit);
  assert.ok(!h.actions.some((a: any) => a.name === "Powersuit Controls"), "and the button goes with the unit");
});
