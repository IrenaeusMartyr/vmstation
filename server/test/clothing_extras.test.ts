// Ushanka, wigs, explorer gas mask, cake hat (misc_special.dm, explorer_gear.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("ushanka, wigs, explorer mask and cake hat", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.toChat = () => {};

  const ush = world.spawn<any>("/obj/item/clothing/head/ushanka", here);
  ush.attackSelf(h);
  assert.equal(ush.iconState, "ushankaup");
  ush.attackSelf(h);
  assert.equal(ush.iconState, "ushankadown");

  const wig = world.spawn<any>("/obj/item/clothing/head/wig", here);
  h.putInActiveHand(wig);
  assert.ok(wig.buildOverlays().length, "drawn with its hairstyle");
  wig.setStyle(h, "Bob Hair");
  assert.equal(wig.hairStyle, "Bob Hair");
  const nat = world.spawn<any>("/obj/item/clothing/head/wig/natural", here);
  h.hairColor = "#123456";
  h.dropItem(wig);
  h.equipToSlot(nat, "head", true);
  assert.equal(nat.hairColor, "#123456", "the natural wig matches the wearer");
  assert.ok(nat.wornOverlays().length);

  const mask = world.spawn<any>("/obj/item/clothing/mask/gas/explorer", here);
  mask.attackSelf(h);
  assert.ok(mask.maskAdjusted);
  assert.equal(mask.wClass, 3);
  const folded = world.spawn<any>("/obj/item/clothing/mask/gas/explorer/folded", here);
  assert.ok(folded.maskAdjusted, "folded starts pushed aside");

  const cake = world.spawn<any>("/obj/item/clothing/head/hardhat/cakehat", here);
  cake.attackSelf(h);
  assert.ok(cake.on);
  assert.equal(cake.force, 15);
  assert.equal(cake.damtype, "fire");
  assert.ok(cake.heat > 0);
  cake.process();
  cake.attackSelf(h);
  assert.equal(cake.force, 0);
  assert.equal(cake.heat, 0);
});
