// The autogibber (gibber.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("the autogibber gibs whoever walks in from its input side", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && free(t.getStep(1)) && free(t.getStep(2)));
  const g = world.spawn<any>("/obj/machinery/gibber/autogibber", here);
  const side = world.spawn<any>("/mob/living/carbon/human", here.getStep(2));
  side.toChat = () => {};
  side.step(1);
  assert.ok(!side.destroyed && side.stat !== 2, "the south side is not the input");
  const victim = world.spawn<any>("/mob/living/carbon/human", here.getStep(1));
  victim.toChat = () => {};
  victim.step(2);
  assert.ok(victim.destroyed || victim.stat === 2, "gibbed");
  void g;
});
