// Turret control panels find their turrets and boss them around
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("turret control panels", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { TurretControl } = await import("../src/game/machinery/station");
  const { JOBS } = await import("../src/game/jobs");
  await bootGame();
  const panels = [...world.atoms.values()].filter((a) => a instanceof TurretControl) as any[];
  console.log("panels", panels.length, panels.map((p) => `${p.getTurf().area.name}:${p.turrets.size}`).join(", "));
  const linked = panels.filter((p) => p.turrets.size > 0);
  assert.ok(linked.length >= panels.length - 1 && linked.length > 0, "panels found their turrets");
  const p = linked[0];
  p.stat = 0;
  const grey = world.spawn<any>("/mob/living/carbon/human", p.getTurf());
  assert.equal(p.uiAct(grey, "toggleOn"), undefined, "locked");
  const rd = world.spawn<any>("/mob/living/carbon/human", p.getTurf());
  const id = world.spawn<any>("/obj/item/card/id", p.getTurf());
  id.access = [...JOBS.get("Research Director")!.access];
  rd.equipToSlot(id, "wear_id", true);
  rd.putInHand(world.spawn<any>("/obj/item/toy/crayon/red", p.getTurf()), rd.activeHand);
  p.attackBy(rd.getActiveHeld(), rd);
  assert.equal(p.locked, false, "rd unlocks it (ai upload access)");
  p.uiAct(rd, "toggleLethal");
  for (const t of p.turrets) assert.equal(t.mode, 1, "turrets on lethal");
  p.uiAct(rd, "toggleOn");
  for (const t of p.turrets) assert.ok(!t.on, "turrets off");
  assert.equal(p.iconState, "control_standby");
});
