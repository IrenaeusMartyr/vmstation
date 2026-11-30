// Foam dispensers, folding chairs, shooting targets and cardboard cutouts
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("oddments", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { dragDrop } = await import("../src/game/click");
  await bootGame();
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isType("/obj/structure/chair"))) { here = t; break; }
  }
  const user = world.spawn<any>("/mob/living/carbon/human", here);
  // Foam dispenser
  const slip = world.spawn<any>("/obj/machinery/ai_slipper", here);
  slip.allowed = () => true;
  const uses = slip.uses;
  slip.attackAI(user);
  assert.equal(slip.uses, uses - 1);
  assert.ok(here.contents.some((c: any) => c.isType("/obj/effect/particle_effect/foam")), "foam");
  slip.attackAI(user);
  assert.equal(slip.uses, uses - 1, "cooling down");
  // Fold a chair up and set it back down
  const chair = world.spawn<any>("/obj/structure/chair", here);
  dragDrop(user, chair, user);
  assert.ok(chair.destroyed);
  const item = user.held.find((h: any) => h?.isType("/obj/item/chair"));
  assert.ok(item, "carrying the chair");
  item.attackSelf(user);
  assert.ok(item.destroyed && here.contents.some((c: any) => c.isType("/obj/structure/chair")), "set back down");
  // A target on a stake
  const stake = world.spawn<any>("/obj/structure/target_stake", here);
  const target = world.spawn<any>("/obj/item/target", here);
  user.putInHands(target);
  stake.attackBy(target, user);
  assert.equal(stake.target, target);
  const shot = world.spawn<any>("/obj/item/projectile/beam/laser", null);
  shot.original = target;
  target.bulletAct(shot);
  assert.equal(target.holes.length, 1, "scorched");
  // A cardboard cutout pushed over
  const cut = world.spawn<any>("/obj/item/cardboard_cutout", here);
  user.intent = "harm";
  cut.attackHand(user);
  assert.ok(cut.pushedOver && cut.iconState === "cutout_pushed_over");
});
