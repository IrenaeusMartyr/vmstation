// Mounted and portable flashers (flasher.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("flashers", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && free(t.getStep(4)) && free(t.getStep(4).getStep(4)));
  const user = world.spawn<any>("/mob/living/carbon/human", here);
  user.toChat = () => {};
  const f = world.spawn<any>("/obj/machinery/flasher", here.getStep(4));
  f.powered = () => true;
  f.powerChange();
  assert.ok(f.bulb, "a bulb");
  assert.equal(f.iconState, "mflash1");
  const victim = world.spawn<any>("/mob/living/carbon/human", here.getStep(4));
  victim.toChat = () => {};
  assert.ok(f.flash(), "flashes");
  assert.ok(victim.paralyzedUntil > Date.now(), "knocked down");
  assert.equal(f.flash(), false, "cooling down");
  // pull the bulb
  const cutters = world.spawn<any>("/obj/item/wirecutters", here);
  cutters.useTool = async () => true;
  await f.attackBy(cutters, user);
  assert.ok(!f.bulb && (f.stat & 2), "no bulb, no power");
  // the frame comes off with a wrench once the bulb's out
  const w = world.spawn<any>("/obj/item/wrench", here);
  w.useTool = async () => true;
  await f.attackBy(w, user);
  assert.ok(f.destroyed && here.getStep(4).contents.some((c: any) => c.isType("/obj/item/wallframe/flasher")), "a frame");

  // the portable flasher only works anchored, and catches runners
  const p = world.spawn<any>("/obj/machinery/flasher/portable", here.getStep(4).getStep(4));
  p.powered = () => true;
  const wr = world.spawn<any>("/obj/item/wrench", here);
  await p.attackBy(wr, user);
  assert.ok(p.anchored);
  const runner = world.spawn<any>("/mob/living/carbon/human", here);
  runner.toChat = () => {};
  runner.moveIntent = "run";
  runner.step(4);
  // the checker hands it on with waitfor = FALSE
  await new Promise((r) => setImmediate(r));
  assert.ok(runner.paralyzedUntil > Date.now(), "caught running past");
});
