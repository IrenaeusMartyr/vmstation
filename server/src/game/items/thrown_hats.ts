// clothing/head/throw_impact() (clothing/head/_head.dm): a hat thrown at someone's head knocks off what they wear there
// and lands on it, unless either hat is made to prevent that.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { ThrownThing } from "../../engine/movable";
import { NODROP } from "../../engine/mob";
import { Carbon } from "../mobs/human";
import { Cyborg, isBlacklistedBorgHat } from "../mobs/silicon";
import { Clothing, ClothingFlag } from "./items";

function landOnHead(hat: Clothing, C: Carbon): void {
  const worn = C.slots.head;
  if (worn) {
    const snug = worn instanceof Clothing && worn.isType("/obj/item/clothing/head") && worn.clothingFlags & ClothingFlag.SnugFit;
    if (worn.itemFlags & NODROP || snug) {
      C.visibleMessage(`<span class='warning'>${e(hat.name)} bounces off ${e(C.name)}'s ${e(worn.name)}!</span>`, `<span class='warning'>${e(hat.name)} bounces off your ${e(worn.name)}, falling to the floor.</span>`);
      return;
    }
    if (C.dropItemToGround(worn)) {
      C.visibleMessage(`<span class='warning'>${e(hat.name)} knocks ${e(worn.name)} off ${e(C.name)}'s head!</span>`, `<span class='warning'>${e(worn.name)} is suddenly knocked off your head by ${e(hat.name)}!</span>`);
    }
  }
  if (C.equipToSlot(hat, "head")) C.visibleMessage(`<span class='notice'>${e(hat.name)} lands neatly on ${e(C.name)}'s head!</span>`, `<span class='notice'>${e(hat.name)} lands perfectly onto your head!</span>`);
}

Clothing.hatLanded = (hat: Clothing, hit: Atom, TT: ThrownThing | null): void => {
  if (hat.destroyed || TT?.targetZone !== "head" || hat.clothingFlags & ClothingFlag.AntiTinfoilManeuver) return;
  // Nothing stuffed with a bomb
  if (hat.contents.length) return;
  if (hit instanceof Carbon) landOnHead(hat, hit);
  else if (hit instanceof Cyborg) {
    if (isBlacklistedBorgHat(hat)) {
      hit.visibleMessage(`<span class='warning'>${e(hat.name)} bounces off ${e(hit.name)}!</span>`, `<span class='warning'>${e(hat.name)} bounces off you, falling to the floor.</span>`);
      return;
    }
    hit.visibleMessage(`<span class='notice'>${e(hat.name)} lands neatly on top of ${e(hit.name)}</span>`, `<span class='notice'>${e(hat.name)} lands perfectly on top of you.</span>`);
    hit.placeOnHead(hat);
  }
};
