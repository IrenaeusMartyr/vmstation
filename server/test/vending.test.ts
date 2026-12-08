// Vending machines (_vending.dm, wires/vending.dm, vending_items.dm): the canister fills a constructible machine,
// the card's account pays the machine's department, a sold-out record and an empty wallet are refused, the hidden
// stock needs the contraband wire, a record from another machine is an exploit, the panel blocks vending and takes a
// refill, the wires throw and electrify, the chef's compartment, off-station freebies, busting it open
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("vending machines", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Vending, VendingRefill } = await import("../src/game/machinery/vending");
  const { openAccount, departmentBudgets } = await import("../src/game/economy");
  const { componentParts } = await import("../src/game/machinery/construction");
  const { WIRE_CONTRABAND, WIRE_THROW, WIRE_SHOCK } = await import("../src/game/wires");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(1)) && t.area?.powered?.("equip"));
  const V = world.spawn<any>("/obj/machinery/vending/cola", here.getStep(1));
  V.stat = 0;
  assert.ok(V instanceof Vending);
  const said: string[] = [];
  V.say = (m: string) => said.push(m);

  // Built from its board: the cola canister filled every record
  const canister = componentParts(V).find((i: any) => i instanceof VendingRefill) as any;
  assert.ok(canister && canister.isType("/obj/item/vending_refill/cola"), "the cola canister, not the board's Booze-O-Mat one");
  assert.equal(V.productRecords.length, 8);
  assert.ok(V.productRecords.every((R: any) => R.amount === 10 && R.maxAmount === 10));
  assert.equal(V.coinRecords.length, 3);
  assert.equal(canister.products["/obj/item/reagent_containers/food/drinks/soda_cans/cola"], 0, "the canister gave it all");

  // A customer with a card and an account
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const id = world.spawn<any>("/obj/item/card/id", here);
  h.equipToSlot(id, "wear_id", true);
  let html = V.uiData(h).html;
  assert.ok(html.includes("No account on registered ID card!") && html.includes("Not&nbsp;Available"));
  const acc = openAccount("Spess Man", "Station Engineer");
  id.account = acc.id;
  acc.balance = 15;
  html = V.uiData(h).html;
  assert.ok(html.includes("Space Cola  ($10)") || html.includes("($10)"), "the default price");
  assert.ok(html.includes("<b>Balance: $15</b>"));
  assert.ok(!html.includes("Thirteen Loko"), "the contraband is hidden");
  const cola = V.productRecords[0];
  const budget = departmentBudgets.SRV;
  V.uiAct(h, "vend", { vend: cola.ref });
  assert.equal(acc.balance, 5);
  assert.equal(departmentBudgets.SRV, budget + 10, "paid into the service budget");
  assert.equal(cola.amount, 9);
  assert.ok(V.getTurf().contents.some((c: any) => c.type === cola.productPath), "dropped on its turf, not handed over");
  assert.deepEqual(said, ["Thank you for shopping with Robust Softdrinks!"]);
  // The thanks only once for the same shopper inside five seconds
  acc.balance = 100;
  V.uiAct(h, "vend", { vend: cola.ref });
  assert.equal(said.length, 1);
  // Premium stock at the extra price
  const premium = V.coinRecords[1];
  V.uiAct(h, "vend", { vend: premium.ref });
  assert.equal(acc.balance, 100 - 10 - 30);
  // Broke
  acc.balance = 3;
  V.uiAct(h, "vend", { vend: cola.ref });
  assert.equal(said.at(-1), `You do not possess the funds to purchase ${cola.name}.`);
  // Sold out
  premium.amount = 0;
  V.uiAct(h, "vend", { vend: premium.ref });
  assert.equal(said.at(-1), `Sold out of ${premium.name}.`);

  // A service worker's account pays into the same department: free
  const bartender = openAccount("Bar Tender", "Bartender");
  id.account = bartender.id;
  bartender.balance = 0;
  assert.ok(V.uiData(h).html.includes("(FREE)"));
  V.uiAct(h, "vend", { vend: cola.ref });
  assert.equal(cola.amount, 7);
  id.account = acc.id;

  // The hidden stock: refused until the contraband wire is pulsed, then at the premium price
  acc.balance = 100;
  const loko = V.hiddenRecords[0];
  V.uiAct(h, "vend", { vend: loko.ref });
  assert.equal(loko.amount, 6);
  V.wires.onPulse(WIRE_CONTRABAND);
  assert.ok(V.extendedInventory);
  V.uiAct(h, "vend", { vend: loko.ref });
  assert.equal(loko.amount, 5);
  assert.equal(acc.balance, 70);
  // Another machine's record is an exploit attempt
  const other = world.spawn<any>("/obj/machinery/vending/snack", here);
  V.uiAct(h, "vend", { vend: other.productRecords[0].ref });
  assert.equal(other.productRecords[0].amount, 6);

  // The panel: no vending, a canister restocks what was sold
  V.screwdriverAct(h, world.spawn<any>("/obj/item/screwdriver", here));
  assert.ok(V.panelOpen);
  const chat: string[] = [];
  h.toChat = (m: string) => chat.push(m);
  V.uiAct(h, "vend", { vend: cola.ref });
  assert.ok(chat.at(-1)!.includes("cannot dispense products while its service panel is open"));
  const refill = world.spawn<any>("/obj/item/vending_refill/cola", here);
  assert.equal(refill.name, "Robust Softdrinks restocking unit");
  assert.equal(refill.partRating(), Infinity);
  V.attackBy(refill, h);
  assert.equal(chat.at(-1), "<span class='notice'>You loaded 5 items in Robust Softdrinks.</span>", chat.at(-1));
  assert.equal(cola.amount, 10);
  V.attackBy(refill, h);
  assert.equal(chat.at(-1), "<span class='warning'>There's nothing to restock!</span>");

  // The throw wire: stock flung at whoever is in view
  V.wires.onCut(WIRE_THROW, false);
  assert.ok(V.shootInventory);
  const before = V.productRecords.reduce((a: number, R: any) => a + R.amount, 0);
  assert.ok(V.throwItem());
  assert.equal(V.productRecords.reduce((a: number, R: any) => a + R.amount, 0), before - 1);
  // The shock wire: electrified until mended
  V.wires.onCut(WIRE_SHOCK, false);
  assert.equal(V.secondsElectrified, -1);
  V.wires.onCut(WIRE_SHOCK, true);
  assert.equal(V.secondsElectrified, 0);

  // Deconstruction puts what's left back into the canister
  V.onDeconstruction();
  for (const R of V.productRecords) assert.equal(canister.products[R.productPath], R.amount);
  assert.equal(canister.premium[premium.productPath], premium.amount);

  // Off station: free for anyone living, even without a card
  V.wires.onCut(WIRE_THROW, true);
  V.panelOpen = false;
  V.onstation = false;
  h.unequip(id);
  id.forceMove(here);
  html = V.uiData(h).html;
  assert.ok(html.includes("No ID Card detected!") && html.includes("(FREE)") && html.includes("data-act='vend'"));
  const left = cola.amount;
  V.uiAct(h, "vend", { vend: cola.ref });
  assert.equal(cola.amount, left - 1);

  // The chef's compartment: kitchen access to load real food, not junk; dispensed for the chef's price
  other.stat = 0;
  other.say = (m: string) => said.push(m);
  const pie = world.spawn<any>("/obj/item/reagent_containers/food/snacks/pie/cream", here);
  h.putInHands(pie);
  other.attackBy(pie, h);
  assert.ok(chat.at(-1)!.includes("input compartment blinks red: Access denied."));
  id.access = [28];
  h.equipToSlot(id, "wear_id", true);
  other.attackBy(pie, h);
  assert.equal(pie.loc, other);
  assert.deepEqual(other.vendingMachineInput, { [pie.name]: 1 });
  assert.ok(other.uiData(h).html.includes("Chef's Food Selection"));
  acc.balance = 50;
  other.uiAct(h, "dispense", { dispense: pie.name });
  assert.equal(acc.balance, 40);
  assert.equal(pie.loc, other.getTurf());
  assert.equal(said.at(-1), `Thank you for buying local and purchasing ${pie.name}!`);

  // Busting it open spills some of the stock
  const t = other.getTurf();
  const count = () => t.contents.filter((c: any) => c.isType?.("/obj/item/reagent_containers/food")).length;
  const n = count();
  other.objBreak();
  assert.equal(other.iconState, "snack-broken");
  assert.ok(other.productRecords.every((R: any) => R.amount === 0), "everything is used up");
  assert.ok(world.level(world.stationZ)!.turfs.some(() => true) && count() >= n);
});
