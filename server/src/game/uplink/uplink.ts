// The hidden syndicate uplink, ported from datums/components/uplink.dm and modules/uplink/uplink_devices.dm. It
// attaches to an item (a PDA, a radio, a pen, an implant or a dedicated device), holds the telecrystals and sells
// the uplink stock. PDAs unlock with a ringtone, radios with a frequency and pens with a sequence of rotations.
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Human } from "../mobs/human";
import { Stack } from "../items/items";
import type { PdaAttachment } from "../items/pda";
import { isPda } from "../pda_messenger";
import { Pen, type PenAttachment } from "../items/pens";
import { Radio, type RadioAttachment } from "../radio";
import { explosion } from "../explosion";
import { registerUI } from "../ui";
import { stringsFile } from "../strings";
import { englishList, pick, rand } from "../util";
import { log, LogCategory } from "../../log";
import type { Player } from "../../net/player";
import type { Mind } from "../mind";
import { UplinkPurchaseLog } from "./purchase_log";
import { getUplinkItems, UplinkGameMode, type UplinkItem, type UplinkItemList } from "./uplink_items";
import { SSblackbox, FeedbackType } from "../blackbox";
import { Multitool } from "../items/multitool";

const e = escapeHtml;
/** PEN_ROTATIONS: how many turns of the head the pen code is */
const PEN_ROTATIONS = 2;
/** MIN_FREQ and MAX_FREQ */
const MIN_FREQ = 1441;
const MAX_FREQ = 1489;
const UPLINK_WINDOW = "uplink";

/** A PDA code, a radio frequency or a pen's rotations */
export type UplinkCode = string | number | number[];

/** The actions the uplink window sends */
enum UplinkAction {
  Buy = "buy",
  Lock = "lock",
  Select = "select",
}

/** GLOB.uplinks */
const uplinks = new Set<Uplink>();
const uplinkByItem = new WeakMap<Item, Uplink>();

/** GetComponent(/datum/component/uplink) */
export function uplinkOf(item: Item): Uplink | null {
  return uplinkByItem.get(item) ?? null;
}

/** sanitize_frequency(): odd, and within the radio band */
function sanitizeFrequency(frequency: number): number {
  let f = Math.round(Math.max(MIN_FREQ, Math.min(MAX_FREQ, frequency)));
  if (f % 2 === 0) f += 1;
  return f;
}

/** format_frequency() */
function formatFrequency(frequency: number): string {
  return `${Math.floor(frequency / 10)}.${frequency % 10}`;
}

function sameCode(a: UplinkCode | null, b: UplinkCode | null): boolean {
  if (a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);
  return a === b;
}

/** The options the original passed to AddComponent(/datum/component/uplink, ...) */
export interface UplinkOptions {
  owner?: string | null;
  lockable?: boolean;
  enabled?: boolean;
  gamemode?: string | null;
  startingTc?: number;
}

/** /datum/component/uplink */
export class Uplink implements PdaAttachment, RadioAttachment, PenAttachment {
  name = "syndicate uplink";
  active = false;
  lockable = true;
  locked = true;
  allowRestricted = true;
  telecrystals: number;
  selectedCat: string | null = null;
  owner: string | null = null;
  gamemode: string | null = null;
  purchaseLog: UplinkPurchaseLog | null = null;
  uplinkItems: UplinkItemList;
  /** The PDA's own telecrystals, hidden while a F.R.A.M.E. cartridge's uplink is in use */
  hiddenCrystals = 0;
  unlockNote = "";
  unlockCode: UplinkCode | null = null;
  failsafeCode: UplinkCode | null = null;
  private readonly previousAttempts: number[] = [];

  constructor(
    readonly parent: Item,
    { owner = null, lockable = true, enabled = false, gamemode = null, startingTc = 20 }: UplinkOptions = {},
  ) {
    this.uplinkItems = getUplinkItems(gamemode, true, this.allowRestricted);
    if (owner) {
      this.owner = owner;
      this.purchaseLog = UplinkPurchaseLog.forKey(owner);
    }
    this.lockable = lockable;
    this.active = enabled;
    this.gamemode = gamemode;
    this.telecrystals = startingTc;
    if (!lockable) {
      this.active = true;
      this.locked = false;
    }
  }

