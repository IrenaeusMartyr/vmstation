// Shuttle and evac status displays (status_display.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("shuttle status displays and examine text", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSshuttle, ShuttleMode } = await import("../src/game/shuttle/emergency");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);

  // A shuttle display with no shuttle is blank; pointed at a missing one it says so
  const d = world.spawn<any>("/obj/machinery/status_display/shuttle", here);
  d.stat = 0;
  d.process();
  assert.ok(d.examine(h).includes("The display is blank."));
  d.shuttleId = "nonexistent";
  d.process();
  assert.match(d.maptext, /\|SHUTL\?\n$/);
  assert.ok(d.examine(h).some((l: string) => l.includes("Shuttle missing!")));

  // Pointed at the emergency shuttle, it follows the evac timer
  assert.ok(SSshuttle.emergency, "an emergency shuttle");
  d.shuttleId = SSshuttle.emergency!.id;
  SSshuttle.mode = ShuttleMode.Call;
  SSshuttle.timer = world.time + 600000;
  d.process();
  assert.match(d.maptext, /\|-ETA-\n\d\d:\d\d$/);
  assert.ok(d.examine(h).some((l: string) => l.includes(SSshuttle.emergency!.name) && l.includes("ETA: ")), d.examine(h).join("|"));

  // An evac display shows the same, and says it in its examine
  const ev = world.spawn<any>("/obj/machinery/status_display/evac", here);
  ev.stat = 0;
  ev.process();
  assert.match(ev.maptext, /\|-ETA-\n\d\d:\d\d$/);
  assert.ok(ev.examine(h).some((l: string) => l.includes("ETA: ")));
  SSshuttle.mode = ShuttleMode.Idle;
});
