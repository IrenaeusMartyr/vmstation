// Matches, digging sand and reinforced floors
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("matches, sand and reinforced floors", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { meleeAttackChain } = await import("../src/game/click");
  await bootGame();
  const lvl = world.loadSpaceLevel("floor test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = () => {};
  h.doAfter = async () => true;
  const click = { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 } as any;

  // A match struck on its box lights a cigarette, then burns out
  const box = world.spawn<any>("/obj/item/storage/box/matches", at(5, 5));
  assert.ok(box.contents.length > 0, "box of matches");
  const match = box.contents[0];
  match.forceMove(at(5, 5));
  h.putInHands(match);
  box.attackBy(match, h);
  assert.ok(match.lit && match.iconState === "match_lit", "struck");
  const cig = world.spawn<any>("/obj/item/clothing/mask/cigarette", at(5, 5));
  h.equipToSlot(cig, "wear_mask", true);
  h.intent = "help";
  await match.attack(h, h);
  assert.ok(cig.lit, "cigarette lit");
  for (let i = 0; i < 6; i++) match.process();
  assert.ok(match.burnt && !match.lit && match.iconState === "match_burnt", "burnt out");

  // Digging asteroid sand
  world.changeTurf(at(8, 8), "/turf/open/floor/plating/asteroid");
  const sand = at(8, 8);
  const shovel = world.spawn<any>("/obj/item/shovel", at(5, 5));
  h.dropItem(match);
  h.putInHands(shovel);
  meleeAttackChain(shovel, h, sand, click);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(sand.dug, "dug");
  const pile = sand.contents.find((o: any) => o.isType("/obj/item/stack/ore/glass"));
  assert.equal(pile?.amount, 5, "a pile of sand");
  assert.ok(!sand.canDig(null), "only once");

  // Reinforced floor: no prying, wrench the rods out
  world.changeTurf(at(10, 10), "/turf/open/floor/engine");
  const rf = at(10, 10);
  const cb = world.spawn<any>("/obj/item/crowbar", at(5, 5));
  meleeAttackChain(cb, h, rf, click);
  assert.ok(world.turfAt(10, 10, lvl.z)!.isType("/turf/open/floor/engine"), "crowbar does nothing");
  const wr = world.spawn<any>("/obj/item/wrench", at(5, 5));
  meleeAttackChain(wr, h, rf, click);
  await new Promise((r) => setTimeout(r, 10));
  const after = world.turfAt(10, 10, lvl.z)!;
  assert.ok(after.isType("/turf/open/floor/plating") && !after.isType("/turf/open/floor/engine"), "back to plating");
  assert.equal((after.contents.find((o: any) => o.isType("/obj/item/stack/rods")) as any)?.amount, 2, "two rods back");
});
