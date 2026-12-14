// The Greedy God, from the newer /tg/station (religion_sects.dm and rites.dm at tgstation 09ab61ae0): wealth is favor,
// blessings and rites are paid for from the chaplain's account, and the rites buy a vend-a-tray or a consecrated custom
// vendor. Both machines come with it, from the same version: the vend-a-tray (displaycase.dm's /forsale) and the
// custom vendor with its price tagger and refill (_vending.dm).
import { world } from "../../engine/world";
import { escapeHtml as e, HOLOGRAM_1, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { BODYPART_ORGANIC, BODYPART_ROBOTIC, getDamagedBodyparts } from "../mobs/bodyparts";
import { addMoodEvent } from "../mood";
import { DisplayCase } from "../objects/display_case";
import { Vending } from "../machinery/vending";
import { NOPOWER, BROKEN } from "../machinery/machinery";
import { Stack, type IdCard } from "../items/items";
import { getAccount, type Account } from "../economy";
import { openUI, updateUIs, type UIHost } from "../ui";
import { prompts } from "../input";
import { explosion } from "../explosion";
import { strippedInput, rand } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";
import { log, LogCategory } from "../../log";
import { link } from "../computers/programs";
import { Alignment, ReligionRite, ReligionSect, registerSect } from "./sects";
import { religion } from "./religion";

/** GREEDY_HEAL_COST: credits for thirty health */
const GREEDY_HEAL_COST = 50;
/** The tray's price range, set by its owner */
const MIN_TRAY_PRICE = 10;
const MAX_TRAY_PRICE = 1000;

const deity = () => religion.deity ?? "";

/** get_idcard(): the card a living mob would pay with */
function idcardOf(user: Mob, handFirst: boolean): IdCard | null {
  return user instanceof Human ? user.getIdcard(handFirst) : null;
}

/** get_bank_account() */
function bankAccountOf(user: Mob): Account | null {
  return user instanceof Human ? user.getBankAccount() || null : null;
}

/** Greedy God */
class GreedSect extends ReligionSect {
  readonly path = "/datum/religion_sect/greed";
  override name = "Greedy God";
  override quote = "Greed is good.";
  override desc = "In the eyes of your mercantile deity, your wealth is your favor. Earn enough wealth to purchase some more business opportunities.";
  override tguiIcon = "dollar-sign";
  override altarIcon = SECT_ALTARS;
  override altarIconState = "convertaltar-yellow";
  // greed is not good wtf
  override alignment = Alignment.Evil;
  override ritesList = [VendATrayRite, CustomVendingRite];

  /** display money policy */
  override toolExamine(): string {
    return `In the eyes of ${deity()}, your wealth is your favor.`;
  }

  override sectBless(blessedLiving: Living, chap: Living): boolean {
    const account = bankAccountOf(chap);
    if (!account) {
      chap.toChat("<span class='warning'>You need a way to pay for the heal!</span>");
      return true;
    }
    if (account.balance < GREEDY_HEAL_COST) {
      chap.toChat(`<span class='warning'>Healing from ${e(deity())} costs ${GREEDY_HEAL_COST} credits for 30 health!</span>`);
      return true;
    }
    if (!(blessedLiving instanceof Human)) return false;
    const blessed = blessedLiving;
    if (blessed.bodyparts.some((robolimb) => robolimb.status === BODYPART_ROBOTIC)) {
      chap.toChat(`<span class='warning'>${e(deity())} refuses to heal this metallic taint!</span>`);
      return true;
    }
    account.adjustMoney(-GREEDY_HEAL_COST);
    const healAmt = 30;
    const hurtLimbs = getDamagedBodyparts(blessed, true, true, false, BODYPART_ORGANIC);
    if (hurtLimbs.length) {
      for (const affecting of hurtLimbs) if (affecting.healDamage(healAmt, healAmt, 0, BODYPART_ORGANIC)) blessed.updateIcon();
      blessed.visibleMessage(`<span class='notice'>${e(chap.name)} barters a heal for ${e(blessed.name)} from ${e(deity())}!</span>`);
      blessed.toChat(`<span class='boldnotice'>May the power of ${e(deity())} compel you to be healed! Thank you for choosing ${e(deity())}!</span>`);
      chap.playSound("sound/effects/cashregister.ogg", 60, true);
      addMoodEvent(blessed, "blessing", "blessing");
    }
    return true;
  }
}

/** The sect altars this version's hand_of_god_structures.dmi doesn't have */
export const SECT_ALTARS = "icons/vm/sects/obj/hand_of_god_structures.dmi";

/** /datum/religion_rites/greed: all greed rites cost money instead */
abstract class GreedRite extends ReligionRite {
  override ritualLength = 50;
  override invokeMsg = "Sorry I was late, I was just making a shitload of money.";
  protected moneyCost = 0;

  override canAfford(user: Living): boolean {
    const account = bankAccountOf(user);
    if (!account) {
      user.toChat("<span class='warning'>You need a way to pay for the rite!</span>");
      return false;
    }
    if (account.balance < this.moneyCost) {
      user.toChat("<span class='warning'>This rite requires more money!</span>");
      return false;
    }
    return true;
  }

  override invokeEffect(user: Living, religiousTool: Atom): boolean {
    const account = bankAccountOf(user);
    if (!account || account.balance < this.moneyCost) {
      user.toChat("<span class='warning'>This rite requires more money!</span>");
      return false;
    }
    account.adjustMoney(-this.moneyCost);
    return super.invokeEffect(user, religiousTool);
  }
}

/** Purchase Vend-a-tray */
class VendATrayRite extends GreedRite {
  readonly path = "/datum/religion_rites/greed/vendatray";
  override name = "Purchase Vend-a-tray";
  override desc = "Summons a Vend-a-tray. You can use it to sell items!";
  override invokeMsg = "I need a vend-a-tray to make some more money!";
  protected override moneyCost = 300;

  override invokeEffect(user: Living, religiousTool: Atom): boolean {
    // As written, the tray comes whether or not the payment went through
    super.invokeEffect(user, religiousTool);
    const altarTurf = religiousTool.getTurf();
    world.spawn("/obj/structure/displaycase/forsale", altarTurf);
    altarTurf?.playSound("sound/effects/cashregister.ogg", 60, true);
    return true;
  }
}

/** Purchase Personal Vending Machine */
class CustomVendingRite extends GreedRite {
  readonly path = "/datum/religion_rites/greed/custom_vending";
  override name = "Purchase Personal Vending Machine";
  override desc = "Summons a custom vending machine. You can use it to sell MANY items!";
  override invokeMsg = "If I get a custom vending machine for my products, I can be RICH!";
  // quite a step up from vendatray
  protected override moneyCost = 1000;

  override invokeEffect(user: Living, religiousTool: Atom): boolean {
    super.invokeEffect(user, religiousTool);
    const altarTurf = religiousTool.getTurf();
    world.spawn("/obj/machinery/vending/custom/greed", altarTurf);
    altarTurf?.playSound("sound/effects/cashregister.ogg", 60, true);
    return true;
  }
}

registerSect(GreedSect);

// ---- the vend-a-tray ----

/** /obj/structure/displaycase/forsale: a display case with an ID-card swiper; the first card to register it is paid */
export class VendATray extends DisplayCase implements UIHost {
  override type = "/obj/structure/displaycase/forsale";
  override density = false;
  // No, we're not calling the fire department because someone stole your cookie.
  override alert = false;
  // Fixable with tools instead.
  override glassFix = false;
  /** The price of the item being sold. Altered by ID use. */
  salePrice = 20;
  /** The account which will receive payment for purchases. Set by the first ID to swipe the tray. */
  paymentsAcc: Account | null = null;
  uiKind = "vendatray";
  uiSize: [number, number] = [300, 270];

  override updateIconState() {
    this.iconState = `laserbox${this.broken ? "_broken" : this.open ? "_open" : !this.showpiece ? "_empty" : ""}`;
  }

  override buildOverlays() {
    const o = super.buildOverlays();
    if (!this.broken && !this.open) o.push({ icon: this.icon, state: "laserbox_overlay" });
    return o;
  }

  uiCanUse(user: Mob) {
    return user instanceof Living && user.adjacent(this) && !user.incapacitated();
  }

  uiData() {
    return {
      owner_name: this.paymentsAcc?.holder ?? null,
      product_name: this.showpiece ? this.showpiece.name.charAt(0).toUpperCase() + this.showpiece.name.slice(1) : null,
      product_icon: this.showpiece ? { icon: this.showpiece.icon, state: this.showpiece.iconState } : null,
      registered: !!this.paymentsAcc,
      product_cost: this.salePrice,
      tray_open: this.open,
    };
  }

  async uiAct(user: Mob, action: string) {
    const potentialAcc = idcardOf(user, true);
    const cardAccess = potentialAcc?.access ?? [];
    switch (action) {
      case "Buy": {
        if (!this.showpiece) {
          user.toChat("<span class='notice'>There's nothing for sale.</span>");
          return true;
        }
        if (this.broken) {
          user.toChat(`<span class='notice'>${e(this.name)} appears to be broken.</span>`);
          return true;
        }
        if (!this.paymentsAcc) {
          user.toChat(`<span class='notice'>${e(this.name)} hasn't been registered yet.</span>`);
          return true;
        }
        if (!(user instanceof Living) || !user.canUseTopic(this, true, false, true)) return true;
        if (!potentialAcc) {
          user.toChat("<span class='notice'>No ID card detected.</span>");
          return false;
        }
        const account = getAccount(potentialAcc.account);
        if (!account) {
          user.toChat(`<span class='notice'>${e(potentialAcc.name)} has no account registered!</span>`);
          return false;
        }
        if (!account.hasMoney(this.salePrice)) {
          user.toChat("<span class='notice'>You do not possess the funds to purchase this.</span>");
          return true;
        }
        account.adjustMoney(-this.salePrice);
        this.paymentsAcc.adjustMoney(this.salePrice);
        const bought = this.showpiece;
        user.putInHands(bought);
        user.toChat(`<span class='notice'>You purchase ${e(bought.name)} for ${this.salePrice} credits.</span>`);
        this.playSound("sound/effects/cashregister.ogg", 40, true);
        this.flick("laserbox_vend");
        this.showpiece = null;
        this.updateIcon();
        updateUIs(this);
        return true;
      }
      case "Open":
        if (!this.paymentsAcc) {
          user.toChat(`<span class='notice'>${e(this.name)} hasn't been registered yet.</span>`);
          return true;
        }
        if (!potentialAcc || !getAccount(potentialAcc.account)) return false;
        if (!this.checkAccessList(cardAccess)) {
          this.playSound("sound/machines/buzz-sigh.ogg", 50, true);
          return false;
        }
        this.toggleLock();
        updateUIs(this);
        return true;
      case "Register":
        if (this.paymentsAcc) return false;
        if (!potentialAcc || !getAccount(potentialAcc.account)) return false;
        if (!this.checkAccessList(cardAccess)) {
          this.playSound("sound/machines/buzz-sigh.ogg", 50, true);
          return false;
        }
        this.paymentsAcc = getAccount(potentialAcc.account);
        this.playSound("sound/machines/click.ogg", 20, true);
        return true;
      case "Adjust": {
        if (!this.checkAccessList(cardAccess) || !potentialAcc || getAccount(potentialAcc.account) !== this.paymentsAcc) {
          this.playSound("sound/machines/buzz-sigh.ogg", 50, true);
          return false;
        }
        let newPriceInput = await prompts.num(user, "new price", "Set the sale price for this vend-a-tray.", 0);
        if (newPriceInput === null || this.paymentsAcc !== getAccount(potentialAcc.account)) {
          user.toChat(`<span class='warning'>${e(this.name)} rejects your new price.</span>`);
          return false;
        }
        if (!(user instanceof Living) || !user.canUseTopic(this, true, false, true)) {
          user.toChat("<span class='warning'>You need to get closer!</span>");
          return false;
        }
        newPriceInput = Math.min(MAX_TRAY_PRICE, Math.max(MIN_TRAY_PRICE, Math.round(newPriceInput)));
        this.salePrice = newPriceInput;
        user.toChat(`<span class='notice'>The cost is now set to ${this.salePrice}.</span>`);
        updateUIs(this);
        return true;
      }
    }
    return true;
  }

  override async attackBy(item: Item, user: Mob) {
    // Card Registration
    const potentialAcc = (item as Item & { getId?(): IdCard | null }).getId?.();
    if (potentialAcc && item.isType("/obj/item/card/id")) {
      const account = getAccount(potentialAcc.account);
      if (!account) {
        user.toChat("<span class='warning'>This ID card has no account registered!</span>");
        return true;
      }
      if (this.paymentsAcc === account) {
        this.playSound("sound/machines/click.ogg", 20, true);
        this.toggleLock();
        return true;
      }
    }
    if (item.isType("/obj/item/pda")) return true;
    updateUIs(this);
    return super.attackBy(item, user);
  }

  /** ui_interact() from the hand, then the case's own handling */
  override attackHand(user: Mob) {
    openUI(user, this);
    return super.attackHand(user);
  }

  override async multitoolAct(user: Mob) {
    if (this.objIntegrity <= this.integrityFailure) {
      user.toChat(`<span class='notice'>You start recalibrating ${e(this.name)}'s hover field...</span>`);
      if (await user.doAfter(20, this)) {
        this.broken = false;
        this.objIntegrity = this.maxIntegrity;
        this.updateIcon();
      }
      return true;
    }
    return false;
  }

  override async wrenchAct(user: Mob, I: Item) {
    if (this.open && user.intent !== "harm") {
      user.toChat(`<span class='notice'>You start ${this.anchored ? "unsecuring" : "securing"} ${e(this.name)}...</span>`);
      if (await I.useTool(this, user, 16, 50)) {
        if (I.destroyed) return true;
        user.toChat(`<span class='notice'>You ${this.anchored ? "unsecure" : "secure"} ${e(this.name)}.</span>`);
        this.anchored = !this.anchored;
        return true;
      }
    } else if (!this.open && user.intent !== "harm") {
      user.toChat(`<span class='notice'>${e(this.name)} must be open to move it.</span>`);
    }
    return false;
  }

  override emagAct(user: Mob | null) {
    this.paymentsAcc = null;
    this.reqAccess = [];
    user?.toChat(`<span class='warning'>${e(this.name)}'s card reader fizzles and smokes, and the account owner is reset.</span>`);
    return true;
  }

  override examine(user: Mob) {
    const lines = super.examine(user);
    if (this.showpiece && !this.open) lines.push(`<span class='notice'>${e(this.showpiece.name)} is for sale for ${this.salePrice} credits.</span>`);
    if (this.broken) lines.push(`<span class='notice'>${e(this.name)} is sparking and the hover field generator seems to be overloaded. Use a multitool to fix it.</span>`);
    return lines;
  }

  override objBreak() {
    if (this.broken) return;
    this.broken = true;
    this.playSound("shatter", 70, true);
    this.updateIcon();
    // In case it's given an alarm anyway.
    this.triggerAlarm();
  }
}
registerType("/obj/structure/displaycase/forsale", VendATray);

// ---- the custom vendor ----

/** /obj/machinery/vending/custom: a vendor its owner loads with price-tagged items, paid into the owner's account */
export class CustomVending extends Vending {
  override type = "/obj/machinery/vending/custom";
  /** where the money is sent */
  privateA: Account | null = null;
  /** max number of items that the custom vendor can hold */
  maxLoadedItems = 20;
  /** loaded_items: how many it holds */
  loadedItems = 0;

  override compartmentLoadAccessCheck(user: Mob) {
    const C = idcardOf(user, false);
    return !!C && !!this.privateA && getAccount(C.account) === this.privateA;
  }

  override canLoadItem(I: Item) {
    if (I.flags1 & HOLOGRAM_1) {
      this.say("This vendor cannot accept nonexistent items.");
      return false;
    }
    if (this.loadedItems >= this.maxLoadedItems) {
      this.say("There are too many items in stock.");
      return false;
    }
    if (I instanceof Stack) {
      this.say("Loose items may cause problems, try to use it inside wrapping paper.");
      return false;
    }
    return !!I.customPrice;
  }

  override loadingAttempt(I: Item, user: Mob) {
    if (!super.loadingAttempt(I, user)) return false;
    this.loadedItems++;
    return true;
  }

  override uiData(user: Mob) {
    const access = this.compartmentLoadAccessCheck(user);
    const rows: string[] = [];
    for (const [O, N] of Object.entries(this.vendingMachineInput)) {
      if (N <= 0) continue;
      const T = this.contents.find((t): t is Item => t instanceof Item && t.name === O);
      const price = T?.customPrice ?? 0;
      const icon = T ? `<span data-icon='${e(String(T.icon).replace(/\.dmi$/, ""))}' data-state='${e(T.iconState)}'></span>` : "";
      rows.push(`<tr><td>${icon}</td><td style="width: 100%"><b>${e(O)}</b></td><td align='right'><b>${N}&nbsp;</b>${link("dispense", access ? "FREE" : `${price} cr`, { item: O })}</td></tr>`);
    }
    const dat = [`<h3>${e(this.name)}</h3>`, "<div class='statusDisplay'>", rows.length ? `<table>${rows.join("")}</table>` : "<font color = 'red'>No product loaded!</font>", "</div>"];
    const account = bankAccountOf(user);
    if (account) dat.push(`<b>Balance: ${account.balance} cr</b>`);
    return { html: dat.join("") };
  }

  override uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    if (action !== "dispense") return super.uiAct(user, action, params);
    if (!this.vendReady) return true;
    const N = String(params.item ?? "");
    this.vendReady = false;
    const C = idcardOf(user, true);
    if (!C) {
      this.say("No card found.");
      if (this.iconDeny) this.flick(this.iconDeny);
      this.vendReady = true;
      return true;
    }
    const account = getAccount(C.account);
    if (!account) {
      this.say("No account found.");
      if (this.iconDeny) this.flick(this.iconDeny);
      this.vendReady = true;
      return true;
    }
    const S = this.contents.find((O): O is Item => O instanceof Item && O.name === N);
    if (S) {
      if (this.compartmentLoadAccessCheck(user)) {
        this.vendingMachineInput[N] = Math.max((this.vendingMachineInput[N] ?? 0) - 1, 0);
        S.forceMove(this.getTurf());
        this.loadedItems--;
        this.usePowerOnce(5);
        this.vendReady = true;
        updateUIs(this);
        return true;
      }
      if (account.hasMoney(S.customPrice)) {
        account.adjustMoney(-S.customPrice);
        const owner = this.privateA;
        if (owner) {
          owner.adjustMoney(S.customPrice);
          SSblackbox.recordFeedback(FeedbackType.Amount, "vending_spent", S.customPrice);
          log(LogCategory.Economy, `${S.customPrice} credits were spent on ${this.name} buying a ${S.name} by ${owner.holder}, owned by ${owner.holder}.`);
        }
        this.vendingMachineInput[N] = Math.max((this.vendingMachineInput[N] ?? 0) - 1, 0);
        S.forceMove(this.getTurf());
        this.loadedItems--;
        this.usePowerOnce(5);
        if (this.lastShopper !== user || this.purchaseMessageCooldown < world.time) {
          this.say(`Thank you for buying local and purchasing ${S.name}!`);
          this.purchaseMessageCooldown = world.time + 50;
          this.lastShopper = user;
        }
        this.vendReady = true;
        updateUIs(this);
        return true;
      }
      this.say("You do not possess the funds to purchase this.");
    }
    this.vendReady = true;
    return true;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (!this.privateA && user instanceof Living) {
      const C = idcardOf(user, true);
      const account = getAccount(C?.account);
      if (C && account) {
        this.privateA = account;
        this.say(`${this.name} has been linked to ${C.name}.`);
      }
    }
    if (this.compartmentLoadAccessCheck(user) && I.isType("/obj/item/pen")) {
      void this.rebrand(user);
      return true;
    }
    return super.attackBy(I, user, params);
  }

  /** The owner's pen: a new name, description and slogan */
  private async rebrand(user: Mob) {
    this.name = strippedInput(await prompts.text(user, "Name", "Set name", 20, this.name), 20) ?? "";
    this.desc = strippedInput(await prompts.text(user, "Description", "Set description", 60, this.desc ?? ""), 60) ?? "";
    this.sloganList.push(strippedInput(await prompts.text(user, "Slogan", "Set slogan", 60, "Epic"), 60) ?? "");
    this.lastSlogan = world.time + rand(0, this.sloganDelay);
  }

  override crowbarAct() {
    return false;
  }

  override destroy() {
    for (const m of [...this.buckledMobs]) (m as Living).buckledTo = null;
    this.buckledMobs = [];
    const T = this.getTurf();
    if (T) {
      for (const I of [...this.contents]) if (I instanceof Item) I.forceMove(T);
      explosion(T, -1, 0, 3);
    }
    super.destroy();
  }
}
registerType("/obj/machinery/vending/custom", CustomVending);

