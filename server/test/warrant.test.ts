// Security records (security.dm, datacore.dm): citations with fines, minor and major crimes. The fined crewmember
// gets a PDA notice, and pays at the warrant console (warrant.dm) with a holochip; the money goes to security
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("citations and the warrant console", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const C = (await import("../src/game/machinery/consoles")) as any;
  const { departmentBudgets } = (await import("../src/game/economy")) as any;
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const perp = world.spawn<any>("/mob/living/carbon/human", floor);
  perp.realName = perp.name = "Greg Grey";
  perp.job = "Assistant";
  C.addCrewRecord(perp);
  const rec = C.datacore.find((r: any) => r.name === "Greg Grey");
  const pda = world.spawn<any>("/obj/item/pda", floor);
  pda.setOwner("Greg Grey", "Assistant");
  const card = world.spawn<any>("/obj/item/card/id", floor);
  card.registeredName = "Greg Grey";
  perp.equipToSlot(card, "wear_id", true);

  const records = world.spawn<any>("/obj/machinery/computer/secure_data", floor);
  const officer = world.spawn<any>("/mob/living/carbon/human", floor);
  records.allowed = () => true;
  records.uiAct(officer, "crime", { id: rec.id, kind: "minor", crime: "Littering", details: "a banana peel" });
  records.uiAct(officer, "crime", { id: rec.id, kind: "major", crime: "Grand theft", details: "the captain's spare" });
  records.uiAct(officer, "citation", { id: rec.id, crime: "Jaywalking", fine: 5000 });
  assert.equal(rec.minorCrimes.length, 1);
  assert.equal(rec.majorCrimes.length, 1);
  assert.equal(rec.citations[0].fine, 1000, "fines cap at maxFine");
  assert.match(pda.messages[0]?.text ?? "", /fined 1000 credits for 'Jaywalking'/);

  const warrant = world.spawn<any>("/obj/machinery/computer/warrant", floor);
  warrant.uiAct(perp, "login", {});
  assert.equal(warrant.current, rec);
  const html = warrant.uiData(perp).html;
  assert.ok(html.includes("Jaywalking") && html.includes("Littering") && html.includes("Grand theft"));
  const chip = world.spawn<any>("/obj/item/holochip", floor);
  chip.credits = 1000;
  chip.updateCredits();
  perp.putInHand(chip, perp.activeHand);
  const before = departmentBudgets.SEC;
  warrant.uiAct(perp, "pay", { cid: rec.citations[0].dataId });
  assert.equal(rec.citations[0].paid, 1000);
  assert.equal(departmentBudgets.SEC, before + 1000, "into the security budget");
  assert.ok(warrant.uiData(perp).html.includes("All Paid Off"));
});
