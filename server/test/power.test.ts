// Power (powernet.dm, cable.dm, apc.dm, smes.dm, port_gen.dm): powernets build at roundstart and change as cable is
// laid and cut; APCs run their area from the grid and their cell; SMES units charge, discharge and take back excess
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("power", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const P = await import("../src/game/power/power");
  const { Apc, autoset } = await import("../src/game/power/apc");
  const { Smes } = await import("../src/game/power/smes");
  const { SSmachines } = await import("../src/controllers/subsystems");
  await bootGame();

  // Roundstart: the station's cables are in powernets, and APCs hang off them through their terminals
  const apcs = [...world.instancesOf(Apc)].filter((a) => a.z === world.stationZ);
  assert.ok(SSmachines.powernets.size > 0, "powernets built");
  assert.ok(apcs.length > 5, "station APCs");
  assert.ok(apcs.some((a) => a.terminal?.powernet), "an APC on the grid");
  assert.ok(apcs.every((a) => a.cell && a.hasElectronics === 2), "mapped APCs have cells and secured boards");

  // A test level: lay a line of cable with a coil
  const lvl = world.loadSpaceLevel("power test", "space", 30, 30, []);
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  // A powered area of our own (space is always unpowered)
  const room = world.getArea("/area/testroom");
  room.requiresPower = true;
  room.alwaysUnpowered = false;
  for (let x = 3; x <= 12; x++) for (let y = 3; y <= 6; y++) {
    const T = world.changeTurf(at(x, y), "/turf/open/floor/plating");
    T.area.turfs.splice(T.area.turfs.indexOf(T), 1);
    T.area = room;
    room.turfs.push(T);
  }
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 4));
  h.toChat = () => {};
  h.doAfter = async () => true;
  h.doMob = async () => true;
  // Insulated gloves, so that laying cable on a live network never shocks the builder
  h.equipToSlot(world.spawn<any>("/obj/item/clothing/gloves/color/yellow", at(5, 4)), "gloves", true);
  const coil = world.spawn<any>("/obj/item/stack/cable_coil", at(5, 4));
  assert.equal(coil.amount, 30, "a full coil");
  const lay = (x: number) => {
    h.forceMove(at(x, 4));
    return coil.placeTurf(at(x, 5), h);
  };
  const a = lay(4), b = lay(5);
  assert.ok(a.powernet && a.powernet === b.powernet, "neighbours merge into one network");
  assert.equal(a.linkedDirs, 4, "linked east");
  assert.equal(b.linkedDirs, 8, "linked west");
  // Two separate runs, then a joining piece merges them
  const c = lay(7), d = lay(8);
  assert.ok(c.powernet === d.powernet && c.powernet !== a.powernet, "a separate network");
  lay(6);
  assert.ok(a.powernet === d.powernet, "joined");
  assert.equal(a.powernet.cables.size, 5);
  // Cutting the middle splits it again (the far side rebuilds on the next microtask)
  const middle = at(6, 5).contents.find((x: any) => x instanceof P.Cable);
  middle.qdel();
  await Promise.resolve();
  assert.ok(a.powernet && d.powernet && a.powernet !== d.powernet, "cut in two");

  // A generator on the run: an RTG makes 1 kW per part rating
  const rtg = world.spawn<any>("/obj/machinery/power/rtg", at(4, 5));
  rtg.anchored = true;
  rtg.connectToNetwork();
  assert.equal(rtg.powernet, a.powernet, "the RTG joined the cable node under it");
  assert.ok(rtg.powerGen > 0);
  SSmachines.fire();
  SSmachines.fire();
  assert.equal(a.powernet.avail, rtg.powerGen, "last tick's generation is this tick's supply");

  // An APC wired into that net: it charges from the excess, and its channels follow the cell
  const apc = world.spawn<any>("/obj/machinery/power/apc", at(5, 6), { dir: 2, building: true });
  assert.ok(apc.opened && apc.stat & 4, "a fresh frame is open and unbuilt");
  const area = apc.area;
  // Board, screw it in, cell, wire it up
  const board = world.spawn<any>("/obj/item/electronics/apc", at(5, 6));
  h.forceMove(at(5, 5));
  h.putInActiveHand(board);
  await apc.attackBy(board, h);
  assert.equal(apc.hasElectronics, 1, "board in");
  const screwdriver = world.spawn<any>("/obj/item/screwdriver", at(5, 5));
  apc.screwdriverAct(h, screwdriver);
  assert.equal(apc.hasElectronics, 2, "secured");
  const cell = world.spawn<any>("/obj/item/stock_parts/cell/high", at(5, 5));
  h.putInActiveHand(cell);
  apc.attackBy(cell, h);
  assert.equal(apc.cell, cell, "cell in");
  // The terminal goes on the APC's own tile, on top of a cable laid there
  h.forceMove(at(5, 6));
  const big = world.spawn<any>("/obj/item/stack/cable_coil", at(5, 6));
  coil.placeTurf(at(5, 6), h);
  h.putInActiveHand(big);
  await apc.attackBy(big, h);
  assert.ok(apc.terminal, "terminal built");
  assert.equal(apc.terminal.powernet, at(5, 6).contents.find((x: any) => x instanceof P.Cable).powernet, "the terminal joined the network");
  apc.opened = 0;
  apc.operating = true;
  apc.updateIcon();
  apc.update();
  assert.ok(area.powered("equip"), "the area has power");
  // With the cell nearly empty and no long-term power, automatic channels drop
  cell.charge = cell.maxcharge * 0.1;
  apc.longtermpower = -10;
  apc.chargemode = 0;
  rtg.disconnectFromNetwork();
  SSmachines.fire();
  apc.process();
  assert.equal(apc.equipment, 1, "equipment auto-off below 15%");
  assert.equal(apc.lighting, 1, "lighting auto-off below 15%");
  assert.equal(apc.environ, 3, "environment stays on");
  assert.ok(!area.powered("equip") && area.powered("environ"));
  assert.equal(autoset(3, 0), 1);
  assert.equal(autoset(1, 1), 3);
  assert.equal(autoset(2, 2), 2);
  // An empty cell drops everything, and raises a power alarm
  cell.charge = 0;
  apc.process();
  assert.equal(apc.environ, 1, "everything off");
  assert.equal(area.poweralm, false, "power alarm");

  // SMES: charges from the terminal side and outputs to the cable under it, taking back what isn't used
  for (let x = 15; x <= 18; x++) world.changeTurf(at(x, 10), "/turf/open/floor/plating");
  const term = world.spawn<any>("/obj/machinery/power/terminal", at(15, 10), { dir: 4 });
  const smes = world.spawn<any>("/obj/machinery/power/smes", at(16, 10));
  assert.equal(smes.terminal, term, "found its terminal");
  for (let x = 15; x <= 18; x++) world.spawn("/obj/structure/cable", at(x, 10));
  P.makePowernets();
  assert.ok(smes.powernet && term.powernet && smes.powernet !== term.powernet, "input and output are separate networks");
  smes.charge = 1e6;
  smes.outputAttempt = true;
  smes.outputting = true;
  smes.outputLevel = 50000;
  const before = smes.charge;
  smes.process();
  assert.equal(smes.powernet.newavail, 50000, "output on the grid");
  assert.equal(smes.charge, before - 50000 * 0.05);
  // Nobody used it: at the next reset but one (when it has become avail) the excess goes back
  smes.powernet.reset();
  smes.powernet.reset();
  assert.ok(Math.abs(smes.charge - before) < 1, `restored (${smes.charge})`);
  void Smes;
});
