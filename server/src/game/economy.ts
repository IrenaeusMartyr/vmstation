// The economy, ported from controllers/subsystem/economy.dm and modules/economy/account.dm. Every crew member's
// bank account (on their ID card by number), the seven department budgets that split the 35,000 pool, the
// departments' own payouts every five minutes and the paydays drawn out of each job's paycheck department
import { Subsystem, Master } from "../controllers/master";
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Human } from "./mobs/human";
import { JOBS } from "./jobs";
import { log, LogCategory } from "../log";
import { Stat } from "../engine/mob";
import { rand } from "./util";
import { accounts, accountsById, getAccount } from "./bank_accounts";
import { moodOf } from "./mood";
import { isStationLevel } from "./levels";
import { IdCard } from "./items/items";
import { SSticker } from "./ticker";

/** DUMPTIME: how long a CRAB-17 dump holds withdrawals */
const DUMPTIME = 3000;
/** STARTING_PAYCHECKS */
export const STARTING_PAYCHECKS = 5;
const MAX_GRANT_CIV = 2500;
const MAX_GRANT_SCI = 5000;
const MAX_GRANT_SECMEDSRV = 3000;

/** The department accounts and their names */
export enum Department {
  Civilian = "CIV",
  Engineering = "ENG",
  Science = "SCI",
  Medical = "MED",
  Service = "SRV",
  Cargo = "CAR",
  Security = "SEC",
}
export const DEPARTMENT_ACCOUNT_NAMES: Record<Department, string> = {
  [Department.Civilian]: "Civil Budget",
  [Department.Engineering]: "Engineering Budget",
  [Department.Science]: "Scientific Budget",
  [Department.Medical]: "Medical Budget",
  [Department.Service]: "Service Budget",
  [Department.Cargo]: "Cargo Budget",
  [Department.Security]: "Defense Budget",
};

/** /datum/bank_account */
export class Account {
  /** account_id: a random six digits. The port keeps accounts by number, so a taken number is drawn again */
  readonly id: number;
  private accountBalance = 0;
  /** pink levels are rising: a CRAB-17 is draining it */
  beingDumped = false;
  withdrawDelay = 0;
  constructor(
    public holder: string,
    /** account_job, by title */
    public job: string,
    /** add_to_accounts: one of SSeconomy.bank_accounts, paid every payday */
    addToAccounts = true,
  ) {
    let id = rand(111111, 999999);
    while (accountsById.has(id)) id = rand(111111, 999999);
    this.id = id;
    accountsById.set(id, this);
    if (addToAccounts) accounts.set(id, this);
  }
  /** account_balance */
  get balance(): number {
    return this.accountBalance;
  }
  set balance(v: number) {
    this.accountBalance = v;
  }
  /** bank_card_talk() */
  bankCardTalk(message: string, force = false) {
    bankCardTalk(this, message, force);
  }
  /** SSeconomy.get_dep_account(account_job.paycheck_department) */
  jobDepartmentAccount(): Account | null {
    const job = this.job ? JOBS.get(this.job) : null;
    return job ? getDepAccount(job.paycheckDepartment) : null;
  }
  /** dumpeet() */
  dumpeet() {
    this.beingDumped = true;
    this.withdrawDelay = world.time + DUMPTIME;
  }
  /** _adjust_money(): never below zero */
  forceAdjust(amount: number) {
    this.balance += amount;
    if (this.balance < 0) this.balance = 0;
    if (amount) log(LogCategory.Economy, `${this.holder} (#${this.id}) ${amount > 0 ? "+" : ""}${amount}cr, now ${this.balance}cr`);
  }
  hasMoney(amount: number) {
    return this.balance >= amount;
  }
  /** adjust_money(): a withdrawal it can't cover changes nothing and fails */
  adjustMoney(amount: number) {
    if ((amount < 0 && this.hasMoney(-amount)) || amount > 0) {
      this.forceAdjust(amount);
      return true;
    }
    return false;
  }
  /** transfer_money(): from a department's budget into this account */
  transferFromDepartment(dep: string, amount: number) {
    if ((departmentBudgets[dep] ?? 0) < amount) return false;
    this.adjustMoney(amount);
    adjustDepartment(dep, -amount);
    return true;
  }
  /** payday(): paychecks out of the job's department, or out of nowhere when free */
  payday(paychecks: number, free = false) {
    const job = JOBS.get(this.job);
    const money = (job?.paycheck ?? 0) * paychecks;
    if (free) this.adjustMoney(money);
    else if (job && job.paycheckDepartment in departmentBudgets) {
      if (!this.transferFromDepartment(job.paycheckDepartment, money)) {
        bankCardTalk(this, "ERROR: Payday aborted, departmental funds insufficient.");
        return false;
      }
      bankCardTalk(this, `Payday processed, account now holds $${this.balance}.`);
      return true;
    }
    bankCardTalk(this, "ERROR: Payday aborted, unable to contact departmental account.");
    return false;
  }
}

