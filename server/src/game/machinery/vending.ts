// Vending machines. Ported from modules/vending. products/contraband/premium lists come from the typetree.
// They cost money now like the original 2019 economy (your id card pays). Emag them for the good stuff
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { resolvedVars, subtypesOf, typeExists } from "../../engine/typetree";
import { EMAGGED } from "../../engine/obj";
import type { UIHost } from "../ui";
import { openUI } from "../ui";
import { charge, getAccount } from "../economy";
import { doSparks } from "../effects/effects";
import { pick, prob, shuffle } from "../util";
import { log, LogCategory } from "../../log";
import { SSblackbox, FeedbackType } from "../blackbox";

interface Record_ {
  path: string;
  name: string;
  icon: string;
  state: string;
  amount: number;
  max: number;
  category: "products" | "contraband" | "premium";
}

export class Vending extends Machinery implements UIHost {
  override type = "/obj/machinery/vending";
  products: Record<string, number> = {};
  contraband: Record<string, number> = {};
  premium: Record<string, number> = {};
  productSlogans = "";
  productAds = "";
  defaultPrice = 25;
  extraPrice = 50;
  iconDeny: string | null = null;
  iconVend: string | null = null;
  scanId = 1;
  /** Perma vendors are free and need no id (issue #6: prisoners couldn't use them) */
  freeVend = false;
  extendedInventory = 0;
  shutUp = 0;
  /** shoot_inventory: the machine flings its stock at people (a hacked wire, or brand intelligence) */
  shootInventory = 0;
  shootInventoryChance = 2;
  records: Record_[] = [];
  lastSlogan = 0;
  uiKind = "vending";
  uiSize: [number, number] = [440, 560];

  override initialize() {
    super.initialize();
    // Random Drinkies/Snackies: one of the real colour schemes takes its place
    if (/\/(cola|snack)\/random$/.test(this.type)) {
      const base = this.type.replace(/\/random$/, "");
      const options = subtypesOf(base).filter((p) => p !== this.type);
      const t = this.getTurf();
      if (options.length && t) {
        world.spawn(options[Math.floor(Math.random() * options.length)], t);
        this.addTimer(() => this.qdel(), 0);
        return;
      }
    }
    if (this.isType("/obj/machinery/vending/sustenance")) {
      this.freeVend = true;
      this.scanId = 0;
    }
    const add = (map: Record<string, number> | unknown, category: Record_["category"]) => {
      if (!map || typeof map !== "object" || Array.isArray(map)) return;
      for (const [p, n] of Object.entries(map as Record<string, number>)) {
        // No tablets (issue #91: "your PDA is good enough")
        if (!typeExists(p) || p.startsWith("/obj/item/modular_computer")) continue;
        const v = resolvedVars(p);
        this.records.push({ path: p, name: String(v.name ?? p), icon: String(v.icon ?? "").replace(/\.dmi$/, ""), state: String(v.iconState ?? ""), amount: Number(n) || 1, max: Number(n) || 1, category });
      }
    };
    add(this.products, "products");
    add(this.contraband, "contraband");
    add(this.premium, "premium");
  }

  override updateIconState() {
    const base = this.iconState.replace(/-(off|broken)$/, "");
    this.iconState = this.stat & BROKEN ? `${base}-broken` : this.stat & NOPOWER ? `${base}-off` : base;
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  override process(seconds: number) {
    super.process(seconds);
    if (this.stat & (NOPOWER | BROKEN)) return undefined;
    // Slogans every 10 minutes or so, like the original slogan_delay
    if (!this.shutUp && Date.now() - this.lastSlogan > 600_000 && prob(10)) {
      const lines = this.productSlogans.split(";").filter(Boolean);
      if (lines.length && world.mobsInView(this, 7).some((m) => m.client)) this.speak(pick(lines));
      this.lastSlogan = Date.now();
    }
    if (this.shootInventory && prob(this.shootInventoryChance)) this.throwItem();
    return undefined;
  }

  /** speak(): said out loud, if the machine has power */
  speak(message: string) {
    if (this.stat & (BROKEN | NOPOWER) || !message) return;
    this.say(message);
  }

  /** throw_item(): something from stock flung at someone in view */
  throwItem(): boolean {
    const target = world.mobsInView(this, 7).find((m) => m.isType("/mob/living"));
    const t = target?.getTurf();
    if (!target || !t) return false;
    let thrown: Item | null = null;
    for (const R of shuffle([...this.records])) {
      // Try to use a record that actually has something to dump
      if (R.amount <= 0) continue;
      R.amount--;
      thrown = world.spawn<Item>(R.path, this.loc);
      break;
    }
    if (!thrown) return false;
    thrown.throwAt(t, 16, 3, this);
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} launches ${escapeHtml(thrown.name)} at ${escapeHtml(target.name)}!</span>`);
    return true;
  }

  priceOf(r: Record_) {
    return r.category === "premium" ? this.extraPrice : this.defaultPrice;
  }

  uiData(user: Mob) {
    const card = user.isType?.("/mob/living/carbon/human") ? (user as any).getIdCard?.() : null;
    const acc = getAccount(card?.account);
    const show = this.records.filter((r) => r.category !== "contraband" || this.extendedInventory || this.emagged);
    return {
      name: this.name,
      account: acc ? { holder: acc.holder, balance: acc.balance } : null,
      free: user.hasUnlimitedAccess() || this.freeVend,
      items: show.map((r, i) => ({ i: this.records.indexOf(r), name: r.name, icon: r.icon, state: r.state, amount: r.amount, price: this.priceOf(r), category: r.category })),
    };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "vend") return false;
    if (this.stat & (NOPOWER | BROKEN)) return false;
    const r = this.records[Number(params.i)];
    if (!r || r.amount <= 0) return false;
    if (r.category === "contraband" && !this.extendedInventory && !this.emagged) return false;
    if (this.scanId && !this.allowed(user)) {
      this.deny(user, "Access denied.");
      return false;
    }
    const price = this.priceOf(r);
    if (!user.hasUnlimitedAccess() && !this.emagged && !this.freeVend) {
      const card = (user as any).getIdCard?.();
      if (!card) {
        this.say("No card found.");
        this.deny(user, "No ID card found.");
        return false;
      }
      if (!charge(card, price, r.name)) {
        this.say("You do not possess the funds to purchase this.");
        return false;
      }
    }
    r.amount--;
    this.say(pick(["Thank you for shopping!", "Thank you for your business!", "Enjoy!"]));
    const item = world.spawn<Item>(r.path, this.getTurf());
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "vending_machine_usage", 1, [this.type, r.path]);
    user.putInHands(item);
    log(LogCategory.Economy, `${user.ckey} vended ${r.name} from ${this.name}`);
    return true;
  }

  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.objFlags |= EMAGGED;
    this.extendedInventory = 1;
    doSparks(3, this);
    user?.toChat(`<span class='notice'>You short out the product lock on ${escapeHtml(this.name)}.</span>`);
    return true;
  }

  override attackBy(item: Item, user: Mob) {
    // Restocking from a vendor refill canister, the original had this
    if (item.isType("/obj/item/vending_refill")) {
      for (const r of this.records) r.amount = r.max;
      user.unequip(item);
      item.qdel();
      user.toChat(`<span class='notice'>You restock ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
}

registerType("/obj/machinery/vending", Vending);
