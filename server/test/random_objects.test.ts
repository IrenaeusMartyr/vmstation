// Map objects that pick what they are when they appear: random bookcases and random vending machines
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("random map objects", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  await bootGame();
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { here = t; break; }
  }
  const shelf = world.spawn<any>("/obj/structure/bookcase/random", here);
  await passTime(100);
  assert.match(shelf.iconState, /^book-\d$/, "a bookcase sprite, not the placeholder");
  const manuals = world.spawn<any>("/obj/structure/bookcase/manuals/engineering", here);
  assert.ok(manuals.contents.length >= 4 && manuals.iconState === "book-5", "stocked with manuals");
  const vend = world.spawn<any>("/obj/machinery/vending/cola/random", here);
  for (let i = 0; i < 20 && !vend.destroyed; i++) {
    Master.tick();
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.ok(vend.destroyed, "the placeholder is gone");
  assert.ok(here.contents.some((c: any) => c.isType("/obj/machinery/vending/cola") && !c.isType("/obj/machinery/vending/cola/random")), "a real cola machine stands there");
  // Bedsheets and wallets
  const sheet = world.spawn<any>("/obj/item/bedsheet/dorms", here);
  for (let i = 0; i < 20 && !sheet.destroyed; i++) {
    Master.tick();
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.ok(sheet.destroyed && here.contents.some((c: any) => c.isType("/obj/item/bedsheet") && !c.isType("/obj/item/bedsheet/dorms")), "a real bedsheet");
  const wallet = world.spawn<any>("/obj/item/storage/wallet/random", here);
  const chip = wallet.contents.find((c: any) => c.isType("/obj/item/holochip"));
  assert.ok(chip && chip.credits >= 5 && chip.credits <= 30, "a little cash");
});
