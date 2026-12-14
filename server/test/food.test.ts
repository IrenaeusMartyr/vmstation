// Food and drinks (food/snacks.dm, customizables.dm, drinks.dm, bottle.dm, drinkingglass.dm, the personal crafting
// component): eating by fullness and the trash left in hand, slicing on a table, custom burgers and sandwiches, the
// bowl's soup, tablecrafting taking the parts' reagents, glass smashing into a broken bottle, a bottle over the head,
// the drinking glass dressed as its drink, the monkey cube and the stacked pancakes
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("food and drinks", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  const { personalCrafting, craftingRecipes } = await import("../src/game/crafting/personal_crafting");
  await bootGame();
  const lvl = world.loadSpaceLevel("food test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const H = world.spawn<any>("/mob/living/carbon/human", at(2, 2));
  const chat: string[] = [];
  H.toChat = (m: string) => chat.push(m);
  const { defaultPreferences } = await import("../src/net/player");
  H.doAfter = async () => true;
  H.doMob = async () => true;
  H.client = new Proxy({ mob: H, userkey: "cook", prefs: defaultPreferences("stub"), toChat: (m: string) => chat.push(m), isAfk: () => false, openWindow() {} }, { get: (t: any, k) => (k in t ? t[k] : () => {}) });

  // ---- eating: the message by fullness, then the trash in hand ----
  const steak = world.spawn<any>("/obj/item/reagent_containers/food/snacks/meat/steak/plain", at(2, 2));
  steak.eatverb = "chew";
  H.putInHands(steak);
  H.nutrition = 100;
  await steak.attack(H, H);
  assert.ok(chat.some((m) => m.includes("You hungrily chew the steak.")), "hungry by fullness");
  assert.equal(steak.bitecount, 1);
  assert.ok(steak.examine(H).includes("steak was bitten by someone!"));
  while (!steak.destroyed) await steak.attack(H, H);
  assert.ok(H.held.some((i: any) => i?.isType("/obj/item/trash/plate")), "the plate left in hand");
  // Too full to force any more down
  const burger = world.spawn<any>("/obj/item/reagent_containers/food/snacks/burger/plain", at(2, 2));
  H.nutrition = 700;
  assert.equal(await burger.attack(H, H), false);
  assert.ok(chat.some((m) => m.includes("You cannot force any more of the")));
  H.nutrition = 300;
  // attack_self does nothing
  const before = burger.bitecount;
  burger.attackSelf(H);
  assert.equal(burger.bitecount, before);

  // ---- slicing: on a table with an accurate knife, every slice with its share ----
  world.spawn("/obj/structure/table", at(4, 4));
  const pizza = world.spawn<any>("/obj/item/reagent_containers/food/snacks/pizza/margherita", at(4, 4));
  const total = pizza.reagents.total;
  const knife = world.spawn<any>("/obj/item/kitchen/knife", at(2, 2));
  for (const i of H.held) if (i) H.dropItemToGround(i);
  H.putInHands(knife);
  assert.equal(pizza.attackBy(knife, H), true);
  const slices = at(4, 4).contents.filter((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/pizzaslice/margherita"));
  assert.equal(slices.length, 6);
  assert.ok(Math.abs(slices[0].reagents.total - total / 6) < 0.01);
  // Not on the floor
  const pizza2 = world.spawn<any>("/obj/item/reagent_containers/food/snacks/pizza/margherita", at(6, 6));
  assert.equal(pizza2.attackBy(knife, H), false);
  assert.ok(chat.includes("<span class='warning'>You cannot slice pizza margherita here! You need a table or at least a tray.</span>"));

  // ---- custom food: a bun filled with a steak, named for it ----
  const bun = world.spawn<any>("/obj/item/reagent_containers/food/snacks/bun", at(2, 2));
  const steak2 = world.spawn<any>("/obj/item/reagent_containers/food/snacks/meat/steak/plain", at(2, 2));
  H.dropItemToGround(knife);
  H.putInHands(steak2);
  bun.attackBy(steak2, H);
  const custom = at(2, 2).contents.find((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/customizable/burger"));
  assert.ok(custom && bun.destroyed, "the bun became a custom burger");
  assert.equal(custom.name, "steak burger");
  assert.equal(custom.ingredients.length, 1);
  assert.ok(custom.examine(H).some((l: string) => l.includes("It contains steak, making a small-sized burger.")));
  // A sandwich finished with a second slice of bread
  const slice1 = world.spawn<any>("/obj/item/reagent_containers/food/snacks/breadslice/plain", at(2, 2));
  const cheese = world.spawn<any>("/obj/item/reagent_containers/food/snacks/cheesewedge", at(2, 2));
  H.putInHands(cheese);
  slice1.attackBy(cheese, H);
  const sandwich = at(2, 2).contents.find((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/customizable/sandwich"));
  assert.ok(sandwich);
  const slice2 = world.spawn<any>("/obj/item/reagent_containers/food/snacks/breadslice/plain", at(2, 2));
  H.putInHands(slice2);
  sandwich.attackBy(slice2, H);
  assert.equal(sandwich.name, `${cheese.name} sandwich`);
  assert.ok(slice2.destroyed && sandwich.finished);

  // ---- the bowl: water makes it a soup ----
  const bowl = world.spawn<any>("/obj/item/reagent_containers/glass/bowl", at(2, 2));
  bowl.reagents.add("/datum/reagent/water", 10);
  const carrot = world.spawn<any>("/obj/item/reagent_containers/food/snacks/grown/carrot", at(2, 2));
  H.putInHands(carrot);
  bowl.attackBy(carrot, H);
  const soup = at(2, 2).contents.find((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/customizable/soup"));
  assert.ok(soup && bowl.destroyed);
  assert.ok(soup.reagents.has("/datum/reagent/water"), "the bowl's water came along");

  // ---- tablecrafting: the burger takes its parts' reagents and keeps none of them ----
  for (const i of H.held) if (i) H.dropItemToGround(i);
  for (const c of [...at(2, 2).contents]) if (c.isType("/obj/item")) c.qdel();
  const s3 = world.spawn<any>("/obj/item/reagent_containers/food/snacks/meat/steak/plain", at(2, 2));
  const b3 = world.spawn<any>("/obj/item/reagent_containers/food/snacks/bun", at(2, 2));
  s3.reagents.add("/datum/reagent/medicine/omnizine", 3);
  const R = craftingRecipes().find((r) => r.type === "/datum/crafting_recipe/food/burger")!;
  const C = personalCrafting(H)!;
  R.time = 0;
  const fail = await C.constructItem(H, R);
  assert.equal(fail, null, "made");
  const made = at(2, 2).contents.find((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/burger/plain"));
  assert.ok(made && s3.destroyed && b3.destroyed);
  assert.ok(made.reagents.has("/datum/reagent/medicine/omnizine"), "the steak's reagents went in");
  assert.equal(made.contents.length, 0, "no real parts kept");
  // The menu: Weaponry first, Foods with its subcategories
  C.uiAct(H, "forwardCat", {});
  assert.equal(C.uiData(H).category, "Robots");
  for (let i = 0; i < 3; i++) C.uiAct(H, "forwardCat", {});
  const food = C.uiData(H);
  assert.equal(food.category, "Foods");
  assert.equal(food.subcategory, "Breads");
  assert.equal(food.prev_subcat, "Spaghettis");

  // ---- glass: a thrown glass of nothing smashes into a broken one ----
  const dglass = world.spawn<any>("/obj/item/reagent_containers/food/drinks/drinkingglass", at(8, 8));
  dglass.reagents.add("/datum/reagent/consumable/ethanol/vodka", 10);
  assert.equal(dglass.name, "glass of vodka", "dressed as its drink");
  dglass.smash(at(8, 8), null, false);
  const broken = at(8, 8).contents.find((c: any) => c.isType("/obj/item/broken_bottle"));
  assert.ok(dglass.destroyed && broken);
  assert.equal(broken.name, "broken glass of vodka");
  assert.ok(String(broken.icon).startsWith("blended:icons/obj/drinks:"));

  // ---- a bottle over the head ----
  const victim = world.spawn<any>("/mob/living/carbon/human", at(3, 2));
  const bottle = world.spawn<any>("/obj/item/reagent_containers/food/drinks/bottle/vodka", at(2, 2));
  H.putInHands(bottle);
  H.intent = Intent.Harm;
  H.zoneSelected = "head";
  await bottle.attack(victim, H);
  assert.ok(bottle.destroyed, "smashed");
  assert.ok(victim.getBruteLoss() > 0);
  assert.ok(H.held.some((i: any) => i?.isType("/obj/item/broken_bottle")), "the broken bottle left in hand");
  H.intent = Intent.Help;

  // ---- the monkey cube: water expands it ----
  const cube = world.spawn<any>("/obj/item/reagent_containers/food/snacks/monkeycube", at(10, 10));
  cube.expand();
  assert.ok(cube.destroyed && at(10, 10).contents.some((c: any) => c.isType("/mob/living/carbon/monkey")));

  // ---- pancakes stack ----
  const p1 = world.spawn<any>("/obj/item/reagent_containers/food/snacks/pancakes", at(2, 2));
  const p2 = world.spawn<any>("/obj/item/reagent_containers/food/snacks/pancakes", at(2, 2));
  for (const i of H.held) if (i) H.dropItemToGround(i);
  H.putInHands(p2);
  p1.attackBy(p2, H);
  assert.equal(p2.loc, p1);
  p1.updateIcon();
  assert.equal(p1.name, "stack of pancakes");
  assert.ok(p1.examine(H).includes("A stack of fluffy pancakes.") || p1.desc === "A stack of fluffy pancakes.");
});
