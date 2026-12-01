// EMPs on HUD glasses, thermals, robotic eyes and cybernetic hearts
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("EMP reactions of glasses and cybernetic organs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { insertOrgan, getOrgan, removeOrgan } = await import("../src/game/medical/organs");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);

  const hud = world.spawn<any>("/obj/item/clothing/glasses/hud/security", here);
  hud.empAct(1);
  assert.ok(hud.desc.includes("flickering slightly"));
  hud.empAct(1);
  assert.equal(hud.desc.split("flickering").length, 2, "only once");

  const thermals = world.spawn<any>("/obj/item/clothing/glasses/thermal", here);
  h.equipToSlot(thermals, "glasses", true);
  h.empAct(1);
  assert.ok(said.some((m) => m.includes("overloads and blinds you")));
  assert.ok(h.eyeBlind >= 3 && h.eyeBlurry >= 5);

  const heart = getOrgan(h, "heart");
  if (heart) removeOrgan(h, heart, null);
  const cyber = world.spawn<any>("/obj/item/organ/heart/cybernetic", here);
  insertOrgan(h, cyber, null);
  h.empAct(1);
  assert.ok(cyber.stopped, "the cybernetic heart stops");
});
