// Special reactions: potassium + water goes boom, flour + water makes dough, smoke powder smokes
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("special reactions", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const bowl = world.spawn<any>("/obj/item/reagent_containers/glass/beaker/large", floor);
  bowl.reagents.add("/datum/reagent/consumable/flour", 15);
  bowl.reagents.add("/datum/reagent/water", 10);
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/dough")), "dough");
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  const bomb = world.spawn<any>("/obj/item/reagent_containers/glass/beaker/large", floor);
  bomb.reagents.add("/datum/reagent/potassium", 50);
  bomb.reagents.add("/datum/reagent/water", 50);
  assert.ok(victim.getBruteLoss() > 0 || victim.destroyed, "kaboom hurt someone");
});
