// Pipe dispensers spit out fittings and eat them back
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("pipe dispenser", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const u = world.spawn<any>("/mob/living/carbon/human", floor);
  const d = world.spawn<any>("/obj/machinery/pipedispenser", floor);
  d.anchored = true;
  // world.time is 0 in tests; wait counts from it
  d.wait = -100;
  d.uiAct(u, "topic", { makepipe: "/obj/machinery/atmospherics/components/binary/pump" });
  const f = floor.contents.find((c: any) => c.isType("/obj/item/pipe")) as any;
  assert.ok(f && f.pipeType.endsWith("binary/pump"), "gas pump fitting");
  u.putInHand(f, u.activeHand);
  d.attackBy(f, u);
  assert.ok(f.destroyed, "recycled");
  const dd = world.spawn<any>("/obj/machinery/pipedispenser/disposal", floor);
  dd.anchored = true;
  dd.wait = -100;
  dd.uiAct(u, "topic", { dmake: "/obj/structure/disposalpipe/segment" });
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/structure/disposalconstruct")), "disposal pipe");
});
