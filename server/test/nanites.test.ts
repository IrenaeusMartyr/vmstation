// Nanites end to end: hub -> disk -> programmer -> chamber -> host, cloud sync, remote codes, sensors, emp
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("nanites", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const N = await import("../src/game/research/nanites");
  const M = await import("../src/game/research/nanite_machines");
  const { SSresearch } = await import("../src/game/research/techweb");
  await bootGame();
  assert.ok(N.naniteDesigns.size > 50, `nanite designs loaded (${N.naniteDesigns.size})`);
  // Research everything nanite
  for (const id of ["nanite_base", "nanite_smart", "nanite_mesh", "nanite_bio", "nanite_neural", "nanite_synaptic", "nanite_harmonic", "nanite_military", "nanite_hazard"]) SSresearch.scienceTech.researchNodeId(id, true, false, false);
  const consoles = [...world.atoms.values()].filter((a) => a instanceof M.NaniteChamberControl) as any[];
  const ctl = consoles.find((c) => c.chamber()) ?? consoles[0];
  assert.ok(ctl, "map has a nanite chamber console");
  const chamber = ctl.chamber();
  assert.ok(chamber, "console found its chamber");
  const t = chamber.getTurf();
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  const tech = world.spawn<any>("/mob/living/carbon/human", ctl.getTurf());
  // fast-forward the chamber's busy sequences
  chamber.addTimer = (fn: () => void) => fn();
  chamber.openMachine();
  chamber.closeMachine(h);
  ctl.stat = 0;
  ctl.uiAct(tech, "nanite_injection", {});
  const nan = N.naniteOf(h)!;
  assert.ok(nan, "injected");
  assert.equal(nan.volume, 100);
  // hub: download regeneration onto a disk
  const hub = world.spawn<any>("/obj/machinery/nanite_program_hub", t);
  const disk = world.spawn<any>("/obj/item/disk/nanite_program", t);
  tech.putInHand(disk, tech.activeHand);
  await hub.attackBy(disk, tech);
  const data = hub.uiData();
  assert.ok(Object.values(data.categories).flat().some((p: any) => p.id === "regenerative_nanites"), "regen is researched");
  hub.uiAct(tech, "download", { id: "regenerative_nanites" });
  assert.match(disk.name, /Accelerated Regeneration/);
  // Programmer: give it an activation code and start it off
  const prog = world.spawn<any>("/obj/machinery/nanite_programmer", t);
  hub.uiAct(tech, "eject", {});
  await prog.attackBy(disk, tech);
  prog.uiAct(tech, "toggle_active", {});
  prog.uiAct(tech, "set_code", { which: "activation", value: 1234 });
  assert.equal(disk.program.activated, false);
  assert.equal(disk.program.activationCode, 1234);
  // Install it
  prog.uiAct(tech, "eject", {});
  await ctl.attackBy(disk, tech);
  ctl.uiAct(tech, "add_program", {});
  assert.equal(nan.programs.length, 1, "installed");
  const regen = nan.programs[0];
  // Hurt them, tick: inactive does nothing
  h.adjustBruteLoss(30);
  for (let i = 0; i < 5; i++) nan.process();
  assert.equal(h.getBruteLoss(), 30, "inactive program does nothing");
  // remote: signal 1234 to activate
  const remote = world.spawn<any>("/obj/item/nanite_remote", t);
  remote.uiAct(tech, "select_mode", { mode: "Targeted" });
  remote.uiAct(tech, "set_code", { value: 1234 });
  remote.afterAttack(h, tech, false);
  assert.ok(regen.activated, "remote activated the program");
  for (let i = 0; i < 5; i++) nan.process();
  assert.ok(h.getBruteLoss() < 30, `regenerating (${h.getBruteLoss()})`);
  assert.ok(nan.volume < 100, "nanites spent");
  // safety threshold stops programs
  nan.volume = 50;
  const before = h.getBruteLoss();
  nan.process();
  assert.equal(h.getBruteLoss(), before, "at safety threshold nothing runs");
  nan.volume = 300;
  // cloud: backup 7 with a damage sensor + stun, host syncs
  const cloud = world.spawn<any>("/obj/machinery/computer/nanite_cloud_controller", t);
  cloud.uiAct(tech, "create_backup", { id: 7 });
  const d2 = world.spawn<any>("/obj/item/disk/nanite_program", t);
  d2.setProgram(new N.NaniteProgram("/datum/nanite_program/sensor/damage"));
  d2.program.setExtra("Sent Code", 55);
  d2.program.setExtra("Damage", 40);
  cloud.disk = d2;
  cloud.uiAct(tech, "upload_program", {});
  const d3 = world.spawn<any>("/obj/item/disk/nanite_program", t);
  d3.setProgram(new N.NaniteProgram("/datum/nanite_program/triggered/stun"));
  d3.program.triggerCode = 55;
  cloud.disk = d3;
  cloud.uiAct(tech, "upload_program", {});
  nan.cloudId = 7;
  nan.cloudSync();
  assert.equal(nan.programs.length, 2, "cloud sync replaced the program list (full overwrite)");
  // Sensor -> trigger chain: damage over 40 sends 55, which triggers the stun
  h.adjustBruteLoss(50);
  nan.process();
  assert.ok(h.paralyzedUntil > Date.now(), "damage sensor fired, stun triggered");
  // Emp scrambles things
  nan.volume = 400;
  h.empAct(1);
  assert.ok(nan.volume < 400, "emp ate some nanites");
  // Scanner
  const scan = world.spawn<any>("/obj/item/nanite_scanner", t);
  let said = "";
  const orig = tech.toChat.bind(tech);
  tech.toChat = (m: string, ...r: any[]) => { said += m; return orig(m, ...r); };
  scan.attack(h, tech);
  assert.match(said, /NANITES DETECTED/);
  // Run them dry: component goes away
  nan.safety = 0;
  nan.adjust(-10000);
  assert.equal(N.naniteOf(h), null, "ran out, nanites gone");
});
