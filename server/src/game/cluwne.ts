// CLUWNE BANS (feature list). a cluwne-banned player is forced to be a cluwne for the length of the ban:
// cursed green clown, airhorns welded to both hands, can only HONK, walks slow, can't take anything off.
// the og codebase didn't have cluwne items in 2019 so they're built out of clown gear here
import type { Player } from "../net/player";
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import type { Item } from "../engine/item";
import { NODROP } from "../engine/mob";
import { Human } from "./mobs/human";
import { log, LogCategory } from "../log";
import { typeExists } from "../engine/typetree";
import { Trait } from "../engine/traits";

const CURSE_TINT = "#7aa84a";

export function cluwnify(h: Human, p: Player | null) {
  if (h.hasTrait(Trait.Cluwne)) return;
  log(LogCategory.Admin, `${h.ckey}/${h.realName} became a cluwne (${p ? "cluwne ban" : "smite"})`);
  for (const i of h.allItems()) {
    h.unequip(i, true);
    i.qdel();
  }
  const wear = (path: string, slot: Parameters<Human["equipToSlot"]>[1]) => {
    if (!typeExists(path)) return;
    const it = world.spawn<Item>(path, null);
    it.color = CURSE_TINT;
    it.itemFlags |= NODROP;
    it.name = `cursed ${it.name}`;
    h.equipToSlot(it, slot, true);
  };
  wear("/obj/item/clothing/under/rank/clown", "w_uniform");
  wear("/obj/item/clothing/mask/gas/clown_hat", "wear_mask");
  wear("/obj/item/clothing/shoes/clown_shoes", "shoes");
  // airhorns for hands. honk honk
  for (const hand of [0, 1]) {
    const horn = world.spawn<Item>(typeExists("/obj/item/bikehorn/airhorn") ? "/obj/item/bikehorn/airhorn" : "/obj/item/bikehorn", null);
    horn.itemFlags |= NODROP;
    horn.name = "cursed airhorn hand";
    h.putInHand(horn, hand);
  }
  h.traits.add(Trait.Cluwne);
  h.traits.add(Trait.Clumsy);
  h.realName = "Cluwne";
  h.name = "Cluwne";
  h.color = CURSE_TINT;
  h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} twists and contorts into a horrible, honking cluwne!</span>`);
  h.toChat("<span class='userdanger'>HONK HONK HONK. You are a cluwne now. You can only honk, and you cannot take this off.</span>");
  h.playSound("sound/items/airhorn2.ogg", 100, true);
  h.updateIcon();
}

/** cluwnes can't unequip their cursed gear */
world.events.on("tryUnequip", (h: Human, item: Item, result: { blocked: boolean }) => {
  if (h.hasTrait(Trait.Cluwne) && item.itemFlags & NODROP) result.blocked = true;
});
