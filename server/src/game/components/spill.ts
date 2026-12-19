// The spill component (datums/components/spill.dm): something forced into a pocket that falls out when its wearer is
// knocked down. Yes, this exists purely for the spaghetti meme
import { world } from "../../engine/world";
import { Item, SLOT_POCKET } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Living } from "../mobs/living";
import { pick } from "../util";

class Spill {
  /** preexisting_item_flags */
  readonly preexistingItemFlags: number;
  /** Whose knockdowns it listens for, while it sits in their pocket */
  wearer: Mob | null = null;
  constructor(readonly parent: Item, readonly droptext: string[] | null, readonly dropsound: string[] | null) {
    this.preexistingItemFlags = parent.itemFlags;
    // ITEM_SLOT_POCKET is a slot flag, set here on the item flags
    parent.itemFlags |= SLOT_POCKET;
  }
}

const spills = new WeakMap<Item, Spill>();

/** AddComponent(/datum/component/spill, droptext, dropsound) */
export function addSpill(parent: Item, droptext: string | string[] | null, dropsound: string | string[] | null) {
  const asList = (v: string | string[] | null) => (v === null ? null : Array.isArray(v) ? v : [v]);
  spills.set(parent, new Spill(parent, asList(droptext), asList(dropsound)));
}

// equip_react(): in a pocket it listens for its wearer's knockdowns, anywhere else it stops
world.events.on("itemEquipped", (I: Item, equipper: Mob, slot: string) => {
  const S = spills.get(I);
  if (!S) return;
  S.wearer = slot === "l_store" || slot === "r_store" ? equipper : null;
});
// drop_react()
world.events.on("itemUnequipped", (I: Item) => {
  const S = spills.get(I);
  if (S) S.wearer = null;
});
// knockdown_react(): COMSIG_LIVING_STATUS_KNOCKDOWN
world.events.on("livingStatusKnockdown", (fool: Living) => {
  for (const I of fool.contents) {
    if (!(I instanceof Item)) continue;
    const S = spills.get(I);
    if (!S || S.wearer !== fool) continue;
    fool.dropItemToGround(I);
    if (S.droptext) fool.visibleMessage(S.droptext[0], S.droptext[1], S.droptext[2]);
    if (S.dropsound) I.playSound(pick(S.dropsound), 30);
  }
});