  /** InheritComponent(): a second uplink on the same item adds to the first */
  inheritFrom(U: Uplink): void {
    this.lockable ||= U.lockable;
    this.active ||= U.active;
    this.gamemode ??= U.gamemode;
    this.telecrystals += U.telecrystals;
    if (this.purchaseLog && U.purchaseLog) this.purchaseLog.mergeWith(U.purchaseLog);
  }

  /** Destroy() */
  remove(): void {
    uplinks.delete(this);
    uplinkByItem.delete(this.parent);
    const index = this.parent.attachments.indexOf(this);
    if (index >= 0) this.parent.attachments.splice(index, 1);
  }

  /** LoadTC() */
  loadTc(user: Mob, TC: Telecrystal, silent = false): void {
    if (!silent) user.toChat(`<span class='notice'>You slot ${e(TC.name)} into ${e(this.parent.name)} and charge its internal uplink.</span>`);
    const amount = TC.amount;
    this.telecrystals += amount;
    TC.use(amount);
  }

  /** set_gamemode() */
  setGamemode(gamemode: string | null): void {
    this.gamemode = gamemode;
    this.uplinkItems = getUplinkItems(gamemode, true, this.allowRestricted);
  }

  /** OnAttackBy(): telecrystals charge it, and refundable purchases go back for their price */
  attackBy(I: Item, user: Mob): boolean {
    // No hitting everyone and everything just to try to slot telecrystals in
    if (!this.active) return false;
    if (I instanceof Telecrystal) this.loadTc(user, I);
    for (const category of this.uplinkItems.values()) {
      for (const UI of category.values()) {
        const path = UI.refundPath ?? UI.item;
        const cost = UI.refundAmount || UI.cost;
        if (I.type === path && UI.refundable) {
          this.telecrystals += cost;
          if (this.purchaseLog) this.purchaseLog.totalSpent -= cost;
          user.toChat(`<span class='notice'>${e(I.name)} refunded.</span>`);
          I.qdel();
          return true;
        }
      }
    }
    return I.destroyed;
  }

  /** COMSIG_ITEM_ATTACK_SELF: an unlocked uplink opens instead of the PDA or the radio */
  attackSelf(user: Mob): boolean {
    return this.interact(user);
  }

  /** interact(): true when the uplink was unlocked and took over the click */
  interact(user: Mob | null): boolean {
    if (this.locked) return false;
    this.active = true;
    if (user) this.uiInteract(user);
    return true;
  }

  /** ui_interact() */
  uiInteract(user: Mob): void {
    this.active = true;
    const p = user.client;
    if (!p) return;
    openUplinks.set(p, this);
    p.openWindow({ id: UPLINK_WINDOW, kind: UPLINK_WINDOW, title: this.name, width: 450, height: 750, data: this.uiData(user) });
  }

  /** ui_data(): the categories, and the items of the one selected that this user can buy */
  uiData(user: Mob) {
    const role = user.mind?.assignedRole ?? null;
    const speciesId = user instanceof Human ? user.speciesId : null;
    const categories: { name: string; items: { name: string; cost: number; desc: string }[] | null }[] = [];
    for (const [name, category] of this.uplinkItems) {
      if (name !== this.selectedCat) {
        categories.push({ name, items: null });
        continue;
      }
      const items: { name: string; cost: number; desc: string }[] = [];
      for (const I of category.values()) {
        if (I.limitedStock === 0) continue;
        if (I.restrictedRoles.length && !I.restrictedRoles.includes(role ?? "")) continue;
        if (I.restrictedSpecies && user instanceof Human && !I.restrictedSpecies.includes(speciesId ?? "")) continue;
        items.push({ name: I.name, cost: I.cost, desc: I.desc });
      }
      categories.push({ name, items });
    }
    return { telecrystals: this.telecrystals, lockable: this.lockable, categories };
  }

