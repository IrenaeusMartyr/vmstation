// Space cash (game/objects/items/stacks/cash.dm): bills in stacks, each kind with its value, the description giving
// what the stack is worth
import { registerType } from "../../engine/registry";
import { Stack } from "./items";

/** /obj/item/stack/spacecash */
export class SpaceCash extends Stack {
  override type = "/obj/item/stack/spacecash";
  value = 0;
  override initialize() {
    super.initialize();
    this.updateDesc();
  }
  /** update_desc() */
  updateDesc() {
    const totalWorth = this.getItemCreditValue();
    this.desc = `It's worth ${totalWorth} credit${totalWorth > 1 ? "s" : ""}`;
  }
  /** get_item_credit_value() */
  override getItemCreditValue(): number {
    return this.amount * this.value;
  }
  override merge(S: Stack): number {
    const moved = super.merge(S);
    this.updateDesc();
    return moved;
  }
  override use(used: number, transfer = false, check = true): boolean {
    const spent = super.use(used, transfer, check);
    this.updateDesc();
    return spent;
  }
}

registerType("/obj/item/stack/spacecash", SpaceCash);
