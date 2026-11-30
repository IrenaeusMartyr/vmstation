// teleporter: lock a beacon, engage, walk in, land near the beacon
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "MetaStation";

test("teleporter", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const T = await import("../src/game/machinery/teleporter");
  await bootGame();
  const con = [...world.atoms.values()].find((a) => a instanceof T.TeleporterConsole && (a as any).station()?.hub()) as any;
  assert.ok(con, "map has a linked teleporter");
  const st = con.station(), hub = st.hub();
  for (const m of [con, st, hub]) m.stat = 0;
  const u = world.spawn<any>("/mob/living/carbon/human", con.getTurf());
  const far = [...world.level(world.stationZ)!.turfs].find((t: any) => t && !t.density && t.isType("/turf/open/floor") && Math.abs(t.x - hub.x) > 30) as any;
  const beacon = world.spawn<any>("/obj/item/beacon", far);
  assert.ok(con.uiData().options.some((o: any) => o.id === beacon.id));
  con.uiAct(u, "target", { id: beacon.id });
  st.attackHand(u);
  assert.ok(st.engaged && hub.ready(), "engaged");
  hub.calibrated = true;
  hub.bumpedBy(u);
  assert.ok(Math.max(Math.abs(u.x - far.x), Math.abs(u.y - far.y)) <= 1, "teleported next to the beacon");
  assert.equal(u.speciesId, "human", "calibrated: no fly");
});