  /** ui_act() */
  uiAct(user: Mob, action: string, params: Record<string, unknown>): void {
    if (!this.active) return;
    switch (action) {
      case UplinkAction.Buy: {
        const wanted = String(params.item ?? "");
        for (const category of this.uplinkItems.values()) {
          const I = category.get(wanted);
          if (!I) continue;
          this.makePurchase(user, I);
          break;
        }
        break;
      }
      case UplinkAction.Lock:
        this.active = false;
        this.locked = true;
        this.telecrystals += this.hiddenCrystals;
        this.hiddenCrystals = 0;
        closeUplinkWindows(this);
        return;
      case UplinkAction.Select:
        this.selectedCat = String(params.category ?? "");
        break;
    }
    user.client?.updateWindow(UPLINK_WINDOW, this.uiData(user));
  }

  /** MakePurchase() */
  makePurchase(user: Mob, U: UplinkItem): boolean {
    if (!user || user.incapacitated()) return false;
    if (this.telecrystals < U.cost || U.limitedStock === 0) return false;
    this.telecrystals -= U.cost;
    U.purchase(user, this);
    if (U.limitedStock > 0) U.limitedStock -= 1;
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "traitor_uplink_items_bought", 1, [U.initialName, String(U.cost)]);
    log(LogCategory.Game, `${user.userkey} bought ${U.initialName} for ${U.cost} TC`);
    return true;
  }

  // ---- implants ----

  /** implant_activation() */
  implantActivated(implantee: Mob | null): void {
    this.locked = false;
    this.interact(implantee);
  }

  /** implanting(): the uplink belongs to whoever implants it */
  implanting(user: Mob | null): void {
    if (user?.userkey) this.owner = user.userkey;
  }

  /** new_implant(): a second uplink implant pours its telecrystals into the one already there */
  absorbImplant(other: Uplink): void {
    this.telecrystals += other.telecrystals;
  }

  // ---- PDAs ----

  /** new_ringtone() */
  ringtoneChanged(user: Mob, ringtone: string): boolean {
    const typed = ringtone.trim().toLowerCase();
    if (typeof this.unlockCode !== "string" || typed !== this.unlockCode.trim().toLowerCase()) {
      if (typeof this.failsafeCode === "string" && typed === this.failsafeCode.trim().toLowerCase()) {
        this.failsafe();
        return true;
      }
      return false;
    }
    this.locked = false;
    this.interact(user);
    user.toChat("The PDA softly beeps.");
    return true;
  }

  /** check_detonate() */
  blocksDetonation(): boolean {
    return true;
  }

  // ---- radios ----

  /** new_frequency() */
  frequencyChanged(frequency: number): void {
    if (frequency !== this.unlockCode) {
      if (frequency === this.failsafeCode) this.failsafe();
      return;
    }
    this.locked = false;
    const holder = this.parent.holder;
    if (holder) this.interact(holder);
  }

  // ---- pens ----

  /** pen_rotation(): the last two rotations are the code */
  penRotated(degrees: number, user: Mob): void {
    this.previousAttempts.push(degrees);
    if (this.previousAttempts.length > PEN_ROTATIONS) this.previousAttempts.shift();
    if (sameCode(this.previousAttempts, this.unlockCode)) {
      this.locked = false;
      this.previousAttempts.length = 0;
      if (this.parent instanceof Pen) this.parent.degrees = 0;
      this.interact(user);
      user.toChat("<span class='warning'>Your pen makes a clicking noise, before quickly rotating back to 0 degrees!</span>");
    } else if (sameCode(this.previousAttempts, this.failsafeCode)) this.failsafe();
  }

  /** setup_unlock_code() */
  setupUnlockCode(): void {
    this.unlockCode = this.generateCode();
    const P = this.parent;
    if (isPda(P)) this.unlockNote = `<B>Uplink Passcode:</B> ${e(String(this.unlockCode))} (${e(P.name)}).`;
    else if (P instanceof Radio) this.unlockNote = `<B>Radio Frequency:</B> ${formatFrequency(this.unlockCode as number)} (${e(P.name)}).`;
    else if (P instanceof Pen) this.unlockNote = `<B>Uplink Degrees:</B> ${this.describeCode(this.unlockCode)} (${e(P.name)}).`;
  }

  /** generate_code() */
  generateCode(): UplinkCode | null {
    if (isPda(this.parent)) return `${rand(100, 999)} ${pick(stringsFile("phonetic_alphabet.txt"))}`;
    if (this.parent instanceof Radio) return sanitizeFrequency(rand(MIN_FREQ, MAX_FREQ));
    if (this.parent instanceof Pen) return Array.from({ length: PEN_ROTATIONS }, () => rand(1, 360));
    return null;
  }

  /** How a code is told to its owner */
  describeCode(code: UplinkCode | null): string {
    if (Array.isArray(code)) return englishList(code.map(String));
    if (typeof code === "number" && this.parent instanceof Radio) return formatFrequency(code);
    return e(String(code ?? ""));
  }

  /** failsafe(): the uplink blows up */
  failsafe(): void {
    const T = this.parent.getTurf();
    if (!T) return;
    explosion(T, 1, 2, 3);
    this.parent.qdel();
  }
}

