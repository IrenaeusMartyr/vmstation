// The earhealing element (datums/elements/earhealing.dm): earmuffs mend the ears of whoever wears them, a little every
// second. Deafness doesn't lift while the ears themselves are past working
import { world } from "../../engine/world";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { SSprocessing } from "../../controllers/subsystems";
import { Carbon } from "../mobs/human";
import { Ears } from "../medical/internal_organs/ears";
import { getOrgan } from "../medical/organs";

/** user_by_item: the earmuffs being worn, and by whom */
const userByItem = new Map<Item, Carbon>();

const earHealing = {
  destroyed: false,
  process() {
    for (const [item, user] of userByItem) {
      if (item.destroyed || item.loc !== user) {
        userByItem.delete(item);
        continue;
      }
      if (user.hasTrait(Trait.Deaf)) continue;
      const ears = getOrgan(user, "ears");
      if (!(ears instanceof Ears)) continue;
      // Do not clear deafness if our ears are too damaged
      ears.deaf = Math.max(ears.deaf - 0.25, ears.damage < ears.maxHealth ? 0 : 1);
      ears.damage = Math.max(ears.damage - 0.025, 0);
    }
    if (!userByItem.size) SSprocessing.processing.delete(this);
  },
};

// equippedChanged(): moving them to a hand takes them off too
world.events.on("itemEquipped", (item: Item, user: Mob, slot: string) => {
  if (!item.isType("/obj/item/clothing/ears/earmuffs")) return;
  if (slot === "ears" && user instanceof Carbon) {
    userByItem.set(item, user);
    SSprocessing.processing.add(earHealing);
  } else userByItem.delete(item);
});
