// Things that teach or take away languages, from the original:
//  - the pirate hat (clothing/head/pirate): Piratespeak while worn on the head
// Beachtongue while high is human/adjust_drugginess (mobs/human.ts). Codespeak for traitor AIs is in antag/malf.ts
// and Nar'Sian for cultists in antag/cult.ts.
import { world } from "../engine/world";
import type { Mob } from "../engine/mob";
import { Human } from "./mobs/human";

const pirates = new WeakSet<Human>();

world.events.on("equipChanged", (h: Mob) => {
  if (!(h instanceof Human)) return;
  const wearing = !!h.getSlot("head")?.isType("/obj/item/clothing/head/pirate");
  if (wearing && !pirates.has(h)) {
    pirates.add(h);
    h.grantLanguage("piratespeak");
    h.toChat("You suddenly know how to speak like a pirate!");
  } else if (!wearing && pirates.has(h)) {
    pirates.delete(h);
    h.removeLanguage("piratespeak");
    h.toChat("You can no longer speak like a pirate.");
  }
});