/** AddComponent(/datum/component/uplink, ...): a second uplink on an item merges into the first */
export function addUplink(item: Item, options: UplinkOptions = {}): Uplink {
  const fresh = new Uplink(item, options);
  const existing = uplinkByItem.get(item);
  if (existing) {
    existing.inheritFrom(fresh);
    return existing;
  }
  uplinks.add(fresh);
  uplinkByItem.set(item, fresh);
  item.attachments.push(fresh);
  return fresh;
}

/** mind.find_syndicate_uplink(): the first uplink anywhere on the mind's body */
export function findSyndicateUplink(mind: Mind): Uplink | null {
  const current = mind.current;
  if (!current) return null;
  for (const A of current.getAllContents()) {
    const U = A instanceof Item ? uplinkByItem.get(A) : undefined;
    if (U) return U;
  }
  return null;
}

/** mind.take_uplink() */
export function takeUplink(mind: Mind): void {
  findSyndicateUplink(mind)?.remove();
}

/** mind.remove_antag_equip(): the uplinks on the body forget their codes */
export function removeAntagEquip(mind: Mind): void {
  if (!mind.current) return;
  for (const A of mind.current.getAllContents()) {
    const U = A instanceof Item ? uplinkByItem.get(A) : undefined;
    if (U) U.unlockCode = null;
  }
}


// ---- the window ----

/** The uplink each player has open */
const openUplinks = new WeakMap<Player, Uplink>();

/** SStgui.close_uis(src) */
function closeUplinkWindows(U: Uplink): void {
  for (const p of world.players) {
    if (openUplinks.get(p) !== U) continue;
    openUplinks.delete(p);
    p.closeWindow(UPLINK_WINDOW);
  }
}

/** inventory_state: the uplink has to be on the user, an implant counting */
function canUseUplink(user: Mob, U: Uplink): boolean {
  if (U.parent.destroyed || user.incapacitated()) return false;
  for (let A: Atom | null = U.parent.loc; A; A = A.loc) if (A === user) return true;
  return false;
}

registerUI(UPLINK_WINDOW, (p, action, params) => {
  const U = openUplinks.get(p);
  const user = p.mob;
  if (!U || !user || !canUseUplink(user, U)) return;
  U.uiAct(user, action, params);
});

// ---- the telecrystal ----

/** /obj/item/stack/telecrystal */
export class Telecrystal extends Stack {
  override type = "/obj/item/stack/telecrystal";

  /** attack(): pressed onto yourself, it charges an uplink implant */
  override attack(target: Mob, user: Mob): void {
    if (target !== user) {
      super.attack(target, user);
      return;
    }
    for (const I of target.contents) {
      if (!(I instanceof Item) || !I.isType("/obj/item/implant/uplink")) continue;
      const U = uplinkByItem.get(I);
      if (!U) continue;
      U.telecrystals += this.amount;
      this.use(this.amount);
      user.toChat("<span class='notice'>You press the telecrystals onto yourself and charge your hidden uplink.</span>");
    }
  }

  /** afterattack(): a F.R.A.M.E. cartridge carries them to the next uplink it makes */
  override afterAttack(I: Atom, user: Mob): void {
    if (!(I instanceof Item) || !I.isType("/obj/item/cartridge/virus/frame")) return;
    const cart = I as Item & { charges: number; telecrystals: number };
    if (!cart.charges) {
      user.toChat(`<span class='notice'>${e(cart.name)} is out of charges, it's refusing to accept ${e(this.name)}.</span>`);
      return;
    }
    cart.telecrystals += this.amount;
    user.toChat(`<span class='notice'>You slot ${e(this.name)} into ${e(cart.name)}.  The next time it's used, it will also give telecrystals.</span>`);
    this.use(this.amount);
  }
}
registerType("/obj/item/stack/telecrystal", Telecrystal);

