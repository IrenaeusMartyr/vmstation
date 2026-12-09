// The corgi against dog.dm and dog_fashion.dm: hats and backpacks from the inventory window (carbons and cyborgs only),
// what falls off, the fashion's name and description filled in as dog_fashion/New() does (the sombrero's elder),
// armour from what it wears, c4 planted rather than worn, the collar slot taking whatever is held, the hat drawn
// upside down on a dead corgi, worn things deleted coming off, and shaving
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("corgi inventory", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)));
  const corgi = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", here.getStep(4));
  corgi.realName = corgi.name = "Rex";
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  const chat: string[] = [];
  H.toChat = (m: string) => chat.push(m);
  const said = (s: string) => chat.some((m) => m.includes(s));

  // only carbons and cyborgs may dress it
  const mouse = world.spawn<any>("/mob/living/simple_animal/mouse", here);
  assert.ok(!corgi.uiCanUse(mouse) && corgi.uiCanUse(H));

  // a sombrero: the name and the elder's description
  const sombrero = world.spawn<any>("/obj/item/clothing/head/sombrero", null);
  H.putInHands(sombrero);
  corgi.uiAct(H, "add_inv", { slot: "head" });
  assert.equal(corgi.inventoryHead, sombrero);
  assert.equal(corgi.name, "Segnor Rex");
  assert.equal(corgi.desc, "You must respect Elder Rex.");
  // the detective's hat fills NAME in its description
  corgi.uiAct(H, "remove_inv", { slot: "head" });
  assert.ok(H.isHolding(sombrero) && corgi.name === "Rex", "back in hand, back to Rex");
  H.dropItem(sombrero);
  const fedora = world.spawn<any>("/obj/item/clothing/head/fedora/det_hat", null);
  H.putInHands(fedora);
  corgi.placeOnHead(fedora, H);
  assert.equal(corgi.desc, "Detective Rex sees through your lies...");

  // armour from the hat and the back
  fedora.armor = { melee: 20 };
  assert.equal(corgi.getArmor("head", "melee"), 20);
  assert.equal(corgi.getArmor("chest", "melee"), 0);
  assert.equal(corgi.getArmor(null, "melee"), 10);

  // drawn on its side and upside down once dead
  corgi.death();
  const hat = corgi.buildOverlays().find((o: any) => o.icon === "icons/mob/corgi_head");
  assert.ok(hat && hat.turn === 180 && hat.py === -8 && hat.dir === 4, "dead corgi's hat");
  corgi.revive?.(true, true);

  // deleted, it comes off
  fedora.qdel();
  assert.equal(corgi.inventoryHead, null);

  // anything not made for a corgi's back falls off
  const toolbox = world.spawn<any>("/obj/item/storage/toolbox", null);
  H.putInHands(toolbox);
  chat.length = 0;
  corgi.uiAct(H, "add_inv", { slot: "back" });
  assert.ok(said("but it falls off!") && corgi.inventoryBack === null, "falls off");

  // the collar slot takes whatever is held
  const pen = world.spawn<any>("/obj/item/pen", null);
  H.putInHands(pen);
  corgi.uiAct(H, "add_inv", { slot: "collar" });
  assert.equal(corgi.pcollar, pen, "a pen for a collar");
  chat.length = 0;
  corgi.uiAct(H, "remove_inv", { slot: "collar" });
  corgi.uiAct(H, "remove_inv", { slot: "collar" });
  assert.ok(!said("nothing to remove"), "an empty collar slot says nothing");
  H.dropItem(pen);

  // c4 goes off on it rather than being worn
  const c4 = world.spawn<any>("/obj/item/grenade/c4", null);
  let planted = false;
  c4.afterAttack = (target: any) => void (planted = target === corgi);
  H.putInHands(c4);
  corgi.uiAct(H, "add_inv", { slot: "head" });
  assert.ok(planted && corgi.inventoryHead === null, "planted, not worn");
});
