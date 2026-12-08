// Mass driver launch control (computer/pod.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("mass driver console", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("driver test", "space", 30, 30, []);
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  for (let x = 3; x <= 12; x++) world.changeTurf(at(x, 5), "/turf/open/floor/plating");
  const driver = world.spawn<any>("/obj/machinery/mass_driver", at(4, 5), { dir: 4 });
  driver.stat = 0;
  driver.powered = () => true;
  driver.usePowerOnce = () => {};
  const door = world.spawn<any>("/obj/machinery/door/poddoor", at(6, 5));
  const console_ = world.spawn<any>("/obj/machinery/computer/pod", at(3, 5));
  console_.stat = 0;
  console_.allowed = () => true;
  // Its link is made a tick after initialisation
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(console_.connected, driver, "found its driver");
  const crate = world.spawn<any>("/obj/structure/closet/crate", at(4, 5));
  const user = world.spawn<any>("/mob/living/carbon/human", at(3, 6));
  user.toChat = () => {};
  console_.uiAct(user, "act", { power: 2 });
  assert.equal(driver.power, 2);
  console_.uiAct(user, "act", { tp: 100 });
  assert.equal(console_.time, 120, "capped at two minutes");
  console_.uiAct(user, "act", { alarm: 1 });
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(door.density, false, "doors open");
  await new Promise((r) => setTimeout(r, 2000));
  assert.ok(crate.x > 4 || crate.throwing, "launched");
  assert.ok(console_.uiData().html.includes("Firing Sequence"));
});
