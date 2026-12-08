// Holochips (the 2019 cash) and the slot machine. Ported from objects/items/holochip.dm, id card
// insert/withdraw, and machinery/slotmachine.dm. 5 credits a spin. The house always wins (mostly)
import { Storage } from "../items/storage";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, subtypesOf, typeExists } from "../../engine/typetree";
import { Computer } from "./computer";
import { IdCard } from "../items/items";
import { getAccount } from "../economy";
import { openUI, updateUIs, registerUI, type UIHost } from "../ui";
import { priorityAnnounce } from "../announce";
import { log, LogCategory } from "../../log";
import { pick } from "../util";

// ---- holochips ----
export class Holochip extends Item {
  override type = "/obj/item/holochip";
  credits = 0;
  override initialize() {
    super.initialize();
    this.updateCredits();
  }
  updateCredits() {
    this.name = `${this.credits} credit holochip`;
    const c = this.credits;
    this.color = c < 10 ? "#8B4513" : c < 100 ? "#C0C0C0" : c < 1000 ? "#FFD700" : c < 10000 ? "#00FFFF" : "#FF00FF";
    if (this.credits <= 0) this.qdel();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>It's loaded with ${this.credits} credit${this.credits === 1 ? "" : "s"}.</span>`, "<span class='notice'>Alt-Click to split.</span>");
    return l;
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Holochip && item !== this) {
      this.credits += item.credits;
      user.toChat(`<span class='notice'>You insert the credits into ${escapeHtml(this.name)}.</span>`);
      if (user.isHolding(item)) user.unequip(item, true);
      item.qdel();
      this.updateCredits();
      return true;
    }
    return super.attackBy(item, user);
  }
  override altClick(user: Mob) {
    if (!user.isHolding(this)) return false;
    user.client?.openWindow({ id: `split${this.id}`, kind: "textinput", title: "Split", width: 280, height: 160, data: { ui: "cash", action: "split", arg: "text", extra: { c: this.id }, prompt: `How many credits do you want to extract? (max ${this.credits})`, maxLength: 7 } });
    return true;
  }
}
export function spawnChip(at: import("../../engine/turf").Turf | Mob, credits: number) {
  const t = at.getTurf();
  const chip = world.spawn<Holochip>("/obj/item/holochip", t);
  chip.credits = credits;
  chip.updateCredits();
  return chip;
}
registerUI("cash", (p, action, params) => {
  const m = p.mob;
  const o = world.get(Number(params.c));
  const n = Math.floor(Number(params.text));
  if (!m || !Number.isFinite(n) || n <= 0) return;
  if (action === "split" && o instanceof Holochip && m.isHolding(o) && n < o.credits) {
    o.credits -= n;
    o.updateCredits();
    m.putInHands(spawnChip(m, n));
  } else if (action === "withdraw" && o instanceof IdCard && (m.isHolding(o) || o.loc === m)) {
    const acc = getAccount(o.account);
    if (!acc || acc.balance < n) return m.toChat("<span class='warning'>Insufficient funds.</span>");
    acc.balance -= n;
    m.putInHands(spawnChip(m, n));
    m.toChat(`<span class='notice'>You withdraw ${n} credits into a holochip.</span>`);
    log(LogCategory.Economy, `${acc.holder} withdrew ${n}cr as a holochip`);
  }
});
// Ids take holochips (deposit) and alt-click to withdraw. The original put this right on the card
world.events.on("itemUsedOn", (item: Item, user: Mob, target: unknown, out: { handled: boolean }) => {
  if (!(item instanceof Holochip) || !(target instanceof IdCard)) return;
  const acc = getAccount(target.account);
  if (!acc) return void user.toChat("<span class='warning'>This card has no account.</span>"), (out.handled = true);
  acc.balance += item.credits;
  user.toChat(`<span class='notice'>You insert ${item.credits} credits into ${escapeHtml(target.name)}. The card now has ${acc.balance} credits.</span>`);
  if (user.isHolding(item)) user.unequip(item, true);
  item.qdel();
  out.handled = true;
});

// ---- slot machine ----
const SPIN_PRICE = 5, SMALL_PRIZE = 400, BIG_PRIZE = 1000, JACKPOT = 10000;
const SEVEN = "7";
const SYMBOLS: [string, number][] = [[SEVEN, 1], ["&", 2], ["@", 2], ["$", 2], ["?", 2], ["#", 2], ["!", 2], ["%", 2]];
const randSym = () => {
  let r = Math.random() * 15;
  for (const [s, w] of SYMBOLS) if ((r -= w) <= 0) return s;
  return "!";
};

