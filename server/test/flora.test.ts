// Flora (flora.dm): variant sprites, random potted plants, felling trees
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("flora", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density) { here = t; break; }
  }
  const plant = world.spawn<any>("/obj/item/twohanded/required/kirbyplants/random", here);
  assert.match(plant.iconState, /^(plant-\d\d|applebush)$/, "a real plant, not the placeholder");
  const grass = world.spawn<any>("/obj/structure/flora/ausbushes/fullgrass", here);
  assert.match(grass.iconState, /^fullgrass_[123]$/);
  const rock = world.spawn<any>("/obj/structure/flora/rock", here);
  assert.match(rock.iconState, /^basalt[123]$/);
  // Felling a tree
  const tree = world.spawn<any>("/obj/structure/flora/tree/pine", here);
  assert.match(tree.iconState, /^pine_[123]$/);
  const user = world.spawn<any>("/mob/living/carbon/human", here);
  user.doAfter = async () => true;
  user.doMob = async () => true;
  const axe = world.spawn<any>("/obj/item/hatchet", here);
  tree.attackBy(axe, user);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(tree.destroyed, "felled");
  assert.ok(here.contents.some((c: any) => c.isType("/obj/structure/flora/stump")), "a stump left behind");
  assert.ok(here.contents.filter((c: any) => c.isType("/obj/item/grown/log")).length >= 1, "logs");
});
