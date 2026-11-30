// pAI glasses: wear them with the translator installed and you understand everything
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("pai glasses translate and hud", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { create } = await import("../src/engine/registry");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor")) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const card = world.spawn<any>("/obj/item/paicard", floor);
  const pai = create<any>("/mob/living/silicon/pai");
  world.register(pai);
  pai.forceMove(card);
  pai.initialize();
  pai.card = card;
  card.pai = pai;
  pai.tree = "glasses";
  card.becomeGlasses();
  pai.installed.add("hud");
  card.translates = true;
  assert.ok(h.equipToSlot(card, "glasses", true) !== false, "wear pai glasses");
  assert.equal(h.slots.glasses, card);
  assert.ok(h.understands("draconic"), "translator works");
  assert.equal(card.carrier(), h);
  const lines: string[] = [];
  world.events.emit("examinate", h, h, lines);
  assert.ok(lines.some((l) => l.includes("pAI HUD")), "hud line");
  pai.useAction("medscan");
});
