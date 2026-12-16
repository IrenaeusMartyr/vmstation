// Smart fridges (kitchen_machinery/smartfridge.dm): each kind takes its own sort of thing and hands it back by name.
// The drying rack is one too
import { ColourPriority, escapeHtml, type Atom } from "../../engine/atom";
import { ABSTRACT, Item } from "../../engine/item";
import { inRange, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial, resolvedVars, typeExists } from "../../engine/typetree";
import { world } from "../../engine/world";
import type { Overlay } from "@vmstation/shared";
import { atmosSpawnAir } from "../atmos/air";
import { prompts } from "../input";
import { newStack } from "../items/items";
import { Organ, ORGAN_FROZEN, STANDARD_ORGAN_HEALING } from "../medical/organs";
import { updateUIs, type UIHost } from "../ui";
import { ACTIVE_POWER_USE, IDLE_POWER_USE, Machinery, NOPOWER } from "./machinery";

const hasReagents = (o: Item) => ((o as Item & { reagents?: { total: number } | null }).reagents?.total ?? 0) > 0;
const isOneOf = (o: Item, types: readonly string[]) => types.some((t) => o.isType(t));

export class SmartFridge extends Machinery implements UIHost {
  override type = "/obj/machinery/smartfridge";
  maxNOfItems = 1500;
  allowAiRetrieve = false;
  initialContents: Record<string, number | null> | null = null;
  /** Whether how full it is shows */
  visibleContents = true;
  uiKind = "browse";
  uiSize: [number, number] = [440, 550];