export class SlotMachine extends Computer implements UIHost {
  override type = "/obj/machinery/computer/slot_machine";
  money = 3000;
  plays = 0;
  working = false;
  balance = 0;
  jackpots = 0;
  payCoins = false;
  reels: string[][] = [0, 1, 2, 3, 4].map(() => [randSym(), randSym(), randSym()]);
  uiKind = "slots";
  uiSize: [number, number] = [340, 300];
  override attackHand(user: Mob) {
    if (this.stat) return false;
    openUI(user, this);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/coin")) {
      if (!this.payCoins) return user.toChat("<span class='warning'>This machine is only accepting holochips!</span>"), true;
      this.balance += Number(initial(item.type, "value") ?? 1);
      user.unequip(item, true);
      item.qdel();
      user.toChat(`<span class='notice'>You insert ${escapeHtml(item.name)} into the slot!</span>`);
      updateUIs(this);
      return true;
    }
    if (item instanceof Holochip) {
      if (this.payCoins) return user.toChat("<span class='warning'>This machine is only accepting coins!</span>"), true;
      this.balance += item.credits;
      user.toChat(`<span class='notice'>You insert ${item.credits} holocredits into ${escapeHtml(this.name)}!</span>`);
      user.unequip(item, true);
      item.qdel();
      updateUIs(this);
      return true;
    }
    if (item.isTool("multitool")) {
      if (this.balance > 0) return this.say("ERROR! Please empty the machine balance before altering paymode"), true;
      this.payCoins = !this.payCoins;
      this.say(`This machine now works with ${this.payCoins ? "COINS" : "HOLOCHIPS"}!`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    user?.toChat("<span class='warning'>You short out the payout limiter.</span>");
    return true;
  }
  uiData() {
    return { reels: this.reels, balance: this.balance, money: this.money, plays: this.plays, jackpots: this.jackpots, working: this.working, price: SPIN_PRICE, coins: this.payCoins };
  }
  uiAct(user: Mob, action: string) {
    if (action === "spin") return this.spin(user);
    if (action === "refund" && this.balance > 0 && !this.working) {
      this.payout(this.balance);
      this.balance = 0;
      return true;
    }
    return false;
  }
  spin(user: Mob) {
    if (this.working) return false;
    if (this.balance < SPIN_PRICE) return user.toChat("<span class='warning'>Insufficient money to play!</span>"), true;
    this.balance -= SPIN_PRICE;
    this.money += SPIN_PRICE;
    this.plays++;
    this.working = true;
    this.playSound("sound/arcade/mana.ogg", 30, true);
    const spinner = setInterval(() => {
      for (const r of this.reels) r.unshift(randSym()), r.pop();
      updateUIs(this);
    }, 300);
    this.addTimer(() => {
      clearInterval(spinner);
      this.reels = this.reels.map(() => [randSym(), randSym(), randSym()]);
      this.working = false;
      this.prizes(user);
      updateUIs(this);
    }, 65);
    return true;
  }
  /** Longest run of one symbol on any line (original get_lines) */
  lines() {
    let best = 0;
    for (let i = 0; i < 3; i++) {
      const row = this.reels.map((r) => r[i]).join("");
      for (const [s] of SYMBOLS) for (let n = 5; n >= 3; n--) if (row.includes(s.repeat(n))) best = Math.max(best, n);
    }
    return best;
  }
  prizes(user: Mob) {
    const mid = this.reels.map((r) => r[1]).join("");
    const n = this.lines();
    if (mid === SEVEN.repeat(5)) {
      this.say(`JACKPOT! You win ${this.money} credits!`);
      priorityAnnounce(`Congratulations to ${user.name} for winning the jackpot at the slot machine in ${this.getTurf()?.area?.name ?? "the station"}!`);
      this.jackpots++;
      this.payout(Math.min(this.money, JACKPOT));
      this.money = 0;
      log(LogCategory.Economy, `${user.ckey} won the slot jackpot`);
    } else if (n === 5) {
      this.say("Big Winner! You win a thousand credits!");
      this.giveMoney(BIG_PRIZE);
    } else if (n === 4) {
      this.say("Winner! You win four hundred credits!");
      this.giveMoney(SMALL_PRIZE);
    } else if (n === 3) {
      user.toChat("<span class='notice'>You win three free games!</span>");
      this.balance += SPIN_PRICE * 4;
      this.money = Math.max(this.money - SPIN_PRICE * 4, 0);
    } else user.toChat("<span class='warning'>No luck!</span>");
  }
  giveMoney(amount: number) {
    const give = Math.min(amount, this.money);
    this.payout(give);
    this.money = Math.max(0, this.money - amount);
  }
  payout(amount: number) {
    const t = this.getTurf();
    if (!t || amount <= 0) return;
    if (!this.payCoins) return void spawnChip(t, amount);
    // coins: silver ones worth what they're worth, emagged pays in iron and FLINGS them
    const coinType = this.emagged ? "/obj/item/coin/iron" : "/obj/item/coin/silver";
    const value = Number(initial(coinType, "value") ?? 1) || 1;
    for (let left = amount, i = 0; left >= value && i < 50; left -= value, i++) {
      const c = world.spawn(typeExists(coinType) ? coinType : pick(subtypesOf("/obj/item/coin")), t);
      if (this.emagged) {
        const victim = world.mobsInView(this, 2)[0];
        if (victim) (c as Item).throwAt(victim.getTurf()!, 3, 2, this);
      }
    }
  }
}

registerType("/obj/item/holochip", Holochip);
registerType("/obj/machinery/computer/slot_machine", SlotMachine);

/** A random wallet comes with a little cash in it (wallets.dm) */
export class RandomWallet extends Storage {
  override type = "/obj/item/storage/wallet/random";
  override initialize() {
    super.initialize();
    // Credits go in at spawn time: an empty chip deletes itself
    world.spawn<Holochip>("/obj/item/holochip", this, { credits: 5 + Math.floor(Math.random() * 26) });
    this.iconState = "wallet";
  }
}
registerType("/obj/item/storage/wallet/random", RandomWallet);
