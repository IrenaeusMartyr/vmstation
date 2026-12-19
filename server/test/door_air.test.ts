// Closed doors (and fans, foamed metal, false walls...) hold air. They didn't, for a while. Oops
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("closed doors block air", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { atmosCanPass } = await import("../src/game/atmos/air");
  const { Airlock } = await import("../src/game/machinery/airlock");
  await bootGame();
  const door = [...world.atoms.values()].find((a: any) => a instanceof Airlock && a.density && a.getTurf()?.isType("/turf/open")) as any;
  assert.ok(door, "a closed airlock");
  const t = door.getTurf();
  const n = world.neighbours(t).find((x: any) => x.isType("/turf/open") && !x.density)!;
  assert.equal(atmosCanPass(t, n), false, "closed door blocks");
  door.density = false;
  assert.equal(atmosCanPass(t, n), true, "open door lets air through");
  door.density = true;
  const fan = world.spawn<any>("/obj/structure/fans/tiny", n);
  const m = world.neighbours(n).find((x: any) => x !== t && x.isType("/turf/open") && !x.density)!;
  assert.equal(atmosCanPass(n, m), false, "tiny fans block air");
  fan.qdel();
});
