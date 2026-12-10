// The RTG and the Void Core (rtg.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("the RTG and the Void Core", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const spots: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.area.type.includes("hallway") && free(t)).slice(0, 40);

  const rtg = world.spawn<any>("/obj/machinery/power/rtg", spots[0]);
  assert.equal(rtg.powerGen, 1000, "a tier-one capacitor gives 1kW");
  let added = 0;
  rtg.addAvail = (n: number) => (added += n);
  rtg.process();
  assert.equal(added, 1000);
  const lines = rtg.examine(world.spawn<any>("/mob/living/carbon/human", spots[0]));
  assert.ok(lines.some((l: string) => l.includes("<b>1</b>kW")));

  const core = world.spawn<any>("/obj/machinery/power/rtg/abductor", spots[5]);
  assert.ok(core.powerGen >= 280000, `the void core (${core.powerGen})`);
  assert.equal(core.irradiate, false);
  // A laser sets it off; a second blast destroys it
  const laser = world.spawn<any>("/obj/item/projectile/beam/laser", null);
  core.bulletAct(laser);
  assert.ok(core.goingKaboom, "overloading");
  core.exAct(1);
  assert.ok(core.destroyed, "gone");
});
