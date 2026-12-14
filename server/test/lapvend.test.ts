// The computer vendor (laptop_vendor.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("the computer vendor configures, charges for and fabricates a device", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.toChat = () => {};
  const v = world.spawn<any>("/obj/machinery/lapvend", here);
  const said: string[] = [];
  v.say = (m: string) => said.push(m);

  assert.ok(v.uiAct(h, "pick_device", { pick: 1 }));
  assert.equal(v.totalPrice, 99, "a basic laptop");
  assert.equal(v.uiAct(h, "pick_device", { pick: 2 }), false, "already picked");
  v.uiAct(h, "hw_cpu", { cpu: 2 });
  v.uiAct(h, "hw_battery", { battery: 3 });
  v.uiAct(h, "hw_netcard", { netcard: 1 });
  v.uiAct(h, "hw_card", { card: 1 });
  assert.equal(v.totalPrice, 99 + 299 + 499 + 99 + 199);
  assert.equal(v.uiKind, "computer_fabricator");
  const d = v.uiData();
  assert.ok(d.state === 1 && d.devtype === 1 && d.hw_cpu === 2 && d.totalprice === 1195, "the loadout page");
  v.uiAct(h, "confirm_order", {});
  assert.equal(v.state, 2);
  assert.equal(v.uiAct(h, "hw_cpu", { cpu: 1 }), false, "locked in");

  v.uiAct(h, "purchase", {});
  assert.ok(said.includes("Insufficient credits."));
  // A stack is only worth one of its bills to the vendor
  for (let i = 0; i < 2; i++) {
    const cash = world.spawn<any>("/obj/item/stack/spacecash/c1000", here);
    cash.amount = 2;
    h.putInActiveHand(cash);
    await v.attackBy(cash, h);
    assert.ok(cash.destroyed, "the whole stack is taken");
  }
  assert.equal(v.credits, 2000);
  v.uiAct(h, "purchase", {});
  assert.equal(v.state, 3);
  assert.equal(v.credits, 2000 - 1195);
  const laptop = here.contents.find((c: any) => c.isType("/obj/item/modular_computer/laptop"));
  assert.ok(laptop, "a laptop");
  assert.ok(laptop.cpu()?.isType("/obj/item/computer_hardware/processor_unit") && !laptop.cpu()?.isType("/obj/item/computer_hardware/processor_unit/small"), "the upgraded cpu");
  assert.ok(laptop.networkCard(), "a network card");
  assert.ok(laptop.cardSlot(), "a card slot");
  assert.ok(laptop.hardDrive(), "a drive");
  assert.ok(laptop.battery(), "a battery");

  // A tablet next
  v.uiAct(h, "clean_order", {});
  v.uiAct(h, "pick_device", { pick: 2 });
  assert.equal(v.totalPrice, 199);
  v.uiAct(h, "confirm_order", {});
  v.uiAct(h, "purchase", {});
  assert.ok(here.contents.some((c: any) => c.isType("/obj/item/modular_computer/tablet")), "a tablet");
  assert.equal(v.credits, 2000 - 1195 - 199);
});
