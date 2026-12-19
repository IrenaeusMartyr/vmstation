// The economy (SSeconomy, account.dm): the pool split between seven departments, a new account's five free
// paychecks, paydays drawn from the job's department with the card beeping the balance, an empty department
// aborting them, the departments' own payouts while the round is on, and adjust_money's refusals
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("economy", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { openAccount, departmentBudgets, SSeconomy, Department, getAccount } = await import("../src/game/economy");
  const { SSticker } = await import("../src/game/ticker");
  await bootGame();
  assert.deepEqual(Object.keys(departmentBudgets).sort(), ["CAR", "CIV", "ENG", "MED", "SCI", "SEC", "SRV"]);
  assert.ok(Object.values(departmentBudgets).every((b) => b === 5000), "35,000 split seven ways");

  // A new account: five free paychecks, a six-digit number
  const acc = openAccount("Spess Man", "Station Engineer");
  assert.equal(acc.balance, 30 * 5);
  assert.ok(acc.id >= 111111 && acc.id <= 999999);
  assert.equal(getAccount(acc.id), acc);
  assert.equal(departmentBudgets.ENG, 5000, "the starting paychecks come from nowhere");

  // A card on someone: the payday is drawn from engineering and beeped at them
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const chat: string[] = [];
  h.toChat = (m: string) => chat.push(m);
  const id = world.spawn<any>("/obj/item/card/id", floor);
  id.account = acc.id;
  h.equipToSlot(id, "wear_id", true);
  assert.ok(acc.payday(1));
  assert.equal(acc.balance, 180);
  assert.equal(departmentBudgets.ENG, 4970);
  assert.deepEqual(chat, ["*Payday processed, account now holds $180.*"]);

  // An empty department aborts it
  departmentBudgets.ENG = 10;
  assert.ok(!acc.payday(1));
  assert.equal(chat.at(-1), "*ERROR: Payday aborted, departmental funds insufficient.*");
  assert.equal(acc.balance, 180);

  // adjust_money: no overdrafts; _adjust_money stops at zero
  assert.ok(!acc.adjustMoney(-1000));
  assert.equal(acc.balance, 180);
  acc.forceAdjust(-1000);
  assert.equal(acc.balance, 0);

  // The subsystem only fires during the round: engineering's flat 3000, the paydays
  departmentBudgets.ENG = 0;
  SSticker.phase = "lobby";
  SSeconomy.fire();
  assert.equal(departmentBudgets.ENG, 0);
  SSticker.phase = "playing";
  const civ = departmentBudgets.CIV;
  SSeconomy.fire();
  assert.equal(departmentBudgets[Department.Engineering], 3000 - 30, "the payout, less the engineer's paycheck");
  assert.equal(acc.balance, 30);
  assert.ok(departmentBudgets.CIV - civ >= 500 - 5 * 50, "civilian profit");
});
