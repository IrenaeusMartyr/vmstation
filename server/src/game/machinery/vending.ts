// Vending machines, ported from modules/vending/_vending.dm, its subtype files, datums/wires/vending.dm and
// game/objects/items/vending_items.dm. Three record lists (products, the hidden contraband, the premium "coin" stock),
// paid for from the card's bank account into the machine's department budget unless the account's job pays into the
// same department or the machine was built off station; a refill canister restocks it through the open panel. The
// wires throw stock at people, electrify it, mute it, unlock the contraband and stop the compartment's ID scan
import { Machinery, NOPOWER, BROKEN, type PartReplacerLike } from "./machinery";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { escapeHtml as e } from "../../engine/atom";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { initial, isSubtype, pathOf, resolvedVars, subtypesOf } from "../../engine/typetree";
import { REAGENTS } from "../reagents/holder";
import { EMAGGED } from "../../engine/obj";
import type { UIHost } from "../ui";
import { link, updateUIs } from "../ui";
import { getAccount, adjustDepartment, Department } from "../economy";
import { JOBS } from "../jobs";
import { doSparks } from "../effects/effects";
import { electrocuteMob } from "../power/power";
import { pick, prob, rand, shuffle } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";
import { SSmachines } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { isStationLevel } from "../levels";
import { messageAdmins } from "../announce";
import { Wires, isWireTool, WIRE_THROW, WIRE_SHOCK, WIRE_SPEAKER, WIRE_CONTRABAND, WIRE_IDSCAN } from "../wires";
import { componentParts, VENDING_NAMES_PATHS, type BoardState } from "./construction";
import { Storage } from "../items/storage";
import { Snack } from "../reagents/containers";
import type { Lighter } from "../items/smoking";
import { Grenade } from "../combat/weapons";
import { Flashlight } from "../items/items";

const DRINKING_GLASS = "/obj/item/reagent_containers/food/drinks/drinkingglass";
/**
 * The look of a product in the vendor's list: its type's icon_state, except that a drinking glass filled at its
 * making shows the glass of its main reagent, as on_reagent_change() makes it once it exists. A departure: the
 * original's list shows the empty glass, so its Nuka Cola looks like a glass of nothing
 */
function productIconState(path: string): string {
  const state = String(initial(path, "iconState") ?? "");
  if (!isSubtype(path, DRINKING_GLASS)) return state;
  const filling = Object.entries((resolvedVars(path).listReagents ?? {}) as Record<string, number>);
  if (!filling.length) return state;
  const main = filling.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  return REAGENTS.get(main)?.glassIconState ?? state;
}

/** MAX_VENDING_INPUT_AMOUNT: the chef's compartment holds no more than this */
const MAX_VENDING_INPUT_AMOUNT = 30;
/** MACHINE_NOT_ELECTRIFIED, MACHINE_ELECTRIFIED_PERMANENT and MACHINE_DEFAULT_ELECTRIFY_TIME */
const MACHINE_NOT_ELECTRIFIED = 0;
const MACHINE_ELECTRIFIED_PERMANENT = -1;
const MACHINE_DEFAULT_ELECTRIFY_TIME = 30;

type ProductList = Record<string, number>;
const productList = (v: unknown): ProductList => (v && typeof v === "object" && !Array.isArray(v) ? { ...(v as ProductList) } : {});

let nextRecordRef = 1;
/** /datum/data/vending_product: one product the machine sells */
export class VendingProduct {
  /** REF(R): the vend link names the record by it */
  readonly ref = nextRecordRef++;
  amount = 0;
  maxAmount = 0;
  constructor(
    readonly name: string,
    readonly productPath: string,
    readonly customPrice: number | null,
    readonly customPremiumPrice: number | null,
  ) {}
}

/** /obj/item/vending_refill: a canister of a machine's stock. A null list counts as full */
export class VendingRefill extends Item {
  override type = "/obj/item/vending_refill";
  machineName = "Generic";
  products: ProductList | null = null;
  contraband: ProductList | null = null;
  premium: ProductList | null = null;