  override initialize() {
    super.initialize();
    for (const [path, amount] of Object.entries(this.initialContents ?? {})) {
      if (typeExists(path)) for (let i = 0; i < (amount ?? 1); i++) this.load(world.spawn<Item>(path, this), null);
    }
    this.updateIcon();
  }
  /** The best matter bin's rating */
  protected binRating(): number {
    let rating = 0;
    for (const B of Machinery.componentPartsOf(this)) if (B.isType("/obj/item/stock_parts/matter_bin")) rating = Number(resolvedVars(B.type).rating) || 1;
    return rating;
  }
  /** RefreshParts() */
  refreshParts() {
    const rating = this.binRating();
    if (rating) this.maxNOfItems = 1500 * rating;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (inRange(user, this, 1) || user.isType("/mob/dead/observer")) l.push(`<span class='notice'>The status display reads: This unit can hold a maximum of <b>${this.maxNOfItems}</b> items.</span>`);
    return l;
  }
  override updateIconState() {
    const base = String(initial(this.type, "iconState"));
    const n = this.contents.length;
    if (this.stat) this.iconState = `${base}-off`;
    else this.iconState = !this.visibleContents || !n ? base : `${base}${n <= 25 ? 1 : n <= 75 ? 2 : 3}`;
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.panelOpen) o.push({ icon: this.icon, state: `${initial(this.type, "iconState")}-panel` });
    return o;
  }

  // ---- item adding ----
  override screwdriverAct(user: Mob, I: Item): boolean | Promise<boolean> {
    if (!this.defaultDeconstructionScrewdriver(user, this.iconState, this.iconState, I)) return false;
    this.updateIcon();
    updateUIs(this);
    return true;
  }
  override crowbarAct(user: Mob, I: Item): boolean | Promise<boolean> {
    return this.defaultPryOpen(user, I) || this.defaultDeconstructionCrowbar(user, I);
  }
  override async wrenchAct(user: Mob, I: Item): Promise<boolean> {
    if (!(await this.defaultUnfastenWrench(user, I))) return false;
    this.powerChange();
    return true;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const name = escapeHtml(this.theName());
    if (!this.stat) {
      if (this.contents.length >= this.maxNOfItems) return user.toChat(`<span class='warning'>${escapeHtml(this.theName(true))} is full!</span>`), true;
      if (this.acceptCheck(item)) {
        if (!this.load(item, user)) return true;
        user.visibleMessage(`${escapeHtml(user.name)} has added ${escapeHtml(item.theName())} to ${name}.`, `<span class='notice'>You add ${escapeHtml(item.theName())} to ${name}.</span>`);
        this.contentsChanged();
        return true;
      }
      if (item.isType("/obj/item/storage/bag")) {
        let loaded = 0;
        for (const G of [...item.contents]) {
          if (this.contents.length >= this.maxNOfItems) break;
          if (G instanceof Item && this.acceptCheck(G) && this.load(G, null)) loaded++;
        }
        if (!loaded) return user.toChat(`<span class='warning'>There is nothing in ${escapeHtml(item.name)} to put in ${escapeHtml(this.name)}!</span>`), true;
        const did = this.contents.length >= this.maxNOfItems ? "fill" : "load";
        user.visibleMessage(`${escapeHtml(user.name)} loads ${name} with ${escapeHtml(item.theName())}.`, `<span class='notice'>You ${did} ${name} with ${escapeHtml(item.theName())}.</span>`);
        if (item.contents.length) user.toChat("<span class='warning'>Some items are refused.</span>");
        this.contentsChanged();
        return true;
      }
    }
    if (user.intent === "harm") return super.attackBy(item, user, params);
    user.toChat(`<span class='warning'>${escapeHtml(this.theName(true))} smartly refuses ${escapeHtml(item.name)}.</span>`);
    updateUIs(this);
    return true;
  }
  /** accept_check() */
  acceptCheck(o: Item): boolean {
    return isOneOf(o, ["/obj/item/reagent_containers/food/snacks/grown", "/obj/item/seeds", "/obj/item/grown"]);
  }
  load(o: Item, user: Mob | null): boolean {
    if (user && o.loc === user) {
      if (user.transferItemTo(o, this)) return true;
      user.toChat(`<span class='warning'>${escapeHtml(o.theName())} is stuck to your hand, you cannot put it in ${escapeHtml(this.theName())}!</span>`);
      return false;
    }
    o.forceMove(this);
    return true;
  }
  /** dispense(): into their hands, or else its own place on the floor */
  dispense(o: Item, M: Mob) {
    if (M.putInHands(o)) return;
    o.forceMove(this.getTurf());
    this.adjustItemDropLocation(o);
  }
  private contentsChanged() {
    updateUIs(this);
    if (this.visibleContents) this.updateIcon();
  }
  /** handle_atom_del(): whoever is looking sees it go */
  override handleAtomDel() {
    updateUIs(this);
  }

  // ---- the window: the smartvend page ----
  uiTitle() {
    return this.name;
  }
  /** ui.set_autoupdate(FALSE) */
  uiAutoUpdate() {
    return false;
  }
  /** The last column's heading, and what goes above the list */
  protected takeVerb = "Dispense";
  protected pageHeader(): string {
    return "";
  }
  uiData() {
    const amounts = new Map<string, number>();
    for (const O of this.contents) if (!O.destroyed) amounts.set(O.name, (amounts.get(O.name) ?? 0) + 1);
    const button = (label: string, works: boolean, params: Record<string, unknown>) => (works ? `<a href='#' data-act='Release' data-p='${escapeHtml(JSON.stringify(params))}'>${label}</a>` : `<span class='linkOff'>${label}</span>`);
    const header = this.pageHeader();
    if (!amounts.size) return { html: `${header}<div class='statusDisplay'>Unfortunately, this ${escapeHtml(this.name)} is empty.</div>` };
    const rows = [...amounts].sort(([a], [b]) => a.localeCompare(b)).map(([name, amount]) => `<tr><td>${escapeHtml(name)}</td><td align='right'>${amount}</td><td align='center'>${button("One", true, { name, amount: 1 })} ${button("Many", amount > 1, { name })}</td></tr>`);
    return { html: `${header}<div class='statusDisplay'><table width='100%'><tr><th align='left'>Item</th><th align='right'>Quantity</th><th>${this.takeVerb}</th></tr>${rows.join("")}</table></div>` };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>): boolean | Promise<boolean> {
    if (action !== "Release") return false;
    if (!this.allowAiRetrieve && user.isType("/mob/living/silicon/ai")) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} does not seem to be configured to respect your authority!</span>`);
      return false;
    }
    return this.release(user, String(params.name ?? ""), Number(params.amount) || null);
  }
  private async release(user: Mob, name: string, amount: number | null): Promise<boolean> {
    let desired = amount ?? (await prompts.num(user, "How many items would you like to take out?", "How many items?", 1)) ?? 0;
    // Sanity checkin' in case stupid stuff happens while we wait for the answer
    if (this.destroyed || user.destroyed || !user.adjacent(this)) return false;
    for (const O of [...this.contents]) {
      if (desired <= 0) break;
      if (!(O instanceof Item) || O.name !== name) continue;
      this.dispense(O, user);
      desired--;
    }
    this.contentsChanged();
    return true;
  }
}

/** A drying rack: dries plants, food and leather, one at a time */
export class DryingRack extends SmartFridge {
  override type = "/obj/machinery/smartfridge/drying_rack";
  drying = false;
  protected override takeVerb = "Take";
  override initialize() {
    // It has no parts, and comes apart into the wood it was made of
    this.circuit = null;
    super.initialize();
  }
  onDeconstruction() {
    newStack("/obj/item/stack/sheet/mineral/wood", this.getTurf(), 10);
  }
  override refreshParts() {}
  override exchangeParts(): boolean {
    return false;
  }
  override defaultDeconstructionScrewdriver(): boolean {
    return false;
  }
  override defaultDeconstructionCrowbar(user: Mob, I: Item): boolean {
    return super.defaultDeconstructionCrowbar(user, I, true);
  }
  protected override pageHeader(): string {
    return `<div class='statusDisplay'><a href='#' data-act='Dry'>${this.drying ? "Stop drying" : "Dry"}</a></div>`;
  }
  override uiAct(user: Mob, action: string, params: Record<string, unknown>): boolean | Promise<boolean> {
    if (action === "Dry") {
      this.toggleDrying(false);
      return true;
    }
    return Promise.resolve(super.uiAct(user, action, params)).then((done) => {
      // the last item may have been taken out by hand instead of popping out dry
      if (done) this.updateIcon();
      return done;
    });
  }
  override powerChange() {
    if (this.powered() && this.anchored) this.stat &= ~NOPOWER;
    else {
      this.stat |= NOPOWER;
      this.toggleDrying(true);
    }
    this.updateIcon();
  }
  override load(o: Item, user: Mob | null): boolean {
    const loaded = super.load(o, user);
    this.updateIcon();
    return loaded;
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.drying) o.push({ icon: this.icon, state: "drying_rack_drying", layer: 0.1 });
    if (this.contents.length) o.push({ icon: this.icon, state: "drying_rack_filled", layer: 0.2 });
    return o;
  }
  override process(): unknown {
    // no need to update unless something got dried
    if (this.drying && this.rackDry()) {
      updateUIs(this);
      this.updateIcon();
    }
    return undefined;
  }
  /** What food dries into, if it can be dried */
  private driedTypeOf(o: Item): string | null {
    const dried = (o as Item & { driedType?: unknown }).driedType ?? initial(o.type, "driedType");
    if (dried === -1) return o.type;
    return (typeof dried === "string" ? dried : (dried as { $type?: string } | null)?.$type) || null;
  }
  override acceptCheck(o: Item): boolean {
    if (o.isType("/obj/item/reagent_containers/food/snacks") && this.driedTypeOf(o)) return true;
    return o.isType("/obj/item/stack/sheet/wetleather");
  }
  toggleDrying(forceOff: boolean) {
    this.drying = !(this.drying || forceOff);
    this.usePower = this.drying ? ACTIVE_POWER_USE : IDLE_POWER_USE;
    this.updateIcon();
  }
  rackDry(): boolean {
    const T = this.getTurf();
    for (const S of this.contents) {
      if (!(S instanceof Item) || !S.isType("/obj/item/reagent_containers/food/snacks")) continue;
      const dried = this.driedTypeOf(S);
      if (!dried || dried === S.type) {
        // the same thing, only dry
        S.addAtomColour("#ad7257", ColourPriority.Fixed);
        (S as Item & { dry?: boolean }).dry = true;
        S.forceMove(T);
      } else {
        world.spawn(dried, T);
        S.qdel();
      }
      return true;
    }
    const WL = this.contents.find((O) => O.isType("/obj/item/stack/sheet/wetleather")) as (Atom & { amount?: number }) | undefined;
    if (!WL) return false;
    newStack("/obj/item/stack/sheet/leather", T, WL.amount ?? 1);
    WL.qdel();
    return true;
  }
  override empAct(severity: number) {
    super.empAct(severity);
    atmosSpawnAir(this, "TEMP=1000");
  }
}

/** The bar's drink showcase */
class DrinksFridge extends SmartFridge {
  override type = "/obj/machinery/smartfridge/drinks";
  override acceptCheck(o: Item): boolean {
    if (!o.isType("/obj/item/reagent_containers") || o.itemFlags & ABSTRACT || !hasReagents(o)) return false;
    return isOneOf(o, ["/obj/item/reagent_containers/glass", "/obj/item/reagent_containers/food/drinks", "/obj/item/reagent_containers/food/condiment"]);
  }
}

class FoodFridge extends SmartFridge {
  override type = "/obj/machinery/smartfridge/food";
  override acceptCheck(o: Item): boolean {
    return o.isType("/obj/item/reagent_containers/food/snacks");
  }
}

class ExtractFridge extends SmartFridge {
  override type = "/obj/machinery/smartfridge/extract";
  override acceptCheck(o: Item): boolean {
    return isOneOf(o, ["/obj/item/slime_extract", "/obj/item/slime_scanner"]);
  }
}

/** The organ fridge keeps organs from rotting, and mends them slowly with better parts */
class OrganFridge extends SmartFridge {
  override type = "/obj/machinery/smartfridge/organ";
  // vastly lower to prevent processing too long
  override maxNOfItems = 20;
  repairRate = 0;
  override acceptCheck(o: Item): boolean {
    return o.isType("/obj/item/organ");
  }
  override load(o: Item, user: Mob | null): boolean {
    if (!super.load(o, user)) return false;
    if (o instanceof Organ) o.organFlags |= ORGAN_FROZEN;
    return true;
  }
  override dispense(o: Item, M: Mob) {
    if (o instanceof Organ) o.organFlags &= ~ORGAN_FROZEN;
    super.dispense(o, M);
  }
  override refreshParts() {
    const rating = this.binRating();
    if (!rating) return;
    this.maxNOfItems = 20 * rating;
    this.repairRate = Math.max(0, STANDARD_ORGAN_HEALING * (rating - 1));
  }
  /** Out it all comes when it's opened, taken apart or destroyed, and starts to rot again */
  override dropContents(subset: readonly Atom[] | null = null) {
    for (const O of subset ?? this.contents) if (O instanceof Organ) O.organFlags &= ~ORGAN_FROZEN;
    super.dropContents(subset);
  }
  override process(): unknown {
    for (const O of this.contents) if (O instanceof Organ) O.damage = Math.max(0, O.damage - this.repairRate);
    return undefined;
  }
}

const CHEMISTRY = ["/obj/item/reagent_containers/syringe", "/obj/item/reagent_containers/glass/bottle", "/obj/item/reagent_containers/glass/beaker", "/obj/item/reagent_containers/spray", "/obj/item/reagent_containers/medigel", "/obj/item/reagent_containers/chem_pack"];
class ChemistryFridge extends SmartFridge {
  override type = "/obj/machinery/smartfridge/chemistry";
  override acceptCheck(o: Item): boolean {
    if (o.isType("/obj/item/storage/pill_bottle")) return o.contents.length > 0 && o.contents.every((I) => I instanceof Item && this.acceptCheck(I));
    if (!o.isType("/obj/item/reagent_containers") || o.itemFlags & ABSTRACT) return false;
    // empty pill prank ok, other empty containers not accepted
    return o.isType("/obj/item/reagent_containers/pill") || (hasReagents(o) && isOneOf(o, CHEMISTRY));
  }
}

/** The disk compartmentalizer, a "fridge" for disks */
class DiskFridge extends SmartFridge {
  override type = "/obj/machinery/smartfridge/disks";
  override acceptCheck(o: Item): boolean {
    return o.isType("/obj/item/disk");
  }
}

registerType("/obj/machinery/smartfridge", SmartFridge);
registerType("/obj/machinery/smartfridge/drying_rack", DryingRack);
registerType("/obj/machinery/smartfridge/drinks", DrinksFridge);
registerType("/obj/machinery/smartfridge/food", FoodFridge);
registerType("/obj/machinery/smartfridge/extract", ExtractFridge);
registerType("/obj/machinery/smartfridge/organ", OrganFridge);
registerType("/obj/machinery/smartfridge/chemistry", ChemistryFridge);
registerType("/obj/machinery/smartfridge/disks", DiskFridge);
