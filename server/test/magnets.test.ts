// Magnetic generators and the magnetic control console
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("magnets", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const mg = await import("../src/game/machinery/magnets");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const u = world.spawn<any>("/mob/living/carbon/human", at(4));
  u.client = stub();

  const mod = world.spawn<any>("/obj/machinery/magnetic_module", at(0));
  mod.code = 77;
  const con = world.spawn<any>("/obj/machinery/magnetic_controller", at(4));
  assert.ok(con instanceof mg.MagneticController);
  con.code = 77;
  con.uiAct(u, "probe", {});
  assert.deepEqual(con.magnets, [mod], "found the generator");
  // Turn it up and on
  con.uiAct(u, "radio", { op: "add-mag" });
  assert.equal(mod.magneticField, 2);
  // A loose toolbox (metal) gets pulled in, a donut doesn't
  const toolbox = world.spawn<any>("/obj/item/storage/toolbox/mechanical", at(2));
  const donut = world.spawn<any>("/obj/item/reagent_containers/food/snacks/donut", at(2));
  assert.ok(toolbox.flags1 & 32, "toolboxes conduct");
  mod.pull();
  assert.equal(toolbox.getTurf(), at(1), "pulled one step");
  assert.equal(donut.getTurf(), at(2), "the donut stays");
  // The path moves the center
  con.path = "e;e";
  con.filterPath();
  assert.deepEqual(con.rpath, ["e", "e"]);
  con.broadcast("E");
  assert.equal(mod.centerX, 1);
  con.broadcast("C");
  assert.equal(mod.centerX, 0);
  // Toggling power starts the pull loop
  mod.stat = 0;
  con.uiAct(u, "radio", { op: "toggle-power" });
  assert.ok(mod.on && mod.magneting, "running");
  con.uiAct(u, "radio", { op: "toggle-power" });
  assert.ok(!mod.on);
});