  override initialize() {
    super.initialize();
    this.name = `${this.machineName} restocking unit`;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    const num = this.getPartRating();
    if (num === Infinity) l.push("It's sealed tight, completely full of supplies.");
    else if (num === 0) l.push("It's empty!");
    else l.push(`It can restock ${num} item${num === 1 ? "" : "s"}.`);
    return l;
  }
  /** get_part_rating(): the items left in it, or INFINITY when it was never opened */
  override getPartRating() {
    if (!this.products || !this.contraband || !this.premium) return Infinity;
    let n = 0;
    for (const list of [this.products, this.contraband, this.premium]) for (const k in list) n += list[k];
    return n;
  }
}

/** /datum/wires/vending */
class VendingWires extends Wires {
  override holderType = "/obj/machinery/vending";
  override properName = "Vending Unit";
  constructor(private readonly V: Vending) {
    super(V, [WIRE_THROW, WIRE_SHOCK, WIRE_SPEAKER, WIRE_CONTRABAND, WIRE_IDSCAN]);
    this.addDuds(1);
    this.setup();
  }
  override interactable(user: Mob) {
    const V = this.V;
    if (!user.isType("/mob/living/silicon") && V.secondsElectrified && V.shock(user, 100)) return false;
    return V.panelOpen;
  }
  override getStatus() {
    const V = this.V;
    return [
      `The orange light is ${V.secondsElectrified ? "on" : "off"}.`,
      `The red light is ${V.shootInventory ? "off" : "blinking"}.`,
      `The green light is ${V.extendedInventory ? "on" : "off"}.`,
      `A ${V.scanId ? "purple" : "yellow"} light is on.`,
      `The speaker light is ${V.shutUp ? "off" : "on"}.`,
    ];
  }
  override onPulse(wire: string) {
    const V = this.V;
    switch (wire) {
      case WIRE_THROW:
        V.shootInventory = !V.shootInventory;
        break;
      case WIRE_CONTRABAND:
        V.extendedInventory = !V.extendedInventory;
        break;
      case WIRE_SHOCK:
        V.secondsElectrified = MACHINE_DEFAULT_ELECTRIFY_TIME;
        break;
      case WIRE_IDSCAN:
        V.scanId = !V.scanId;
        break;
      case WIRE_SPEAKER:
        V.shutUp = !V.shutUp;
        break;
    }
  }
  override onCut(wire: string, mend: boolean) {
    const V = this.V;
    switch (wire) {
      case WIRE_THROW:
        V.shootInventory = !mend;
        break;
      case WIRE_CONTRABAND:
        V.extendedInventory = false;
        break;
      case WIRE_SHOCK:
        V.secondsElectrified = mend ? MACHINE_NOT_ELECTRIFIED : MACHINE_ELECTRIFIED_PERMANENT;
        break;
      case WIRE_IDSCAN:
        V.scanId = mend;
        break;
      case WIRE_SPEAKER:
        V.shutUp = mend;
        break;
    }
  }
}

/** vendor boards' apply_default_parts(): the first brand the machine is a kind of, else the board's own Booze-O-Mat */
function defaultVendorBoardState(V: Vending): BoardState | null {
  if (V.circuit !== "/obj/item/circuitboard/machine/vendor") return null;
  const board = world.spawn<Item & { setVendorType(p: string): void; saveState(): BoardState }>(V.circuit, null);
  const match = VENDING_NAMES_PATHS.find(([p]) => V.isType(p));
  if (match) board.setVendorType(match[0]);
  const state = board.saveState();
  board.qdel();
  return state;
}

