// Clothing with moving parts (toggles.dm, hardsuit.dm, magboots.dm, _masks.dm, hailer.dm), and clothing_flags
// reaching the clothes so internals and space suits work
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("clothing toggles", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { pressureProtected } = await import("../src/game/atmos/breathing");
  await bootGame();
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && t.area.isType("/area/hallway") && !t.density) { here = t; break; }
  }
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  for (const s of ["head", "wear_suit", "wear_mask", "shoes"]) if (h.slots[s]) { const i = h.slots[s]; h.unequip(i, true); i.qdel(); }

  // Hood
  const coat = world.spawn<any>("/obj/item/clothing/suit/hooded/explorer", here);
  h.equipToSlot(coat, "wear_suit", true);
  assert.ok(h.actions.some((a: any) => a.name === "Toggle Hood"));
  coat.toggleHood();
  assert.equal(h.slots.head, coat.hood, "hood up");
  coat.toggleHood();
  assert.equal(coat.hood.loc, coat, "hood back down");
  h.unequip(coat, true);
  coat.qdel();

  // Hardsuit: helmet deploys, and the pair seals against pressure
  const suit = world.spawn<any>("/obj/item/clothing/suit/space/hardsuit", here);
  assert.ok(suit.helmet, "comes with a helmet");
  h.equipToSlot(suit, "wear_suit", true);
  assert.ok(!pressureProtected(h));
  suit.toggleHelmet();
  assert.equal(h.slots.head, suit.helmet);
  assert.ok(pressureProtected(h), "clothing flags reach the clothes");
  suit.helmet.attackSelf(h);
  assert.ok(suit.helmet.lightRange > 0, "helmet lamp");
  suit.toggleHelmet();
  assert.equal(suit.helmet.loc, suit);
  assert.equal(suit.helmet.lightRange, 0, "lamp off when stowed");
  h.unequip(suit, true);

  // Syndicate helmet switches the suit to combat mode
  const ssuit = world.spawn<any>("/obj/item/clothing/suit/space/hardsuit/syndi", here);
  h.equipToSlot(ssuit, "wear_suit", true);
  ssuit.toggleHelmet();
  ssuit.helmet.attackSelf(h);
  assert.ok(ssuit.name.includes("(combat)") && ssuit.slowdown === 0);
  assert.ok(!pressureProtected(h), "combat mode isn't spaceproof");
  ssuit.helmet.attackSelf(h);
  assert.ok(pressureProtected(h));
  ssuit.toggleHelmet();
  h.unequip(ssuit, true);

  // Magboots
  const boots = world.spawn<any>("/obj/item/clothing/shoes/magboots", here);
  h.equipToSlot(boots, "shoes", true);
  boots.attackSelf(h);
  assert.ok(boots.magpulse && boots.clothingFlags & 16 && h.traits.has(Trait.NegatesGravity), "NOSLIP and no gravity");
  boots.attackSelf(h);
  assert.ok(!h.traits.has(Trait.NegatesGravity));

  // Breath mask: internals work, and pushing it down cuts them off
  const mask = world.spawn<any>("/obj/item/clothing/mask/breath", here);
  h.equipToSlot(mask, "wear_mask", true);
  const tank = world.spawn<any>("/obj/item/tank/internals/oxygen", here);
  h.putInHands(tank);
  h.toggleInternals();
  assert.equal(h.internal, tank, "internals through a breath mask");
  mask.attackSelf(h);
  assert.ok(mask.maskAdjusted && mask.iconState.endsWith("_up"));
  assert.equal(h.internal, null, "mask down, internals off");

  // The hailer
  const hailer = world.spawn<any>("/obj/item/clothing/mask/gas/sechailer", here);
  const heard: string[] = [];
  h.audibleMessage = (m: string) => void heard.push(m);
  hailer.cooldown = hailer.cooldownSpecial = -1000; // world.time is 0 in tests
  hailer.halt(h);
  assert.ok(heard[0]?.includes("Compli-o-Nator"));
});