/** /datum/bank_account/department: a department's budget as an account its cards can draw on. Its balance is the
 * department's budget */
export class DepartmentAccount extends Account {
  constructor(readonly departmentId: Department) {
    super(DEPARTMENT_ACCOUNT_NAMES[departmentId], "", false);
  }
  override get balance(): number {
    return departmentBudgets[this.departmentId] ?? 0;
  }
  override set balance(v: number) {
    departmentBudgets[this.departmentId] = v;
  }
}
/** SSeconomy.generated_accounts: the department accounts */
const departmentAccounts = new Map<string, DepartmentAccount>();
/** get_dep_account() */
export function getDepAccount(depId: string): DepartmentAccount | null {
  return departmentAccounts.get(depId) ?? null;
}

/** /datum/bank_account/remote: an account not belonging to the local station */
export class RemoteAccount extends Account {
  constructor(holder: string) {
    super(holder, "", false);
  }
}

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
  if (!acct.adjustMoney(-price)) {
    m.say?.(`${verb} NAP Violation: Unable to pay.`);
    violation();
    return false;
  }
  if (department in departmentBudgets) adjustDepartment(department, price);
  return true;
}
/** The department accounts' balances, by department id. Filled when SSeconomy initialises */
export const departmentBudgets: Record<string, number> = {};
/** A department account's adjust_money(); a withdrawal it can't cover fails */
export function adjustDepartment(dep: string, amount: number) {
  if (!(dep in departmentBudgets)) return false;
  if (amount < 0 && departmentBudgets[dep] < -amount) return false;
  departmentBudgets[dep] = Math.max(0, departmentBudgets[dep] + amount);
  if (amount) log(LogCategory.Economy, `${DEPARTMENT_ACCOUNT_NAMES[dep as Department] ?? dep} ${amount > 0 ? "+" : ""}${amount}cr, now ${departmentBudgets[dep]}cr`);
  return true;
}

/** job/equip(): a new account, with STARTING_PAYCHECKS free paychecks in it */
export function openAccount(holder: string, job: string): Account {
  const acc = new Account(holder, job);
  acc.payday(STARTING_PAYCHECKS, true);
  return acc;
}

export { getAccount };

/** bank_card_talk(): each card on the account beeps the message: at the mob carrying it, at whoever stands by it on
 * the floor, or at the mobs in the same container. Anyone with income updates hidden silences the rest, unless forced */
export function bankCardTalk(acc: Account, message: string, force = false) {
  if (!message) return;
  const listening = (M: Mob) => !M.client || M.client.prefs.listenBankCard || force;
  const beep = (M: Mob) => M.client?.sendSound({ file: "sound/machines/twobeep_high", volume: 50, vary: true });
  const hears = (M: Mob) => (M as Mob & { canHear?(): boolean }).canHear?.() ?? true;
  for (const A of world.instancesOf(IdCard)) {
    if (A.account !== acc.id) continue;
    let holder = A.loc;
    while (holder && !holder.isType("/mob") && !holder.isTurf()) holder = holder.loc;
    if (holder && holder.isType("/mob")) {
      const M = holder as Mob;
      if (!listening(M)) return;
      beep(M);
      if (hears(M)) M.toChat(`*${escapeHtml(message)}*`);
    } else if (A.loc?.isTurf()) {
      for (const M of world.mobsInView(A, 1)) {
        if (!hears(M)) continue;
        if (!listening(M)) return;
        A.playSound("sound/machines/twobeep_high.ogg", 50, true);
        A.audibleMessage(`*${escapeHtml(message)}*`, 1);
        break;
      }
    } else if (A.loc) {
      for (const M of A.loc.contents) {
        if (!M.isType("/mob")) continue;
        if (!listening(M as Mob)) return;
        beep(M as Mob);
        if (hears(M as Mob)) (M as Mob).toChat(`*${escapeHtml(message)}*`);
      }
    }
  }
}

