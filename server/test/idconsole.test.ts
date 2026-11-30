// The HoP's console: log in, assign jobs, toggle access, demote, job slots
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("id console", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { IdConsole } = await import("../src/game/machinery/idconsole");
  const { JOBS } = await import("../src/game/jobs");
  const { ACCESS } = await import("../src/game/access");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const con = world.spawn<any>("/obj/machinery/computer/card", floor);
  con.stat = 0;
  assert.ok(con instanceof IdConsole);
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const hop = world.spawn<any>("/obj/item/card/id", floor);
  hop.access = [...JOBS.get("Head of Personnel")!.access];
  hop.registeredName = "Ian's Owner"; hop.assignment = "Head of Personnel";
  const victim = world.spawn<any>("/obj/item/card/id", floor);
  victim.registeredName = "Greytide"; victim.assignment = "Assistant"; victim.access = [];
  h.putInHand(hop, h.activeHand); con.attackBy(hop, h);
  h.putInHand(victim, h.activeHand); con.attackBy(victim, h);
  assert.equal(con.scanId, hop);
  assert.equal(con.modifyId, victim);
  con.uiAct(h, "login", {});
  assert.equal(con.authenticated, 2, "hop has change_ids");
  con.uiAct(h, "assign", { job: "Chemist" });
  assert.equal(victim.assignment, "Chemist");
  assert.ok(victim.access.includes(ACCESS.chemistry), "chem access");
  con.uiAct(h, "access", { access: ACCESS.bar, on: true });
  assert.ok(victim.access.includes(ACCESS.bar));
  con.uiAct(h, "access", { access: ACCESS.bar, on: false });
  assert.ok(!victim.access.includes(ACCESS.bar));
  con.uiAct(h, "assign", { job: "Custom", custom: "Bartender's Apprentice" });
  assert.equal(victim.assignment, "Bartender's Apprentice");
  // job slots
  const chef = JOBS.get("Cook")!;
  chef.totalPositions = 0; // Nobody online in tests, so start from an empty kitchen
  const before = chef.totalPositions;
  con.uiAct(h, "openSlot", { job: "Cook" });
  assert.equal(chef.totalPositions, before + 1);
  con.uiAct(h, "closeSlot", { job: "Cook" });
  assert.equal(chef.totalPositions, before, "can close what you just opened");
  // A CMO on a minor console can only touch medbay access
  con.uiAct(h, "logout", {});
  con.uiAct(h, "ejectScan", {});
  const cmo = world.spawn<any>("/obj/item/card/id", floor);
  cmo.access = [...JOBS.get("Chief Medical Officer")!.access];
  h.dropItem(h.getActiveHeld());
  h.putInHand(cmo, h.activeHand); con.attackBy(cmo, h);
  con.uiAct(h, "login", {});
  assert.equal(con.authenticated, 1);
  con.uiAct(h, "access", { access: ACCESS.armory, on: true });
  assert.ok(!victim.access.includes(ACCESS.armory), "cmo can't give armory");
  con.uiAct(h, "access", { access: ACCESS.surgery, on: true });
  assert.ok(victim.access.includes(ACCESS.surgery));
  assert.equal(con.uiAct(h, "assign", { job: "Captain" }), false, "heads can't assign jobs");
  victim.assignment = "Medical Doctor";
  con.uiAct(h, "demote", {});
  assert.equal(victim.assignment, "Unassigned", "cmo demotes a doctor");
});
