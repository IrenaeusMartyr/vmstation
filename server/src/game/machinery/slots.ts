// Credit holochips (holochip.dm) and the slot machine (game/machinery/slotmachine.dm)
import { escapeHtml } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { EMAGGED } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { initial, subtypesOf } from "../../engine/typetree";
import { world } from "../../engine/world";
import { deltimer, TimerFlag } from "../../engine/datum";
import { log, LogCategory } from "../../log";
import { priorityAnnounce } from "../announce";
import { doSparks } from "../effects/effects";
import { addFingerprint } from "../forensics";
import { prompts } from "../input";
import { Wallet } from "../items/wallets";
import { Living } from "../mobs/living";
import { updateUIs, type UIHost } from "../ui";
import { pick, pickWeight, prob, rand } from "../util";
import { Computer } from "./computer";
import { BROKEN, NOPOWER } from "./machinery";

const e = escapeHtml;

// ---- holochips (holochip.dm) ----
/** The overlay's colour by the first digits of the amount */
const CHIP_COLORS: [number, string][] = [[500, "#2C2C2C"], [200, "#0153C1"], [100, "#009D9B"], [50, "#676767"], [20, "#358F34"], [10, "#BF5E0A"], [5, "#914792"], [-Infinity, "#8E2E38"]];
const CHIP_SIZES: [number, string][] = [[1e9, "holochip_giga"], [1e6, "holochip_mega"], [1e3, "holochip_kilo"]];

export class Holochip extends Item {
  override type = "/obj/item/holochip";
  credits = 0;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>It's loaded with ${this.credits} credit${this.credits > 1 ? "s" : ""}</span>`, "<span class='notice'>Alt-Click to split.</span>");
    return l;
  }
  /** get_item_credit_value() */
  override getItemCreditValue(): number | null {
    return this.credits;
  }
  override updateIcon() {
    this.name = `${this.credits} credit holochip`;
    this.iconState = CHIP_SIZES.find(([n]) => this.credits >= n)?.[1] ?? "holochip";
    super.updateIcon();
  }
  override buildOverlays() {
    const rounded = Math.floor(this.credits / (CHIP_SIZES.find(([n]) => this.credits >= n)?.[0] ?? 1));
    return [...super.buildOverlays(), { icon: this.icon, state: `${this.iconState}-color`, color: CHIP_COLORS.find(([n]) => rounded >= n)![1] }];
  }
  /** spend(): takes the amount off; with payAnyway, whatever there is if that's less. Returns what was taken */
  spend(amount: number, payAnyway = false): number {
    if (this.credits >= amount) {
      this.credits -= amount;
      if (!this.credits) this.qdel();
      else this.updateIcon();
      return amount;
    }
    if (!payAnyway) return 0;
    this.qdel();
    return this.credits;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    const r = super.attackBy(item, user, params);
    if (!(item instanceof Holochip) || item === this) return r;
    this.credits += item.credits;
    user.toChat(`<span class='notice'>You insert the credits into ${e(this.name)}.</span>`);
    this.updateIcon();
    item.qdel();
    return true;
  }
  override altClick(user: Mob) {
    if (!canSplit(user, this)) return false;
    void this.split(user);
    return true;
  }
  private async split(user: Mob) {
    const asked = Math.floor((await prompts.num(user, this.name, "How many credits do you want to extract from the holochip?")) ?? 0);
    if (asked <= 0 || this.destroyed || !canSplit(user, this)) return;
    const H = world.spawn<Holochip>("/obj/item/holochip", user.getTurf(), { credits: this.spend(asked, true) });
    user.putInHands(H);
    addFingerprint(this, user);
    addFingerprint(H, user);
    user.toChat(`<span class='notice'>You extract ${H.credits} credits into a new holochip.</span>`);
  }
  override empAct(severity: number) {
    super.empAct(severity);
    if (!prob(60 / severity)) return;
    this.visibleMessage(`<span class='warning'>${e(this.name)} fizzles and disappears!</span>`);
    this.qdel(); // rip cash
  }
}
const canSplit = (user: Mob, chip: Holochip) => !!(user as Partial<Living>).canUseTopic?.(chip, true);

export function spawnChip(at: Turf | Mob, credits: number) {
  return world.spawn<Holochip>("/obj/item/holochip", at.getTurf(), { credits });
}

// ---- the slot machine (slotmachine.dm) ----
const SPIN_PRICE = 5, SMALL_PRIZE = 400, BIG_PRIZE = 1000, JACKPOT = 10000;
/** As always, milliseconds */
const SPIN_TIME = 6500, REEL_DEACTIVATE_DELAY = 700;
const SEVEN = "7";
/** Each symbol's weight on the reels. If people are winning too much, multiply every number in this list by 2 and see
 *  if they are still winning too much */
const SYMBOLS: Readonly<Record<string, number>> = { [SEVEN]: 1, "&": 2, "@": 2, $: 2, "?": 2, "#": 2, "!": 2, "%": 2 };
/** randomize_reels(): the next symbol round */
const turnReel = () => pickWeight(SYMBOLS) ?? SEVEN;
const IRON_COIN = "/obj/item/coin/iron", SILVER_COIN = "/obj/item/coin/silver";
const coinValue = (path: string) => Number(initial(path, "value") ?? 0);

