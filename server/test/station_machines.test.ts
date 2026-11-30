// Station machines: buttons, rechargers, the chem heater, the grinder
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("station machines", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const u = world.spawn<any>("/mob/living/carbon/human", floor);
  u.hasUnlimitedAccess = () => true;
  // Button -> shutters
  const pod = world.spawn<any>("/obj/machinery/door/poddoor/shutters", floor.getStep(1) ?? floor);
  pod.mapId = "testshutters";
  const btn = world.spawn<any>("/obj/machinery/button/door", floor);
  btn.mapId = "testshutters";
  btn.stat = 0;
  const wasDense = pod.density;
  btn.attackHand(u);
  await new Promise((r) => setTimeout(r, 1500));
  assert.notEqual(pod.density, wasDense, "button toggled the shutters");
  // Recharger
  const gun = world.spawn<any>("/obj/item/gun/energy/laser", floor);
  gun.cell.charge = 0;
  const rc = world.spawn<any>("/obj/machinery/recharger", floor);
  rc.stat = 0;
  u.putInHand(gun, u.activeHand);
  rc.attackBy(gun, u);
  for (let i = 0; i < 5; i++) rc.process(2);
  assert.ok(gun.cell.charge > 0, "recharging");
  // Chem heater
  const heater = world.spawn<any>("/obj/machinery/chem_heater", floor);
  heater.stat = 0;
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", floor);
  beaker.reagents.add("/datum/reagent/water", 10);
  u.putInHand(beaker, u.activeHand);
  heater.attackBy(beaker, u);
  heater.on = true;
  heater.targetTemperature = 400;
  for (let i = 0; i < 10; i++) heater.process(2);
  assert.ok(beaker.reagents.temperature > 350, `heated to ${beaker.reagents.temperature}`);
  // Grinder
  const gr = world.spawn<any>("/obj/machinery/reagentgrinder", floor);
  gr.stat = 0;
  const b2 = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", floor);
  u.putInHand(b2, u.activeHand);
  gr.attackBy(b2, u);
  const sheet = world.spawn<any>("/obj/item/stack/sheet/mineral/plasma", floor);
  u.putInHand(sheet, u.activeHand);
  gr.attackBy(sheet, u);
  gr.attackHand(u);
  assert.ok(b2.reagents.has("/datum/reagent/toxin/plasma"), "ground plasma");
});
