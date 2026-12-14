// The ore redemption machine and mining vendor (machine_redemption.dm, machine_vending.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("ORM and mining vendor", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { openAccount, getAccount } = await import("../src/game/economy");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && free(world.turfAt(t.x, t.y + 1, t.z)) && free(world.turfAt(t.x, t.y - 1, t.z)));
  const north: any = world.turfAt(here.x, here.y + 1, here.z);
  const south: any = world.turfAt(here.x, here.y - 1, here.z);
  const orm = world.spawn<any>("/obj/machinery/mineral/ore_redemption", here);
  orm.powered = () => true;
  orm.allowed = () => true;
  const { getMaterialRef } = await import("../src/game/materials");
  const mats = orm.remoteMats.matContainer;
  assert.ok(mats && !orm.remoteMats.silo, "spawned after the map: local storage");

  // Ore on the input side gets pulled in and smelted, all of it (the pickup rate never counts)
  const iron = world.spawn<any>("/obj/item/stack/ore/iron", north);
  iron.amount = 10;
  const plasma = world.spawn<any>("/obj/item/stack/ore/plasma", north);
  plasma.amount = 10;
  orm.process();
  assert.ok(iron.destroyed && plasma.destroyed, "both smelted");
  assert.equal(mats.materials.get(getMaterialRef("/datum/material/iron")), 10 * 2000);
  assert.ok(orm.points > 0, "worth something");
  // Ore by hand goes into the local material container like any stack: its materials, no points, no smelting bonus
  const sand = world.spawn<any>("/obj/item/stack/ore/glass", here);
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.putInHands(sand);
  const ptsBefore = orm.points;
  const glassBefore = mats.materials.get(getMaterialRef("/datum/material/glass"));
  await orm.attackBy(sand, h);
  assert.ok(sand.destroyed, "taken by the container");
  assert.ok(mats.materials.get(getMaterialRef("/datum/material/glass")) > glassBefore);
  assert.equal(orm.points, ptsBefore, "no points");

  // Claim the credits to a bank account
  const acct = openAccount("Miner", "Shaft Miner");
  const id = { account: acct.id, registeredName: "Miner", access: [] };
  h.getIdCard = () => id;
  const pts = orm.points;
  const before = acct.balance;
  await orm.uiAct(h, "Claim", {});
  assert.equal(getAccount(acct.id)!.balance, before + pts, "paid into the account");
  assert.equal(orm.points, 0);

  // Release sheets out of the output side
  await orm.uiAct(h, "Release", { id: "/datum/material/iron", sheets: 3 });
  const sheet = south.contents.find((c: any) => c.isType("/obj/item/stack/sheet/metal"));
  assert.ok(sheet && sheet.amount === 3, "three metal sheets out the south side");

  // Alloys: plasteel from iron and plasma, from the smelter techweb
  const alloys = orm.uiData(h).alloys;
  const plasteel = alloys.find((a: any) => a.id === "plasteel");
  assert.ok(plasteel && plasteel.amount > 0, "plasteel possible");
  await orm.uiAct(h, "Smelt", { id: plasteel.id, sheets: 2 });
  assert.ok(south.contents.some((c: any) => c.isType("/obj/item/stack/sheet/plasteel")), "plasteel out");

  // The vendor charges the bank account
  const vendor = world.spawn<any>("/obj/machinery/mineral/equipment_vendor", here);
  assert.equal(vendor.prizeList.length, 46, "the full list");
  const ka = vendor.prizeList.findIndex((p: any) => p.equipmentPath === "/obj/item/gun/energy/kinetic_accelerator");
  assert.ok(vendor.uiData().html.includes("Kinetic Accelerator</td><td>750"));
  acct.balance = 1000;
  const card = world.spawn<any>("/obj/item/card/id", here);
  card.account = acct.id;
  card.name = "Miner's ID";
  h.putInActiveHand(card);
  vendor.uiAct(h, "topic", { purchase: ka });
  assert.equal(acct.balance, 250, "750 for a PKA");
  assert.ok(here.contents.some((c: any) => c.isType("/obj/item/gun/energy/kinetic_accelerator")));
  const vmsgs: string[] = [];
  const oldChat = h.toChat;
  h.toChat = (m: string) => void vmsgs.push(m);
  vendor.uiAct(h, "topic", { purchase: ka });
  assert.ok(vmsgs.pop()!.includes("Insufficient credits for Kinetic Accelerator"));
  assert.equal(acct.balance, 250);
  h.toChat = oldChat;
  const golem = world.spawn<any>("/obj/machinery/mineral/equipment_vendor/golem", here);
  assert.equal(golem.prizeList.length, 54, "the golems' extras");
  assert.ok(golem.desc.includes("a few selections have been added"));
  golem.qdel();
  // Vouchers: a choice of kits
  const { prompts } = await import("../src/game/input");
  h.dropItem(card);
  const voucher = world.spawn<any>("/obj/item/mining_voucher", here);
  h.putInActiveHand(voucher);
  const oldChoose = prompts.choose;
  let offered: string[] = [];
  prompts.choose = async (_u: any, _t: string, options: string[]) => { offered = options; return "Survival Capsule and Explorer's Webbing"; };
  await vendor.redeemVoucher(voucher, h);
  prompts.choose = oldChoose;
  assert.equal(offered.length, 6);
  assert.ok(voucher.destroyed, "voucher used");
  const belt = here.contents.find((c: any) => c.isType("/obj/item/storage/belt/mining/vendor"));
  assert.ok(belt && belt.contents.some((c: any) => c.isType("/obj/item/survivalcapsule")), "the webbing comes with its capsule");
  // The conscript's access card
  const access = world.spawn<any>("/obj/item/card/mining_access_card", here);
  const blank = world.spawn<any>("/obj/item/card/id", here);
  access.afterAttack(blank, h, true);
  assert.ok(access.destroyed && blank.access.length >= 5);
});
