// The recharger, the cell charger and the space heater (recharger.dm, cell_charger.dm, spaceheater.dm), and get_cell()
process.env.VMSTATION_ENV = "testing";
import { test, before } from "node:test";
import assert from "node:assert/strict";

let world: any, level: any, H: any;
const at = (x: number, y: number) => world.turfAt(x, y, level.z);
const spawn = (path: string, x = 5, y = 5) => world.spawn(path, at(x, y));
const said = () => H.said.at(-1) ?? "";
const states = (A: any) => A.overlays.map((o: any) => o.state);
const hold = (I: any) => (H.getActiveHeld()?.forceMove(at(3, 3)), H.putInHand(I, H.activeHand), I);

before(async () => {
  const { bootGame } = await import("../src/game/index");
  await bootGame();
  ({ world } = await import("../src/engine/world"));
  level = world.loadSpaceLevel("chargers test", "space", 20, 20, []);
  for (let x = 2; x <= 15; x++) for (let y = 2; y <= 15; y++) at(x, y).changeTurf("/turf/open/floor/plasteel/airless");
  at(5, 5).area.powerEquip = true;
  H = spawn("/mob/living/carbon/human", 5, 6);
  H.said = [];
  H.toChat = (m: string) => H.said.push(m);
  H.doAfter = async () => true;
});

test("a recharger charges what it takes at the cell's own rate", () => {
  const R = spawn("/obj/machinery/recharger");
  R.stat = 0;
  const gun = hold(spawn("/obj/item/gun/energy/laser"));
  gun.cell.charge = 0;
  R.attackBy(gun, H);
  assert.equal(gun.loc, R);
  assert.equal(R.iconState, "rechargeroff", "looking it over");
  R.process(2);
  assert.equal(gun.cell.charge, gun.cell.chargerate);
  assert.equal(R.iconState, "recharger1");
  gun.cell.charge = gun.cell.maxcharge;
  R.process(2);
  assert.equal(R.iconState, "recharger2");
  assert.ok(R.examine(H).join().includes("cell is at <b>100%</b>"));
  const wrench = spawn("/obj/item/wrench");
  R.attackBy(wrench, H);
  assert.ok(R.anchored && said().includes("Remove the charging item first"));
  R.attackHand(H);
  assert.ok(gun.loc === H && R.iconState === "recharger0");
  R.attackBy(wrench, H);
  assert.ok(!R.anchored && R.iconState === "rechargeroff");
  R.attackBy(gun, H);
  assert.ok(gun.loc === H && said().includes("isn't connected to anything"));
});

test("a laser rifle magazine fills a shot at a time", () => {
  const R = spawn("/obj/machinery/recharger", 7, 5);
  R.stat = 0;
  const M = hold(spawn("/obj/item/ammo_box/magazine/recharge"));
  M.storedAmmo.length = M.maxAmmo - 1;
  R.attackBy(M, H);
  R.process(2);
  assert.equal(M.storedAmmo.length, M.maxAmmo);
  R.process(2);
  assert.equal(M.storedAmmo.length, M.maxAmmo);
});

test("the cell charger shows the cell and how full it is", () => {
  const C = spawn("/obj/machinery/cell_charger", 9, 5);
  C.stat = 0;
  const cell = hold(spawn("/obj/item/stock_parts/cell/high"));
  cell.charge = 0;
  C.attackBy(cell, H);
  assert.deepEqual(states(C).slice(0, 3), [cell.iconState, "ccharger-on", "ccharger-o0"]);
  C.process(2);
  assert.equal(cell.charge, 500);
  cell.charge = cell.maxcharge / 2;
  C.updateIcon();
  assert.ok(states(C).includes("ccharger-o2"));
  assert.ok(C.examine(H).join().includes("Current charge: 50%"));
  C.attackHand(H);
  assert.ok(cell.loc === H && !C.charging && !states(C).length);
});

test("a space heater works off its cell, and its settings are behind the hatch", async () => {
  const S = spawn("/obj/machinery/space_heater", 11, 5);
  S.stat = 0;
  const { returnAir } = await import("../src/game/atmos/air");
  const air = returnAir(at(11, 5));
  air.set("o2", 20);
  air.temperature = 250;
  assert.ok(S.cell && S.iconState === "sheater-off");
  await S.uiAct(H, "power", {});
  assert.ok(S.on && S.iconState === "sheater-standby");
  assert.equal(await S.uiAct(H, "target", { adjust: 20 }), false, "the hatch is closed");
  const before = S.cell.charge;
  S.process(2);
  assert.equal(S.iconState, "sheater-heat");
  assert.ok(air.temperature > 250 && S.cell.charge < before);
  S.attackBy(spawn("/obj/item/screwdriver"), H);
  assert.ok(S.panelOpen && states(S).includes("sheater-open"));
  await S.uiAct(H, "target", { adjust: 500 });
  assert.equal(S.targetTemperature, 60 + 273.15, "no hotter than its parts allow");
  await S.uiAct(H, "mode", { mode: "cool" });
  assert.equal(S.setMode, "cool");
  await S.uiAct(H, "eject", {});
  S.process(2);
  assert.ok(!S.cell && !S.on);
  assert.ok(S.examine(H).join().includes("There is no power cell installed"));
});

test("an inducer charges loose cells too", async () => {
  const I = spawn("/obj/item/inducer");
  const cell = spawn("/obj/item/stock_parts/cell/high", 5, 7);
  cell.charge = cell.maxcharge - 1500;
  await I.recharge(cell, H);
  assert.equal(cell.charge, cell.maxcharge);
  assert.equal(I.cell.charge, I.cell.maxcharge - 1500);
});
