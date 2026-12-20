// The gas turbine: compressor, turbine and control computer
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("gas turbine", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { EAST, WEST } = await import("@vmstation/shared");
  const tb = await import("../src/game/power/turbine");
  const { airOf } = await import("../src/game/atmos/air");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const u = world.spawn<any>("/mob/living/carbon/human", at(0));
  u.client = stub();

  // The mapped incinerator turbine links itself up
  await passTime(300);
  const mapped = [...world.atoms.values()].find((a: any) => a instanceof tb.TurbineComputer) as any;
  if (mapped) assert.ok(mapped.compressor?.turbine, "the station's turbine computer found its compressor and turbine");

  // Intake on the west, exhaust on the east
  const comp = world.spawn<any>("/obj/machinery/power/compressor", at(2), { dir: WEST });
  const turb = world.spawn<any>("/obj/machinery/power/turbine", at(3), { dir: EAST });
  comp.dir = WEST;
  turb.dir = EAST;
  comp.locateMachinery();
  assert.equal(comp.turbine, turb, "linked");
  assert.equal(turb.compressor, comp);
  const pc = world.spawn<any>("/obj/machinery/computer/turbine_computer", at(0));
  pc.compressor = comp;
  pc.uiAct(u, "power-on");
  assert.ok(comp.starter, "started");
  // Hot gas at the intake
  const intake = airOf(at(1))!;
  intake.temperature = 1500;
  const before = intake.totalMoles();
  comp.stat = 0;
  turb.stat = 0;
  let added = 0;
  turb.addAvail = (n: number) => (added += n);
  for (let i = 0; i < 20; i++) {
    comp.process();
    turb.process();
  }
  assert.ok(intake.totalMoles() < before, "drew gas in");
  assert.ok(comp.rpm > 1000, `spun up (${Math.round(comp.rpm)} rpm)`);
  assert.ok(turb.lastgen > 0 && added > 0, "generating power");
  assert.ok(pc.uiData().online && pc.uiData().rpm > 0, "the computer shows it");
  pc.uiAct(u, "power-off");
  assert.ok(!comp.starter);
  // The turbine's own panel toggles the starter too
  turb.uiAct(u, "str");
  assert.ok(comp.starter);
});
