// Implants, the prisoner console, holochips and the slot machine
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("implants, prisoner console, slots", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const I = await import("../src/game/items/implants");
  const { PrisonerConsole } = await import("../src/game/machinery/prisoner");
  const { SlotMachine, spawnChip } = await import("../src/game/machinery/slots");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const sec = world.spawn<any>("/mob/living/carbon/human", floor);
  sec.doAfter = async () => true;
  const perp = world.spawn<any>("/mob/living/carbon/human", floor);
  perp.realName = perp.name = "Perp";
  // Mindshield implanter
  const ms = world.spawn<any>("/obj/item/implanter/mindshield", floor);
  assert.ok(ms instanceof I.Implanter && ms.implantInside(), "loaded");
  await ms.attack(perp, sec);
  assert.ok(perp.hasTrait("mindshield"), "mindshielded");
  // Tracking + chem via cases
  for (const p of ["/obj/item/implanter/tracking", "/obj/item/implanter"]) void p;
  const tr = world.spawn<any>("/obj/item/implanter/tracking", floor);
  await tr.attack(perp, sec);
  const chemCase = world.spawn<any>("/obj/item/implantcase/chem", floor);
  const imp = chemCase.implantInside();
  imp.chems.add("/datum/reagent/toxin/chloralhydrate", 20);
  const empty = world.spawn<any>("/obj/item/implanter", floor);
  empty.attackBy(chemCase, sec);
  assert.equal(empty.implantInside(), imp, "loaded from the case");
  await empty.attack(perp, sec);
  assert.equal(I.implantsOf(perp).length, 3);
  // Prisoner console
  const con = world.spawn<any>("/obj/machinery/computer/prisoner", floor);
  con.stat = 0;
  assert.ok(con instanceof PrisonerConsole);
  sec.getAccess = () => [3];
  con.uiAct(sec, "login", {});
  const d = con.uiData();
  assert.equal(d.chem.length, 1);
  assert.equal(d.track[0].host, "Perp");
  con.uiAct(sec, "inject", { id: d.chem[0].id, amount: 10 });
  assert.ok(perp.reagents.has("/datum/reagent/toxin/chloralhydrate"), "remote injection");
  // Freedom implant pops cuffs
  const fr = world.spawn<any>("/obj/item/implanter/freedom", floor);
  await fr.attack(perp, sec);
  perp.equipToSlot(world.spawn<any>("/obj/item/restraints/handcuffs", floor), "handcuffed", true);
  const fi = I.implantsOf(perp).find((x: any) => x instanceof I.FreedomImplant) as any;
  fi.activate();
  assert.ok(!perp.slots.handcuffed, "free");
  // slots: put in a 100 credit chip and spin
  const slots = world.spawn<any>("/obj/machinery/computer/slot_machine", floor);
  slots.stat = 0;
  assert.ok(slots instanceof SlotMachine);
  const chip = spawnChip(sec, 100);
  sec.putInHand(chip, sec.activeHand);
  slots.attackBy(chip, sec);
  assert.equal(slots.balance, 100);
  slots.uiAct(sec, "spin");
  assert.equal(slots.balance, 95);
  await new Promise((r) => setTimeout(r, 7000));
  assert.ok(!slots.working, "done spinning");
});
