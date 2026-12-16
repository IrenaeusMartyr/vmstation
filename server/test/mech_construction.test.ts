// Exosuit construction: limbs in any order, then the ordered steps from the original, with undo and refunds
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("mech construction", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("mech construction test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.doAfter = async () => true;
  h.doMob = async () => true;
  h.toChat = () => {};
  h.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {}, sendFx: () => {} };
  const flush = () => new Promise((r) => setTimeout(r, 5));

  const ch = world.spawn<any>("/obj/item/mecha_parts/chassis/ripley", at(5, 6));
  assert.equal(ch.remainingParts.length, 5);
  assert.equal(ch.attackHand(h), false, "can't be picked up");

  // Limbs, in any order
  for (const p of ["right_leg", "torso", "left_arm", "left_leg", "right_arm"]) {
    const part = world.spawn<any>(`/obj/item/mecha_parts/part/ripley_${p}`, at(5, 5));
    h.putInHands(part);
    await ch.attackBy(part, h);
    assert.ok(part.destroyed, `${p} attached`);
  }
  assert.equal(ch.index, 1);
  assert.ok(ch.density, "frame is dense");
  assert.equal(ch.iconState, "ripley0");

  const use = async (type: string, setup?: (i: any) => void) => {
    const i = world.spawn<any>(type, at(5, 5));
    setup?.(i);
    h.putInHands(i);
    await ch.attackBy(i, h);
    await flush();
    if (!i.destroyed && i.loc !== ch) h.unequip(i);
    return i;
  };
  const welder = (i: any) => { i.welding = true; };

  await use("/obj/item/wrench");
  await use("/obj/item/screwdriver");
  assert.equal(ch.index, 3);
  // Too few cables does nothing
  await use("/obj/item/stack/cable_coil", (i) => (i.amount = 2));
  assert.equal(ch.index, 3, "needs five cables");
  await use("/obj/item/stack/cable_coil", (i) => (i.amount = 10));
  assert.equal(ch.index, 4);
  assert.equal(ch.iconState, "ripley3");
  // Undo the wiring: the screwdriver steps back and refunds five cables
  await use("/obj/item/screwdriver");
  assert.equal(ch.index, 3);
  assert.ok(at(5, 6).contents.some((c: any) => c.isType("/obj/item/stack/cable_coil") && c.amount === 5), "cable refunded");
  await use("/obj/item/stack/cable_coil", (i) => (i.amount = 5));
  await use("/obj/item/wirecutters");
  await use("/obj/item/circuitboard/mecha/ripley/main");
  await use("/obj/item/screwdriver");
  await use("/obj/item/circuitboard/mecha/ripley/peripherals");
  await use("/obj/item/screwdriver");
  await use("/obj/item/stock_parts/scanning_module/adv");
  await use("/obj/item/screwdriver");
  await use("/obj/item/stock_parts/capacitor/super");
  await use("/obj/item/screwdriver");
  const cell = await use("/obj/item/stock_parts/cell/high");
  assert.equal(cell.loc, ch, `cell inside the frame (index ${ch.index}, held ${h.held.map((x: any) => x?.type)})`);
  await use("/obj/item/screwdriver");
  await use("/obj/item/stack/sheet/metal", (i) => (i.amount = 5));
  await use("/obj/item/wrench");
  await use("/obj/item/weldingtool", welder);
  await use("/obj/item/stack/rods", (i) => (i.amount = 10));
  assert.equal(ch.index, 19);
  await use("/obj/item/weldingtool", welder);

  assert.ok(ch.destroyed, "frame used up");
  const mech = at(5, 6).contents.find((c: any) => c.isType("/obj/mecha/working/ripley"));
  assert.ok(mech, "ripley built");
  assert.equal(mech.cell, cell, "uses the installed cell");
  assert.equal(mech.normalStepEnergyDrain, 10, "advanced scanner");
  assert.ok((mech.armor?.energy ?? 0) >= 15, "super capacitor");
});
