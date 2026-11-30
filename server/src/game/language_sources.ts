// Things that teach or take away languages, from the original:
//  - the pirate hat (clothing/head/pirate): Piratespeak while worn on the head
//  - drugginess (human/adjust_drugginess): Beachtongue while druggy
// Codespeak for traitor AIs is in antag/malf.ts and Nar'Sian for cultists in antag/cult.ts.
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

world.events.on("lifeEnvironment", (m: Mob) => {
  if (!(m instanceof Human)) return;
  const d = m as Human & { druggy?: number };
  if (d.druggy && d.druggy > 0) {
    d.druggy--;
    m.grantLanguage("beachbum");
  } else if (m.languages.includes("beachbum")) m.removeLanguage("beachbum");
});
