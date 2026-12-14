// The featurefix ledger's server-side fixes (docs/featurefix-ledger.md)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("featurefix", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();

  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
      here = t;
      break;
    }
  }
  assert.ok(here);

  // Worn sprites: the head, like most slots, draws the icon_state (the captain's hat's item_state "that" isn't in
  // head.dmi); gloves draw the item_state
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  const hat = world.spawn<any>("/obj/item/clothing/head/caphat", here);
  assert.ok(H.equipToSlot(hat, "head", true));
  const gloves = world.spawn<any>("/obj/item/clothing/gloves/color/yellow", here);
  assert.ok(H.equipToSlot(gloves, "gloves", true));
  const overlays = H.buildOverlays();
  assert.ok(overlays.some((o: any) => String(o.icon).includes("icons/mob/head") && o.state === "captain"));
  assert.ok(!overlays.some((o: any) => String(o.icon).includes("icons/mob/head") && o.state === "that"));
  assert.ok(overlays.some((o: any) => String(o.icon).includes("icons/mob/hands") && o.state === (gloves.itemState || gloves.iconState)));

  // Storage: any item in an open bag can be taken from the hud, not only the last
  {
    const { hudAction } = await import("../src/game/hud");
    const bag = world.spawn<any>("/obj/item/storage/backpack", here);
    const things = ["/obj/item/pen", "/obj/item/paper", "/obj/item/crowbar"].map((t) => world.spawn<any>(t, here));
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    assert.ok(M.equipToSlot(bag, "back", true));
    for (const t of things) assert.ok(bag.storageInsert(t, M, true) !== false && t.loc === bag, `inserted ${t.type}`);
    bag.openStorage(M, true);
    const view = M.storageView();
    assert.equal(view.items.length, 3);
    const p: any = new Proxy({ mob: M }, { get: (t: any, k) => (k in t ? t[k] : () => undefined) });
    M.client = p;
    hudAction(p, { action: "storage", act: "take", id: view.items[0].id });
    assert.ok(M.held.includes(things[0]), "took the first item");
    M.client = null;
  }

  // Pushing a wall with an empty hand: the message and genhit.ogg (walls.dm attack_hand)
  {
    const wall = [...world.level(world.stationZ)!.turfs].find((t: any) => t?.isType("/turf/closed/wall") && !t.isType("/turf/closed/wall/r_wall"))!;
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    const said: string[] = [];
    M.toChat = (m: string) => said.push(m);
    const played: string[] = [];
    const orig = world.playSound.bind(world);
    world.playSound = ((src: any, file: string, ...rest: any[]) => {
      played.push(file);
      return (orig as any)(src, file, ...rest);
    }) as any;
    wall.attackHand(M);
    world.playSound = orig as any;
    assert.ok(said.some((m) => m.includes("You push the wall but nothing happens")));
    assert.ok(played.includes("sound/weapons/genhit.ogg"));
  }
});
