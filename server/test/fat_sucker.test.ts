// The lipid extractor (fat_sucker.dm): draws nutrition out of whoever is inside and turns it into meat
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("the lipid extractor", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("kitchen") && free(t)) ?? world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const fs = world.spawn<any>("/obj/machinery/fat_sucker", here);
  fs.stat = 0;
  fs.poweredEquip = () => true;
  const cook = world.spawn<any>("/mob/living/carbon/human", here);
  cook.toChat = () => {};
  const fatso = world.spawn<any>("/mob/living/carbon/human", here);
  const said: string[] = [];
  fatso.toChat = (m: string) => said.push(m);

  // It starts closed; open it, then close it on the man standing in it
  assert.ok(!fs.stateOpen);
  fs.attackHand(cook);
  assert.ok(fs.stateOpen, "opened");
  fatso.nutrition = 300;
  fs.attackHand(cook);
  assert.ok(fs.occupant === cook || fs.occupant === fatso, "someone was shut in");
  // put the right one in
  fs.openMachine();
  cook.forceMove(world.turfAt(here.x, here.y + 1, here.z) ?? here);
  fs.closeMachine(cook);
  assert.equal(fs.occupant, fatso);
  fs.startExtracting();
  assert.ok(!fs.processing, "not fat enough");

  fatso.nutrition = 700;
  fs.startExtracting();
  assert.ok(fs.processing, "extracting");
  // the kitchen locks the hatch; a stranger can't
  const lock = world.spawn<any>("/obj/item/card/id", here);
  lock.access = [28];
  cook.getAccess = () => [28];
  assert.ok(fs.altClick(cook));
  assert.equal(fs.freeExit, false, "hatch locked");
  fs.attackHand(cook);
  assert.equal(fs.occupant, fatso, "the hatch won't open");

  for (let i = 0; i < 40 && fs.processing; i++) fs.process(2);
  assert.ok(!fs.processing, "stopped at the threshold");
  assert.equal(fs.occupant, null, "and let them out");
  assert.ok(fatso.nutrition <= 150, `drained to ${fatso.nutrition}`);
  const slabs = here.contents.filter((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/meat/slab/human"));
  assert.ok(slabs.length >= 5, `meat (${slabs.length})`);
  assert.ok(fatso.held.some((i: any) => i?.isType("/obj/item/reagent_containers/food/snacks/cookie")), "a cookie for the effort");

  // The emag lowers the thresholds
  fs.emagAct(cook);
  assert.equal(fs.startAt, 100);
  assert.equal(fs.stopAt, 0);
});
