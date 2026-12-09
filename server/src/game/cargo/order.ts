// /datum/supply_order (modules/cargo/order.dm): one order of a supply pack, numbered from the shuttle's order count,
// which can print its requisition form and pack its crate (with the shipping manifest) into anything
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Paper } from "../items/paperwork";
import type { Account } from "../economy";
import { ACCESS_NAMES } from "../access";
import { stationName } from "../station_name";
import { cargo, generatePackInto, type SupplyPack } from "./cargo";

export class SupplyOrder {
  readonly id: number;

  constructor(
    readonly pack: SupplyPack,
    readonly orderer: string | null,
    readonly ordererRank: string,
    readonly ordererCkey: string | null,
    readonly reason: string,
    readonly payingAccount: Account | null = null,
  ) {
    // SSshuttle.ordernum++
    this.id = cargo.nextId++;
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
      `Access Restrictions: ${this.pack.access === null ? "" : (ACCESS_NAMES[this.pack.access] ?? "")}`,
      `Requested by: ${this.orderer ?? ""}`,
    ];
    if (this.payingAccount) lines.push(`Paid by: ${this.payingAccount.holder}`);
    lines.push(`Rank: ${this.ordererRank}`, `Comment: ${this.reason}`);
    P.info += lines.join("\n");
    P.updateIcon();
    return P;
  }

  /** generate(): the pack's crate, with its manifest, in or on whatever it's given */
  generate(A: Atom): Atom {
    return generatePackInto(this.pack, A, String(this.id));
  }
}
