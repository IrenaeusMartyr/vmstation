// Things that teach or take away languages, from the original:
//  - the pirate hat (clothing/head/pirate): Piratespeak while worn on the head
//  - the codespeak manual (language/codespeak.dm), and what Codespeak sounds like to everyone else
// Beachtongue while high is human/adjust_drugginess (mobs/human.ts). Codespeak for traitor AIs is in antag/malf.ts
// and Nar'Sian for cultists in antag/cult.ts.
import { world } from "../engine/world";
import { escapeHtml as e } from "../engine/atom";
import { Item } from "../engine/item";
import { Stat, type Mob } from "../engine/mob";
import { registerType } from "../engine/registry";
import { typeExists } from "../engine/typetree";
import { Human } from "./mobs/human";
import { Living } from "./mobs/living";
import { generateCodePhrase } from "./antag/codewords";
import { sentenceEnding, setScrambler } from "./languages";
import { capitalize, pThem } from "./util";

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


// ---- Codespeak (language/codespeak.dm) ----
/** codespeak/scramble(): code phrases, as many as it takes to be as long as what was said */
setScrambler("codespeak", (input) => {
  const words: string[] = [];
  let out = "";
  while (out.length < input.length) {
    words.push(...generateCodePhrase());
    out = words.join(", ");
  }
  return capitalize(out) + sentenceEnding(input);
});

/** /obj/item/codespeak_manual: read it, or beat someone over the head with it, to learn Codespeak */
export class CodespeakManual extends Item {
  override type = "/obj/item/codespeak_manual";
  charges = 1;

  override attackSelf(user: Mob) {
    if (!(user instanceof Living)) return;
    if (user.hasLanguage("codespeak")) {
      user.toChat(`<span class='boldannounce'>You start skimming through ${e(this.name)}, but you already know Codespeak.</span>`);
      return;
    }
    user.toChat(`<span class='boldannounce'>You start skimming through ${e(this.name)}, and suddenly your mind is filled with codewords and responses.</span>`);
    user.grantLanguage("codespeak");
    this.useCharge(user);
  }

  override attack(M: Mob, user: Mob) {
    if (!(M instanceof Living) || !(user instanceof Living)) return;
    if (M === user) {
      this.attackSelf(user);
      return;
    }
    this.playSound("punch", 25, true, -1);
    const [who, whom, book] = [e(user.name), e(M.name), e(this.name)];
    if (M.stat === Stat.Dead) {
      M.visibleMessage(`<span class='danger'>${who} smacks ${whom}'s lifeless corpse with ${book}.</span>`, `<span class='userdanger'>${who} smacks your lifeless corpse with ${book}.</span>`, "<span class='italics'>You hear smacking.</span>");
    } else if (M.hasLanguage("codespeak")) {
      M.visibleMessage(`<span class='danger'>${who} beats ${whom} over the head with ${book}!</span>`, `<span class='userdanger'>${who} beats you over the head with ${book}!</span>`, "<span class='italics'>You hear smacking.</span>");
    } else {
      M.visibleMessage(`<span class='notice'>${who} teaches ${whom} by beating ${pThem(M)} over the head with ${book}!</span>`, `<span class='boldnotice'>As ${who} hits you with ${book}, codewords and responses flow through your mind.</span>`, "<span class='italics'>You hear smacking.</span>");
      M.grantLanguage("codespeak");
      this.useCharge(user);
    }
  }

  /** use_charge(): the last one turns it into some other manual */
  private useCharge(user: Mob) {
    this.charges--;
    if (this.charges) return;
    const T = this.getTurf();
    T?.visibleMessage(`<span class='warning'>The cover and contents of ${e(this.name)} start shifting and changing!</span>`);
    this.qdel();
    if (!T || !typeExists("/obj/item/book/manual/random")) return;
    const book = world.spawn<Item>("/obj/item/book/manual/random", T);
    if (!book.destroyed) user.putInActiveHand(book);
  }
}
registerType("/obj/item/codespeak_manual", CodespeakManual);
