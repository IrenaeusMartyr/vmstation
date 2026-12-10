// clothing.dm's damaged state and worn_overlays(): clothing worn down to its integrity_failure starts to fall apart,
// shows the damage on itself and its wearer, cloth mends it (jumpsuit sensors short out either way), and blood shows
// on what's worn
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("clothing damage", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();

  const T = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const H = world.spawn<any>("/mob/living/carbon/human", T);
  const said: string[] = [];
  H.toChat = (m: string) => void said.push(m);

  const suit = world.spawn<any>("/obj/item/clothing/under/color/grey", T);
  assert.equal(suit.maxIntegrity, 200);
  assert.equal(suit.integrityFailure, 80);
  assert.ok(suit.hasSensor > 0);
  H.equipToSlot(suit, "w_uniform");
  suit.takeDamage(130, "brute", "melee", false);
  assert.ok(suit.damagedClothes, "falling apart");
  assert.ok(said.some((m) => m.includes("starts to fall apart")));
  assert.equal(suit.hasSensor, -1, "sensors shorted");
  assert.ok(suit.buildOverlays().some((o: any) => String(o.icon).includes("item_damage")), "damaged on itself");
  assert.ok(suit.wornOverlays(5).some((o: any) => o.state === "damageduniform"), "and worn");
  assert.ok(suit.examine(H).some((l: string) => l.includes("It looks damaged!")));

  const cloth = world.spawn<any>("/obj/item/stack/sheet/cloth", T);
  cloth.amount = 2;
  await suit.attackBy(cloth, H);
  assert.ok(!suit.damagedClothes, "mended");
  assert.equal(suit.objIntegrity, 200);
  assert.equal(cloth.amount, 1);

  // Blood on what's worn
  const { addBloodDNA } = await import("../src/game/forensics");
  addBloodDNA(suit, new Map([["ABC", "O+"]]));
  assert.ok(suit.wornOverlays(5).some((o: any) => o.state === "uniformblood"));
  const armor = world.spawn<any>("/obj/item/clothing/suit/armor/vest", T);
  addBloodDNA(armor, new Map([["ABC", "O+"]]));
  assert.ok(armor.wornOverlays(5).some((o: any) => o.state === "armorblood"), "a suit's blood_overlay_type");
  // A mask only when it covers the head
  const mask = world.spawn<any>("/obj/item/clothing/mask/breath", T);
  addBloodDNA(mask, new Map([["ABC", "O+"]]));
  assert.equal(mask.wornOverlays(5).length, 0);

  // wear_female_version(): women of a sexed species wear the uniform cut to female_full, rolled down it isn't
  const W = world.spawn<any>("/mob/living/carbon/human", T);
  W.toChat = () => {};
  W.gender = "female";
  const jump = world.spawn<any>("/obj/item/clothing/under/color/grey", T);
  W.equipToSlot(jump, "w_uniform");
  const cut = () => W.buildOverlays().find((o: any) => String(o.icon).includes("female_"));
  assert.ok(cut()?.icon.includes("female_full"), "cut to fit");
  jump.toggleJumpsuitAdjust();
  assert.equal(jump.fitted, 0);
  assert.ok(!cut(), "not rolled down");
  jump.toggleJumpsuitAdjust();
  assert.equal(jump.fitted, 1);
  W.gender = "male";
  assert.ok(!cut(), "men wear it as is");

  // alternate_worn_layer: the shoulder holster goes under the suit
  const holster = world.spawn<any>("/obj/item/storage/belt/holster", T);
  W.equipToSlot(holster, "belt");
  const { overlayLayer } = await import("../src/game/mobs/mob_layers");
  assert.ok(W.buildOverlays().some((o: any) => o.state === holster.iconState && o.layer === overlayLayer(16)));
});