// ---- the uplink devices ----

/** The starting telecrystals and uplink settings of each preset device */
interface UplinkDeviceSpec {
  startingTc: number;
  lockable: boolean;
  enabled: boolean;
  gamemode?: string;
  name?: string;
  allowRestricted?: boolean;
}
const UPLINK_DEVICES = new Map<string, UplinkDeviceSpec>([
  ["/obj/item/uplink", { startingTc: 20, lockable: false, enabled: true }],
  ["/obj/item/uplink/debug", { startingTc: 9000, lockable: false, enabled: true, name: "debug uplink" }],
  ["/obj/item/uplink/nuclear", { startingTc: 20, lockable: false, enabled: true, gamemode: UplinkGameMode.Nuclear }],
  ["/obj/item/uplink/nuclear/debug", { startingTc: 9000, lockable: false, enabled: true, gamemode: UplinkGameMode.Nuclear, name: "debug nuclear uplink" }],
  ["/obj/item/uplink/nuclear_restricted", { startingTc: 20, lockable: false, enabled: true, gamemode: UplinkGameMode.Nuclear, allowRestricted: false }],
  ["/obj/item/uplink/clownop", { startingTc: 20, lockable: false, enabled: true, gamemode: UplinkGameMode.ClownOps }],
  ["/obj/item/uplink/old", { startingTc: 10, lockable: false, enabled: true, name: "dusty radio" }],
  ["/obj/item/multitool/uplink", { startingTc: 20, lockable: false, enabled: true }],
  ["/obj/item/pen/uplink", { startingTc: 20, lockable: true, enabled: false }],
]);

/** The preset spec for this device, from its own path or the closest parent with one */
function deviceSpec(type: string): UplinkDeviceSpec | null {
  for (let path = type; path.includes("/"); path = path.slice(0, path.lastIndexOf("/"))) {
    const spec = UPLINK_DEVICES.get(path);
    if (spec) return spec;
  }
  return null;
}

/** Initialize() of the uplink devices: the uplink, set for its game mode */
function equipDeviceUplink(item: Item): void {
  const spec = deviceSpec(item.type);
  if (!spec) return;
  const U = addUplink(item, { lockable: spec.lockable, enabled: spec.enabled, startingTc: spec.startingTc });
  if (spec.allowRestricted === false) U.allowRestricted = false;
  if (spec.gamemode || spec.allowRestricted === false) U.setGamemode(spec.gamemode ?? null);
  if (spec.name) U.name = spec.name;
}

/** new uplink_type(loc, owner, tc_amount): a preset uplink device for this owner with these telecrystals */
export function spawnUplinkDevice(path: string, holder: Mob, owner: string | null, telecrystals: number): Item {
  const device = world.spawn<Item>(path, holder.getTurf());
  const U = uplinkByItem.get(device) ?? addUplink(device, { lockable: false, enabled: true });
  U.telecrystals = telecrystals;
  if (owner) {
    U.owner = owner;
    U.purchaseLog = UplinkPurchaseLog.forKey(owner);
  }
  return device;
}

/** /obj/item/uplink: a radio-like uplink, so nuclear operatives don't get the radio menu with it */
class UplinkDevice extends Item {
  override type = "/obj/item/uplink";

  override initialize(): void {
    super.initialize();
    equipDeviceUplink(this);
  }
}
registerType("/obj/item/uplink", UplinkDevice);

/** /obj/item/pen/uplink */
class UplinkPen extends Pen {
  override type = "/obj/item/pen/uplink";

  override initialize(): void {
    super.initialize();
    equipDeviceUplink(this);
  }
}
registerType("/obj/item/pen/uplink", UplinkPen);

/** /obj/item/multitool/uplink: a multitool with the uplink inside */
class UplinkMultitool extends Multitool {
  override type = "/obj/item/multitool/uplink";

  override initialize(): void {
    super.initialize();
    equipDeviceUplink(this);
  }
}
registerType("/obj/item/multitool/uplink", UplinkMultitool);