export class SlotMachine extends Computer implements UIHost {
  override type = "/obj/machinery/computer/slot_machine";
  /** How much money it has CONSUMED */
  money = 3000;
  /** false hope */
  jackpots = rand(1, 4);
  plays = rand(75, 200);
  working = false;
  /** How much money is in the machine, ready to be CONSUMED */
  balance = 0;
  /** paymode: holochips or coins */
  payCoins = false;
  reels: string[][] = Array.from({ length: 5 }, () => Array.from({ length: 3 }, turnReel));
  /** Which reels are turning */
  private spinning = this.reels.map(() => false);
  uiKind = "slots";
  uiSize: [number, number] = [400, 420];

  override destroy() {
    if (this.balance) this.givePayout(this.balance);
    super.destroy();
  }
  override process(): unknown {
    if (!(this.stat & (NOPOWER | BROKEN))) this.money++; // SPESSH MAJICKS
    return undefined;
  }
  override updateIconState() {
    this.iconState = this.stat & NOPOWER ? "slots0" : this.stat & BROKEN ? "slotsb" : this.working ? "slots2" : "slots1";
  }
  override buildOverlays() {
    return [];
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    const warn = (text: string) => user.toChat(`<span class='warning'>${text}</span>`);
    if (I.isType("/obj/item/coin")) {
      if (!this.payCoins) return warn("This machine is only accepting holochips!"), true;
      if (prob(2)) {
        if (!user.transferItemTo(I, this.getTurf()!)) return true;
        I.throwAt(user.getTurf()!, 3, 10, null);
        if (prob(10)) this.balance = Math.max(this.balance - SPIN_PRICE, 0);
        warn(`${e(this.name)} spits your coin back out!`);
      } else {
        if (!user.unequip(I)) return true;
        user.toChat(`<span class='notice'>You insert a ${e((I as Item & { cmineral?: string | null }).cmineral ?? "")} coin into ${e(this.name)}'s slot!</span>`);
        this.balance += coinValue(I.type);
        I.qdel();
      }
      updateUIs(this);
      return true;
    }
    if (I instanceof Holochip) {
      if (this.payCoins) return warn("This machine is only accepting coins!"), true;
      if (!user.unequip(I)) return true;
      user.toChat(`<span class='notice'>You insert ${I.credits} holocredits into ${e(this.name)}!</span>`);
      this.balance += I.credits;
      I.qdel();
      updateUIs(this);
      return true;
    }
    if (I.toolBehaviour === "multitool") {
      // Prevents converting coins into holocredits and vice versa
      if (this.balance > 0) this.announce("ERROR! Please empty the machine balance before altering paymode");
      else {
        this.payCoins = !this.payCoins;
        this.announce(`This machine now works with ${this.payCoins ? "COINS" : "HOLOCHIPS"}!`);
      }
      return true;
    }
    return super.attackBy(I, user, params);
  }
  private announce(text: string) {
    this.visibleMessage(`<b>${e(this.name)}</b> says, '${text}'`);
  }

  override emagAct(user: Mob | null): boolean {
    if (this.objFlags & EMAGGED) return false;
    user?.toChat(`<span class='warning'>You fry the ${e(this.name)}'s probability system.</span>`);
    this.objFlags |= EMAGGED;
    doSparks(4, false, this);
    this.playSound("sparks", 50, true);
    return true;
  }
  override empAct(severity: number) {
    super.empAct(severity);
    if (this.stat & (NOPOWER | BROKEN) || prob(15 * severity)) return;
    if (prob(1)) this.objFlags |= EMAGGED; // :^)
    const severityAscending = 4 - severity;
    this.money = Math.max(rand(this.money - 200 * severityAscending, this.money + 200 * severityAscending), 0);
    this.balance = Math.max(rand(this.balance - 50 * severityAscending, this.balance + 50 * severityAscending), 0);
    // This starts at -50 because it shouldn't always dispense coins yo
    this.money -= Math.max(0, this.givePayout(Math.min(rand(-50, 100 * severityAscending), this.money)));
    this.spin(null);
  }

  uiTitle() {
    return "Slot Machine";
  }
  uiData() {
    return { reels: this.reels, balance: this.balance, money: this.money, plays: this.plays, jackpots: this.jackpots, working: this.working };
  }
  uiAct(user: Mob, action: string) {
    addFingerprint(this, user);
    if (action === "spin") return this.spin(user);
    if (action !== "refund" || this.balance <= 0) return false;
    this.givePayout(this.balance);
    this.balance = 0;
    return true;
  }

