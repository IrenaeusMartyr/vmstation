// Circuit boards that are set with a screwdriver or in hand (machine_circuitboards.dm, computer_circuitboards.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("switchable circuit boards keep their settings through building and deconstruction", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { deconstructMachine } = await import("../src/game/machinery/construction");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  const sd = world.spawn<any>("/obj/item/screwdriver", here);

  // Thermomachine: freezer <-> heater
  const thermo = world.spawn<any>("/obj/item/circuitboard/machine/thermomachine/freezer", here);
  thermo.attackBy(sd, h);
  assert.equal(thermo.build, "/obj/machinery/atmospherics/components/unary/thermomachine/heater");
  assert.equal(thermo.name, "Heater (Machine Board)");
  thermo.attackBy(sd, h);
  assert.equal(thermo.build, "/obj/machinery/atmospherics/components/unary/thermomachine/freezer");

  // Processor, chem master, R&D console, library console, tesla coil
  const proc = world.spawn<any>("/obj/item/circuitboard/machine/processor", here);
  proc.attackBy(sd, h);
  assert.equal(proc.build, "/obj/machinery/processor/slime");
  const chem = world.spawn<any>("/obj/item/circuitboard/machine/chem_master", here);
  chem.attackBy(sd, h);
  assert.equal(chem.build, "/obj/machinery/chem_master/condimaster");
  assert.equal(chem.name, "CondiMaster 3000 (Machine Board)");
  const rd = world.spawn<any>("/obj/item/circuitboard/computer/rdconsole", here);
  rd.attackBy(sd, h);
  assert.equal(rd.build, "/obj/machinery/computer/rdconsole/robotics");
  const lib = world.spawn<any>("/obj/item/circuitboard/computer/libraryconsole", here);
  lib.attackBy(sd, h);
  assert.equal(lib.build, "/obj/machinery/computer/bookmanagement");
  const tesla = world.spawn<any>("/obj/item/circuitboard/machine/tesla_coil/power", here);
  tesla.attackBy(sd, h);
  assert.equal(tesla.build, "/obj/machinery/power/tesla_coil/research");

  // Smartfridge cycles through its list
  const fridge = world.spawn<any>("/obj/item/circuitboard/machine/smartfridge", here);
  fridge.attackBy(sd, h);
  assert.equal(fridge.build, "/obj/machinery/smartfridge/food");
  assert.ok(fridge.examine(h).some((l: string) => l.includes("set to food")));

  // Department console board cycles departments
  const minor = world.spawn<any>("/obj/item/circuitboard/computer/card/minor", here);
  minor.attackBy(sd, h);
  assert.equal(minor.targetDept, 2);
  assert.ok(said.some((m) => m.includes('"Security"')));

  // Vendor board: a new brand needs that brand's refill canister
  const vend = world.spawn<any>("/obj/item/circuitboard/machine/vendor", here);
  vend.setVendorType("/obj/machinery/vending/cola");
  assert.equal(vend.name, "Robust Softdrinks Vendor (Machine Board)");
  assert.deepEqual(Object.keys(vend.requirements()), ["/obj/item/vending_refill/cola"]);

  // Dish drive board: in hand toggles suction, alt-click toggles transmission, and the machine honours both
  const dish = world.spawn<any>("/obj/item/circuitboard/machine/dish_drive", here);
  h.putInActiveHand(dish);
  dish.attackSelf(h);
  assert.equal(dish.suction, false);
  dish.altClick(h);
  assert.equal(dish.transmit, false);
  const dd = world.spawn<any>("/obj/machinery/dish_drive", here);
  dd.circuit = dish.type;
  dd.circuitState = dish.saveState();
  dd.refreshParts();
  assert.equal(dd.suctionEnabled, false);
  assert.equal(dd.transmitEnabled, false);
  // and deconstructing gives the same board back
  deconstructMachine(dd, h);
  const back = here.contents.find((c: any) => c !== dish && c.isType("/obj/item/circuitboard/machine/dish_drive"));
  assert.ok(back, "board dropped");
  assert.equal(back.suction, false);
  assert.equal(back.transmit, false);
});
