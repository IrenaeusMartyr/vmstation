// Build a sleeper and a computer from scratch, then take them apart again
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("machine + computer construction", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const C = await import("../src/game/machinery/construction");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked() && !t.contents.length) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.doAfter = async () => true;
  h.doMob = async () => true;
  const hold = (p: string, amount?: number) => { h.dropItem(h.getActiveHeld()); const i = world.spawn<any>(p, floor); if (amount) i.amount = amount; h.putInHand(i, h.activeHand); return i; };
  const tool = (p: string) => { const i = hold(p); i.useTool = async () => true; if (p.includes("welding")) i.welding = true; return i; };

  // Machine frame -> sleeper
  const frame = world.spawn<any>("/obj/structure/frame/machine", floor);
  await frame.attackBy(tool("/obj/item/wrench"), h);
  assert.ok(frame.anchored);
  await frame.attackBy(hold("/obj/item/stack/cable_coil", 30), h);
  assert.equal(frame.frameState, 2);
  await frame.attackBy(hold("/obj/item/circuitboard/machine/sleeper"), h);
  assert.equal(frame.frameState, 3);
  for (const p of ["/obj/item/stock_parts/matter_bin", "/obj/item/stock_parts/manipulator"]) await frame.attackBy(hold(p), h);
  await frame.attackBy(hold("/obj/item/stack/cable_coil", 30), h);
  await frame.attackBy(hold("/obj/item/stack/sheet/glass", 10), h);
  assert.equal(frame.needed(), 0, "all parts in");
  await frame.attackBy(tool("/obj/item/screwdriver"), h);
  const sleeper = floor.contents.find((c: any) => c.isType("/obj/machinery/sleeper")) as any;
  assert.ok(sleeper, "sleeper built");
  assert.equal(C.componentParts(sleeper).length, 4);
  // Shut (it's built open, and the screwdriver needs it shut), then panel open + crowbar = frame again
  h.forceMove(floor.getStep(1));
  sleeper.closeMachine();
  h.forceMove(floor);
  assert.ok(!sleeper.stateOpen && !sleeper.occupant);
  sleeper.screwdriverAct(h, tool("/obj/item/screwdriver"));
  assert.ok(sleeper.panelOpen);
  assert.ok(sleeper.crowbarAct(h, tool("/obj/item/crowbar")) && sleeper.destroyed, "deconstructed");
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/item/circuitboard/machine/sleeper")), "board dropped");
  // Mapped machines generate default parts when taken apart
  const lathe = [...world.atoms.values()].find((a: any) => a.isType("/obj/machinery/autolathe")) as any;
  assert.ok(C.componentParts(lathe).length > 0, "default parts from the board");

  // Computer frame -> med records console
  const cf = world.spawn<any>("/obj/structure/frame/computer", floor);
  await cf.attackBy(tool("/obj/item/wrench"), h);
  await cf.attackBy(hold("/obj/item/circuitboard/computer/med_data"), h);
  await cf.attackBy(tool("/obj/item/screwdriver"), h);
  await cf.attackBy(hold("/obj/item/stack/cable_coil", 30), h);
  await cf.attackBy(hold("/obj/item/stack/sheet/glass", 10), h);
  assert.equal(cf.frameState, 4);
  await cf.attackBy(tool("/obj/item/screwdriver"), h);
  const comp = floor.contents.find((c: any) => c.isType("/obj/machinery/computer/med_data")) as any;
  assert.ok(comp, "computer built");
  await comp.screwdriverAct(h, tool("/obj/item/screwdriver"));
  const back = floor.contents.find((c: any) => c instanceof C.ComputerFrame) as any;
  assert.ok(back && back.frameState === 4 && back.circuit, "computer back to a glassed frame with its board");
});
