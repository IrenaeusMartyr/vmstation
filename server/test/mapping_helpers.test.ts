// mapping helpers do their thing at load and vanish; cycling airlocks shut their partner
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("airlock mapping helpers", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Airlock } = await import("../src/game/machinery/doors");
  await bootGame();
  const left = [...world.atoms.values()].filter((a) => a.isType("/obj/effect/mapping_helpers/airlock") && !a.destroyed);
  assert.equal(left.length, 0, "helpers cleaned up");
  const linked = [...world.atoms.values()].filter((a: any) => a instanceof Airlock && a.cycleLinked) as any[];
  console.log("cycle linked airlocks:", linked.length);
  // build our own pair: two doors 2 tiles apart facing each other
  let t = null as any;
  for (const c of world.level(world.stationZ)!.turfs) {
    if (!c || c.density || !c.isType("/turf/open/floor") || c.isBlocked()) continue;
    const e1 = c.getStep(4), e2 = e1?.getStep(4);
    if (e1 && e2 && !e1.isBlocked() && !e2.isBlocked() && !e1.density && !e2.density) { t = c; break; }
  }
  const a = world.spawn<any>("/obj/machinery/door/airlock", t);
  const b = world.spawn<any>("/obj/machinery/door/airlock", t.getStep(4).getStep(4));
  a.stat = 0; b.stat = 0;
  a.cyclelinkeddir = 4; b.cyclelinkeddir = 8;
  a.linkCycle(); b.linkCycle();
  assert.equal(a.cycleLinked, b);
  assert.equal(b.cycleLinked, a);
  const h = world.spawn<any>("/mob/living/carbon/human", t.getStep(4));
  b.open(true);
  await new Promise((r) => setTimeout(r, 1200));
  assert.ok(!b.density, "b open");
  a.tryOpen(h);
  await new Promise((r) => setTimeout(r, 1500));
  assert.ok(b.density, "opening a closed b");
  // unrestricted side: a door that needs access, but anyone from the east gets in
  a.reqAccess = [999];
  a.close(true);
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(a.allowed(h), false);
  a.unresSides = 4;
  assert.equal(a.allowed(h), true, "unrestricted from the east");
});
