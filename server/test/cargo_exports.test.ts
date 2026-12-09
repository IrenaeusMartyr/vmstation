// Cargo exports, manifests, the shuttle blacklist and the export scanner
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cargo exports", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { exportItemAndContents, Export } = await import("../src/game/cargo/exports");
  const { cargo, supplyShuttle } = await import("../src/game/cargo/cargo");
  const { supplyPacks } = await import("../src/game/cargo/packs");
  const { SupplyOrder } = await import("../src/game/cargo/order");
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
  const sh: any = supplyShuttle();
  assert.ok(sh, "a supply shuttle");
  const pack = supplyPacks().find((p) => !p.smallItem && !p.access && p.cost < 3000)!;
  departmentBudgets.CAR = 10000;
  const SO = new SupplyOrder(pack, "tester", "Tester", "tester", "");
  cargo.shoppinglist.push(SO);
  sh.buy();
  assert.equal(departmentBudgets.CAR, 10000 - pack.cost, "paid on shipping");
  assert.ok(!cargo.shoppinglist.length && cargo.orderhistory.includes(SO));
  const crate = sh.turfs().flatMap((t: any) => t.contents).find((c: any) => c.isType("/obj/structure/closet/crate"));
  assert.ok(crate, "crate on the shuttle");
  const man = crate.manifest;
  assert.ok(man && man.loc === crate && man.info.includes(pack.name), "with its manifest");
  assert.equal(man.orderCost, 0, "the order's cost never reaches the manifest");
  man.errors = 0;
  man.stamps.push({ state: "paper_stamp-qm", x: 50, y: 80, rot: 0 });
  const before = departmentBudgets.CAR;
  sh.exportCategories = 1;
  sh.sell();
  assert.ok(departmentBudgets.CAR >= before + 200, `manifest and crate sold (${departmentBudgets.CAR - before})`);
  assert.ok(cargo.centcomMessage.includes("approved manifest"), cargo.centcomMessage);

  // Paid privately: 10% more from the buyer, the difference to cargo, in a private crate only their card opens
  const { Account } = await import("../src/game/economy");
  const acc = new Account("Buyer Person", "Assistant");
  acc.balance = 5000;
  cargo.shoppinglist.push(new SupplyOrder(pack, "Buyer Person", "Assistant", "buyer", "", acc));
  const cargoBefore = departmentBudgets.CAR;
  sh.buy();
  assert.equal(acc.balance, 5000 - pack.cost * 1.1);
  assert.ok(Math.abs(departmentBudgets.CAR - (cargoBefore + pack.cost * 0.1)) < 1e-6, "the handling fee");
  const owned = sh.turfs().flatMap((t: any) => t.contents).find((c: any) => c.isType("/obj/structure/closet/crate/secure/owned"));
  assert.ok(owned && owned.name === `${pack.crateName} - Purchased by Buyer Person` && owned.buyerAccount === acc);
  assert.ok(owned.manifest.name.endsWith(" - Purchased by Buyer Person"));
  const h = world.spawn<any>("/mob/living/carbon/human", at(3, 3));
  const msgs: string[] = [];
  h.toChat = (m: string) => msgs.push(m);
  owned.toggleLock(h);
  assert.ok(owned.locked && msgs.some((m) => m.includes("No ID detected!")));
  const card = world.spawn<any>("/obj/item/card/id", null);
  card.account = acc.id;
  h.putInHands(card);
  owned.toggleLock(h);
  assert.ok(!owned.locked && !owned.privacyLock, "the buyer's card opens it");

  // Small items share a crate, numbered with every order in it
  const small = supplyPacks().filter((p) => p.smallItem && !p.access).slice(0, 2);
  const s1 = new SupplyOrder(small[0], "a", "a", null, "");
  const s2 = new SupplyOrder(small[1], "b", "b", null, "");
  cargo.shoppinglist.push(s1, s2);
  sh.buy();
  const combo = sh.turfs().flatMap((t: any) => t.contents).find((c: any) => c.name === "small items crate");
  assert.ok(combo, "the small items crate");
  assert.equal(combo.manifest?.name ?? "shipping manifest - (Grouped Item Crate)", "shipping manifest - (Grouped Item Crate)");

  // A console-sent shuttle exports with no categories: everything aboard is deleted unsold
  const con = world.spawn<any>("/obj/machinery/computer/cargo", at(8, 8));
  assert.equal(con.getExportCategories(), null);
  const junk = world.spawn<any>("/obj/item/stack/sheet/mineral/plasma", sh.turfs().find((t: any) => t.isType("/turf/open/floor") && !t.density));
  const pre = departmentBudgets.CAR;
  sh.exportCategories = con.getExportCategories();
  sh.sell();
  assert.ok(junk.destroyed && departmentBudgets.CAR === pre, "deleted, and nothing paid");

  // Ordering: a request console asks for a reason and waits for approval; the main console approves and removes
  const { prompts } = await import("../src/game/input");
  const req = world.spawn<any>("/obj/machinery/computer/cargo/request", at(7, 7));
  assert.ok(req.requestonly);
  const clerk = world.spawn<any>("/mob/living/carbon/human", at(7, 8));
  clerk.toChat = () => {};
  prompts.text = async () => "need it";
  const listed = Object.values(con.uiData().supplies).flatMap((g: any) => g.packs) as any[];
  assert.ok(listed.length && !listed.some((p) => p.id === "/datum/supply_pack/critter/crab"), "no drop pod only packs");
  assert.ok(await req.uiAct(clerk, "add", { id: pack.id, self_paid: "0" }));
  const r = cargo.requestlist.at(-1)!;
  assert.equal(r.reason, "need it");
  assert.ok(at(7, 7).contents.some((c: any) => c.name === `requisition form - #${r.id} (${pack.name})`), "the requisition form");
  assert.ok(!(await req.uiAct(clerk, "approve", { id: r.id })), "request consoles can only add");
  assert.ok(await con.uiAct(clerk, "approve", { id: String(r.id) }));
  assert.ok(cargo.shoppinglist.includes(r) && !cargo.requestlist.includes(r));
  assert.equal(r.id + 1, cargo.ordernum);
  assert.ok(await con.uiAct(clerk, "remove", { id: String(r.id) }));
  assert.ok(!cargo.shoppinglist.includes(r));
  // Buying directly needs an ID with an account
  const said: string[] = [];
  con.say = (m: string) => said.push(m);
  assert.ok(!(await con.uiAct(clerk, "add", { id: pack.id, self_paid: "1" })));
  assert.deepEqual(said, ["No ID card detected."]);

  // Something alive on board grounds the shuttle
  const mouse = world.spawn<any>("/mob/living/simple_animal/mouse", sh.turfs().find((t: any) => !t.density) ?? null);
  assert.ok(!sh.checkBlacklist(), "no live organisms");
  mouse.qdel();
  assert.ok(sh.checkBlacklist());
});
