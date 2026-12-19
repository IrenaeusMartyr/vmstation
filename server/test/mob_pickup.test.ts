// mob_try_pickup() against living.dm, pai_shell.dm and dog.dm: a pAI in a small chassis drags itself onto a human
// with a free hand and is scooped up into a holder showing its chassis; not in a form too big to carry, nor into full
// hands; a corgi has no dexterity and so never gets that far
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("mob pickup", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { dragDrop } = await import("../src/game/click");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)));
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  const chat: string[] = [];
  H.toChat = (m: string) => chat.push(m);
  H.doAfter = async () => true;
  H.doMob = async () => true;
  const card = world.spawn<any>("/obj/item/paicard", here.getStep(4));
  const pai = world.spawn<any>("/mob/living/silicon/pai", card);
  pai.toChat = () => {};
  pai.forceMove(here.getStep(4));
  pai.chassis = "cat";

  // too big a form
  pai.chassis = "corgi";
  dragDrop(pai, pai, H);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(chat.some((m) => m.includes("isn't able to be carried")), "a corgi form is too big");
  pai.chassis = "cat";

  // full hands
  const thing = world.spawn<any>("/obj/item/screwdriver", null);
  H.putInHands(thing);
  H.activeHand = H.held.indexOf(thing);
  dragDrop(pai, pai, H);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(chat.some((m) => m.includes("Your hands are full")), "hands full");
  H.dropItem(thing);

  // scooped up
  dragDrop(pai, pai, H);
  await new Promise((r) => setTimeout(r, 10));
  const holder = H.held.find((i: any) => i?.isType("/obj/item/clothing/head/mob_holder"));
  assert.ok(holder && holder.heldMob === pai && pai.loc === holder, "held");
  assert.ok(holder.itemState === "cat" && holder.lefthandFile.includes("pai_item_lh"), "its chassis in hand");

  // a corgi can't use topic without dexterity
  const corgi = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", here.getStep(4));
  const said: string[] = [];
  corgi.toChat = (m: string) => said.push(m);
  H.dropItem(holder);
  dragDrop(corgi, corgi, H);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(said.some((m) => m.includes("dexterity")) && corgi.loc === here.getStep(4), "the corgi stays put");
});
