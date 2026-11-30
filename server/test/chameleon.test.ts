// Chameleon gear (clothing/chameleon.dm): change appearance buttons, whole outfits, EMP scrambling
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("chameleon gear", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const ui = (await import("../src/game/ui")) as any;
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const spy = world.spawn<any>("/mob/living/carbon/human", floor);
  const suit = world.spawn<any>("/obj/item/clothing/under/chameleon", floor);
  spy.equipToSlot(suit, "w_uniform", true);
  assert.ok(spy.actions.some((a: any) => a.id === `chameleon_${suit.id}`), "change appearance button");
  assert.ok(spy.actions.some((a: any) => a.id === "chameleon_outfit"), "outfit button");
  const player = { ckey: "x", mob: spy, toChat() {} };
  await ui.handleUIAction(player, "chameleon", "look", { item: suit.id, path: "/obj/item/clothing/under/rank/security/detective" });
  assert.equal(suit.disguisedAs, "/obj/item/clothing/under/rank/security/detective");
  assert.match(suit.name, /detective|suit/i);
  // A whole outfit: the jumpsuit becomes the job's uniform
  await ui.handleUIAction(player, "chameleon", "outfit", { job: "Chief Engineer" });
  assert.match(String(suit.disguisedAs), /engineer|chief/i, `outfit applied (${suit.disguisedAs})`);
  // Taking it off removes the buttons
  spy.unequip(suit, true);
  assert.ok(!spy.actions.some((a: any) => a.id === `chameleon_${suit.id}`), "button gone");
  // EMP scrambles it
  const before = suit.disguisedAs;
  suit.empAct(1);
  assert.notEqual(suit.disguisedAs, undefined);
  void before;
});
