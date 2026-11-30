// r&d servers mine less when hot, and the controller can switch them off
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("rnd servers", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const S = await import("../src/game/research/servers");
  const { airOf } = await import("../src/game/atmos/air");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked() && airOf(t)) { floor = t; break; }
  const s = world.spawn<any>("/obj/machinery/rnd/server", floor);
  s.stat = 0;
  airOf(floor)!.temperature = 290;
  assert.equal(s.mine(), 1, "cool server mines fully");
  airOf(floor)!.temperature = 294.65;
  assert.ok(s.mine() < 1 && s.mine() > 0, "warm server mines less");
  airOf(floor)!.temperature = 400;
  assert.equal(s.mine(), 0, "cooked server mines nothing");
  const c = world.spawn<any>("/obj/machinery/computer/rdservercontrol", floor);
  const rd = world.spawn<any>("/mob/living/carbon/human", floor);
  rd.hasUnlimitedAccess = () => true;
  c.uiAct(rd, "toggle", { id: s.id });
  assert.ok(s.disabled && s.mine() === 0, "disabled from the controller");
  void S;
});
