// Human identity (human.dm get_visible_name, get_face_name, get_id_name), the wallet (wallets.dm) and HUD glasses
// giving their HUD trait (glasses.dm hud procs)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("visible name, wallet, hud trait", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { here = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.realName = "John Doe";
  h.name = "John Doe";
  assert.equal(h.getFaceName("Unknown"), "John Doe", "face visible");

  // A wallet with an ID in it shows the card and names who wears it
  const wallet = world.spawn<any>("/obj/item/storage/wallet", here);
  const id = world.spawn<any>("/obj/item/card/id", here);
  id.registeredName = "Jane Roe";
  id.access = [1, 2];
  id.forceMove(wallet);
  assert.equal(wallet.frontId, id, "front id");
  assert.ok(wallet.name.startsWith("wallet displaying"), "label");
  assert.deepEqual(wallet.getAccess(), [1, 2]);
  h.equipToSlot(wallet, "wear_id", true);
  assert.equal(h.getIdName(), "Jane Roe", "the wallet's card");

  // Hiding the face: the visible name is the ID's, "as" the face otherwise
  const mask = world.spawn<any>("/obj/item/clothing/mask/gas", here);
  h.equipToSlot(mask, "wear_mask", true);
  assert.equal(h.getFaceName("Unknown"), "Unknown", "face hidden");
  assert.equal(h.visibleName(), "Jane Roe", "known by the ID");
  h.unequip(mask, true);
  assert.equal(h.visibleName(), "John Doe (as Jane Roe)", "face and ID differ");

  // Alt-click draws the card
  wallet.altClick(h);
  assert.ok(h.held.includes(id) && !wallet.frontId, "drawn");

  // HUD glasses give their trait while worn
  const glasses = world.spawn<any>("/obj/item/clothing/glasses/hud/security", here);
  h.equipToSlot(glasses, "glasses", true);
  assert.ok(h.traits.has("sec_hud"), "sec hud trait");
  h.unequip(glasses);
  assert.ok(!h.traits.has("sec_hud"), "removed");
});
