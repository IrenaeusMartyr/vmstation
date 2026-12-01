// The pay stand, from modules/economy/pay_stand.dm: swipe your ID to make it yours (and name it), then anyone can
// pay into your account with their card or a holochip. Swiping your own card again locks the bolts, and an attached
// signaler goes off once enough has been paid in.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery } from "./machinery";
import { getAccount, bankCardTalk } from "../economy";
import { Holochip } from "./slots";
import { Signaler } from "../items/assembly";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";

type IdCard = Item & { account: number | null };

function ask(user: Mob, stand: PayStand, action: string, title: string, prompt: string, extra: Record<string, unknown> = {}, text = "") {
  user.client?.openWindow({ id: `textinput:paystand${stand.id}`, kind: "textinput", title, width: 300, height: 160, data: { ui: "paystand", action, arg: "text", extra: { stand: stand.id, ...extra }, prompt, text, maxLength: 64 } });
}

export class PayStand extends Machinery {
  override type = "/obj/machinery/paystand";
  locked = false;
  myCard: IdCard | null = null;
  /** an attached signaler goes off once the total paid in reaches the threshold */
  signaler: Signaler | null = null;
  signalerThreshold = 0;
  /** paid in since the signaler last went off, so several small payments add up */
  amountDeposited = 0;

  override async attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/card/id")) {
      const card = item as IdCard;
      if (card === this.myCard) {
        this.locked = !this.locked;
        user.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} the bolts on the paystand.</span>`);
        return true;
      }
      if (!this.myCard && getAccount(card.account)) {
        ask(user, this, "name", "Paystand Naming", "Name of pay stand:", { card: card.id }, `${user.name}'s Awesome Paystand`);
        return true;
      }
      if (getAccount(card.account)) ask(user, this, "card", "Money Deposit", "How much would you like to deposit?", { card: card.id });
      else user.toChat("<span class='warning'>ERROR: No bank account assigned to identification card.</span>");
      return true;
    }
    if (item instanceof Holochip) {
      ask(user, this, "chip", "Money Deposit", "How much would you like to deposit?", { chip: item.id });
      return true;
    }
    if (item.isType("/obj/item/stack/spacecash")) return user.toChat("What is this, the 2000s? We only take card here."), true;
    if (item.isType("/obj/item/coin")) return user.toChat("What is this, the 1800s? We only take card here."), true;
    if (item instanceof Signaler) {
      if (item.secured) return user.toChat("<span class='warning'>The signaler needs to be in attachable mode to add it to the paystand!</span>"), true;
      if (!this.myCard) return user.toChat("<span class='warning'>ERROR: No identification card has been assigned to this paystand yet!</span>"), true;
      if (this.signaler) return user.toChat("<span class='warning'>A signaler is already attached to this unit!</span>"), true;
      ask(user, this, "signaler", "Signaler Activation Threshold", "Enter the minimum amount of cash needed to deposit before the signaler is activated.", { sig: item.id });
      return true;
    }
    // default_unfasten_wrench(), unless the bolts are locked
    if (item.isTool("wrench")) {
      if (this.locked) return user.toChat("<span class='warning'>The anchored bolts on this paystand are currently locked!</span>"), true;
      user.toChat(`<span class='notice'>You begin ${this.anchored ? "un" : ""}securing ${e(this.name)}...</span>`);
      if (!(await item.useTool(this, user, 20, 50))) return true;
      this.anchored = !this.anchored;
      user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${e(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }

  /** The text prompts come back here */
  answer(user: Mob, action: string, text: string, params: Record<string, unknown>) {
    if (!user.adjacent(this) || user.incapacitated()) return;
    const held = (id: unknown) => {
      const i = world.get(Number(id)) as Item | null;
      return i && user.isHolding(i) ? i : null;
    };
    const amount = Math.floor(Number(text));
    if (action === "name") {
      const card = held(params.card) as IdCard | null;
      const acc = getAccount(card?.account);
      const name = text.replace(/[<>]/g, "").trim().slice(0, 64);
      if (!card || !acc || !name || this.myCard) return;
      this.name = name;
      this.desc = `Owned by ${acc.holder}, pays directly into ${(user as Mob & { gender?: string }).gender === "female" ? "her" : (user as Mob & { gender?: string }).gender === "male" ? "his" : "their"} account.`;
      this.myCard = card;
      user.toChat("You link the stand to your account.");
    } else if (action === "card") {
      const card = held(params.card) as IdCard | null;
      const acc = getAccount(card?.account);
      if (!acc || !this.myCard) return;
      if (!(amount >= 1)) return user.toChat("<span class='warning'>ERROR: Invalid amount designated.</span>");
      if (acc.balance < amount) return user.toChat("<span class='warning'>ERROR: Account has insufficient funds to make transaction.</span>");
      acc.balance -= amount;
      this.purchase(acc.holder, amount);
      user.toChat("Thanks for purchasing! The vendor has been informed.");
    } else if (action === "chip") {
      const chip = held(params.chip);
      if (!(chip instanceof Holochip) || !this.myCard) return;
      // spend(): all or nothing
      if (amount > 0 && chip.credits >= amount) {
        chip.credits -= amount;
        chip.updateCredits();
        this.purchase(user.name, amount);
        user.toChat("Thanks for purchasing! The vendor has been informed.");
      } else user.toChat("<span class='warning'>ERROR: Insufficient funds to make transaction.</span>");
    } else if (action === "signaler") {
      const sig = held(params.sig);
      if (!(sig instanceof Signaler) || this.signaler || !this.myCard) return;
      if (!(amount >= 1)) return user.toChat("<span class='warning'>ERROR: Invalid amount designated.</span>");
      sig.forceMove(this);
      this.signaler = sig;
      this.signalerThreshold = amount;
      user.toChat("You attach the signaler to the paystand.");
      this.desc += " A signaler appears to be attached to the scanner.";
    }
  }

  /** purchase(): into the owner's account, and maybe set off the signaler */
  purchase(buyer: string, price: number) {
    const acc = getAccount(this.myCard?.account);
    if (!acc) return;
    acc.balance += price;
    bankCardTalk(acc, `Purchase made at your vendor by ${buyer} for ${price} credits.`);
    log(LogCategory.Economy, `${buyer} paid ${price}cr into ${acc.holder}'s pay stand`);
    this.amountDeposited += price;
    if (this.signaler && this.amountDeposited >= this.signalerThreshold) {
      // The original called activate(), which a signaler in attachable mode refuses; it is sent directly here so
      // the threshold signal actually goes out
      this.signaler.signal();
      this.amountDeposited = 0;
    }
  }
}
registerType("/obj/machinery/paystand", PayStand);

registerUI("paystand", (p, action, params) => {
  const stand = world.get(Number(params.stand));
  if (!(stand instanceof PayStand) || !p.mob) return;
  stand.answer(p.mob, action, String(params.text ?? ""), params);
});
