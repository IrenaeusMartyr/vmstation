// Body bags, fences, personal lockers, abandoned crates, the water cooler and the firepit
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("odd structures", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { BodyBag } = await import("../src/game/objects/body_bags");
  const { prompts } = await import("../src/game/input");
  const { handleUIAction } = await import("../src/game/ui");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && free(world.turfAt(t.x + 1, t.y, t.z)));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.toChat = () => {};
  h.doAfter = async () => true;
  h.doMob = async () => true;
  const p: any = new Proxy({ mob: h } as any, { get: (t, k) => (k in t ? t[k] : () => undefined) });

  // Body bags: deploy, zip a body in, label it, fold it back up only when empty
  const folded = world.spawn<any>("/obj/item/bodybag", here);
  h.putInActiveHand(folded);
  const next: any = world.turfAt(here.x + 1, here.y, here.z);
  folded.deploy(h, next);
  const bag: any = next.contents.find((c: any) => c instanceof BodyBag);
  assert.ok(bag && bag.opened, "deployed, unzipped");
  const corpse = world.spawn<any>("/mob/living/carbon/human", next);
  bag.close(h);
  assert.equal(corpse.loc, bag, "zipped in");
  assert.equal(bag.density, false, "you can walk over a body bag");
  const pen = world.spawn<any>("/obj/item/pen", here);
  h.putInHands(pen);
  prompts.text = async () => "John Doe";
  h.getActiveHeld = () => pen;
  await bag.attackBy(pen, h);
  delete h.getActiveHeld;
  pen.qdel();
  assert.equal(bag.name, "body bag - John Doe");
  bag.mouseDragTo(h, h);
  assert.ok(!bag.destroyed, "won't fold with someone inside");
  bag.open(h);
  corpse.forceMove(here);
  bag.close(h);
  bag.mouseDragTo(h, h);
  assert.ok(bag.destroyed && h.held.includes(folded), "folded back into the same bag");

  // Fences: two cuts make a walk-through hole
  const fence = world.spawn<any>("/obj/structure/fence", world.turfAt(here.x + 1, here.y, here.z));
  const cutters = world.spawn<any>("/obj/item/wirecutters", here);
  fence.attackBy(cutters, h);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(fence.holeSize, 1);
  assert.ok(fence.climbable && fence.density, "climb through");
  fence.attackBy(cutters, h);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(fence.density, false, "walk through");

  // A personal locker belongs to the first ID swiped
  const locker = world.spawn<any>("/obj/structure/closet/secure_closet/personal", here);
  const id = { registeredName: "Alice", getId() { return this; }, isType: () => false } as any;
  const was = locker.locked;
  locker.attackBy(id, h);
  assert.equal(locker.registeredName, "Alice");
  assert.equal(locker.locked, !was);

  // An abandoned crate: the right code opens it, wrong guesses count down
  const crate = world.spawn<any>("/obj/structure/closet/crate/secure/loot", world.turfAt(here.x + 1, here.y, here.z));
  assert.equal(crate.code.length, 4);
  assert.equal(new Set(crate.code).size, 4, "unique digits");
  const wrong = crate.code.split("").reverse().join("");
  if (wrong !== crate.code) {
    crate.tryCode(h, wrong);
    assert.equal(crate.attempts, 9);
  }
  crate.tryCode(h, crate.code);
  assert.equal(crate.locked, false, "unlocked");

  // Water cooler cups
  const cooler = world.spawn<any>("/obj/structure/reagent_dispensers/water_cooler", here);
  const out = { handled: false };
  for (const i of h.held) if (i) h.dropItem(i);
  world.events.emit("preAttackHand", cooler, h, out);
  assert.ok(out.handled && h.held.some((i: any) => i?.isType("/obj/item/reagent_containers/food/drinks/sillycup")), "a paper cup");
  assert.equal(cooler.paperCups, 24);

  // The firepit: Initialize() toggles it, so it starts out cold, and touching a cold one does nothing
  const pit = world.spawn<any>("/obj/structure/firepit", here);
  assert.ok(!pit.active && pit.lightRange === 0 && pit.iconState === "firepit");
  pit.attackHand(h);
  assert.ok(!pit.active);
});
