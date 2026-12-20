// Clown ops: the mode, the bananium bomb's clowning, the bananium sword and shield, banana shoes, the clown uplink
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("clown ops", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { modeTags } = await import("../src/game/gamemodes/game_mode");
  const U = await import("../src/game/uplink/uplink_items");
  const S = { ...(await import("../src/game/slippery")), ...(await import("../src/game/components/slippery")) };
  await bootGame();
  assert.ok(modeTags().includes("clownops"));
  // The clown uplink has the clown-only kit, the nuclear one doesn't
  const sells = (mode: string) => [...U.getUplinkItems(mode, false).values()].some((category) => [...category.values()].some((I) => I.type === "/datum/uplink_item/dangerous/clownsword"));
  assert.ok(sells(U.UplinkGameMode.ClownOps) && !sells(U.UplinkGameMode.Nuclear), "clown-only stock");

  const lvl = world.loadSpaceLevel("clown ops test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = () => {};

  // Bananium sword: slippery only while it's on
  const sword = world.spawn<any>("/obj/item/melee/transforming/energy/sword/bananium", at(5, 5));
  assert.ok(!S.isSlippery(sword));
  h.putInHands(sword);
  sword.attackSelf(h);
  assert.ok(S.isSlippery(sword) && sword.force === 0, "on and slippery, harmless");

  // Banana shoes: drop a peel behind with every step while on
  const shoes = world.spawn<any>("/obj/item/clothing/shoes/clown_shoes/banana_shoes/combat", at(5, 5));
  h.equipToSlot(shoes, "shoes", true);
  assert.ok(shoes.bananium >= 3000 && (shoes.clothingFlags & 16), "combat shoes come charged and no-slip");
  shoes.toggle(h);
  h.dir = 4;
  h.step(4);
  assert.ok(at(5, 5).contents.some((c: any) => c.isType("/obj/item/grown/bananapeel/specialpeel")), "a peel left behind");

  // The bananium bomb clowns everyone on its level
  const victim = world.spawn<any>("/mob/living/carbon/human", at(10, 10));
  victim.toChat = () => {};
  const bomb = world.spawn<any>("/obj/machinery/nuclearbomb/syndicate/bananium", at(12, 12));
  const { playCinematic } = await import("../src/game/cinematic");
  void playCinematic;
  bomb.actuallyExplode();
  await passTime(6000);
  assert.ok(victim.slots.w_uniform?.isType("/obj/item/clothing/under/rank/civilian/clown"), "clown suit");
  assert.ok(victim.slots.wear_mask?.isType("/obj/item/clothing/mask/gas/clown_hat"), "clown mask");
  assert.ok(victim.hasTrait(Trait.Clumsy), "clumsy");
});
