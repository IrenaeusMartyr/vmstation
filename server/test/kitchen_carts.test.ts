// The ice cream vat, its cones, the creamatorium and the food cart
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("kitchen carts", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const carts = await import("../src/game/kitchen/carts");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const u = world.spawn<any>("/mob/living/carbon/human", at(0));
  u.client = stub();
  u.userkey = "chef";

  // The vat: a cone, a scoop of strawberry
  const vat = world.spawn<any>("/obj/machinery/icecream_vat", at(1));
  assert.ok(vat instanceof carts.IceCreamVat);
  assert.equal(vat.reagents.amount("/datum/reagent/consumable/milk"), 6, "starts stocked");
  vat.uiAct(u, "cone", { n: 6 });
  const cone = at(1).contents.find((c: any) => c instanceof carts.IceCreamCone);
  assert.ok(cone && cone.iconState === "icecream_cone_waffle", "a waffle cone");
  vat.uiAct(u, "select", { n: 3 });
  vat.attackBy(cone, u);
  assert.ok(cone.iceCreamed && cone.name === "strawberry icecream", "strawberry");
  assert.ok(cone.reagents.has("/datum/reagent/consumable/berryjuice"));
  assert.equal(vat.products[3], 4, "one scoop gone");
  // Making more uses ingredients
  vat.uiAct(u, "make", { n: 1, amount: 1 });
  assert.equal(vat.products[1], 6, "more vanilla");
  assert.equal(vat.reagents.amount("/datum/reagent/consumable/milk"), 3);
  vat.uiAct(u, "make", { n: 1, amount: 5 });
  assert.equal(vat.products[1], 6, "not enough for five more");
  // Custom ice cream takes its flavour from the beaker
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", at(0));
  beaker.reagents.add("/datum/reagent/consumable/orangejuice", 10);
  u.putInHands(beaker);
  vat.attackBy(beaker, u);
  assert.equal(vat.beaker, beaker, "beaker loaded");
  vat.uiAct(u, "select", { n: 5 });
  const cone2 = world.spawn<any>("/obj/item/reagent_containers/food/snacks/icecream", at(1)).setConeType("chocolate");
  vat.attackBy(cone2, u);
  assert.ok(/juice icecream/i.test(cone2.name), `custom flavour (${cone2.name})`);

  // The creamatorium
  const cream = world.spawn<any>("/obj/structure/bodycontainer/crematorium/creamatorium", at(3));
  assert.ok(cream instanceof carts.Creamatorium);
  const victim = world.spawn<any>("/mob/living/carbon/monkey", cream);
  victim.name = "Bubbles";
  cream.isOpen = false;
  cream.cremate(u);
  assert.ok(cream.contents.some((c: any) => c instanceof carts.IceCreamCone && c.name === "Bubbles icecream"), "you horrible people");

  // The food cart: glasses from a sheet, food in and out, drinks poured
  const cart = world.spawn<any>("/obj/machinery/food_cart", at(2));
  assert.ok(cart instanceof carts.FoodCart);
  const glass = world.spawn<any>("/obj/item/stack/sheet/glass", at(2), { amount: 2 });
  cart.attackBy(glass, u);
  assert.equal(cart.glasses, 4);
  const donut = world.spawn<any>("/obj/item/reagent_containers/food/snacks/donut", at(0));
  u.putInHands(donut);
  cart.attackBy(donut, u);
  assert.equal(donut.loc, cart, "stored");
  assert.ok((cart.uiData().html as string).includes(donut.name));
  cart.uiAct(u, "dispense", { name: donut.name });
  assert.equal(donut.loc, at(2), "dispensed");
  cart.reagents.add("/datum/reagent/consumable/orangejuice", 30);
  cart.uiAct(u, "mix", { path: "/datum/reagent/consumable/orangejuice" });
  assert.equal(cart.mixer.reagents.amount("/datum/reagent/consumable/orangejuice"), 10, "into the mixer");
  cart.uiAct(u, "pour", { path: "/datum/reagent/consumable/orangejuice" });
  const poured = at(2).contents.find((c: any) => c.isType("/obj/item/reagent_containers/food/drinks/drinkingglass"));
  assert.ok(poured && poured.reagents.amount("/datum/reagent/consumable/orangejuice") === 10, "a glass of juice");
  assert.equal(cart.glasses, 3);
});
