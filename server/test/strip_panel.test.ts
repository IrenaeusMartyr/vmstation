// The strip panel (mob.dm, living.dm, carbon.dm and human.dm show_inv and Topic), do_mob() against do_after(),
// climbing structures (structures.dm), the meat spike (kitchen_spike.dm) and cremation (carbon/life.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("strip panel, do_mob, climbing, meat spike, cremation", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  const { dragDrop } = await import("../src/game/click");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const windows: any[] = [];
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: (w: any) => windows.push(w) } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const finish = (m: any) => m.tickDoAfters(world.time + 1000000);
  const flush = () => new Promise((r) => setImmediate(r));

  const a = world.spawn<any>("/mob/living/carbon/human", at(0));
  const b = world.spawn<any>("/mob/living/carbon/human", at(1));
  a.client = stub();
  const chat: string[] = [];
  a.toChat = (m: string) => chat.push(m);

  // Dragging b onto a shows a b's inventory
  dragDrop(a, b, a);
  const win = windows.at(-1);
  assert.equal(win?.kind, "browse", "the strip panel opened");
  assert.ok(win.data.html.includes("Exosuit:") && win.data.html.includes("left hand:"), "the human's panel");
  assert.equal(a.machine, b, "set_machine");

  // Taking off their shoes: do_mob over the strip delay
  const shoes = world.spawn<any>("/obj/item/clothing/shoes/sneakers/black", b);
  b.equipToSlot(shoes, "shoes", true);
  const p = b.uiAct(a, "item", { slot: "shoes" });
  await flush();
  assert.ok(a.doAfters.length === 1 && a.doAfters[0].kind === 1, "a do_mob");
  finish(a);
  await p;
  assert.ok(!b.slots.shoes && shoes.loc === b.getTurf(), "stripped onto the floor");

  // Putting something held into their hand
  const pen = world.spawn<any>("/obj/item/pen", at(0));
  a.putInActiveHand(pen);
  const p2 = b.uiAct(a, "item", { slot: "hands", hand_index: 1 });
  await flush();
  finish(a);
  await p2;
  assert.equal(b.held[0], pen, "put in their left hand");

  // A covered slot can't be reached
  const suit = world.spawn<any>("/obj/item/clothing/suit/space", b);
  b.equipToSlot(suit, "wear_suit", true);
  if (b.checkObscuredSlots(true).includes("w_uniform")) {
    chat.length = 0;
    await b.uiAct(a, "item", { slot: "w_uniform" });
    assert.ok(chat.some((m) => m.includes("Something is covering it")), "covered");
  }

  // Emptying a pocket: moving away interrupts do_mob, and they feel it
  const uniform = world.spawn<any>("/obj/item/clothing/under/color/grey", b);
  b.unequip(suit, true);
  b.equipToSlot(uniform, "w_uniform", true);
  const coin = world.spawn<any>("/obj/item/coin/iron", b);
  b.equipToSlot(coin, "l_store", true);
  const bChat: string[] = [];
  b.toChat = (m: string) => bChat.push(m);
  const p3 = b.uiAct(a, "pockets", { side: "left" });
  await flush();
  b.forceMove(at(2));
  a.tickDoAfters(world.time);
  await p3;
  assert.ok(b.slots.l_store === coin && bChat.some((m) => m.includes("left pocket being fumbled")), "fumbled");
  b.forceMove(at(1));

  // do_after takes the carbon's coefficient (sanity), do_mob doesn't
  a.physiology.doAfterSpeed = 2;
  void a.doAfter(10, null);
  void a.doMob(b, 10);
  const [after, mob] = a.doAfters;
  assert.ok(after.end - after.start >= 17 && mob.end - mob.start < 11, "do_after slower, do_mob not");
  a.tickDoAfters(world.time + 1000000);
  a.physiology.doAfterSpeed = 1;

  // Climbing a table: twenty deciseconds, the twenty decisecond stun after
  const table = world.spawn<any>("/obj/structure/table", at(1));
  b.forceMove(at(3));
  const climb = table.climbStructure(a);
  assert.equal(table.structureClimber, a);
  await flush();
  assert.ok(Math.abs(a.doAfters[0].end - a.doAfters[0].start - 20) < 0.5, "climb_time 20");
  finish(a);
  assert.ok(await climb, "climbed");
  assert.equal(a.loc, at(1), "on the table");
  assert.ok(a.stunnedUntil > world.time, "climb_stun");
  assert.equal(table.structureClimber, null);
  a.forceMove(at(0));
  a.stunnedUntil = 0;
  a.updateMobility();

  // The meat spike: twelve seconds with someone pulled on grab intent
  const spike = world.spawn<any>("/obj/structure/kitchenspike", at(2));
  const monkey = world.spawn<any>("/mob/living/carbon/monkey", at(1));
  a.forceMove(at(1));
  a.startPulling(monkey);
  a.intent = Intent.Grab;
  spike.attackHand(a);
  await flush();
  assert.ok(Math.abs(a.doAfters[0].end - a.doAfters[0].start - 120) < 0.5, "do_mob 120");
  finish(a);
  await flush();
  assert.ok(spike.buckledMobs.includes(monkey) && monkey.buckledTo === spike && monkey.getBruteLoss() >= 30, "spiked");
  spike.qdel();
  assert.ok(!monkey.buckledTo, "released when it's destroyed");

  // Cremation: a burning body with a burnt-out chest loses its limbs, then the head, then crumbles
  const corpse = world.spawn<any>("/mob/living/carbon/human", at(3));
  for (const bp of corpse.bodyparts) bp.burnDam = bp.maxDamage;
  corpse.onFire = true;
  for (const bp of corpse.bodyparts) if (bp.bodyZone.endsWith("_arm") || bp.bodyZone.endsWith("_leg")) bp.cremationProgress = 99;
  corpse.checkCremation();
  assert.ok(!corpse.getBodypart("l_arm") && !corpse.getBodypart("r_leg"), "limbs crumbled");
  assert.ok(corpse.getBodypart("head"), "the head goes last");
  corpse.getBodypart("head").cremationProgress = 99;
  corpse.checkCremation();
  assert.ok(!corpse.getBodypart("head"), "the head crumbled");
  corpse.getBodypart("chest").cremationProgress = 99;
  corpse.checkCremation();
  assert.ok(corpse.destroyed, "dusted");
});
