// Teleporter: lock a beacon, engage, walk in, land near the beacon
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "MetaStation";

test("teleporter", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const T = await import("../src/game/machinery/teleporter");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  const con = [...world.atoms.values()].find((a) => a instanceof T.TeleporterConsole && (a as any).powerStation?.teleporterHub) as any;
  assert.ok(con, "map has a linked teleporter");
  const st = con.powerStation, hub = st.teleporterHub;
  assert.equal(st.teleporterConsole, con, "linked both ways");
  assert.equal(hub.powerStation, st);
  for (const m of [con, st, hub]) m.stat = 0;
  const u = world.spawn<any>("/mob/living/carbon/human", con.getTurf());
  const far = [...world.level(world.stationZ)!.turfs].find((t: any) => t && !t.density && t.isType("/turf/open/floor") && Math.abs(t.x - hub.x) > 30) as any;
  const beacon = world.spawn<any>("/obj/item/beacon", far);
  // a renamed beacon is offered by its name and area
  beacon.name = "test beacon";
  beacon.renamed = true;
  assert.match(con.uiData(u).html, /Current regime: Teleporter/);
  let offered: string[] = [];
  (prompts as any).choose = async (_u: unknown, _t: string, opts: string[]) => {
    offered = opts;
    return opts.find((o) => o.startsWith("test beacon (")) ?? null;
  };
  await con.uiAct(u, "settarget", {});
  assert.ok(offered.length > 0, "beacons offered");
  assert.ok(con.target === beacon, "locked on the beacon");
  assert.ok((con.uiData(u).html as string).includes(`Current target: ${far.area.name} `));
  st.attackHand(u);
  assert.ok(st.engaged && hub.isReady(), "engaged");
  hub.calibrated = true;
  hub.bumpedBy(u);
  assert.ok(Math.max(Math.abs(u.x - far.x), Math.abs(u.y - far.y)) <= 1, "teleported next to the beacon");
  assert.equal(u.speciesId, "human", "calibrated: no fly");
});
