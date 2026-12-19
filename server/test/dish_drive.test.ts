// The dish drive (dish_drive.dm): stores dishes, vacuums them up, and beams the disposable ones into a bin
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("the dish drive stores, vacuums and disposes of dishes", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const lvl = world.level(world.stationZ)!;
  // a run of five free floor tiles in a row
  const here: any = lvl.turfs.find((t: any) => t && t.area.type.includes("hallway") && [0, 1, 2, 3, 4].every((d) => free(world.turfAt(t.x + d, t.y, t.z))));
  const at = (d: number) => world.turfAt(here.x + d, here.y, here.z)!;
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  const dd = world.spawn<any>("/obj/machinery/dish_drive", here);
  dd.stat = 0;

  // Putting a plate in by hand, refusing a toolbox, taking the last one out
  const plate = world.spawn<any>("/obj/item/trash/plate", here);
  h.putInActiveHand(plate);
  await dd.attackBy(plate, h);
  assert.equal(plate.loc, dd, "beamed in");
  const box = world.spawn<any>("/obj/item/storage/toolbox", here);
  h.putInActiveHand(box);
  await dd.attackBy(box, h);
  assert.notEqual(box.loc, dd);
  h.dropItem?.(box) ?? box.forceMove(here);
  dd.attackHand(h);
  assert.ok(h.held.includes(plate), "taken back out");
  plate.forceMove(dd);

  // No bin: a manual flush buzzes
  dd.doTheDishes(true);
  assert.equal(plate.loc, dd, "nowhere to put it");

  // Suction: an adjacent shard is beamed up, a far one creeps closer, a full glass stays
  const shard = world.spawn<any>("/obj/item/shard", at(1));
  const far = world.spawn<any>("/obj/item/trash/tray", at(3));
  const glass = world.spawn<any>("/obj/item/reagent_containers/food/drinks/drinkingglass", at(1));
  glass.reagents.add("/datum/reagent/water", 10);
  dd.timeSinceDishes = Infinity;
  dd.process(2);
  assert.equal(shard.loc, dd, "vacuumed");
  assert.equal(far.loc, at(2), "pulled one step closer");
  assert.equal(glass.loc, at(1), "still has a drink in it");

  // A bin in view gets the disposables; the fork stays
  const fork = world.spawn<any>("/obj/item/kitchen/fork", dd);
  const bin = world.spawn<any>("/obj/machinery/disposal/bin", at(4));
  dd.timeSinceDishes = 0;
  dd.doTheDishes();
  assert.equal(plate.loc, bin, "plate disposed");
  assert.equal(shard.loc, bin, "shard disposed");
  assert.equal(fork.loc, dd, "forks are kept");
  assert.ok(dd.timeSinceDishes >= 600, "next flush in a minute");
});
