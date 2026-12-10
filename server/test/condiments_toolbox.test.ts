// Condiments and toolbox latches
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("condiments and toolboxes", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("condiment test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const chat: string[] = [];
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = (m: string) => chat.push(m);
  h.doAfter = async () => true;
  h.doMob = async () => true;

  const salt = world.spawn<any>("/obj/item/reagent_containers/food/condiment/saltshaker", at(5, 5));
  assert.equal(salt.name, "salt shaker");
  const burger = world.spawn<any>("/obj/item/reagent_containers/food/snacks/burger/plain", at(5, 5));
  const before = burger.reagents.amount("/datum/reagent/consumable/sodiumchloride");
  salt.afterAttack(burger, h, true);
  assert.ok(burger.reagents.amount("/datum/reagent/consumable/sodiumchloride") > before, "salted");

  // An empty bottle renames itself after what goes in
  const bottle = world.spawn<any>("/obj/item/reagent_containers/food/condiment", at(5, 5));
  assert.equal(bottle.iconState, "emptycondiment");
  bottle.reagents.add("/datum/reagent/consumable/ketchup", 20);
  assert.equal(bottle.name, "ketchup bottle");
  assert.equal(bottle.iconState, "ketchup");

  // Packs tear open over food, and can't be fed to people
  const pack = world.spawn<any>("/obj/item/reagent_containers/food/condiment/pack/ketchup", at(5, 5));
  assert.equal(pack.iconState, "condi_ketchup");
  await pack.attack(h, h);
  assert.equal(pack.reagents.total, 10, "not fed");
  pack.afterAttack(burger, h, true);
  assert.ok(pack.destroyed && burger.reagents.amount("/datum/reagent/consumable/ketchup") > 0, "torn open on the burger");

  // The CondiMaster bottles condiments instead of making pills
  const cm = world.spawn<any>("/obj/machinery/chem_master/condimaster", at(8, 8));
  cm.reagents.add("/datum/reagent/water", 30);
  const { prompts } = await import("../src/game/input");
  prompts.text = async () => "Red";
  h.forceMove(at(8, 7));
  await cm.uiAct(h, "createBottle", { many: 0 });
  const made = at(8, 8).contents.find((o: any) => o.isType("/obj/item/reagent_containers/food/condiment"));
  assert.ok(made && made.reagents.amount("/datum/reagent/water") > 0 && made.name === "Red bottle", "a condiment bottle");

  // Toolboxes have a latch
  const tb = world.spawn<any>("/obj/item/storage/toolbox/mechanical", at(5, 5));
  assert.ok(tb.overlays.some((o: any) => o.state.endsWith("_latch")), "latched");
  assert.ok(tb.contents.length > 0, "still filled");
});