/** Captalism in the year 2525, everything in a vending machine, even love */
export class Vending extends Machinery implements UIHost {
  override type = "/obj/machinery/vending";
  /** Is the machine active (no sales pitches if off) */
  active = true;
  /** Ready to vend: one thing at a time */
  vendReady = true;
  /** Next world.time a purchase gets its thank-you */
  purchaseMessageCooldown = 0;
  lastShopper: Mob | null = null;
  products: ProductList = {};
  contraband: ProductList = {};
  premium: ProductList = {};
  productSlogans = "";
  productAds = "";
  productRecords: VendingProduct[] = [];
  hiddenRecords: VendingProduct[] = [];
  coinRecords: VendingProduct[] = [];
  sloganList: string[] = [];
  /** The ads split out, as the original kept them (it never shows them) */
  smallAds: string[] = [];
  /** Kept for the subtypes that set it; the original never says it */
  vendReply: string | null = null;
  lastSlogan = 0;
  sloganDelay = 600000;
  iconVend: string | null = null;
  iconDeny: string | null = null;
  /** Machine ticks it stays electrified for; MACHINE_ELECTRIFIED_PERMANENT while the wire is cut */
  secondsElectrified = MACHINE_NOT_ELECTRIFIED;
  /** We fire items at customers! */
  shootInventory = false;
  shootInventoryChance = 2;
  shutUp = false;
  /** The hidden records can be seen and bought */
  extendedInventory = false;
  /** Checks the loader's ID at the input compartment */
  scanId = true;
  chefPrice = 10;
  defaultPrice = 25;
  extraPrice = 50;
  paymentDepartment: string = Department.Service;
  /** Built off station during mapload: everything is free */
  onstation = true;
  /** Set on a mapped instance to force the on-station prices and ID checks */
  onstationOverride = false;
  /** The accesses that may load the input compartment */
  canloadAccessList: number[] | null = null;
  /** name -> count of what was loaded into the input compartment */
  vendingMachineInput: Record<string, number> = {};
  inputDisplayHeader = "Custom Compartment";
  /** The refill canister type this machine takes; machines without one can't be built */
  refillCanister: string | null = null;
  wires: VendingWires | null = null;
  uiKind = "browse";
  uiSize: [number, number] = [450, 600];
  private baseIconState = "";

  override initialize() {
    this.baseIconState = String(resolvedVars(this.type).iconState ?? this.iconState);
    this.products = productList(this.products);
    this.contraband = productList(this.contraband);
    this.premium = productList(this.premium);
    this.vendingMachineInput = {};
    const canister = pathOf(this.refillCanister);
    this.refillCanister = canister;
    const buildInv = !canister;
    if (buildInv) this.circuit = null;
    else if (!this.circuitState) this.circuitState = defaultVendorBoardState(this);
    super.initialize();
    this.wires = new VendingWires(this);
    if (buildInv) {
      this.buildInventory(this.products, this.productRecords);
      this.buildInventory(this.contraband, this.hiddenRecords);
      this.buildInventory(this.premium, this.coinRecords);
    }
    this.sloganList = this.productSlogans ? this.productSlogans.split(";") : [];
    this.smallAds = this.productAds ? this.productAds.split(";") : [];
    // Not every machine speaks at once: the first slogan comes between one and two delays in
    this.lastSlogan = world.time + rand(0, this.sloganDelay);
    this.powerChange();
    if (this.onstationOverride) {
      this.onstation = true;
      return;
    }
    if (world.mapload) {
      if (!isStationLevel(this.z)) {
        this.onstation = false;
        // The board carries the pricing over if it is rebuilt
        if (this.circuitState) (this.circuitState as BoardState).onstation = false;
      }
    }
  }

  /** The constructed half of Initialize(): a machine built from a board takes the board's pricing */
  onConstruction() {
    const state = this.circuitState as BoardState | null;
    if (state && state.onstation !== this.onstation) this.onstation = state.onstation;
  }

  override destroy() {
    this.wires?.destroy();
    this.wires = null;
    super.destroy();
  }

  /** can_speak() */
  override say(message: string) {
    if (this.shutUp) return;
    super.say(message);
  }

  /** RefreshParts(): empty records, restocked from the canisters inside */
  refreshParts() {
    if (!this.refillCanister) return;
    this.productRecords = [];
    this.hiddenRecords = [];
    this.coinRecords = [];
    this.buildInventory(this.products, this.productRecords, true);
    this.buildInventory(this.contraband, this.hiddenRecords, true);
    this.buildInventory(this.premium, this.coinRecords, true);
    for (const VR of componentParts(this)) if (VR instanceof VendingRefill) this.restock(VR);
  }

  override deconstruct(disassembled = true, user: Mob | null = null) {
    if (this.refillCanister) return super.deconstruct(disassembled, user);
    // The non-constructable vendors drop metal instead of a machine frame
    if (!(this.flags1 & NODECONSTRUCT_1)) world.spawn("/obj/item/stack/sheet/metal", this.loc, { amount: 3 });
    this.qdel();
  }