/** Take money from an account by its card, the price going nowhere. Returns false if broke */
export function charge(card: { account: number | null } | null, amount: number, what: string): boolean {
  if (amount <= 0) return true;
  const acc = getAccount(card?.account);
  if (!acc || !acc.adjustMoney(-amount)) return false;
  log(LogCategory.Economy, `${acc.holder} paid ${amount}cr for ${what}`);
  return true;
}

class EconomySubsystem extends Subsystem {
  override name = "economy";
  override wait = 3000;
  override priority = 90;
  readonly roundstartPaychecks = 5;
  readonly budgetPool = 35000;
  readonly aliveHumansBounty = 100;
  readonly crewSafetyBounty = 1500;
  readonly monsterBounty = 150;
  readonly moodBounty = 100;
  readonly techwebBounty = 250;
  readonly slimeBounty: Record<string, number> = {
    grey: 10,
    orange: 100, metal: 100, blue: 100, purple: 100,
    "dark purple": 500, "dark blue": 500, green: 500, silver: 500, gold: 500, yellow: 500, red: 500, pink: 500,
    cerulean: 750, sepia: 750, bluespace: 750, pyrite: 750, "light pink": 750, oil: 750, adamantine: 750,
    rainbow: 1000,
  };

  override init() {
    const share = Math.round(this.budgetPool / Object.keys(DEPARTMENT_ACCOUNT_NAMES).length);
    for (const dep of Object.values(Department)) {
      departmentBudgets[dep] = share;
      departmentAccounts.set(dep, new DepartmentAccount(dep));
    }
  }

  /** RUNLEVEL_GAME: only while the round is on */
  override fire() {
    if (SSticker.phase !== "playing") return;
    this.engPayout();
    this.sciPayout();
    this.secmedsrvPayout();
    this.civPayout();
    for (const B of accounts.values()) B.payday(1);
  }

  /** Payout based on nothing */
  private engPayout() {
    adjustDepartment(Department.Engineering, 3000);
  }

  /** Payout based on crew safety, health and mood */
  private secmedsrvPayout() {
    let crew = 0;
    let aliveCrew = 0;
    let deadMonsters = 0;
    for (const m of world.mobs) {
      if (m.isType("/mob/dead/new_player")) continue;
      if (m.mind) {
        if (m.isType("/mob/living/brain") || m.isType("/mob/camera")) continue;
        if (m instanceof Human) {
          crew++;
          if (m.stat !== Stat.Dead) {
            aliveCrew++;
            const mood = moodOf(m);
            let medicalCash = (m.health / m.maxHealth) * this.aliveHumansBounty;
            if (mood) {
              adjustDepartment(Department.Service, (mood.moodLevel / 9) * this.moodBounty);
              medicalCash *= mood.sanity / 100;
            }
            adjustDepartment(Department.Medical, medicalCash);
          }
        }
      }
      if (m.isType("/mob/living/simple_animal/hostile") && m.stat === Stat.Dead && isStationLevel(m.z)) deadMonsters++;
    }
    // No crew divides zero by zero, and the grant goes in as nothing
    const livingRatio = aliveCrew / crew;
    const cash = this.crewSafetyBounty * livingRatio + this.monsterBounty * deadMonsters;
    adjustDepartment(Department.Security, Math.min(cash, MAX_GRANT_SECMEDSRV) || 0);
  }

  /** Payout based on slimes */
  private sciPayout() {
    let bounty = 0;
    for (const S of world.mobs) {
      if (!S.isType("/mob/living/simple_animal/slime") || S.stat === Stat.Dead) continue;
      bounty += this.slimeBounty[(S as Mob & { colour: string }).colour] ?? 0;
    }
    adjustDepartment(Department.Science, Math.min(bounty, MAX_GRANT_SCI));
  }

  /** Payout based on ??? Profit */
  private civPayout() {
    adjustDepartment(Department.Civilian, Math.min(rand(1, 5) * 500, MAX_GRANT_CIV));
  }
}
export const SSeconomy = Master.add(new EconomySubsystem());
