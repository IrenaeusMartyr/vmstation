// backpack.dm's bag of holding: what goes into the singularity tears it open
import { registerType } from "../../engine/registry";
import { explosion } from "../explosion";
import { Storage } from "./storage";

/** /obj/item/storage/backpack/holding */
export class BagOfHolding extends Storage {
  /** singularity_act(): it goes off, and is not itself eaten */
  override singularityAct(currentSize = 0): number {
    const dist = Math.max(currentSize - 2, 1);
    explosion(this.loc, dist, dist * 2, dist * 4);
    return 0;
  }
}

registerType("/obj/item/storage/backpack/holding", BagOfHolding);
