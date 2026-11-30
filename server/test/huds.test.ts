// med/sec huds: the wearer gets health/job icons for people they can see
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("data huds", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { game } = await import("../src/game/hooks");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const viewer = world.spawn<any>("/mob/living/carbon/human", floor);
  const target = world.spawn<any>("/mob/living/carbon/human", floor);
  assert.equal(game.hudOverlays(viewer, target), null, "no glasses no hud");
  viewer.equipToSlot(world.spawn<any>("/obj/item/clothing/glasses/hud/health", floor), "glasses", true);
  target.adjustBruteLoss(30);
  const med = game.hudOverlays(viewer, target)!;
  assert.ok(med.some((o) => o.state === "hudhealth68.75"), JSON.stringify(med));
  viewer.unequip(viewer.slots.glasses, true);
  viewer.equipToSlot(world.spawn<any>("/obj/item/clothing/glasses/hud/security", floor), "glasses", true);
  const { equipOutfit } = await import("../src/game/jobs");
  equipOutfit(target, "/datum/outfit/job/assistant", { jobTitle: "Assistant" });
  const card = target.getIdCard();
  if (card) card.assignment = "Assistant";
  const sec = game.hudOverlays(viewer, target)!;
  assert.ok(sec.some((o) => o.state === "hudassistant" || o.state === "hudno_id"), JSON.stringify(sec));
});
