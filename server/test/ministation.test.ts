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

  // The original's own issues, fixed. Every pipe and device on the station joins something on each side (the pumps
  // inside canisters aside)
  const { AtmosMachinery } = await import("../src/game/atmos/atmosmachinery");
  const onStation = [...world.atoms.values()].filter((a: any) => a.z === world.stationZ && !a.destroyed) as any[];
  const open = onStation.filter((a) => a instanceof AtmosMachinery && a.loc === a.getTurf() && (a as any).nodes.some((n: unknown) => !n));
  assert.deepEqual(open.map((a) => `${a.type} ${a.x},${a.y}`), [], "no open pipe ends");

  // The AI satellite's SMES charges from the engine's network, which the station's SMES charge from too
  const smes = all("/obj/machinery/power/smes");
  const sat = smes.find((S) => S.getTurf().area.type === "/area/ai_monitored/turret_protected/aisat");
  assert.ok(sat?.terminal?.powernet, "the satellite's SMES has a cable under its terminal");
  for (const S of smes) assert.equal(S.terminal.powernet, sat.terminal.powernet, `the SMES at ${S.x},${S.y} charges from the same network`);
  assert.ok([...sat.terminal.powernet.nodes].some((m: any) => m.isType("/obj/machinery/power/generator")), "the TEG is on it");

  // Every room has an APC, a fire alarm and an air vent; the Chapel Office is the chapel's
  const rooms = new Map<any, any[]>();
  for (const T of world.level(world.stationZ)!.turfs as any[]) if (T?.area && !T.density && T.isType("/turf/open/floor")) rooms.set(T.area, [...(rooms.get(T.area) ?? []), T]);
  const inRoom = (A: unknown, type: string) => onStation.some((a) => a.isType?.(type) && a.getTurf?.()?.area === A);
  for (const [A, floors] of rooms) {
    if (!A.requiresPower || A.isType("/area/shuttle") || A.isType("/area/space")) continue;
    assert.ok(A.apc, `${A.name} has an APC`);
    if (floors.length < 6 || A.isType("/area/maintenance")) continue;
    assert.ok(inRoom(A, "/obj/machinery/firealarm"), `${A.name} has a fire alarm`);
    if (!A.isType("/area/ai_monitored/nuke_storage")) assert.ok(inRoom(A, "/obj/machinery/atmospherics/components/unary/vent_pump"), `${A.name} has an air vent`);
    if (inRoom(A, "/obj/machinery/atmospherics/components/unary/vent_pump")) assert.ok(inRoom(A, "/obj/machinery/airalarm"), `${A.name} has an air alarm`);
  }
  assert.ok(!world.areas.has("/area/chapel/office") || ![...rooms.keys()].some((A) => A.type === "/area/chapel/office"), "no Chapel Office area of one tile");

  // Every job has a place to start
  const { JOBS } = await import("../src/game/jobs");
  const starts = new Set(onStation.filter((a) => a.isType?.("/obj/effect/landmark/start")).map((a) => a.name));
  for (const [title, job] of JOBS) if (job.totalPositions !== 0 || job.spawnPositions !== 0) assert.ok(starts.has(title), `a start for the ${title}`);

  // Each camera has a name of its own: the consoles list them by name
  const tags = onStation.filter((a) => a.isType?.("/obj/machinery/camera")).map((C) => C.cTag);
  assert.ok(tags.every(Boolean), "every camera is named");
  assert.deepEqual(tags.filter((t, i) => tags.indexOf(t) !== i), [], "no two cameras share a name");

  // No cable joins nothing, and nothing is doubled on its tile
  const cables = onStation.filter((a) => a.type === "/obj/structure/cable");
  const cableAt = new Map<string, number>();
  for (const C of cables) cableAt.set(`${C.x},${C.y}`, (cableAt.get(`${C.x},${C.y}`) ?? 0) + 1);
  assert.deepEqual([...cableAt].filter(([, n]) => n > 1).map(([k]) => k), [], "one cable a tile");
  const lone = cables.filter((C) => [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => !cableAt.has(`${C.x + dx},${C.y + dy}`)));
  assert.deepEqual(lone.map((C) => `${C.x},${C.y}`), [], "no cable on its own");
  const tables = onStation.filter((a) => a.isType?.("/obj/structure/table")).map((t) => `${t.x},${t.y}`);
  assert.deepEqual(tables.filter((t, i) => tables.indexOf(t) !== i), [], "one table a tile");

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
