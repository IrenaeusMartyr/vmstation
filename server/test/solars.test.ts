// Solars (solar.dm, tracker.dm, SSsun): panels need a console, face the sun, get shaded; trackers steer them
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("solars", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSsun, SolarControl } = await import("../src/game/power/solar");
  const { makePowernets } = await import("../src/game/power/power");
  await bootGame();
  const lvl = world.loadSpaceLevel("solar test", "space", 60, 60, []);
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  for (let x = 20; x <= 30; x++) {
    world.changeTurf(at(x, 30), "/turf/open/floor/plating");
    world.spawn("/obj/structure/cable", at(x, 30));
  }
  const panel = world.spawn<any>("/obj/machinery/power/solar", at(22, 30));
  const tracker = world.spawn<any>("/obj/machinery/power/tracker", at(21, 30));
  const console_ = world.spawn<any>("/obj/machinery/power/solar_control", at(20, 30));
  console_.powerChange = () => {};
  console_.stat = 0;
  makePowernets();
  console_.uiAct(null, "refresh", {});
  assert.ok(console_.connectedPanels.has(panel) && console_.connectedTracker === tracker, "found its panel and tracker");

  // Facing the sun squarely: full output. Facing away: nothing
  SSsun.angle = 90;
  SSsun.computeSteps();
  console_.uiAct(null, "angle", { adjust: 90 - console_.currentdir });
  assert.equal(console_.currentdir, 90);
  assert.ok(Math.abs(panel.sunfrac - 1) < 1e-9, `full sun (${panel.sunfrac})`);
  console_.uiAct(null, "angle", { adjust: 180 });
  assert.equal(panel.sunfrac, 0, "facing away");
  // Auto tracking follows the sun
  console_.uiAct(null, "tracking", { mode: 2 });
  SSsun.angle = 200;
  SSsun.computeSteps();
  console_.update();
  assert.equal(console_.currentdir, 200, "tracked");
  assert.ok(panel.sunfrac > 0.99);
  // Power reaches the net
  panel.process();
  assert.ok(console_.gen > 1400, `generated (${console_.gen})`);
  // A wall towards the sun shades it
  SSsun.angle = 90; // east
  SSsun.computeSteps();
  world.changeTurf(at(25, 30), "/turf/closed/wall");
  console_.update();
  console_.gen = 0;
  panel.process();
  assert.ok(panel.obscured && console_.gen === 0, "in shadow, no power");
  void SolarControl;

  // An SMES's input and output stay separate nets: the cable under it doesn't link to the one under its terminal
  // (connect_wire() runs when a cable is laid, so the SMES and its terminal go down first)
  for (const y of [8, 9, 10, 11]) world.changeTurf(at(10, y), "/turf/open/floor/plating");
  const term = world.spawn<any>("/obj/machinery/power/terminal", at(10, 9), { dir: 1 });
  const smes = world.spawn<any>("/obj/machinery/power/smes", at(10, 10));
  assert.equal(smes.terminal, term, "the SMES found the terminal pointing at it");
  for (const y of [8, 9, 10, 11]) world.spawn("/obj/structure/cable", at(10, y));
  makePowernets();
  const netOf = (y: number) => at(10, y).contents.find((c: any) => c.type === "/obj/structure/cable").powernet;
  assert.notEqual(netOf(9), netOf(10), "input and output apart");
  assert.equal(netOf(8), netOf(9));
  assert.equal(netOf(10), netOf(11));

  // Building one: wrench the assembly, add glass
  world.changeTurf(at(40, 40), "/turf/open/floor/plating");
  const h = world.spawn<any>("/mob/living/carbon/human", at(40, 40));
  h.toChat = () => {};
  const asm = world.spawn<any>("/obj/item/solar_assembly", at(40, 40));
  asm.attackBy(world.spawn<any>("/obj/item/wrench", at(40, 40)), h);
  const glass = world.spawn<any>("/obj/item/stack/sheet/glass", at(40, 40), { amount: 5 });
  asm.attackBy(glass, h);
  assert.ok(at(40, 40).contents.some((c: any) => c.isType("/obj/machinery/power/solar")), "a panel");
  assert.equal(glass.amount, 3);
});
