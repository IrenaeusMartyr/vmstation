// Beekeeping (beekeeping/*.dm, hostile/bees.dm): a premade apiary has a queen, frames and a swarm; resources
// become honeycomb and bees; bees pollinate trays; the unfriendly get stung, the suited can take frames out
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("bees", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const B = await import("../src/game/botany/bees");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const box = world.spawn<any>("/obj/structure/beebox/premade", floor);
  assert.ok(box.queenBee, "queen");
  assert.equal(box.honeyFrames.length, 3);
  assert.equal(box.getMaxHoneycomb(), 30);
  assert.equal(box.bees.size, 1 + 15, "queen and a full swarm");
  box.beeResources = 100;
  box.process();
  assert.equal(box.honeycombs.length, 1, "honeycomb made");
  assert.equal(box.beeResources, 0);

  // a bee pollinates a tray
  const tray = world.spawn<any>("/obj/machinery/hydroponics/constructable", floor);
  tray.myseed = world.spawn<any>("/obj/item/seeds/wheat", tray);
  tray.plantHealth = 1;
  const bee = [...box.bees].find((b: any) => !b.isqueen) as any;
  bee.forceMove(floor);
  bee.pollinate(tray);
  assert.ok(tray.recentBeeVisit, "visited");
  assert.ok(tray.plantHealth > 1, "healthier");
  assert.ok(box.beeResources > 0, "brought home resources");

  // stung without protection
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.toChat = () => {};
  assert.ok(!B.beeFriendly(h));
  box.attackHand(h);
  assert.ok([...box.bees].some((b: any) => b.target === h), "the bees go for them");
  // a beekeeper takes a frame and the comb comes with it
  const keeper = world.spawn<any>("/mob/living/carbon/human", floor);
  keeper.toChat = () => {};
  keeper.equipToSlot(world.spawn<any>("/obj/item/clothing/suit/beekeeper_suit", null), "wear_suit", true);
  keeper.equipToSlot(world.spawn<any>("/obj/item/clothing/head/beekeeper_head", null), "head", true);
  assert.ok(B.beeFriendly(keeper), "suit and hat");
  box.removeFrame(keeper);
  assert.equal(box.honeyFrames.length, 2);
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/item/reagent_containers/honeycomb")), "honeycomb scraped off");
});
