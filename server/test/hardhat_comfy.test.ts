// Hard hat lights, welding hard hats and comfy chair armrests
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("hard hats and comfy chairs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("hat test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = () => {};

  const hat = world.spawn<any>("/obj/item/clothing/head/hardhat/red", at(5, 5));
  hat.attackSelf(h);
  assert.ok(hat.lightRange > 0 && hat.iconState === "hardhat1_red", "light on");
  hat.attackSelf(h);
  assert.equal(hat.lightRange, 0);
  assert.equal(hat.iconState, "hardhat0_red");

  const weld = world.spawn<any>("/obj/item/clothing/head/hardhat/weldhat", at(5, 5));
  assert.ok(weld.overlays.some((o: any) => o.state === "weldvisor"), "visor down");
  const fp = weld.flashProtect;
  weld.altClick(h);
  assert.ok(weld.up && !weld.overlays.some((o: any) => o.state === "weldvisor"), "visor up");
  assert.notEqual(weld.flashProtect, fp, "no flash protection with it up");

  const chair = world.spawn<any>("/obj/structure/chair/comfy/beige", at(7, 7));
  await chair.buckleMob(h, h);
  const arm = at(7, 7).contents.find((o: any) => o.iconState === "comfychair_armrest");
  assert.ok(arm && arm.layer > h.layer, "armrest over the sitter");
  chair.unbuckle(h);
  assert.ok(!at(7, 7).contents.some((o: any) => o.iconState === "comfychair_armrest"), "gone when they get up");
});
