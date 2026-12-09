// Cargo exports, manifests, the shuttle blacklist and the export scanner
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cargo exports", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { exportItemAndContents, Export } = await import("../src/game/cargo/exports");
  const { cargo, buy, sell, supplyPacks, supplyBlacklisted } = await import("../src/game/cargo/cargo");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { departmentBudgets } = await import("../src/game/economy");
  await bootGame();
  const lvl = world.loadSpaceLevel("cargo test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;

  // Plasma sells; ten sheets are worth less than ten times one (elasticity), and a dry run changes nothing
  const one = world.spawn<any>("/obj/item/stack/sheet/mineral/plasma", at(2, 2));
  const ten = world.spawn<any>("/obj/item/stack/sheet/mineral/plasma", at(2, 3), { amount: 10 });
  const v1 = [...exportItemAndContents(one, 1, { dryRun: true }).totalValue.values()].reduce((a, b) => a + b, 0);
  const v10 = [...exportItemAndContents(ten, 1, { dryRun: true }).totalValue.values()].reduce((a, b) => a + b, 0);
  assert.ok(v1 > 0 && v10 >= v1 * 9, `${v1} ${v10}`);
  assert.ok(!one.destroyed, "dry run");
  // The original's istype(O, /datum/export/material) never holds: ten sheets are reported as ten, not 20000
  const rep = exportItemAndContents(ten, 1, { dryRun: true });
  const [plasmaExport] = [...rep.totalAmount.keys()];
  assert.ok(plasmaExport instanceof Export);
  assert.equal(rep.totalAmount.get(plasmaExport), 10);
  assert.ok(plasmaExport.printout(rep).startsWith("+"), plasmaExport.printout(rep));
  assert.equal(rep.exportedAtoms[0], ` ${ten.name}`, "names with a leading space");
  // A canister is ten and more for the gases in it
  const can = world.spawn<any>("/obj/machinery/portable_atmospherics/canister", at(5, 5));
  can.airContents.gases = {};
  can.airContents.set("bz", 10);
  const crep = exportItemAndContents(can, 1, { dryRun: true });
  assert.equal([...crep.totalValue.values()][0], 10 + 40);
  // An erroneously approved manifest costs nothing: sell_object() refuses its negative price
  const bad = world.spawn<any>("/obj/item/paper/fluff/jobs/cargo/manifest", at(6, 6));
  bad.orderCost = 1000;
  bad.errors = 1;
  bad.stamps.push({ state: "paper_stamp-qm", x: 0, y: 0, rot: 0 });
  const mrep = exportItemAndContents(bad, 1);
  assert.equal(mrep.totalValue.size, 0, "not reported");
  assert.ok(bad.destroyed, "but shredded");

  // A correctly stamped manifest is worth 200
  const sh = SSshuttle.shuttles.get("supply");
  assert.ok(sh, "a supply shuttle");
  const pack = supplyPacks().find((p) => !p.smallItem && !p.access && p.cost < 3000)!;
  departmentBudgets.CAR = 10000;
  cargo.orders = [{ id: 99, pack, orderer: "tester", ordererCkey: "tester", reason: "", approved: true }];
  buy();
  assert.equal(departmentBudgets.CAR, 10000 - pack.cost, "paid on shipping");
  const crate = sh!.turfs().flatMap((t: any) => t.contents).find((c: any) => c.isType("/obj/structure/closet/crate"));
  assert.ok(crate, "crate on the shuttle");
  const man = crate.contents.find((c: any) => c.isType("/obj/item/paper/fluff/jobs/cargo/manifest"));
  assert.ok(man && man.info.includes(pack.name), "with its manifest");
  man.errors = 0;
  man.stamps.push({ state: "paper_stamp-qm", x: 50, y: 80, rot: 0 });
  const before = departmentBudgets.CAR;
  sell();
  assert.ok(departmentBudgets.CAR >= before + 200, `manifest and crate sold (${departmentBudgets.CAR - before})`);
  assert.ok(cargo.lastExport.includes("approved manifest"), cargo.lastExport);

  // Something alive on board grounds the shuttle
  const mouse = world.spawn<any>("/mob/living/simple_animal/mouse", sh!.turfs().find((t: any) => !t.density) ?? null);
  assert.ok(supplyBlacklisted(), "no live organisms");
  mouse.qdel();
  assert.ok(!supplyBlacklisted());
});
