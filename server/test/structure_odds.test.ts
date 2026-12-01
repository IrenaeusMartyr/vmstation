// Bar table, trash bin, paper frames, puddle, geyser and plungers
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("bar table, trash bin, paper frames, puddle and geyser", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const spots: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.area.type.includes("hallway") && free(t)).slice(0, 60);
  const h = world.spawn<any>("/mob/living/carbon/human", spots[0]);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  h.doAfter = async () => true;

  // bar table
  const bar = world.spawn<any>("/obj/structure/table/wood/bar", spots[1]);
  let thrown = false;
  h.throwAt = () => (thrown = true);
  bar.crossed(h, null);
  assert.ok(thrown && said.some((m) => m.includes("No climbing on the bar")), "booted");
  thrown = false;
  h.job = "Bartender";
  bar.crossed(h, null);
  assert.ok(!thrown, "bar staff may");
  h.job = null;

  // trash bin
  const bin = world.spawn<any>("/obj/structure/closet/crate/bin", spots[2]);
  const junk = world.spawn<any>("/obj/item/trash/chips", bin);
  const bag = world.spawn<any>("/obj/item/storage/bag/trash", spots[2]);
  bin.attackBy(bag, h);
  assert.equal(junk.loc, bag, "emptied into the bag");

  // paper frame
  const frame = world.spawn<any>("/obj/structure/window/paperframe", spots[3]);
  h.intent = "harm";
  frame.attackHand(h);
  assert.ok(frame.objIntegrity < frame.maxIntegrity, "torn");
  assert.equal(frame.opacity, false, "you can see through the hole");
  h.intent = "help";
  const paper = world.spawn<any>("/obj/item/paper", spots[3]);
  await frame.attackBy(paper, h);
  assert.equal(frame.objIntegrity, frame.maxIntegrity, "patched");
  assert.equal(frame.opacity, true);
  const lighter = world.spawn<any>("/obj/item/lighter", spots[3]);
  lighter.heat = 1500;
  await frame.attackBy(lighter, h);
  await new Promise((r) => setTimeout(r, 2500));
  assert.ok(frame.destroyed, "burnt down");

  // puddle
  const puddle = world.spawn<any>("/obj/structure/sink/puddle", spots[4]);
  puddle.attackHand(h);
  assert.equal(puddle.iconState, "puddle-splash");

  // geyser
  const geyser = world.spawn<any>("/obj/structure/geyser", spots[5]);
  const weak = world.spawn<any>("/obj/item/plunger", spots[5]);
  await geyser.plungerAct(weak, h);
  assert.ok(!geyser.activated, "too weak");
  const strong = world.spawn<any>("/obj/item/plunger/reinforced", spots[5]);
  await geyser.plungerAct(strong, h);
  assert.ok(geyser.activated);
  assert.equal(geyser.reagents.total, 50);
  geyser.process(); geyser.process();
  assert.equal(geyser.reagents.total, 52, "keeps filling");
});
