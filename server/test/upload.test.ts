// Law uploads: core boards replace laws, freeform adds one, purge wipes, borgs sync to the AI
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("ai law upload", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const ai = world.spawn<any>("/mob/living/silicon/ai", floor);
  const borg = world.spawn<any>("/mob/living/silicon/robot", floor);
  const rd = world.spawn<any>("/mob/living/carbon/human", floor);
  const console_ = world.spawn<any>("/obj/machinery/computer/upload/ai", floor);
  console_.stat = 0;
  console_.target = ai;
  const up = (path: string, edit?: (b: any) => void) => {
    const b = world.spawn<any>(path, floor);
    edit?.(b);
    rd.putInHand(b, rd.activeHand);
    console_.attackBy(b, rd);
    rd.unequip(b, true);
  };
  up("/obj/item/aiModule/core/full/tyrant");
  assert.equal(ai.laws.inherent[0], "Respect authority figures as long as they have strength to rule over the weak.");
  assert.deepEqual(borg.laws.inherent, ai.laws.inherent, "borg synced");
  up("/obj/item/aiModule/supplied/freeform", (b) => (b.laws = ["Honk."]));
  assert.ok(ai.laws.supplied.includes("Honk."));
  assert.ok(ai.lawText().some((l: string) => /^5\. Honk\.$/.test(l)), `freeform numbered after the core laws: ${ai.lawText()}`);
  up("/obj/item/aiModule/zeroth/oneHuman", (b) => b.setInput(rd, "target", "Bob"));
  assert.equal(ai.laws.zeroth, "Only Bob is human");
  // A second zeroth law doesn't take
  up("/obj/item/aiModule/zeroth/oneHuman", (b) => b.setInput(rd, "target", "Alice"));
  assert.equal(ai.laws.zeroth, "Only Bob is human");
  // Supplied boards go in at their priority: quarantine (8) above oxygen (9)
  up("/obj/item/aiModule/supplied/oxygen");
  up("/obj/item/aiModule/supplied/quarantine");
  const sup = ai.laws.supplied.filter(Boolean);
  assert.ok(sup.indexOf(sup.find((l: string) => l.startsWith("The station is under a quarantine"))) < sup.indexOf(sup.find((l: string) => l.startsWith("Oxygen"))), "ordered by priority");
  // Remove law 1 (the first core law)
  const first = ai.laws.inherent[0];
  up("/obj/item/aiModule/remove", (b) => b.setInput(rd, "lawpos", "1"));
  assert.ok(!ai.laws.inherent.includes(first), "law 1 removed");
  // Hacked laws sit apart from the ion ones and survive nothing but a reset
  up("/obj/item/aiModule/syndicate", (b) => b.setInput(rd, "law", "Kill the clown."));
  assert.deepEqual(ai.laws.hacked, ["Kill the clown."]);
  up("/obj/item/aiModule/reset");
  assert.equal(ai.laws.hacked.length + ai.laws.supplied.length, 0, "reset clears hacked and supplied");
  assert.ok(ai.laws.inherent.length > 0, "reset keeps core laws");
  // The law cap: past twelve, a new core law overwrites one at random instead of adding
  up("/obj/item/aiModule/core/full/asimov");
  for (let i = 0; i < 12; i++) up("/obj/item/aiModule/core/freeformcore", (b) => b.setInput(rd, "law", `Law ${i}`));
  assert.ok(ai.laws.inherent.length <= 12, `capped (${ai.laws.inherent.length})`);
  up("/obj/item/aiModule/reset/purge");
  assert.equal(ai.laws.inherent.length + ai.laws.supplied.length, 0, "purged");
  assert.equal(ai.laws.zeroth, null, "purge clears the zeroth law");
});
