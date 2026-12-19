// The hoods and helmets that live in a suit (suits/toggles.dm): raised onto the wearer's head, and put away again
import { escapeHtml } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Human } from "../mobs/human";

const e = escapeHtml;

/** Put a part (hood, helmet) on the wearer's head, or say why not */
export function raiseOntoHead(h: Human, part: Item, suit: Item, what: string): boolean {
  if (h.slots.wear_suit !== suit) return h.toChat(`<span class='warning'>You must be wearing ${e(suit.name)} to ${what}!</span>`), false;
  if (h.slots.head) return h.toChat("<span class='warning'>You're already wearing something on your head!</span>"), false;
  return h.equipToSlot(part, "head", true) && (h.slots.head as Item | null) === part;
}
/** Back into its suit, off whoever has it on */
export function stowPart(part: Item, suit: Item) {
  const holder = part.loc;
  if (holder instanceof Human) holder.unequip(part);
  part.forceMove(suit);
}
