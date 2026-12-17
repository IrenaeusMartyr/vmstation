// The supermatter monitoring console (sm_monitor.dm), the engineering consoles' only program that wasn't a machine
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("supermatter monitor", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { typeExists } = await import("../src/engine/typetree");
  const { Supermatter } = await import("../src/game/power/supermatter");
  const { NOPOWER, BROKEN } = await import("../src/game/machinery/machinery");
  await bootGame();

  for (const t of ["/obj/item/modular_computer", "/obj/machinery/modular_computer", "/obj/item/computer_hardware", "/obj/machinery/ntnet_relay", "/obj/machinery/lapvend"]) assert.ok(!typeExists(t), `${t} is gone`);

  const free = (t: any) => t?.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t?.area.type.includes("hallway") && free(t) && free(world.turfAt(t.x + 1, t.y, t.z)));
  const monitor = world.spawn<any>("/obj/machinery/computer/supermatter_monitor", here);
  monitor.stat = 0;
  const others = [...world.instancesOf(Supermatter)].filter((S: any) => S.loc?.isTurf());
  const crystal = world.spawn<any>("/obj/machinery/power/supermatter_crystal", world.turfAt(here.x + 1, here.y, here.z));
  const user = world.spawn<any>("/mob/living/carbon/human", here);

  monitor.refresh();
  const list = monitor.uiData();
  assert.equal(list.active, false);
  assert.equal(list.supermatters.length, others.length + 1, "every crystal in reach");
  assert.ok(list.supermatters.some((S: any) => S.uid === crystal.uid && S.integrity === 100 && S.area === here.area.name));

  // One crystal's readings
  assert.ok(monitor.uiAct(user, "set", { target: String(crystal.uid) }));
  const one = monitor.uiData();
  assert.ok(one.active && one.integrity === 100 && one.temperature > 0 && one.pressure > 0 && one.gases.length, JSON.stringify(one));
  monitor.uiAct(user, "clear", {});
  assert.equal(monitor.uiData().active, false);

  // The screen shows how the worst one is doing
  crystal.damage = crystal.explosionPoint * 0.9;
  monitor.process();
  assert.equal(monitor.iconScreen, `smmon_${crystal.getStatus()}`);
  assert.ok(monitor.buildOverlays().some((o: any) => o.state === monitor.iconScreen));
  monitor.stat = BROKEN;
  assert.ok(monitor.buildOverlays().some((o: any) => o.state === "bsod"));
  monitor.stat = NOPOWER;
  monitor.updateIcon();
  assert.ok(monitor.iconState === "console-off" && !monitor.buildOverlays().length);

  // A crystal that's gone leaves the list
  monitor.active = crystal;
  crystal.qdel();
  monitor.refresh();
  assert.equal(monitor.active, null);
});
