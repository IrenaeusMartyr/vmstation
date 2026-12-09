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
  assert.ok(vendor.uiData(h).prizes.length > 40, "the full list");
  acct.balance = 1000;
  vendor.uiAct(h, "buy", { path: "/obj/item/gun/energy/kinetic_accelerator" });
  assert.equal(acct.balance, 250, "750 for a PKA");
  assert.ok(here.contents.some((c: any) => c.isType("/obj/item/gun/energy/kinetic_accelerator")));
  // Vouchers
  const voucher = world.spawn<any>("/obj/item/mining_voucher", here);
  h.putInActiveHand(voucher);
  const { handleUIAction } = await import("../src/game/ui");
  const p: any = new Proxy({ mob: h } as any, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  await handleUIAction(p, "miningvoucher", "redeem", { vendor: vendor.id, voucher: voucher.id, kit: "Crusher Kit" });
  assert.ok(voucher.destroyed, "voucher used");
  assert.ok(here.contents.some((c: any) => c.isType("/obj/item/twohanded/kinetic_crusher")));
});