  /** obj_break(): bust open, some of the stock spills out and the rest is ruined */
  override objBreak() {
    if (this.stat & BROKEN || this.flags1 & NODECONSTRUCT_1) return;
    this.stat |= BROKEN;
    this.iconState = `${this.baseIconState}-broken`;
    let dumpAmount = 0;
    let foundAnything = true;
    while (foundAnything) {
      foundAnything = false;
      for (const R of shuffle([...this.productRecords])) {
        if (R.amount <= 0) continue;
        R.amount--;
        // busting open a vendor will destroy some of the contents
        if (foundAnything && prob(80)) continue;
        const O = world.spawn<Item>(R.productPath, this.loc);
        O.step(pick([1, 2, 4, 8, 5, 6, 9, 10]));
        foundAnything = true;
        dumpAmount++;
        if (dumpAmount >= 16) return;
      }
    }
  }

  /** build_inventory(): records from a type -> amount list */
  buildInventory(list: ProductList, records: VendingProduct[], startEmpty = false) {
    for (const [path, n] of Object.entries(list)) {
      const amount = Number(n) || 0;
      const R = new VendingProduct(String(initial(path, "name") ?? path), path, (initial<number>(path, "customPrice") ?? null) || null, (initial<number>(path, "customPremiumPrice") ?? null) || null);
      if (!startEmpty) R.amount = amount;
      R.maxAmount = amount;
      records.push(R);
    }
  }

  /** restock(): fill from a canister, which takes a copy of our lists the first time it is opened */
  restock(canister: VendingRefill) {
    canister.products ??= { ...this.products };
    canister.contraband ??= { ...this.contraband };
    canister.premium ??= { ...this.premium };
    return this.refillInventory(canister.products, this.productRecords) + this.refillInventory(canister.contraband, this.hiddenRecords) + this.refillInventory(canister.premium, this.coinRecords);
  }

  /** refill_inventory() */
  private refillInventory(list: ProductList, records: VendingProduct[]) {
    let total = 0;
    for (const record of records) {
      const diff = Math.min(record.maxAmount - record.amount, list[record.productPath] ?? 0);
      if (diff) {
        list[record.productPath] -= diff;
        record.amount += diff;
        total += diff;
      }
    }
    return total;
  }

  /** update_canister(): deconstructing puts what's left back in the canister */
  private updateCanister() {
    const R = componentParts(this).find((i): i is VendingRefill => i instanceof VendingRefill);
    if (!R) throw new Error("Constructible vending machine did not have a refill canister");
    R.products = this.unbuildInventory(this.productRecords);
    R.contraband = this.unbuildInventory(this.hiddenRecords);
    R.premium = this.unbuildInventory(this.coinRecords);
  }

  private unbuildInventory(records: VendingProduct[]) {
    const out: ProductList = {};
    for (const R of records) out[R.productPath] = (out[R.productPath] ?? 0) + R.amount;
    return out;
  }

  onDeconstruction() {
    if (this.refillCanister) this.updateCanister();
  }

  override crowbarAct(user: Mob, I: Item) {
    if (!this.refillCanister) return false;
    this.defaultDeconstructionCrowbar(user, I);
    return true;
  }

  override async wrenchAct(user: Mob, I: Item) {
    if (this.panelOpen) await this.defaultUnfastenWrench(user, I, 6000);
    return true;
  }

