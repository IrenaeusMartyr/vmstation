// The smart fridge family, the drying rack (smartfridge.dm) and the fermenting barrel (fermenting_barrel.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("smartfridges and the fermenting barrel", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.toChat = () => {};

  // A chemistry fridge takes pills, refuses a toolbox
  const chem = world.spawn<any>("/obj/machinery/smartfridge/chemistry/preloaded", here);
  assert.ok(chem.contents.length >= 19, "preloaded");
  const pill = world.spawn<any>("/obj/item/reagent_containers/pill/epinephrine", here);
  h.putInActiveHand(pill);
  chem.attackBy(pill, h);
  assert.equal(pill.loc, chem, "accepted");
  const box = world.spawn<any>("/obj/item/storage/toolbox", here);
  h.putInActiveHand(box);
  chem.attackBy(box, h);
  assert.notEqual(box.loc, chem, "smartly refused");
  // Vending by name
  chem.uiAct(h, "Release", { name: pill.name, amount: 2 });
  assert.ok(h.held.some((i: any) => i?.name === pill.name), "vended into your hand");

  // The drying rack dries what it can
  const rack = world.spawn<any>("/obj/machinery/smartfridge/drying_rack", here);
  const leather = world.spawn<any>("/obj/item/stack/sheet/wetleather", rack);
  rack.drying = true;
  assert.ok(rack.rackDry(), "dried something");
  assert.ok(leather.destroyed && here.contents.some((c: any) => c.isType("/obj/item/stack/sheet/leather")), "leather");

  // The barrel: an apple becomes cider
  const barrel = world.spawn<any>("/obj/structure/fermenting_barrel", here);
  const apple = world.spawn<any>("/obj/item/reagent_containers/food/snacks/grown/apple", here);
  barrel.makeWine(apple);
  assert.ok(barrel.reagents.get("/datum/reagent/consumable/ethanol/hcider"), "hard cider");
  // and a fruit without a set drink makes fruit wine
  const grapes = world.spawn<any>("/obj/item/reagent_containers/food/snacks/grown/banana", here);
  barrel.makeWine(grapes);
  assert.ok(barrel.reagents.total > 0);
});
