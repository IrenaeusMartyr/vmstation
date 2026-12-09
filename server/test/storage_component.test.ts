// The storage component against storage.dm, concrete/stack.dm, bags.dm and clothing.dm: gathering bags picking up
// what they're used on (everything, one kind, or one at a time, switched with their button), quick emptying with
// the contents scattered, who is told what went in (and "on" a tray), the nodrop and same-size refusals, dragging
// the held item onto a bag, boxes no longer opening when used in hand, EMPs reaching the contents, a bag in a pocket
// coming out into the hand, the mining satchel merging ore stacks up to fifty and scooping what its wearer walks
// over, the numbered storage boxes, the trash bag filling up, and the pocket and fire protection lines on clothing
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("storage component", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { NODROP } = await import("../src/engine/mob");
  const { CollectMode } = await import("../src/game/items/storage");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.() || c.isType("/obj/item"));
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)) && free(t.getStep(8)));
  const there = here.getStep(4);
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  const chat: string[] = [];
  H.toChat = (m: string) => chat.push(m);
  const said = (s: string) => chat.some((m) => m.includes(s));

  // ---- a gathering bag ----
  const bag = world.spawn<any>("/obj/item/storage/bag/trash", null);
  assert.equal(bag.constructor.name, "TrashBag");
  assert.ok(bag.clickGather && bag.allowQuickEmpty && bag.allowQuickGather && bag.displayNumericalStacking, "bag settings");
  H.putInHands(bag);
  const junk = [world.spawn<any>("/obj/item/trash/chips", there), world.spawn<any>("/obj/item/trash/chips", there), world.spawn<any>("/obj/item/trash/raisins", there)];
  const disk = world.spawn<any>("/obj/item/disk/nuclear", there);
  bag.meleeAttackChain(H, junk[0]);
  assert.ok(junk.every((j) => j.loc === bag) && disk.loc === there, "everything that fits");
  assert.ok(said("You put everything you could in"), "told");
  assert.equal(bag.iconState, "trashbag1", "a little full");
  // the button: one kind, then one at a time
  assert.ok(bag.modeswitchAction?.owner === H, "the button");
  bag.uiActionClick(H);
  assert.equal(bag.collectionMode, CollectMode.Same);
  assert.ok(said("now picks up all items of a single type at once"));
  for (const j of junk) j.forceMove(there);
  bag.meleeAttackChain(H, junk[0]);
  assert.ok(junk[0].loc === bag && junk[1].loc === bag && junk[2].loc === there, "only chips");
  bag.uiActionClick(H);
  assert.equal(bag.collectionMode, CollectMode.One);
  junk[0].forceMove(there);
  bag.meleeAttackChain(H, junk[2]);
  assert.ok(junk[2].loc === bag && junk[0].loc === there, "just the one");
  chat.length = 0;
  bag.meleeAttackChain(H, disk);
  assert.ok(said("cannot hold"), "no disks in the trash");

  // ---- quick empty ----
  bag.attackSelf(H);
  assert.ok(said("You start dumping out"), "dumping");
  assert.equal(bag.contents.length, 0);
  assert.ok(junk[1].loc === here && Math.abs(junk[1].pixelX) <= 10, "scattered at their feet");

  // ---- insertion feedback, the tray ----
  const box = world.spawn<any>("/obj/item/storage/box", here);
  const pen = world.spawn<any>("/obj/item/pen", null);
  H.dropItem(bag);
  H.putInHands(pen);
  chat.length = 0;
  box.attackBy(pen, H);
  assert.ok(pen.loc === box && said("You put pen into box."), "put in");
  const tray = world.spawn<any>("/obj/item/storage/bag/tray", here);
  const pen2 = world.spawn<any>("/obj/item/pen", null);
  H.putInHands(pen2);
  chat.length = 0;
  tray.attackBy(pen2, H);
  assert.ok(said("You put pen onto tray."), "on a tray");
  assert.ok(tray.overlays.some((o: any) => o.state === pen2.iconState), "shows on the tray");
  // nodrop and same size
  const glued = world.spawn<any>("/obj/item/pen", null);
  H.putInHands(glued);
  glued.itemFlags |= NODROP;
  chat.length = 0;
  box.attackBy(glued, H);
  assert.ok(glued.loc !== box && said("is stuck to your hand"), "nodrop");
  glued.itemFlags &= ~NODROP;
  H.dropItem(glued);
  const box2 = world.spawn<any>("/obj/item/storage/box", null);
  // a small box in a small box fits by weight, but not as storage of its size
  box.wClass = box2.wClass = 2;
  H.putInHands(box2);
  chat.length = 0;
  box.attackBy(box2, H);
  assert.ok(said("as it's a storage item of the same size"), "same size");
  box.wClass = 3;
  H.dropItem(box2);

  // ---- drag the held item onto a bag ----
  const pen3 = world.spawn<any>("/obj/item/pen", null);
  H.putInHands(pen3);
  assert.ok(box.mouseDrop(pen3, H) && pen3.loc === box, "dragged in");

  // ---- a box used in hand doesn't open; clicked while carried it does ----
  H.putInHands(box);
  box.attackSelf(H);
  assert.notEqual(H.viewingStorage, box, "using it does nothing");
  H.swapHand();
  box.attackHand(H);
  assert.equal(H.viewingStorage, box, "opened");
  box.attackHand(H);
  assert.notEqual(H.viewingStorage, box, "closed again");

  // ---- EMP reaches the contents ----
  let hit = 0;
  pen.empAct = () => void hit++;
  box.empAct(1);
  assert.equal(hit, 1, "emp passed on");

  // ---- out of a pocket into the hand ----
  H.dropItem(box);
  const pills = world.spawn<any>("/obj/item/storage/pill_bottle", null);
  H.equipToSlot(world.spawn<any>("/obj/item/clothing/under/color/grey", null), "w_uniform", true);
  assert.ok(H.equipToSlot(pills, "l_store", true), "pocketed");
  H.dropItem(H.getActiveHeld());
  pills.attackHand(H);
  assert.ok(H.isHolding(pills) && H.getSlot("l_store") !== pills, "into the hand");
  H.dropItem(pills);

  // ---- the mining satchel ----
  const sat = world.spawn<any>("/obj/item/storage/bag/ore", null);
  assert.equal(sat.constructor.name, "OreBag");
  assert.equal(sat.maxCombinedStackAmount, 50);
  H.putInHands(sat);
  const ore1 = world.spawn<any>("/obj/item/stack/ore/iron", there);
  ore1.amount = 30;
  const ore2 = world.spawn<any>("/obj/item/stack/ore/iron", null);
  ore2.amount = 30;
  sat.storageInsert(ore1, H, true);
  sat.storageInsert(ore2, H, true);
  assert.equal(sat.contents.length, 1, "merged into one stack");
  assert.equal(sat.totalStackAmount(), 50, "up to fifty");
  assert.ok(!ore2.destroyed && ore2.amount === 10, "the rest stays out");
  const hud = sat.storageHud(H);
  assert.equal(hud.items.length, 1);
  assert.equal(hud.items[0].count, 50, "numbered");
  // walking over ore scoops it, or says it's full
  sat.doQuickEmpty();
  const glass = world.spawn<any>("/obj/item/stack/ore/glass", there);
  glass.amount = 5;
  chat.length = 0;
  H.forceMove(there);
  world.events.emit("movableMoved", H, 4);
  assert.ok(sat.contents.some((c: any) => c.isType("/obj/item/stack/ore/glass")), "scooped");
  const sheet = world.spawn<any>("/obj/item/stack/sheet/metal", null);
  chat.length = 0;
  assert.ok(!sat.storageInsert(sheet, H), "ore only");

  // ---- clothing examine ----
  const shoes = world.spawn<any>("/obj/item/clothing/shoes/jackboots", null);
  const lines = shoes.examine(H).join("\n");
  assert.ok(lines.includes("storage opens when dragged to yourself") && lines.includes("using Alt-Click") && lines.includes("makes no noise") && lines.includes("show_valid_pocket_items"), "pocket lines");
  const suit = world.spawn<any>("/obj/item/clothing/suit/fire/firefighter", null);
  assert.ok(suit.examine(H).some((l: string) => l.includes("protection from fire")), "fire protection");
});
