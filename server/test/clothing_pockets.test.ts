// Clothing pockets: boot knives with quickdraw, fedora katanas, helmet bottles and the pocket protector on a jumpsuit
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("clothing pockets", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { clickOn } = await import("../src/game/click");
  const { pocketOf } = await import("../src/game/items/pockets");
  await bootGame();
  const lvl = world.loadSpaceLevel("pockets test", "space", 15, 15, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = () => {};
  h.canClick = () => true;
  h.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {} };
  const click = (target: any, extra: Record<string, unknown> = {}) => (h.nextClick = 0, h.nextMove = 0, clickOn(h, target, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16, ...extra } as any));
  const empty = () => { for (const i of h.held) if (i) h.unequip(i); h.forceMove(at(5, 5)); };

  // Jackboots: a knife goes in, a crowbar doesn't, alt click draws the knife
  const boots = world.spawn<any>("/obj/item/clothing/shoes/jackboots", at(5, 5));
  h.equipToSlot(boots, "shoes", true);
  const knife = world.spawn<any>("/obj/item/kitchen/knife", at(5, 5));
  h.putInHands(knife);
  click(boots);
  const p = pocketOf(boots)!;
  assert.equal(knife.loc, p, "knife hidden in the boot");
  assert.ok(h.holds(knife));
  empty();
  const bar = world.spawn<any>("/obj/item/crowbar", at(5, 5));
  h.putInHands(bar);
  click(boots);
  assert.notEqual(bar.loc, p, "boots don't hold crowbars");
  empty();
  click(boots, { alt: true });
  assert.ok(h.held.includes(knife), "drew the knife");
  // Empty-hand clicks on boots don't open them (attack_hand_interact off)
  knife.forceMove(p);
  empty();
  click(boots);
  assert.notEqual(h.viewingStorage, p);
  assert.ok(h.held.includes(boots), "the click takes them off instead");
  empty();

  // Fedora: one small thing, or a katana whatever its size
  const fedora = world.spawn<any>("/obj/item/clothing/head/fedora", at(5, 5));
  h.equipToSlot(fedora, "head", true);
  const katana = world.spawn<any>("/obj/item/katana", at(5, 5));
  h.putInHands(katana);
  click(fedora);
  assert.equal(katana.loc, pocketOf(fedora), "katana in the fedora");
  empty();

  // Pocket protector: pens only, carried on the jumpsuit, opens on a click
  const suit = world.spawn<any>("/obj/item/clothing/under/color/grey", at(5, 5));
  h.equipToSlot(suit, "w_uniform", true);
  const prot = world.spawn<any>("/obj/item/clothing/accessory/pocketprotector/full", at(5, 5));
  assert.equal(pocketOf(prot)!.contents.length, 3, "three pens");
  h.putInHands(prot);
  suit.attachAccessory(prot, h);
  assert.equal(suit.attachedAccessory, prot);
  assert.equal(pocketOf(suit), pocketOf(prot), "the suit uses the protector's pocket");
  empty();
  click(suit);
  assert.equal(h.viewingStorage, pocketOf(prot), "pocket opened");
  const pen = world.spawn<any>("/obj/item/pen", at(5, 5));
  h.putInHands(pen);
  click(suit);
  assert.notEqual(pen.loc, pocketOf(prot), "full at three");
});
