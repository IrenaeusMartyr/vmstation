// What an uplink sells, ported from modules/uplink/uplink_items.dm. Each /datum/uplink_item in the typetree becomes
// an UplinkItem; the few with their own purchase rules (the surplus crates, the random item, the failsafe code, the
// double-bladed sword's discount) are subclasses.
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { resolvedVars, subtypesOf, typeExists } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Human } from "../mobs/human";
import { joinedPlayerCount } from "../gamemodes/round_state";
import { pick, pickNTake, pickWeight, prob } from "../util";
import type { Uplink } from "./uplink";
import { SSblackbox, FeedbackType } from "../blackbox";
import { escapeHtml } from "../../engine/atom";

/** The game modes the uplink stock depends on */
export enum UplinkGameMode {
  Nuclear = "/datum/game_mode/nuclear",
  ClownOps = "/datum/game_mode/nuclear/clown_ops",
}

/** The categories the discounts are put in */
enum SaleCategory {
  Discounted = "Discounted Gear",
  TeamDiscounted = "Discounted Team Gear",
  TeamLimited = "Limited Stock Team Gear",
}

/** A category's items by name, the shape of the original's uplink_items[category] */
export type UplinkCategory = Map<string, UplinkItem>;
/** Every category's items, in the order they were first seen */
export type UplinkItemList = Map<string, UplinkCategory>;

/** A path var of the typetree: either the path itself or the {$type} it was saved as */
function pathVar(value: unknown): string | null {
  const path = (value as { $type?: unknown } | null)?.$type ?? value;
  return typeof path === "string" && path ? path : null;
}

function pathList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(pathVar).filter((path): path is string => !!path) : [];
}

/** Joins the original's backslash-continued description lines the way the compiler did */
function joinContinuedLines(text: string): string {
  return text.replace(/\s*\t+/g, " ").replace(/ {2,}/g, " ").trim();
}

/** /datum/uplink_item */
export class UplinkItem {
  readonly type: string;
  name = "item name";
  category = "item category";
  desc = "item description";
  /** Path to the item to spawn */
  item: string | null = null;
  /** Alternative path for refunds, in case the item purchased isn't what is actually refunded (holoparasites) */
  refundPath: string | null = null;
  cost = 0;
  /** The cost before any discount */
  readonly initialCost: number;
  readonly initialName: string;
  /** A refund amount when there's a TC penalty for refunding */
  refundAmount = 0;
  refundable = false;
  /** Chance of being included in the surplus crate */
  surplus = 100;
  cantDiscount = false;
  /** Above zero limits how many times this can be bought from one uplink; -1 is unlimited */
  limitedStock = -1;
  includeModes: string[] = [];
  excludeModes: string[] = [];
  /** Jobs this item is only available to */
  restrictedRoles: string[] = [];
  /** The minimum crew size needed for this item to be added to uplinks */
  playerMinimum = 0;
  /** Visible in the purchase log */
  purchaseLogVis = true;
  /** Left out of the restricted uplinks of VR and events */
  restricted = false;
  /** Species ids this item is limited to */
  restrictedSpecies: string[] | null = null;
  /** Can be deconstructed to unlock certain techweb nodes */
  illegalTech = true;

  constructor(type: string) {
    this.type = type;
    const v = resolvedVars(type);
    if (typeof v.name === "string") this.name = v.name;
    if (typeof v.category === "string") this.category = v.category;
    if (typeof v.desc === "string") this.desc = joinContinuedLines(v.desc);
    this.item = pathVar(v.item);
    this.refundPath = pathVar(v.refundPath);
    this.cost = Number(v.cost ?? 0);
    this.refundAmount = Number(v.refundAmount ?? 0);
    this.refundable = !!v.refundable;
    this.surplus = Number(v.surplus ?? 100);
    this.cantDiscount = !!v.cantDiscount;
    this.limitedStock = Number(v.limitedStock ?? -1);
    this.includeModes = pathList(v.includeModes);
    this.excludeModes = pathList(v.excludeModes);
    this.restrictedRoles = Array.isArray(v.restrictedRoles) ? v.restrictedRoles.map(String) : [];
    this.playerMinimum = Number(v.playerMinimum ?? 0);
    this.purchaseLogVis = v.purchaseLogVis !== false;
    this.restricted = !!v.restricted;
    this.restrictedSpecies = Array.isArray(v.restrictedSpecies) ? v.restrictedSpecies.map(String) : null;
    this.illegalTech = v.illegalTech !== false;
    this.initialCost = this.cost;
    this.initialName = this.name;
  }

  /** get_discount() */
  getDiscount(): number {
    return Number(pickWeight({ "0.75": 4, "0.5": 2, "0.25": 1 }));
  }

  /** purchase() */
  purchase(user: Mob, U: Uplink): void {
    const A = this.spawnItem(this.item, user, U);
    if (A && this.purchaseLogVis) U.purchaseLog?.logPurchase(A, this, this.cost);
  }

