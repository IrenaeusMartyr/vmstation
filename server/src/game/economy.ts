// The economy. Bank accounts on id cards, paychecks every 5 minutes, department budgets.
// (the original had this as SSeconomy. Same idea, fewer datums)
import { Subsystem, Master } from "../controllers/master";
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import { Human } from "./mobs/human";
import { JOBS } from "./jobs";
import { log, LogCategory } from "../log";
import { Stat } from "../engine/mob";
import { ChatType } from "@vmstation/shared";

export interface Account {
  id: number;
  holder: string;
  job: string;
  balance: number;
}

const accounts = new Map<number, Account>();
let nextAccount = 100000 + Math.floor(Math.random() * 800000);
export const departmentBudgets: Record<string, number> = { CIV: 5000, ENG: 5000, SCI: 5000, MED: 5000, SRV: 5000, CAR: 5000, SEC: 5000 };

export function openAccount(holder: string, job: string): Account {
  const acc: Account = { id: nextAccount++, holder, job, balance: 0 };
  // A little starting money so you can buy a soda on your first minute
  acc.balance = (JOBS.get(job)?.paycheck ?? 5) * 5;
  accounts.set(acc.id, acc);
  return acc;
}

export function getAccount(id: number | null | undefined) {
  return id ? accounts.get(id) ?? null : null;
}

/** Take money from someone's id. Returns false if broke */
export function charge(card: { account: number | null } | null, amount: number, what: string): boolean {
  if (amount <= 0) return true;
  const acc = getAccount(card?.account);
  if (!acc || acc.balance < amount) return false;
  acc.balance -= amount;
  log(LogCategory.Economy, `${acc.holder} paid ${amount}cr for ${what}`);
  return true;
}

class EconomySubsystem extends Subsystem {
  override name = "economy";
  override wait = 3000; // 5 minutes
  override priority = 90;
  override fire() {
    for (const m of world.mobs) {
      if (!(m instanceof Human) || m.stat === Stat.Dead || !m.job) continue;
      const card = m.getIdCard();
      const acc = getAccount(card?.account);
      if (!acc) continue;
      const pay = JOBS.get(m.job)?.paycheck ?? 5;
      acc.balance += pay;
      const pda = [m.slots.belt, m.slots.wear_id].find((i) => i?.isType("/obj/item/pda"));
      if (pda) m.toChat(`<span class='notice'>Your PDA beeps: Payday! ${pay} credits have been deposited into your account. Balance: ${acc.balance}cr.</span>`, ChatType.Pda);
    }
  }
}
export const SSeconomy = Master.add(new EconomySubsystem());

world.events.on("roundStart", () => accounts.clear());
void escapeHtml;
