// /datum/supply_order (modules/cargo/order.dm): one order of a supply pack, numbered from SSshuttle's order count. It
// prints its requisition form, and packs its crate with a shipping manifest; a crate of grouped small items gets one
// manifest for all its orders
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Paper } from "../items/paperwork";
import type { Account } from "../economy";
import { ACCESS_NAMES } from "../access";
import { commandName, newStationName, stationName } from "../station_name";
import { ManifestError, type Manifest } from "./exports";
import type { Crate } from "../objects/crates";
import type { SupplyPack } from "./packs";
import { cargo } from "./cargo";
import { pick, prob } from "../util";

export class SupplyOrder {
  /** A number, or the order numbers of a grouped crate */
  readonly id: number;

  constructor(
    readonly pack: SupplyPack,
    readonly orderer: string | null,
    readonly ordererRank: string,
    readonly ordererUserkey: string | null,
    readonly reason: string,
    readonly payingAccount: Account | null = null,
  ) {
    this.id = cargo.ordernum++;
  }

  /** generateRequisition(): the form printed where the order was placed */
  generateRequisition(T: Turf | null): Paper {
    const P = world.spawn<Paper>("/obj/item/paper", T);
    P.name = `requisition form - #${this.id} (${this.pack.name})`;
    const lines = [
      `## ${stationName()} Supply Requisition`,
      "---",
      `Order #${this.id}`,
      `Item: ${this.pack.name}`,
      `Access Restrictions: ${ACCESS_NAMES[this.pack.access] ?? ""}`,
      `Requested by: ${this.orderer ?? ""}`,
    ];
    if (this.payingAccount) lines.push(`Paid by: ${this.payingAccount.holder}`);
    lines.push(`Rank: ${this.ordererRank}`, `Comment: ${this.reason}`);
    P.info += lines.join("\n");
    P.updateIcon();
    return P;
  }

  /** generate(): the pack's crate, with its manifest, in or on whatever it's given */
  generate(A: Atom | null): Crate {
    const accountHolder = this.payingAccount ? this.payingAccount.holder : "Cargo";
    const C = this.pack.generate(A, this.payingAccount);
    generateManifest(C, this.id, accountHolder, this.pack);
    return C;
  }
}

/**
 * generateManifest(): what's in the crate, to be stamped and sent back. Some come with mistakes for cargo to catch: a
 * wrong station name, contents left off the list (or listed twice), or something lost on the way
 */
function generateManifest(C: Crate, id: number | string, owner: string, pack: SupplyPack | null): Manifest {
  const P = world.spawn<Manifest>("/obj/item/paper/fluff/jobs/cargo/manifest", C);
  P.orderId = typeof id === "number" ? id : 0;
  // The order's cost is never passed on
  P.orderCost = 0;
  const station = P.errors & ManifestError.Name ? newStationName() : stationName();
  P.name = `shipping manifest - ${pack ? `#${id} (${pack.name})` : "(Grouped Item Crate)"}`;
  const lines = [`## ${commandName()} Shipping Manifest`, "---"];
  if (owner && owner !== "Cargo") {
    lines.push(`Direct purchase from ${owner}`);
    P.name += ` - Purchased by ${owner}`;
  }
  lines.push(`Order${pack ? "" : "s"}: ${id}`, `Destination: ${station}`);
  if (pack) lines.push(`Item: ${pack.name}`);
  lines.push("Contents:");
  for (const AM of C.contents) {
    if (AM === P) continue;
    if (P.errors & ManifestError.Contents) {
      // Either left off, or listed twice
      if (prob(50)) lines.push(`- ${AM.name}`);
      else continue;
    }
    lines.push(`- ${AM.name}`);
  }
  lines.push("", "#### Stamp below to confirm receipt of goods:");
  P.info += lines.join("\n");

  if (P.errors & ManifestError.Item) {
    if (C.isType("/obj/structure/closet/crate/secure") || C.isType("/obj/structure/closet/crate/large")) P.errors &= ~ManifestError.Item;
    else {
      // The manifest is in the crate too, and can be what goes missing
      for (let lost = Math.max(Math.floor(C.contents.length / 10), 1); lost > 0; lost--) pick(C.contents).qdel();
    }
  }
  P.updateIcon();
  // A manifest that lost itself is gone
  if (P.destroyed) return P;
  P.forceMove(C);
  C.manifest = P;
  C.updateIcon();
  return P;
}

/** generateCombo(): a crate of small items, from all the orders it groups */
export function generateCombo(miscbox: Crate, miscOwn: string, miscContents: string[], ids: string): void {
  // The combo's own supply_order takes an order number, then shows the grouped ones instead
  cargo.ordernum++;
  for (const I of miscContents) world.spawn(I, miscbox);
  generateManifest(miscbox, ids, miscOwn, null);
}
