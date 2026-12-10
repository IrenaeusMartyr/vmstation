// human/inventory.dm's slot lists and delete_equipment(), and human/life.dm handle_random_events(): heavy toxin
// damage makes you throw up now and then
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("human inventory and random events", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor/plasteel") && !t.contents.length) { here = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.toChat = () => {};
  const suit = world.spawn<any>("/obj/item/clothing/under/color/grey", null);
  const hat = world.spawn<any>("/obj/item/clothing/head/helmet", null);
  h.equipToSlot(suit, "w_uniform", true);
  h.equipToSlot(hat, "head", true);
  const tool = world.spawn<any>("/obj/item/crowbar", here);
  h.putInHands(tool);
  assert.deepEqual(h.getAllSlots(), [hat, suit], "head slots first");
  h.deleteEquipment();
  assert.ok(suit.destroyed && hat.destroyed && tool.destroyed, "all deleted");
  assert.ok(!h.slots.w_uniform && !h.slots.head && !h.held.some((x: any) => x), "nothing left on");
  assert.ok(!here.contents.some((c: any) => c === suit || c === hat), "nothing dropped");

  // Puking from toxins
  h.adjustToxLoss(50);
  h.nutrition = 300;
  let puked = 0;
  h.vomit = () => { puked++; return true; };
  for (let i = 0; i < 400 && !puked; i++) h.handleRandomEvents();
  assert.equal(puked, 1, "eventually");
  assert.equal(h.lastpuke, 0, "and it starts over");
  h.adjustToxLoss(-50);
  for (let i = 0; i < 400; i++) h.handleRandomEvents();
  assert.equal(puked, 1, "not without the toxins");

  // handle_traits(): covered eyes heal blindness three at a time; blurriness heals only once sight is back
  const { EYES_COVERED } = await import("../src/engine/traits");
  h.eyeBlind = 10;
  h.eyeBlurry = 5;
  h.handleTraits();
  assert.equal(h.eyeBlind, 9);
  assert.equal(h.eyeBlurry, 5, "not while blind");
  h.traits.add("blind", EYES_COVERED);
  h.handleTraits();
  assert.equal(h.eyeBlind, 6, "covered");
  h.traits.delete("blind", EYES_COVERED);
  h.eyeBlind = 0;
  h.handleTraits();
  assert.equal(h.eyeBlurry, 4);
  // Heavy brain damage: "Hurr durr..."
  const { moodOf } = await import("../src/game/mood");
  h.adjustOrganLoss("brain", 70);
  h.handleTraits();
  const ev = moodOf(h)?.events.get("brain_damage");
  assert.ok(ev && ev.description.includes("Hurr durr..."), "the brain damage moodlet");
  h.adjustOrganLoss("brain", -70);
  h.handleTraits();
  assert.ok(!moodOf(h)?.events.has("brain_damage"));

  // wash_cream(), get_bank_account()
  h.creamed = true;
  h.washCream();
  assert.ok(!h.creamed);
  assert.equal(h.getBankAccount(), false, "no card");
  const { openAccount } = await import("../src/game/economy");
  const acc = openAccount("Test", "Assistant");
  const card = world.spawn<any>("/obj/item/card/id", here);
  card.account = acc.id;
  h.putInHands(card);
  assert.equal(h.getBankAccount(), acc);
});
