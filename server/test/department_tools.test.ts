// Department tools ported from the original: the inducer, the airlock painter, engineering scanner goggles
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("department tools", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { handleUIAction } = await import("../src/game/ui");
  await bootGame();
  const lvl = world.loadSpaceLevel("tools test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const human = (x: number, y: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(x, y));
    h.toChat = () => {};
    h.doAfter = async () => true;
    h.doMob = async () => true;
    return h;
  };
  const eng = human(5, 5);

  // The inducer tops up an APC's cell from its own
  const apc = world.spawn<any>("/obj/machinery/power/apc", at(6, 5));
  apc.cell = world.spawn<any>("/obj/item/stock_parts/cell/high/empty", apc);
  const ind = world.spawn<any>("/obj/item/inducer", at(5, 5));
  eng.putInHands(ind);
  const before = ind.cell.charge;
  await ind.recharge(apc, eng);
  assert.ok(apc.cell.charge > 0 && ind.cell.charge < before, `charged (${apc.cell.charge})`);
  // Screwdriver, then take the cell out
  await ind.screwdriverAct(eng, world.spawn<any>("/obj/item/screwdriver", at(5, 5)));
  ind.attackSelf(eng);
  assert.equal(ind.cell, null, "cell removed");

  // The airlock painter repaints an airlock and uses toner
  const door = world.spawn<any>("/obj/machinery/door/airlock", at(5, 6));
  const painter = world.spawn<any>("/obj/item/airlock_painter", at(5, 5));
  eng.dropItem?.(eng.getActiveHeld());
  eng.putInHands(painter);
  const p: any = { mob: eng, openWindow: () => {}, toChat: () => {}, queueHud: () => {}, sendSound: () => {}, playSoundLocal: () => {}, sendFx: () => {} };
  eng.client = p;
  let picker: any = null;
  p.openWindow = (w: any) => (picker = w);
  await door.attackBy(painter, eng);
  assert.ok(picker?.data.ui === "paintjob", "the paintjob picker");
  const ink = painter.charges();
  const { registerUI } = await import("../src/game/ui");
  void registerUI;
  await handleUIAction(p, "paintjob:x", "pick", { door: door.id, painter: painter.id, choice: "Medical" });
  assert.ok(door.icon.includes("medical") && painter.charges() === ink - 1, door.icon);
  eng.client = null;

  // Engineering goggles cycle meson -> t-ray -> radiation -> off
  const g = world.spawn<any>("/obj/item/clothing/glasses/meson/engine", at(5, 5));
  eng.equipToSlot(g, "glasses", true);
  g.attackSelf(eng);
  assert.ok(g.mode === "meson" && eng.sight & 16, "meson sees walls");
  g.attackSelf(eng);
  assert.ok(g.mode === "t-ray" && !(eng.sight & 16));
  eng.client = p;
  g.process();
  eng.client = null;
  assert.ok(eng.trayUntil > Date.now(), "t-ray scanning");
  g.attackSelf(eng);
  g.attackSelf(eng);
  assert.equal(g.mode, "", "off again");
});
