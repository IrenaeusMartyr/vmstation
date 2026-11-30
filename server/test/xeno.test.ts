// Xenos: drones plant weeds, eggs hug people, embryos burst into larvae
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("xeno life cycle", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { create } = await import("../src/engine/registry");
  const { SSxeno, xenoState } = await import("../src/game/antag/xeno");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const drone = create<any>("/mob/living/carbon/alien/humanoid");
  world.register(drone);
  drone.forceMove(floor);
  drone.initialize();
  drone.setCaste("drone");
  drone.plasma = 200;
  drone.useAction("weeds");
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/structure/alien/weeds/node")), "weed node");
  const egg = world.spawn<any>("/obj/structure/alien/egg/grown", floor);
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  SSxeno.fire();
  assert.ok(h.slots.wear_mask?.isType("/obj/item/clothing/mask/facehugger"), "facehugged");
  assert.equal(egg.status, "burst");
  xenoState.embryos.set(h, Date.now() - 10_000_000);
  SSxeno.fire();
  assert.equal(h.stat, Stat.Dead, "chestbursted");
  assert.ok([...world.mobs].some((m: any) => m.caste?.id === "larva"), "larva born");
});
