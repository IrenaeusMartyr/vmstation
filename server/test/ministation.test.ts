// MiniStation's issue tracker (#72): the items it lists, checked on the running map
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "MiniStation";

test("MiniStation", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { DockStatus } = await import("../src/game/shuttle/shuttle");
  const { NOPOWER } = await import("../src/game/machinery/machinery");
  const { cameranet } = await import("../src/game/silicon/cameranet");
  await bootGame();
  // The mapload timers (the silo link and the like) run a tick later
  await passTime(3);
  const all = (type: string) => [...world.atoms.values()].filter((a: any) => a.type === type && a.z === world.stationZ) as any[];
  const one = (type: string) => {
    const found = all(type);
    assert.equal(found.length, 1, `one ${type}`);
    return found[0];
  };

  // The ORM starts powered and works through the ore silo
  const orm = one("/obj/machinery/mineral/ore_redemption");
  assert.ok(!(orm.stat & NOPOWER), "the ORM starts powered");
  assert.ok(orm.remoteMats.silo, "linked to the silo");

  // The messaging server is linked into telecomms, and its key is on the bridge
  const server = one("/obj/machinery/telecomms/message_server/preset");
  assert.ok(server.decryptkey, "a key");
  const hub = one("/obj/machinery/telecomms/hub/preset");
  assert.ok(hub.links.includes(server), "the hub links the messaging server");
  const key = one("/obj/item/paper/monitorkey");
  assert.ok(key.info.includes(server.decryptkey), "the key paper has the key");

  // The AI shell has a charged cell
  const shell = one("/mob/living/silicon/robot/shell");
  assert.ok(shell.cell && shell.cell.charge > 0, "the shell has a cell");

  // One Pandemic, in virology; the operating theatre has none
  const pandemics = all("/obj/machinery/computer/pandemic");
  assert.equal(pandemics.length, 1);
  const vdoor = all("/obj/machinery/door/airlock/medical").find((d) => d.name === "Virology");
  assert.ok(vdoor && Math.abs(pandemics[0].x - vdoor.x) <= 2, "the Pandemic is in virology");

  // Every slime pen is in the xenobiology console's reach (its area, under its cameras)
  const con = one("/obj/machinery/computer/camera_advanced/xenobio");
  const pens = [...world.atoms.values()].filter((a: any) => a.type?.startsWith("/obj/machinery/door/window") && a.name === "Containment Pen") as any[];
  assert.ok(pens.length >= 6, "the pens");
  for (const p of pens) {
    assert.equal(p.getTurf().area, con.getTurf().area, "a pen in the console's area");
  }
  const xenoTurfs = [...world.atoms.values()].filter((a: any) => a.isTurf?.() && a.area === con.getTurf().area && !a.density) as any[];
  const unseen = xenoTurfs.filter((T) => (cameranet.getCameraChunk(T.x, T.y, T.z), !cameranet.checkTurfVis(T)));
  assert.deepEqual(unseen.map((T) => `${T.x},${T.y}`), [], "the cameras see all of xenobiology");

  // EVA's suit storage units hold their suits
  const eva = all("/obj/machinery/suit_storage_unit/standard_unit");
  assert.ok(eva.length >= 6 && eva.every((u) => u.suit && u.helmet), "EVA suits stocked");

  // Engineering keeps magboots, and the waste injector is on and piped
  assert.ok(all("/obj/item/clothing/shoes/magboots").some((b) => b.getTurf().area.type === "/area/engine/engineering"), "magboots in engineering");
  const waste = one("/obj/machinery/atmospherics/components/unary/outlet_injector/atmos/atmos_waste");
  assert.ok(waste.on && waste.nodes[0] && waste.parents[0], "the waste injector is on and connected");

  // The turret control is inside the AI satellite, with the turrets it runs
  const turretid = one("/obj/machinery/turretid");
  assert.equal(turretid.getTurf().area.type, "/area/ai_monitored/turret_protected/aisat");

  // The maintenance tiles that hold a room's APC, and the doors into maintenance, are maintenance: a radiation storm
  // spares them. The APCs still power their rooms
  const apcs = [...world.atoms.values()].filter((a: any) => a.isType?.("/obj/machinery/power/apc") && a.z === world.stationZ) as any[];
  // EVA's names an area the map doesn't have, so it powers the one it's in
  const remote = apcs.filter((A) => world.areas.has(A.areastring) && A.getTurf().area.isType("/area/maintenance"));
  assert.equal(remote.length, 13, remote.map((A) => A.areastring).join());
  for (const A of remote) assert.ok(A.area.type === A.areastring && A.area.apc === A, `the APC of ${A.areastring}`);
  assert.equal(new Set(apcs.map((A) => A.area)).size, apcs.length, "one APC an area");
  for (const D of all("/obj/machinery/door/airlock/maintenance")) assert.ok(D.getTurf().area.isType("/area/maintenance"), `${D.x},${D.y}`);

  // Showers on a north wall hang on it
  for (const W of all("/obj/machinery/shower")) if (W.dir === 2) assert.ok(W.pixelY >= 12, `the shower at ${W.x},${W.y}`);

  // The shuttles: supply and evac dock at the station
  const supply = SSshuttle.shuttles.get("supply") as any;
  assert.ok(supply, "a supply shuttle");
  const sup = supply.currentDock === "supply_home" ? DockStatus.AlreadyDocked : supply.canDock("supply_home");
  assert.ok(sup === DockStatus.CanDock || sup === DockStatus.AlreadyDocked, `supply fits its dock: ${sup}`);
  const em = SSshuttle.emergency as any;
  assert.ok(em, "an emergency shuttle");
  SSshuttle.request(null, "", false);
  SSshuttle.timer = -1;
  SSshuttle.fire();
  assert.equal(SSshuttle.mode, "docked", "evac docks");
  assert.equal(em.z, world.stationZ);
  process.exit(0);
});