/** /obj/machinery/vending/custom/greed: name and like decided by the spawn */
class GreedVending extends CustomVending {
  override type = "/obj/machinery/vending/custom/greed";

  override initialize() {
    super.initialize();
    // starts in a state where you can move it
    this.panelOpen = true;
    this.anchored = false;
    // and references the deity
    this.name = `${deity()}'s Consecrated Vendor`;
    this.desc = `A vending machine created by ${deity()}.`;
    this.sloganList = [`${deity()} says: It's your divine right to buy!`];
    // the vending_outline filter; its vending_rays filter has no counterpart in this renderer
    this.outline = "#FFFFFF";
    this.updateIcon();
  }
}
registerType("/obj/machinery/vending/custom/greed", GreedVending);

/** /obj/item/price_tagger: sets the price items sell for in custom vendors */
class PriceTagger extends Item {
  override type = "/obj/item/price_tagger";
  /** the price of the item */
  price = 1;

  override async attackSelf(user: Mob) {
    const price = await prompts.num(user, "price", "set price");
    this.price = Math.max(1, Math.round(price ?? 0));
    user.toChat(`<span class='notice'> The ${e(this.name)} will now give things a ${this.price} cr tag.</span>`);
    return true;
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (target instanceof Item) {
      target.customPrice = this.price;
      user.toChat(`<span class='notice'>You set the price of ${e(target.name)} to ${this.price} cr.</span>`);
    }
  }
}
registerType("/obj/item/price_tagger", PriceTagger);
