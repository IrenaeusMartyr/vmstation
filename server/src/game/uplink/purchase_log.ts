// What each key bought from their uplinks, ported from modules/uplink/uplink_purchase_log.dm. The round end
// report shows it.
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { UplinkItem } from "./uplink_items";

const e = escapeHtml;

/** /datum/uplink_purchase_entry */
interface PurchaseEntry {
  amountPurchased: number;
  path: string;
  desc: string;
  name: string;
  baseCost: number;
  spentCost: number;
}

/** GLOB.uplink_purchase_logs_by_key */
const purchaseLogsByKey = new Map<string, UplinkPurchaseLog>();

/** The purchase log of this key, if they ever had an uplink */
export function purchaseLogOf(key: string | null | undefined): UplinkPurchaseLog | null {
  return key ? purchaseLogsByKey.get(key) ?? null : null;
}

/** /datum/uplink_purchase_log */
export class UplinkPurchaseLog {
  readonly owner: string;
  /** Entries by hash_purchase() */
  private readonly purchaseLog = new Map<string, PurchaseEntry>();
  totalSpent = 0;

  constructor(owner: string) {
    this.owner = owner;
    const existing = purchaseLogsByKey.get(owner);
    if (existing) this.mergeWith(existing);
    purchaseLogsByKey.set(owner, this);
  }

  /** The log for this key: the one it already has, or a new one */
  static forKey(owner: string): UplinkPurchaseLog {
    return purchaseLogsByKey.get(owner) ?? new UplinkPurchaseLog(owner);
  }

  /** MergeWithAndDel(): the other log's purchases become this one's */
  mergeWith(other: UplinkPurchaseLog): boolean {
    if (other === this || other.owner !== this.owner) return false;
    for (const [hash, entry] of other.purchaseLog) {
      const mine = this.purchaseLog.get(hash);
      if (!mine) this.purchaseLog.set(hash, entry);
      else mine.amountPurchased += entry.amountPurchased;
    }
    if (purchaseLogsByKey.get(other.owner) === other) purchaseLogsByKey.delete(other.owner);
    return true;
  }

  /** generate_render(): each purchase, its price on hover */
  generateRender(showKey = true): string {
    let out = "";
    for (const entry of this.purchaseLog.values()) {
      const price = entry.spentCost ? `${entry.spentCost} TC` : `${entry.baseCost} TC (Surplus)`;
      const tooltip = `${entry.name} - ${price}: ${entry.desc}`;
      out += `<span class='tooltip_container' title='${e(tooltip)}'>[${e(entry.name)}${showKey ? `(${e(this.owner)})` : ""}${entry.amountPurchased > 1 ? ` x${entry.amountPurchased}` : ""}]</span>`;
    }
    return out;
  }

  /** LogPurchase() */
  logPurchase(A: Atom, uplinkItem: UplinkItem, spentCost: number): void {
    const hash = `${uplinkItem.type}|${uplinkItem.name}|${uplinkItem.cost}|${spentCost}`;
    let entry = this.purchaseLog.get(hash);
    if (!entry) {
      entry = { amountPurchased: 0, path: A.type, desc: uplinkItem.desc, name: uplinkItem.name, baseCost: uplinkItem.initialCost, spentCost };
      this.purchaseLog.set(hash, entry);
    }
    entry.amountPurchased++;
    this.totalSpent += spentCost;
  }

  /** The names of the things bought, for the shorter reports */
  purchasedNames(): string[] {
    return [...this.purchaseLog.values()].map((entry) => entry.name);
  }
}
