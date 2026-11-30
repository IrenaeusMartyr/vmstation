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
  up("/obj/item/aiModule/zeroth/oneHuman", (b) => (b.targetName = "Bob"));
  assert.equal(ai.laws.zeroth, "Only Bob is human.");
  up("/obj/item/aiModule/reset/purge");
  assert.equal(ai.laws.inherent.length + ai.laws.supplied.length, 0, "purged");
});
