// The identification console (card.dm): the two ID slots, logging in with ID console access or as a head, assigning
// jobs and custom assignments, toggling access, the head's demotion of a subordinate, job slots on the shared
// cooldown, prioritised jobs in the lobby, the CentCom console's codes, and the department console's board
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("id console", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { IdConsole } = await import("../src/game/machinery/idconsole");
  const { JOBS, jobState } = await import("../src/game/jobs");
  const { ACCESS } = await import("../src/game/access");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const con = world.spawn<any>("/obj/machinery/computer/card", floor);
  con.stat = 0;
  assert.ok(con instanceof IdConsole);
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  const hop = world.spawn<any>("/obj/item/card/id", floor);
  hop.access = [...JOBS.get("Head of Personnel")!.access];
  hop.registeredName = "Ians Owner";
  hop.assignment = "Head of Personnel";
  const victim = world.spawn<any>("/obj/item/card/id", floor);
  victim.registeredName = "Greytide";
  victim.assignment = "Assistant";
  victim.access = [];
  h.putInHands(hop);
  con.attackBy(hop, h);
  h.putInHands(victim);
  con.attackBy(victim, h);
  assert.equal(con.insertedScanId, hop);
  assert.equal(con.insertedModifyId, victim);
  assert.ok(con.uiData(h).html.includes("{Log in}"));

  await con.uiAct(h, "auth", {});
  assert.equal(con.authenticated, 2, "the HoP has change_ids");
  let page = con.uiData(h).html as string;
  assert.ok(page.includes("data-swap='alljobsslot'") && page.includes("<b>registered name:</b>"), "the full editor");
  await con.uiAct(h, "assign", { assign_target: "Chemist" });
  assert.equal(victim.assignment, "Chemist");
  assert.ok(victim.access.includes(ACCESS.chemistry), "the chemist's access");
  await con.uiAct(h, "access", { access_target: ACCESS.bar, allowed: 1 });
  assert.ok(victim.access.includes(ACCESS.bar));
  await con.uiAct(h, "access", { access_target: ACCESS.bar, allowed: 0 });
  assert.ok(!victim.access.includes(ACCESS.bar));
  // A custom assignment, and one cancelled: the assignment becomes "Custom"
  prompts.text = async () => "Bartenders Apprentice";
  await con.uiAct(h, "assign", { assign_target: "Custom" });
  assert.equal(victim.assignment, "Bartenders Apprentice");
  prompts.text = async () => null;
  await con.uiAct(h, "assign", { assign_target: "Custom" });
  assert.equal(victim.assignment, "Custom");
  // A CentCom job means nothing here
  await con.uiAct(h, "assign", { assign_target: "Admiral" });
  assert.equal(said.at(-1), "<span class='error'>No log exists for this job.</span>");
  await con.uiAct(h, "reg", { reg: "new name" });
  assert.equal(victim.registeredName, "New Name");

  // Job slots: the cooldown is shared, and a slot opened here closes again at once
  con.changePositionCooldown = 3000;
  world.time = 1000000;
  const chef = JOBS.get("Cook")!;
  chef.totalPositions = 0;
  await con.uiAct(h, "mode", { mode_target: 2 });
  page = con.uiData(h).html;
  assert.ok(page.includes("<td>Cook</td>") && page.includes("Open Position"));
  await con.uiAct(h, "make_job_available", { job: "Cook" });
  assert.equal(chef.totalPositions, 1);
  JOBS.get("Janitor")!.totalPositions = 0;
  assert.ok(con.uiData(h).html.includes("Cooldown ongoing: 0:30"), "the cooldown, as round() reads it");
  await con.uiAct(h, "make_job_unavailable", { job: "Cook" });
  assert.equal(chef.totalPositions, 0, "closed again at once");
  // Prioritised in the lobby
  chef.totalPositions = 2;
  await con.uiAct(h, "prioritize_job", { job: "Cook" });
  assert.ok(jobState.prioritizedJobs.has(chef));
  assert.equal(said.at(-1), "<span class='notice'>Cook has been successfully prioritized. Potential employees will notice your request.</span>");
  await con.uiAct(h, "prioritize_job", { job: "Cook" });
  assert.ok(!jobState.prioritizedJobs.has(chef));
  await con.uiAct(h, "mode", { mode_target: 0 });

  // A CMO logs in with medbay alone, and demotes a doctor
  await con.uiAct(h, "logout", {});
  await con.uiAct(h, "inserted_scan_id", {});
  const cmo = world.spawn<any>("/obj/item/card/id", floor);
  cmo.access = [...JOBS.get("Chief Medical Officer")!.access];
  for (const i of h.held) if (i) h.dropItemToGround(i);
  h.putInHands(cmo);
  await con.uiAct(h, "inserted_scan_id", {});
  assert.equal(con.insertedScanId, cmo);
  await con.uiAct(h, "auth", {});
  assert.equal(con.authenticated, 1);
  assert.deepEqual(con.regionAccess, [3]);
  page = con.uiData(h).html;
  assert.ok(page.includes("<b>Medbay:</b>") && !page.includes("<b>Security:</b>"), "only medbay shown");
  victim.assignment = "Medical Doctor";
  await con.uiAct(h, "demote", {});
  assert.equal(victim.assignment, "Unassigned", "the CMO demotes a doctor");
  victim.assignment = "Assistant";
  await con.uiAct(h, "demote", {});
  assert.equal(said.at(-1), "<span class='error'>You are not authorized to demote this position.</span>", "Assistant only counts in a subordinate list");

  // Any head with bridge access logs in, regions or not
  await con.uiAct(h, "logout", {});
  await con.uiAct(h, "inserted_scan_id", {});
  const bridge = world.spawn<any>("/obj/item/card/id", floor);
  bridge.access = [ACCESS.heads];
  for (const i of h.held) if (i) h.dropItemToGround(i);
  h.putInHands(bridge);
  await con.uiAct(h, "inserted_scan_id", {});
  await con.uiAct(h, "auth", {});
  assert.equal(con.authenticated, 1);
  assert.deepEqual(con.regionAccess, []);

  // Alt-click takes the target card out and logs out
  con.altClick(h);
  assert.equal(con.insertedModifyId, null);
  assert.equal(con.authenticated, 0);

  // The CentCom console's codes
  const cc = world.spawn<any>("/obj/machinery/computer/card/centcom", floor);
  cc.stat = 0;
  const admiral = world.spawn<any>("/obj/item/card/id", floor);
  admiral.access = [ACCESS.cent_captain, ACCESS.change_ids];
  cc.insertedScanId = admiral;
  admiral.forceMove(cc);
  const guest = world.spawn<any>("/obj/item/card/id", cc);
  guest.access = [];
  cc.insertedModifyId = guest;
  await cc.uiAct(h, "auth", {});
  assert.equal(cc.authenticated, 2);
  assert.ok(cc.uiData(h).html.includes("<h5>Central Command:</h5>") && cc.uiData(h).html.includes("Code&nbspGold"));

  // The department consoles take their department from the board
  const hos = world.spawn<any>("/obj/machinery/computer/card/minor/hos", floor);
  assert.equal(hos.name, "security department console");
  assert.equal(hos.circuitState.targetDept, 2);
});
