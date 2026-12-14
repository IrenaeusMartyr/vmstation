// Intellicards and holopads
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("intellicard and holopad", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intellicard, AICore, AI_READY_CORE } = await import("../src/game/silicon/aicore");
  const { Holopad } = await import("../src/game/silicon/holopad");
  const { hearSay } = await import("../src/game/speech");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const ai = world.spawn<any>("/mob/living/silicon/ai", floor);
  ai.userkey = "testai";
  const said: string[] = [];
  ai.toChat = (m: string) => said.push(m);
  // Holopad: project, hear people, talk back
  const pad = world.spawn<any>("/obj/machinery/holopad", world.turfAt(floor.x + 1, floor.y, floor.z));
  pad.stat = 0;
  assert.ok(pad instanceof Holopad);
  pad.attackAI(ai);
  assert.equal(ai.aiEye.getTurf(), pad.getTurf(), "the first click looks at the pad");
  pad.attackAI(ai);
  assert.ok(pad.masters.get(ai), "hologram up");
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  hearSay(h, "hello ai", "galactic_common", "say", 7);
  assert.ok(said.some((m) => m.includes("hello ai") && m.includes("Relayed Speech")), "the AI hears through the pad");
  pad.attackAI(ai);
  assert.ok(!pad.masters.has(ai), "click again to end");
  // Intellicard: card it out, core left behind, card it back in
  const card = world.spawn<any>("/obj/item/aicard", floor);
  assert.ok(card instanceof Intellicard);
  await card.afterAttack(ai, h, true);
  assert.equal(ai.loc, card, "carded");
  assert.ok(ai.controlDisabled && !ai.radioEnabled, "no wireless in the card");
  const core = floor.contents.find((c: any) => c instanceof AICore) as any;
  assert.ok(core && core.state === AI_READY_CORE, "dead terminal left behind");
  await card.afterAttack(core, h, true);
  assert.equal(ai.loc, floor, "uploaded back");
  assert.ok(!ai.controlDisabled && core.destroyed);
});
