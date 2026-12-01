// The pay stand (pay_stand.dm): claim it with your ID, take card and holochip payments, trip a signaler
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("the pay stand", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { openAccount, getAccount } = await import("../src/game/economy");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const mk = (name: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", here);
    h.name = h.realName = name;
    const said: string[] = [];
    h.toChat = (m: string) => said.push(m);
    h.said = said;
    const id = world.spawn<any>("/obj/item/card/id", here);
    const acc = openAccount(name, "Assistant");
    acc.balance = 100;
    id.account = acc.id;
    id.registeredName = name;
    h.equipToSlot?.(id, "wear_id") ?? (h.slots.wear_id = id, id.forceMove(h));
    return { h, id, acc };
  };
  const owner = mk("Vendor Vic");
  const buyer = mk("Buyer Bea");
  const stand = world.spawn<any>("/obj/machinery/paystand", here);

  // Claiming it
  owner.h.putInActiveHand(owner.id);
  await stand.attackBy(owner.id, owner.h);
  stand.answer(owner.h, "name", "Vic's Snacks", { card: owner.id.id });
  assert.equal(stand.name, "Vic's Snacks");
  assert.equal(stand.myCard, owner.id);
  // Own card again: lock the bolts, and the wrench is refused
  await stand.attackBy(owner.id, owner.h);
  assert.ok(stand.locked);
  const wrench = world.spawn<any>("/obj/item/wrench", here);
  owner.h.dropItem?.(owner.id);
  owner.h.putInActiveHand(wrench);
  await stand.attackBy(wrench, owner.h);
  assert.ok(owner.h.said.some((m: string) => m.includes("currently locked")));

  // A card payment
  buyer.h.putInActiveHand(buyer.id);
  stand.answer(buyer.h, "card", "30", { card: buyer.id.id });
  assert.equal(getAccount(buyer.acc.id)!.balance, 70);
  assert.equal(getAccount(owner.acc.id)!.balance, 130);
  stand.answer(buyer.h, "card", "500", { card: buyer.id.id });
  assert.equal(getAccount(buyer.acc.id)!.balance, 70, "insufficient funds");
  stand.answer(buyer.h, "card", "0", { card: buyer.id.id });
  assert.ok(buyer.h.said.some((m: string) => m.includes("Invalid amount")));

  // Cash and coins are refused
  const cash = world.spawn<any>("/obj/item/stack/spacecash/c10", here);
  await stand.attackBy(cash, buyer.h);
  assert.ok(buyer.h.said.some((m: string) => m.includes("the 2000s")));

  // A signaler with a threshold of 50; payments add up across purchases
  const sig = world.spawn<any>("/obj/item/assembly/signaler", here);
  sig.secured = false;
  owner.h.dropItem?.(wrench);
  owner.h.putInActiveHand(sig);
  await stand.attackBy(sig, owner.h);
  stand.answer(owner.h, "signaler", "50", { sig: sig.id });
  assert.equal(stand.signaler, sig);
  let fired = 0;
  sig.signal = () => fired++;
  const chip = world.spawn<any>("/obj/item/holochip", here, { credits: 60 });
  buyer.h.dropItem?.(buyer.id);
  buyer.h.putInActiveHand(chip);
  stand.answer(buyer.h, "chip", "25", { chip: chip.id });
  assert.equal(chip.credits, 35);
  assert.equal(fired, 1, "the earlier 30 counts toward the threshold");
  assert.equal(stand.amountDeposited, 0, "and the count starts over");
  stand.answer(buyer.h, "chip", "25", { chip: chip.id });
  assert.equal(fired, 1, "under the threshold again");
  assert.equal(stand.amountDeposited, 25);
  assert.equal(getAccount(owner.acc.id)!.balance, 180);
});
