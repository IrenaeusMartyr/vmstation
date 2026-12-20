// Station machines: buttons, rechargers, the chem heater, the grinder
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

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
  btn.device.mapId = "testshutters";
  btn.stat = 0;
  const wasDense = pod.density;
  btn.attackHand(u);
  await passTime(1500);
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
  assert.equal(heater.beaker, beaker, "loaded");
  await heater.uiAct(u, "temperature", { target: 400 });
  await heater.uiAct(u, "power", {});
  assert.ok(heater.on, "switched on");
  for (let i = 0; i < 40; i++) heater.process(2);
  assert.ok(beaker.reagents.chemTemp > 350, `heated to ${beaker.reagents.chemTemp}`);
  // Grinder: comes with a large beaker; a sheet of plasma ground into it
  const gr = world.spawn<any>("/obj/machinery/reagentgrinder", floor);
  gr.stat = 0;
  assert.ok(gr.beaker?.isType("/obj/item/reagent_containers/glass/beaker/large"), "its own beaker");
  const built = world.spawn<any>("/obj/machinery/reagentgrinder/constructed", floor);
  assert.equal(built.beaker, null, "a built one has none");
  const sheet = world.spawn<any>("/obj/item/stack/sheet/mineral/plasma", floor);
  u.dropItem(u.getActiveHeld());
  u.putInHand(sheet, u.activeHand);
  gr.attackBy(sheet, u);
  assert.ok(gr.holdingitems.includes(sheet), "loaded the sheet");
  gr.grind(u);
  assert.ok(gr.operating, "operating");
  assert.ok(gr.beaker.reagents.has("/datum/reagent/toxin/plasma"), "ground plasma");
  assert.equal(gr.holdingitems.length, 0);
  // Milk mixed into butter
  gr.operating = false;
  gr.beaker.reagents.clear();
  gr.beaker.reagents.add("/datum/reagent/consumable/milk", 31);
  gr.beaker.reagents.add("/datum/reagent/consumable/eggyolk", 5);
  gr.mixComplete();
  assert.equal(floor.contents.filter((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/butter")).length, 2, "two butter");
  assert.equal(gr.beaker.reagents.amount("/datum/reagent/consumable/milk"), 1);
  assert.equal(gr.beaker.reagents.amount("/datum/reagent/consumable/mayonnaise"), 5, "mayonnaise");
});