  /** spawn_item(): into the buyer's hands if they're human, otherwise onto the floor */
  spawnItem(spawnPath: string | null, user: Mob, _U: Uplink): Atom | null {
    if (!spawnPath || !typeExists(spawnPath)) return null;
    const A = world.spawn<Atom>(spawnPath, user.getTurf());
    if (user instanceof Human && A instanceof Item && user.putInHands(A)) {
      user.toChat(`${escapeHtml(A.name)} materializes into your hands!`);
      return A;
    }
    user.toChat(`${escapeHtml(A.name)} materializes onto the floor.`);
    return A;
  }
}

/** /datum/uplink_item/dangerous/doublesword: smaller discounts */
class DoubleSwordItem extends UplinkItem {
  override getDiscount(): number {
    return Number(pickWeight({ "0.8": 4, "0.65": 2, "0.5": 1 }));
  }
}

/** /datum/uplink_item/bundles_TC/surplus: a crate of random stock worth more than it costs */
class SurplusCrateItem extends UplinkItem {
  /** starting_crate_value */
  private readonly startingCrateValue: number;

  constructor(type: string) {
    super(type);
    this.startingCrateValue = Number(resolvedVars(type).startingCrateValue ?? 50);
  }

  override purchase(user: Mob, U: Uplink): void {
    const stock = [...getUplinkItems(currentModeType(), false).values()].map((category) => [...category.values()]).filter((category) => category.length);
    let crateValue = this.startingCrateValue;
    const C = this.spawnItem("/obj/structure/closet/crate", user, U);
    if (!C) return;
    U.purchaseLog?.logPurchase(C, this, this.cost);
    // The original draws until the value is spent; stock too dear to ever fit ends the draw instead of hanging
    const cheapest = Math.min(...stock.flat().filter((I) => I.surplus && I.item).map((I) => I.cost));
    while (crateValue && crateValue >= cheapest) {
      const I = pick(pick(stock));
      if (!I.surplus || prob(100 - I.surplus)) continue;
      if (crateValue < I.cost || !I.item || !typeExists(I.item)) continue;
      crateValue -= I.cost;
      const goods = world.spawn<Atom>(I.item, C);
      U.purchaseLog?.logPurchase(goods, I, 0);
    }
  }
}

/** /datum/uplink_item/bundles_TC/random: buys something affordable at random */
class RandomItem extends UplinkItem {
  override purchase(user: Mob, U: Uplink): void {
    const possibleItems: UplinkItem[] = [];
    for (const category of U.uplinkItems.values()) {
      for (const I of category.values()) {
        if (I === this || !I.item) continue;
        if (U.telecrystals < I.cost) continue;
        if (I.limitedStock === 0) continue;
        possibleItems.push(I);
      }
    }
    if (!possibleItems.length) return;
    const I = pick(possibleItems);
    SSblackbox.recordFeedback(FeedbackType.Tally, "traitor_random_uplink_items_gotten", 1, I.initialName);
    U.makePurchase(user, I);
  }
}

/** /datum/uplink_item/device_tools/failsafe: a code that blows the uplink up */
class FailsafeCodeItem extends UplinkItem {
  override spawnItem(_spawnPath: string | null, user: Mob, U: Uplink): Atom | null {
    U.failsafeCode = U.generateCode();
    const code = U.describeCode(U.failsafeCode);
    user.toChat(`<span class='warning'>The new failsafe code for this uplink is now : ${code}.</span>`);
    user.mind?.storeMemory(`Failsafe code for ${U.parent.name} : ${code}`);
    // The uplink itself stands in for the purchase in the log
    return U.parent;
  }
}

/** The uplink items with rules of their own */
const SPECIAL_ITEMS = new Map<string, new (type: string) => UplinkItem>([
  ["/datum/uplink_item/dangerous/doublesword", DoubleSwordItem],
  ["/datum/uplink_item/bundles_TC/surplus", SurplusCrateItem],
  ["/datum/uplink_item/bundles_TC/random", RandomItem],
  ["/datum/uplink_item/device_tools/failsafe", FailsafeCodeItem],
]);

/** new path: the special class of the item or its closest special ancestor */
export function createUplinkItem(type: string): UplinkItem {
  for (let path: string | null = type; path; path = path.slice(0, path.lastIndexOf("/")) || null) {
    const special = SPECIAL_ITEMS.get(path);
    if (special) return new special(type);
    if (path === "/datum/uplink_item") break;
  }
  return new UplinkItem(type);
}

/** GLOB.uplink_items */
let uplinkItemTypes: string[] | null = null;
function allUplinkItemTypes(): string[] {
  uplinkItemTypes ??= subtypesOf("/datum/uplink_item").filter((type) => type !== "/datum/uplink_item");
  return uplinkItemTypes;
}

