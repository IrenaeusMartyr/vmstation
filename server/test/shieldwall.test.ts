// Shield wall generators (shieldgen.dm): two active generators raise a wall between them
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("shield wall generators", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { makePowernets } = await import("../src/game/power/power");
  const { ShieldWall } = await import("../src/game/power/shieldwall");
  await bootGame();
  const lvl = world.loadSpaceLevel("shield test", "space", 20, 20, []);
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  for (let x = 3; x <= 10; x++) {
    world.changeTurf(at(x, 5), "/turf/open/floor/plating");
    world.changeTurf(at(x, 6), "/turf/open/floor/plating");
    world.spawn("/obj/structure/cable", at(x, 5));
  }
  const h = world.spawn<any>("/mob/living/carbon/human", at(6, 6));
  h.toChat = () => {};
  h.hasUnlimitedAccess = () => true;
  const a = world.spawn<any>("/obj/machinery/power/shieldwallgen/xenobiologyaccess", at(3, 5));
  const b = world.spawn<any>("/obj/machinery/power/shieldwallgen/xenobiologyaccess", at(8, 5));
  const wrench = world.spawn<any>("/obj/item/wrench", at(6, 6));
  for (const g of [a, b]) await g.wrenchAct(h, wrench);
  makePowernets();
  assert.ok(a.powernet && a.powernet === b.powernet, "on the cable");
  assert.ok(a.attackHand(h) && a.active === 0, "locked");
  for (const g of [a, b]) { g.locked = false; g.attackHand(h); }
  a.powernet.avail = 100000;
  b.process();
  a.process();
  const walls = [4, 5, 6, 7].map((x) => at(x, 5).contents.find((c: any) => c instanceof ShieldWall));
  assert.ok(walls.every(Boolean), "a wall between them");
  assert.equal(walls[0].canPass(h), false, "solid");
  // Switching one off drops it
  a.attackHand(h);
  a.process();
  assert.ok(walls.every((w: any) => w.destroyed), "gone");
});
