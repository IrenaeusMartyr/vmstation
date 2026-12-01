// Easter: the date, prize eggs, the basket and the rabbits
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("easter", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { easterDate, isEasterTime } = await import("../src/game/easter");
  await bootGame();
  assert.deepEqual(easterDate(2024), { day: 31, month: 3 });
  assert.deepEqual(easterDate(2026), { day: 5, month: 4 });
  assert.ok(isEasterTime(new Date(2026, 3, 4)) && isEasterTime(new Date(2026, 3, 6)) && !isEasterTime(new Date(2026, 3, 8)), "a day either side");

  const lvl = world.loadSpaceLevel("easter test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = () => {};
  const egg = world.spawn<any>("/obj/item/reagent_containers/food/snacks/egg/loaded", at(5, 5));
  assert.ok(egg.containsPrize && egg.iconState.startsWith("egg-"));
  h.putInHands(egg);
  egg.attackSelf(h);
  assert.ok(egg.destroyed, "unwrapped");
  assert.ok(at(5, 5).contents.some((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/chocolateegg")), "chocolate egg");

  const basket = world.spawn<any>("/obj/item/storage/bag/easterbasket", at(5, 5));
  const e2 = world.spawn<any>("/obj/item/reagent_containers/food/snacks/egg", at(5, 5));
  basket.storageInsert(e2, null);
  assert.ok(basket.overlays.some((o: any) => o.state === "basket-egg1"), "one egg showing");

  const rabbit = world.spawn<any>("/mob/living/simple_animal/chicken/rabbit", at(3, 3));
  assert.ok(rabbit.iconState.startsWith("rabbit_"), rabbit.iconState);
});
