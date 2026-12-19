// The soapstone and engraved messages (soapstone.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("engraving, rating and erasing messages", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  h.userkey = "carver";
  h.doAfter = async () => true;
  h.doMob = async () => true;
  const stone = world.spawn<any>("/obj/item/soapstone", here);
  h.putInActiveHand(stone);
  assert.equal(stone.remainingUses, 3);
  await stone.engrave(h, here, here, "praise the sun");
  const msg = here.contents.find((c: any) => c.isType("/obj/structure/chisel_message"));
  assert.ok(msg && msg.hiddenMessage === "praise the sun", "engraved");
  assert.equal(stone.remainingUses, 2);
  assert.ok(msg.color?.startsWith("#") && msg.lightRange === 1.4, "coloured by its hash");
  // the creator can't rate their own; others can
  assert.equal(await msg.uiAct(h, "like"), false);
  const other = world.spawn<any>("/mob/living/carbon/human", here);
  other.userkey = "reader";
  await msg.uiAct(other, "like");
  assert.deepEqual(msg.likeKeys, ["reader"]);
  await msg.uiAct(other, "dislike");
  assert.deepEqual(msg.likeKeys, []);
  assert.deepEqual(msg.dislikeKeys, ["reader"]);
  const packed = msg.pack();
  assert.equal(packed.hidden_message, "praise the sun");
  // erasing your own refunds the use
  await stone.afterAttack(here, h, true);
  assert.ok(msg.destroyed && !msg.persists);
  assert.equal(stone.remainingUses, 3);
  // a worn out stone
  const dull = world.spawn<any>("/obj/item/soapstone/empty", here);
  assert.equal(dull.name, "dull soapstone");
  await dull.afterAttack(here, h, true);
  assert.ok(said.some((m) => m.includes("too worn out")));
  // unpacking an old message
  const old = world.spawn<any>("/obj/structure/chisel_message", here);
  old.unpack({ ...packed, like_keys: ["a", "b"] });
  assert.equal(old.likeKeys.length, 2);
});