/** The current round's game mode type, as the include and exclude lists name it */
let modeTypeSource: () => string | null = () => null;
export function setUplinkModeSource(source: () => string | null): void {
  modeTypeSource = source;
}
function currentModeType(): string | null {
  return modeTypeSource();
}

/** A nuclear team's shared discounts: every operative's uplink shows the same sale */
export interface DiscountTeam {
  teamDiscounts: Map<SaleCategory | string, UplinkCategory> | null;
}
let nuclearTeamSource: () => DiscountTeam | null = () => null;
export function setNuclearTeamSource(source: () => DiscountTeam | null): void {
  nuclearTeamSource = source;
}

/** get_uplink_items() */
export function getUplinkItems(gamemode: string | null = null, allowSales = true, allowRestricted = true): UplinkItemList {
  const filtered: UplinkItemList = new Map();
  const saleItems: UplinkItem[] = [];
  const modeNow = currentModeType();
  for (const path of allUplinkItemTypes()) {
    const I = createUplinkItem(path);
    if (!I.item) continue;
    if (I.includeModes.length) {
      if (!gamemode && modeNow && !I.includeModes.includes(modeNow)) continue;
      if (gamemode && !I.includeModes.includes(gamemode)) continue;
    }
    if (I.excludeModes.length) {
      if (!gamemode && modeNow && I.excludeModes.includes(modeNow)) continue;
      if (gamemode && I.excludeModes.includes(gamemode)) continue;
    }
    if (I.playerMinimum && I.playerMinimum > joinedPlayerCount()) continue;
    if (I.restricted && !allowRestricted) continue;
    let category = filtered.get(I.category);
    if (!category) filtered.set(I.category, (category = new Map()));
    category.set(I.name, I);
    if (I.limitedStock < 0 && !I.cantDiscount && I.item && I.cost > 1) saleItems.push(I);
  }
  if (!allowSales) return filtered;
  // The uplink code kind of needs a redesign: the team discounts are kept on the team
  const nuclearTeam = gamemode === UplinkGameMode.Nuclear ? nuclearTeamSource() : null;
  if (!nuclearTeam) createUplinkSales(3, SaleCategory.Discounted, 1, saleItems, filtered);
  else if (!nuclearTeam.teamDiscounts) {
    // Five unlimited stock discounts, and ten limited ones
    createUplinkSales(5, SaleCategory.TeamDiscounted, -1, saleItems, filtered);
    createUplinkSales(10, SaleCategory.TeamLimited, 1, saleItems, filtered);
    nuclearTeam.teamDiscounts = new Map([
      [SaleCategory.TeamDiscounted, filtered.get(SaleCategory.TeamDiscounted)!],
      [SaleCategory.TeamLimited, filtered.get(SaleCategory.TeamLimited)!],
    ]);
  } else {
    for (const category of nuclearTeam.teamDiscounts.values()) {
      for (const D of category.values()) {
        const original = createUplinkItem(D.type);
        const O = filtered.get(original.category)?.get(original.name);
        if (O) O.refundable = false;
      }
    }
    for (const [name, category] of nuclearTeam.teamDiscounts) filtered.set(name, category);
  }
  return filtered;
}

const SALE_DISCLAIMERS = [
  "Void where prohibited.",
  "Not recommended for children.",
  "Contains small parts.",
  "Check local laws for legality in region.",
  "Do not taunt.",
  "Not responsible for direct, indirect, incidental or consequential damages resulting from any defect, error or failure to perform.",
  "Keep away from fire or flames.",
  'Product is provided "as is" without any implied or expressed warranties.',
  "As seen on TV.",
  "For recreational use only.",
  "Use only as directed.",
  "16% sales tax will be charged for orders originating within Space Nebraska.",
];

/** create_uplink_sales() */
function createUplinkSales(num: number, categoryName: SaleCategory, limitedStock: number, saleItems: UplinkItem[], uplinkItems: UplinkItemList): void {
  if (num <= 0) return;
  let category = uplinkItems.get(categoryName);
  if (!category) uplinkItems.set(categoryName, (category = new Map()));
  for (let i = 0; i < num; i++) {
    const I = pickNTake(saleItems);
    if (!I) return;
    const A = createUplinkItem(I.type);
    let discount = A.getDiscount();
    A.limitedStock = limitedStock;
    // Buying the sale and refunding the original would be free telecrystals
    I.refundable = false;
    A.refundable = false;
    // Tough love for nuke ops
    if (A.cost >= 20) discount *= 0.5;
    A.category = categoryName;
    // round() with one argument rounds down
    A.cost = Math.max(Math.floor(A.cost * discount), 1);
    A.name += ` (${Math.floor(((A.initialCost - A.cost) / A.initialCost) * 100)}% off!)`;
    A.desc += ` Normally costs ${A.initialCost} TC. All sales final. ${pick(SALE_DISCLAIMERS)}`;
    A.item = I.item;
    category.set(A.name, A);
  }
}