  override screwdriverAct(user: Mob, I: Item) {
    if (this.anchored) {
      if (!(this.flags1 & NODECONSTRUCT_1)) {
        I.playToolSound(this, 50);
        this.panelOpen = !this.panelOpen;
        user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the maintenance hatch of ${e(this.name)}.</span>`);
      }
      this.updateIcon();
      updateUIs(this);
    } else user.toChat(`<span class='warning'>You must first secure ${e(this.name)}.</span>`);
    return true;
  }

  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.panelOpen) o.push({ icon: this.icon, state: `${this.baseIconState}-panel` });
    return o;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (this.panelOpen && isWireTool(I)) {
      this.wires?.interact(user);
      return true;
    }
    if (this.refillCanister && I.isType(this.refillCanister)) {
      if (!this.panelOpen) user.toChat("<span class='warning'>You should probably unscrew the service panel first!</span>");
      else if (this.stat & (BROKEN | NOPOWER)) user.toChat(`<span class='notice'>${e(this.name)} does not respond.</span>`);
      else {
        const canister = I as VendingRefill;
        if (canister.getPartRating() === 0) user.toChat(`<span class='warning'>${e(canister.name)} is empty!</span>`);
        else {
          const transferred = this.restock(canister);
          if (transferred) user.toChat(`<span class='notice'>You loaded ${transferred} items in ${e(this.name)}.</span>`);
          else user.toChat("<span class='warning'>There's nothing to restock!</span>");
        }
        return true;
      }
    }
    if (this.compartmentLoadAccessCheck(user)) {
      if (this.canLoadItem(I)) {
        this.loadingAttempt(I, user);
        updateUIs(this);
      }
      // trays, usually
      if (I.isType("/obj/item/storage/bag") && I instanceof Storage) {
        let loaded = 0;
        let deniedItems = 0;
        for (const theItem of [...I.contents]) {
          if (!(theItem instanceof Item)) continue;
          if (this.contents.length >= MAX_VENDING_INPUT_AMOUNT) {
            user.toChat(`<span class='warning'>${e(this.name)}'s chef compartment is full.</span>`);
            break;
          }
          if (this.canLoadItem(theItem) && this.loadingAttempt(theItem, user)) loaded++;
          else deniedItems++;
        }
        if (deniedItems) user.toChat(`<span class='warning'>${e(this.name)} refuses some items!</span>`);
        if (loaded) {
          user.toChat(`<span class='notice'>You insert ${loaded} dishes into ${e(this.name)}'s chef compartment.</span>`);
          updateUIs(this);
        }
      }
      return true;
    }
    return super.attackBy(I, user, params);
  }

  /** loadingAttempt(): into the input compartment, counted by name */
  loadingAttempt(I: Item, user: Mob) {
    if (user.isHolding(I)) {
      if (!user.transferItemTo(I, this)) return false;
    } else I.forceMove(this);
    this.vendingMachineInput[I.name] = (this.vendingMachineInput[I.name] ?? 0) + 1;
    user.toChat(`<span class='notice'>You insert ${e(I.name)} into ${e(this.name)}'s input compartment.</span>`);
    return true;
  }

  /**
   * exchange_parts(): an RPED holding this machine's canisters restocks it. display_parts() is called for its
   * return value, which is dropped, so nothing is listed
   */
  override exchangeParts(user: Mob, W: PartReplacerLike) {
    if (this.flags1 & NODECONSTRUCT_1 && !W.worksFromDistance) return false;
    if (!this.circuit || !this.refillCanister) return false;
    let moved = 0;
    if (this.panelOpen || W.worksFromDistance) {
      if (W.worksFromDistance) this.displayParts(user);
      for (const I of [...W.contents]) if (I instanceof VendingRefill && I.isType(this.refillCanister)) moved += this.restock(I);
    } else this.displayParts(user);
    if (moved) {
      user.toChat(`${moved} items restocked.`);
      W.playRpedSound();
    }
    return true;
  }

  override emagAct(user: Mob | null) {
    if (this.objFlags & EMAGGED) return false;
    this.objFlags |= EMAGGED;
    user?.toChat(`<span class='notice'>You short out the product lock on ${e(this.name)}.</span>`);
    return true;
  }

  /** _try_interact(): an electrified machine shocks whoever touches it */
  override attackHand(user: Mob) {
    if (this.secondsElectrified && !(this.stat & NOPOWER) && this.shock(user, 100)) return true;
    return super.attackHand(user);
  }

  uiTitle() {
    return this.name;
  }

  /** Addition (issue #6): the prison's sustenance vendor, free anyway, needs no card so prisoners can eat */
  private get needsCard() {
    return !this.isType("/obj/machinery/vending/sustenance");
  }

  /** The card the vend paths read: a human's, held or worn */
  private idCardOf(user: Mob): { account: number | null } | null {
    return user.isType("/mob/living/carbon/human") ? ((user as Mob & { getIdCard(): { account: number | null } | null }).getIdCard() ?? null) : null;
  }

  /** account.account_job.paycheck_department == payment_department */
  private paysIntoUs(accountId: number | null) {
    const acc = getAccount(accountId);
    return !!acc && JOBS.get(acc.job)?.paycheckDepartment === this.paymentDepartment;
  }

  /** ui_interact() */
  uiData(user: Mob) {
    const dat: string[] = [];
    const C = this.idCardOf(user);
    const registered = getAccount(C?.account);
    if (!C) dat.push("<font color = 'red'><h3>No ID Card detected!</h3></font>");
    else if (!registered) dat.push("<font color = 'red'><h3>No account on registered ID card!</h3></font>");
    const account = this.onstation && C && registered ? registered : null;
    const input = Object.entries(this.vendingMachineInput);
    if (input.length) {
      dat.push(`<h3>${e(this.inputDisplayHeader)}</h3>`, "<div class='statusDisplay'>");
      for (const [O, N] of input) {
        if (N <= 0) continue;
        dat.push(`${link("dispense", "Dispense", { dispense: O })} `, `<B>${e(O.charAt(0).toUpperCase() + O.slice(1))} ($${this.defaultPrice}): ${N}</B><br>`);
      }
      dat.push("</div>");
    }
    dat.push("<h3>Select an item</h3>\n\t\t\t\t\t<div class='statusDisplay'>");
    if (!this.productRecords.length) dat.push("<font color = 'red'>No product loaded!</font>");
    else {
      const displayRecords = this.extendedInventory ? [...this.productRecords, ...this.coinRecords, ...this.hiddenRecords] : [...this.productRecords, ...this.coinRecords];
      dat.push("<table>");
      for (const R of displayRecords) {
        const isHidden = this.hiddenRecords.includes(R);
        if (isHidden && !this.extendedInventory) continue;
        let priceListed = `$${this.defaultPrice}`;
        if (R.customPrice) priceListed = `$${R.customPrice}`;
        if (!this.onstation || (account && this.paysIntoUs(account.id))) priceListed = "FREE";
        if (this.coinRecords.includes(R) || isHidden) priceListed = `$${R.customPremiumPrice ? R.customPremiumPrice : this.extraPrice}`;
        const icon = String(initial(R.productPath, "icon") ?? "").replace(/\.dmi$/, "");
        const state = productIconState(R.productPath);
        dat.push(`<tr><td><span data-icon='${e(icon)}' data-state='${e(state)}'></span></td>\n\t\t\t\t\t\t\t<td style="width: 100%"><b>${e(R.name)}  (${priceListed})</b></td>`);
        if (R.amount > 0 && ((C && registered && this.onstation) || ((!this.onstation || !this.needsCard) && user.isType("/mob/living")))) dat.push(`<td align='right'><b>${R.amount}&nbsp;</b>${link("vend", "Vend", { vend: R.ref })}</td>`);
        else dat.push("<td align='right'><span class='linkOff'>Not&nbsp;Available</span></td>");
        dat.push("</tr>");
      }
      dat.push("</table>");
    }
    dat.push("</div>");
    if (account) dat.push(`<b>Balance: $${account.balance}</b>`);
    return { html: dat.join("") };
  }

  /** Topic() */
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    if (action === "dispense" && this.vendReady) {
      this.dispense(user, String(params.dispense ?? ""));
      return true;
    }
    if (action === "vend" && this.vendReady) {
      this.vend(user, Number(params.vend));
      return true;
    }
    if (action === "togglevoice" && this.panelOpen) {
      this.shutUp = !this.shutUp;
      return true;
    }
    return false;
  }

  /** A loaded item out of the input compartment, the chef's price to the service budget */
  private dispense(user: Mob, N: string) {
    if (!(this.vendingMachineInput[N] > 0)) return;
    this.vendReady = false;
    if (user.isType("/mob/living/carbon/human") && this.onstation && this.needsCard) {
      const C = this.idCardOf(user);
      const account = getAccount(C?.account);
      if (!C) {
        this.say("No card found.");
        if (this.iconDeny) this.flick(this.iconDeny);
        this.vendReady = true;
        return;
      } else if (!account) {
        this.say("No account found.");
        if (this.iconDeny) this.flick(this.iconDeny);
        this.vendReady = true;
        return;
      }
      // The meal goes out whether or not it was paid for
      if (!account.adjustMoney(-this.chefPrice)) this.say("You do not possess the funds to purchase this meal.");
    }
    adjustDepartment(Department.Service, this.chefPrice);
    this.usePowerOnce(5);
    this.vendingMachineInput[N] = Math.max(this.vendingMachineInput[N] - 1, 0);
    for (const O of this.contents) {
      if (O.name !== N) continue;
      this.say(`Thank you for buying local and purchasing ${O.name}!`);
      (O as Item).forceMove(this.getTurf());
      break;
    }
    this.vendReady = true;
  }

  private vend(user: Mob, ref: number) {
    if (this.panelOpen) {
      user.toChat("<span class='warning'>The vending machine cannot dispense products while its service panel is open!</span>");
      return;
    }
    this.vendReady = false;
    const R = findRecord(ref);
    const recordToCheck = this.extendedInventory ? [...this.productRecords, ...this.coinRecords, ...this.hiddenRecords] : [...this.productRecords, ...this.coinRecords];
    if (!R || !R.productPath) {
      this.vendReady = true;
      return;
    }
    let priceToUse = this.defaultPrice;
    if (R.customPrice) priceToUse = R.customPrice;
    if (this.hiddenRecords.includes(R)) {
      if (!this.extendedInventory) {
        this.vendReady = true;
        return;
      }
    } else if (!recordToCheck.includes(R)) {
      this.vendReady = true;
      messageAdmins(`Vending machine exploit attempted by ${user.userkey ?? user.name}!`);
      return;
    }
    if (R.amount <= 0) {
      this.say(`Sold out of ${R.name}.`);
      if (this.iconDeny) this.flick(this.iconDeny);
      this.vendReady = true;
      return;
    }
    if (this.onstation && user.isType("/mob/living/carbon/human") && this.needsCard) {
      const C = this.idCardOf(user);
      const account = getAccount(C?.account);
      if (!C) {
        this.say("No card found.");
        if (this.iconDeny) this.flick(this.iconDeny);
        this.vendReady = true;
        return;
      } else if (!account) {
        this.say("No account found.");
        if (this.iconDeny) this.flick(this.iconDeny);
        this.vendReady = true;
        return;
      }
      if (this.paysIntoUs(account.id)) priceToUse = 0;
      if (this.coinRecords.includes(R) || this.hiddenRecords.includes(R)) priceToUse = R.customPremiumPrice ? R.customPremiumPrice : this.extraPrice;
      if (priceToUse && !account.adjustMoney(-priceToUse)) {
        this.say(`You do not possess the funds to purchase ${R.name}.`);
        if (this.iconDeny) this.flick(this.iconDeny);
        this.vendReady = true;
        return;
      }
      adjustDepartment(this.paymentDepartment, priceToUse);
    }
    if (this.lastShopper !== user || this.purchaseMessageCooldown < world.time) {
      this.say(`Thank you for shopping with ${this.name}!`);
      this.purchaseMessageCooldown = world.time + 5000;
      this.lastShopper = user;
    }
    this.usePowerOnce(5);
    if (this.iconVend) this.flick(this.iconVend);
    world.spawn(R.productPath, this.getTurf());
    R.amount--;
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "vending_machine_usage", 1, [this.type, R.productPath]);
    this.vendReady = true;
  }

  override process(_seconds: number) {
    if (this.stat & (BROKEN | NOPOWER)) return PROCESS_KILL;
    if (!this.active) return undefined;
    if (this.secondsElectrified > MACHINE_NOT_ELECTRIFIED) this.secondsElectrified--;
    // Pitch to the people! Really sell it!
    if (this.lastSlogan + this.sloganDelay <= world.time && this.sloganList.length && !this.shutUp && prob(5)) {
      this.speak(pick(this.sloganList));
      this.lastSlogan = world.time;
    }
    if (this.shootInventory && prob(this.shootInventoryChance)) this.throwItem();
    return undefined;
  }

  /** speak(): said out loud, if the machine has power */
  speak(message: string) {
    if (this.stat & (BROKEN | NOPOWER) || !message) return;
    this.say(message);
  }

  override updateIconState() {
    if (this.stat & BROKEN) this.iconState = `${this.baseIconState}-broken`;
    else if (this.stat & NOPOWER) this.iconState = `${this.baseIconState}-off`;
    else this.iconState = this.baseIconState;
  }

  override powerChange() {
    super.powerChange();
    if (!(this.stat & (BROKEN | NOPOWER))) SSmachines.processing.add(this);
    this.updateIcon();
  }

  /** throw_item(): somebody cut an important wire and now we're following a new definition of "pitch" */
  throwItem() {
    const target = world.mobsInView(this, 7).find((m) => m.isType("/mob/living"));
    if (!target) return false;
    let thrown: Item | null = null;
    for (const R of shuffle([...this.productRecords])) {
      if (R.amount <= 0 || !R.productPath) continue;
      R.amount--;
      thrown = world.spawn<Item>(R.productPath, this.loc);
      break;
    }
    if (!thrown) return false;
    this.preThrow(thrown);
    thrown.throwAt(target, 16, 3);
    this.visibleMessage(`<span class='danger'>${e(this.name)} launches ${e(thrown.name)} at ${e(target.name)}!</span>`);
    return true;
  }

  /** pre_throw(): readies a thrown item; the subtypes light, prime and switch things on */
  preThrow(I: Item) {
    if (this.isType("/obj/machinery/vending/cigarette") && I.isType("/obj/item/lighter")) (I as Lighter).setLit(true);
    else if (this.isType("/obj/machinery/vending/security")) {
      if (I instanceof Grenade) I.preprime(null);
      else if (I instanceof Flashlight) {
        I.on = true;
        I.updateBrightness();
      }
    }
  }

  /** shock(): sparks and electrocute_mob at 0.7, if powered and the odds say so */
  shock(user: Mob, prb: number) {
    if (this.stat & (BROKEN | NOPOWER)) return false;
    if (!prob(prb)) return false;
    doSparks(5, true, this);
    return !!electrocuteMob(user, this.getTurf()?.area ?? null, this, 0.7, true);
  }

  /** canLoadItem(): what the input compartment takes. The clothing machines take their own stock back, the snack
   * machine the chef's food (not junk food) */
  canLoadItem(I: Item) {
    if (this.isType("/obj/machinery/vending/snack")) return I instanceof Snack && !I.junkiness;
    if (this.isType("/obj/machinery/vending/clothing") || this.isType("/obj/machinery/vending/autodrobe") || this.isType("/obj/machinery/vending/wardrobe")) return I.type in this.products;
    return false;
  }

  /** compartmentLoadAccessCheck(): any one of canload_access_list will do, with the access swapped in for the check */
  compartmentLoadAccessCheck(user: Mob) {
    if (!this.canloadAccessList) return true;
    const holder = this.reqAccess;
    let access = false;
    for (const i of this.canloadAccessList) {
      this.reqAccess = [i];
      if (!this.allowed(user) && !(this.objFlags & EMAGGED) && this.scanId) continue;
      access = true;
      break;
    }
    this.reqAccess = holder;
    if (access) return true;
    user.toChat(`<span class='warning'>${e(this.name)}'s input compartment blinks red: Access denied.</span>`);
    return false;
  }
}

/** locate(href_list["vend"]): a record on any machine */
function findRecord(ref: number): VendingProduct | null {
  for (const V of world.instancesOf(Vending)) for (const R of [...V.productRecords, ...V.hiddenRecords, ...V.coinRecords]) if (R.ref === ref) return R;
  return null;
}

/** The snack machine lets its loaded food out when it goes */
class SnackVending extends Vending {
  override type = "/obj/machinery/vending/snack";
  override destroy() {
    const t = this.getTurf();
    for (const S of [...this.contents]) if (S instanceof Snack) S.forceMove(t);
    super.destroy();
  }
}

/** Random Drinkies and Random Snackies: one of the real colour schemes in its place */
class RandomVending extends Vending {
  override initialize() {
    super.initialize();
    const base = this.type.replace(/\/random$/, "");
    const T = pick(subtypesOf(base).filter((p) => p !== this.type));
    world.spawn(T, this.loc);
    this.qdel();
  }
}

registerType("/obj/machinery/vending", Vending);
registerType("/obj/machinery/vending/snack", SnackVending);
registerType("/obj/machinery/vending/snack/random", RandomVending);
registerType("/obj/machinery/vending/cola/random", RandomVending);
registerType("/obj/item/vending_refill", VendingRefill);