  /** can_spin() */
  private canSpin(user: Mob | null) {
    const refuse = (why: string) => (user?.toChat(`<span class='warning'>${why}</span>`), false);
    if (this.stat & NOPOWER) return refuse("The slot machine has no power!");
    if (this.stat & BROKEN) return refuse("The slot machine is broken!");
    if (this.working) return refuse("You need to wait until the machine stops spinning before you can play again!");
    if (this.balance < SPIN_PRICE) return refuse("Insufficient money to play!");
    return true;
  }
  spin(user: Mob | null) {
    if (!this.canSpin(user)) return false;
    if (user) this.visibleMessage(`<span class='notice'>${e(user.name)} pulls the lever and the slot machine starts spinning!</span>`);
    const theName = user ? ((user as Partial<Living>).realName ?? user.name) : "Exaybachay";
    this.balance -= SPIN_PRICE;
    this.money += SPIN_PRICE;
    this.plays++;
    this.working = true;
    this.spinning.fill(true);
    this.updateIcon();
    const spinner = this.addTimer(() => {
      this.reels.forEach((reel, i) => this.spinning[i] && (reel.unshift(turnReel()), reel.pop()));
      updateUIs(this);
    }, 200, TimerFlag.Loop | TimerFlag.Stoppable);
    // The reels stop one after another, and the prize comes once the last has
    this.reels.forEach((_, i) => this.addTimer(() => (this.spinning[i] = false), SPIN_TIME - REEL_DEACTIVATE_DELAY * (this.reels.length - i)));
    this.addTimer(() => {
      deltimer(spinner);
      this.working = false;
      this.givePrizes(theName, user);
      this.updateIcon();
      updateUIs(this);
    }, SPIN_TIME);
    return true;
  }

  /** get_lines(): the longest run of one symbol on any line */
  getLines() {
    let amountTheSame = 0;
    for (let i = 0; i < 3; i++) {
      const line = this.reels.map((reel) => reel[i]).join("");
      for (const symbol in SYMBOLS) {
        for (let j = 3; j <= 5; j++) if (line.includes(symbol.repeat(j))) amountTheSame = Math.max(j, amountTheSame);
        if (amountTheSame) break;
      }
    }
    return amountTheSame;
  }
  givePrizes(theName: string, user: Mob | null) {
    const lineLength = this.getLines();
    if (this.reels.every((reel) => reel[1] === SEVEN)) {
      this.announce(`JACKPOT! You win ${this.money} credits!`);
      priorityAnnounce(`Congratulations to ${theName} for winning the jackpot at the slot machine in ${this.getTurf()?.area?.name ?? "space"}!`);
      log(LogCategory.Economy, `${user?.userkey ?? theName} won the slot machine jackpot`);
      this.jackpots++;
      this.balance += this.money - this.givePayout(JACKPOT);
      this.money = 0;
      const T = this.getTurf();
      if (!T) return;
      if (!this.payCoins) spawnChip(T, JACKPOT);
      else for (let i = 0; i < 5; i++) world.spawn<Item>(pick(subtypesOf("/obj/item/coin")), T).randomStep(2, 50);
    } else if (lineLength === 5) {
      this.announce("Big Winner! You win a thousand credits!");
      this.giveMoney(BIG_PRIZE);
    } else if (lineLength === 4) {
      this.announce("Winner! You win four hundred credits!");
      this.giveMoney(SMALL_PRIZE);
    } else if (lineLength === 3) {
      user?.toChat("<span class='notice'>You win three free games!</span>");
      this.balance += SPIN_PRICE * 4;
    } else user?.toChat("<span class='warning'>No luck!</span>");
  }
  private giveMoney(amount: number) {
    const amountToGive = Math.min(this.money, amount);
    const surplus = amountToGive - this.givePayout(amountToGive);
    this.money = Math.max(0, this.money - amount);
    this.balance += surplus;
  }
  /** give_payout(): an emagged machine pays in iron, at whoever is in range. Returns what was left over */
  private givePayout(amount: number): number {
    const emagged = !!(this.objFlags & EMAGGED);
    const T = this.getTurf();
    if (!T) return amount;
    const target = emagged ? [...world.turfsInRange(this, 2)].flatMap((t) => t.contents).find((M): M is Living => M instanceof Living) : undefined;
    return this.dispense(T, amount, emagged ? IRON_COIN : SILVER_COIN, target);
  }
  private dispense(T: Turf, amount: number, coinType: string, target?: Mob): number {
    const hurl = (I: Item) => target && I.throwAt(target.getTurf()!, 3, 10, null);
    if (!this.payCoins) {
      if (amount > 0) hurl(spawnChip(T, amount));
      return amount;
    }
    const value = coinValue(coinType);
    while (amount >= value) {
      const C = world.spawn<Item>(coinType, T); // DOUBLE THE PAIN
      amount -= value;
      if (target) hurl(C);
      else C.randomStep(2, 40);
    }
    return amount;
  }
}

registerType("/obj/item/holochip", Holochip);
registerType("/obj/machinery/computer/slot_machine", SlotMachine);

/** A random wallet comes with a little cash in it (wallets.dm) */
export class RandomWallet extends Wallet {
  override type = "/obj/item/storage/wallet/random";
  override populate() {
    // Credits go in at spawn time: an empty chip deletes itself
    world.spawn<Holochip>("/obj/item/holochip", this, { credits: 5 + Math.floor(Math.random() * 26) });
    this.iconState = "wallet";
  }
}
registerType("/obj/item/storage/wallet/random", RandomWallet);
