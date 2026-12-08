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
/** SSeconomy.full_ancap: Anarcho-Capitalist Station Mode, where machines charge for what's normally free */
export const economyFlags = { fullAncap: false };

interface NapMachine {
  occupant: object | null;
  stateOpen: boolean;
  say?(text: string): void;
}
/** check_nap_violations(): under Anarcho-Capitalist mode an occupied machine bills its occupant every cycle.
 * Returns false (after calling `violation`) if they can't pay */
export function checkNapViolations(m: NapMachine, price: number, department: string, violation: () => void, verb = "Customer"): boolean {
  if (!economyFlags.fullAncap || !m.occupant || m.stateOpen) return true;
  const occ = m.occupant as { getIdCard?(): { account?: number | null } | null };
  if (typeof occ.getIdCard !== "function") return true;
  const card = occ.getIdCard();
  if (!card) {
    m.say?.(`${verb} NAP Violation: No ID card found.`);
    violation();
    return false;
  }
  const acct = getAccount(card.account);
  if (!acct) {
    m.say?.(`${verb} NAP Violation: No bank account found.`);
    violation();
    return false;
  }
  if (acct.balance < price) {
    m.say?.(`${verb} NAP Violation: Unable to pay.`);
    violation();
    return false;
  }
  acct.balance -= price;
  departmentBudgets[department] = (departmentBudgets[department] ?? 0) + price;
  return true;
}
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

/** bank_card_talk(): every card on this account beeps the message at whoever is carrying it */
export function bankCardTalk(acc: Account, message: string) {
  for (const m of world.mobs) {
    const card = (m as { getIdCard?(): { account?: number | null } | null }).getIdCard?.();
    if (card?.account !== acc.id) continue;
    if (m.client && !m.client.prefs.listenBankCard) continue;
    m.client?.sendSound({ file: "sound/machines/twobeep_high", volume: 50, vary: true });
    m.toChat(`*${escapeHtml(message)}*`);
  }
}

/** Take money from someone's id. Returns false if broke */
/** bank_account/adjust_money(): a withdrawal the account can't cover changes nothing and fails */
export function adjustMoney(acc: Account, amount: number): boolean {
  if ((amount < 0 && acc.balance >= -amount) || amount > 0) {
    acc.balance += amount;
    return true;
  }
  return false;
}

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

void escapeHtml;
