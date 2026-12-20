// Books that teach things (game/objects/items/granters.dm): spells, from the wizard's one-use spellbooks, and the
// base the martial arts manuals use. Reading takes a few pages of five seconds each; a used one-use book bites back
// in its own way. The spell implant (implants/implant_spell.dm) grants a spell for as long as it's in.
import { Book } from "../items/paperwork";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { explosion, empulse } from "../explosion";
import { Implant } from "../items/implants";
import { petrify } from "../objects/mineral_objects";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { type Spell, createSpell, mindAddSpell, spellsOf, addSpell, removeSpell } from "./spell";
import { MindTransfer } from "./wizard_spells";
import { cursedMask } from "./wizard_spells2";
import { Wizard } from "../antag/wizard";
import { initial } from "../../engine/typetree";

const SPELL = "/obj/effect/proc_holder/spell";

/** can_read() */
export function canRead(user: Mob, O: Item): boolean {
  return user.canRead(O);
}

/** /obj/item/book/granter */
export class Granter extends Book {
  override type = "/obj/item/book/granter";
  /** Things to read about while learning */
  remarks: string[] = [];
  /** How many pages it takes */
  pagesToMastery = 3;
  reading = false;
  oneuse = true;
  used = false;

  /** turn_page() */
  async turnPage(user: Mob): Promise<boolean> {
    world.playSound(user.getTurf()!, pick(["sound/effects/pageturn1.ogg", "sound/effects/pageturn2.ogg", "sound/effects/pageturn3.ogg"]), 30, true);
    if (await user.doAfter(5000, user)) {
      user.toChat(this.remarks.length ? `<span class='notice'>${e(pick(this.remarks))}</span>` : "<span class='notice'>You keep reading...</span>");
      return true;
    }
    return false;
  }
  recoil(_user: Mob) {}
  alreadyKnown(_user: Mob) {
    return false;
  }
  onReadingStart(user: Mob) {
    user.toChat(`<span class='notice'>You start reading ${e(this.name)}...</span>`);
  }
  onReadingStopped(user: Mob) {
    user.toChat("<span class='notice'>You stop reading...</span>");
  }
  onReadingFinished(user: Mob) {
    user.toChat(`<span class='notice'>You finish reading ${e(this.name)}!</span>`);
  }
  onlearned(_user: Mob) {
    this.used = true;
  }
  /** attack_self(): true unless it was refused before reading began or the reading was interrupted */
  override async attackSelf(user: Mob): Promise<boolean> {
    if (this.reading) return user.toChat("<span class='warning'>You're already reading this!</span>"), false;
    if (!canRead(user, this)) return false;
    if (this.alreadyKnown(user)) return false;
    if (this.used && this.oneuse) return this.recoil(user), false;
    this.onReadingStart(user);
    this.reading = true;
    for (let i = 1; i <= this.pagesToMastery; i++) {
      if (!(await this.turnPage(user))) {
        this.onReadingStopped(user);
        this.reading = false;
        return false;
      }
    }
    if (await user.doAfter(5000, user)) this.onReadingFinished(user);
    this.reading = false;
    return true;
  }
}

/** /obj/item/book/granter/spell */
export class SpellGranter extends Granter {
  override type = "/obj/item/book/granter/spell";
  spell: string | null = null;
  spellname = "conjure bugs";
  override alreadyKnown(user: Mob) {
    if (!this.spell) return true;
    for (const known of spellsOf(user).mind) {
      if (known.type !== this.spell) continue;
      if (user instanceof Human && !!user.mind?.hasAntagDatum(Wizard)) user.toChat("<span class='notice'>You're already far more versed in this spell than this flimsy how-to book can provide.</span>");
      else user.toChat("<span class='notice'>You've already read this one.</span>");
      return true;
    }
    return false;
  }
  override onReadingStart(user: Mob) {
    user.toChat(`<span class='notice'>You start reading about casting ${e(this.spellname)}...</span>`);
  }
  override onReadingFinished(user: Mob) {
    user.toChat(`<span class='notice'>You feel like you've experienced enough to cast ${e(this.spellname)}!</span>`);
    const S = createSpell(this.spell!);
    mindAddSpell(user, S);
    log(LogCategory.Attack, `${user.userkey}/${user.name} learned the spell ${this.spellname} (${S.name})`);
    this.onlearned(user);
  }
  override recoil(user: Mob) {
    user.visibleMessage(`<span class='warning'>${e(this.name)} glows in a black light!</span>`);
  }
  override onlearned(user: Mob) {
    super.onlearned(user);
    if (this.oneuse) user.visibleMessage(`<span class='caution'>${e(this.name)} glows dark for a second!</span>`);
  }
}

class FireballBook extends SpellGranter {
  override type = "/obj/item/book/granter/spell/fireball";
  override spell = `${SPELL}/aimed/fireball`;
  override spellname = "fireball";
  override remarks = ["Aim...AIM, FOOL!", "Just catching them on fire won't do...", "Accounting for crosswinds... really?", "I think I just burned my hand...", "Why the dumb stance? It's just a flick of the hand...", "OMEE... ONI... Ugh...", "What's the difference between a fireball and a pyroblast..."];
  override recoil(user: Mob) {
    super.recoil(user);
    explosion(user.loc, 1, 0, 2, 3, false, false, 2);
    this.qdel();
  }
}
class SacredFlameBook extends SpellGranter {
  override type = "/obj/item/book/granter/spell/sacredflame";
  override spell = `${SPELL}/targeted/sacred_flame`;
  override spellname = "sacred flame";
  override remarks = ["Well, it's one way to stop an attacker...", "I'm gonna need some good gear to stop myself from burning to death...", "Keep a fire extinguisher handy, got it...", "I think I just burned my hand...", "Apply flame directly to chest for proper ignition...", "No pain, no gain...", "One with the flame..."];
}
class SmokeBook extends SpellGranter {
  override type = "/obj/item/book/granter/spell/smoke";
  override spell = `${SPELL}/targeted/smoke`;
  override spellname = "smoke";
  override remarks = ["Smoke Bomb! Heh...", "Smoke bomb would do just fine too...", "Wait, there's a machine that does the same thing in chemistry?", "This book smells awful...", "Why all these weed jokes? Just tell me how to cast it...", "Wind will ruin the whole spell, good thing we're in space... Right?", "So this is how the spider clan does it..."];
  override recoil(user: Mob) {
    super.recoil(user);
    user.toChat("<span class='caution'>Your stomach rumbles...</span>");
    const h = user as Mob & { nutrition?: number };
    if (h.nutrition) h.nutrition = Math.max(0, 200);
  }
}
/** The chaplain's smoke book */
class LesserSmokeBook extends SmokeBook {
  override type = "/obj/item/book/granter/spell/smoke/lesser";
  override spell = `${SPELL}/targeted/smoke/lesser`;
}
class BlindBook extends SpellGranter {
  override type = "/obj/item/book/granter/spell/blind";
  override spell = `${SPELL}/targeted/trigger/blind`;
  override spellname = "blind";
  override remarks = ["Well I can't learn anything if I can't read the damn thing!", "Why would you use a dark font on a dark background...", "Ah, I can't see an Oh, I'm fine...", "I can't see my hand...!", "I'm manually blinking, damn you book...", "I can't read this page, but somehow I feel like I learned something from it...", "Hey, who turned off the lights?"];
  override recoil(user: Mob) {
    super.recoil(user);
    user.toChat("<span class='warning'>You go blind!</span>");
    if (user instanceof Living) user.blindEyes(10);
  }
}
class MindswapBook extends SpellGranter {
  override type = "/obj/item/book/granter/spell/mindswap";
  override spell = `${SPELL}/targeted/mind_transfer`;
  override spellname = "mindswap";
  /** For the used book's recoil: who it remembers */
  storedSwap: Living | null = null;
  override remarks = ["If you mindswap from a mouse, they will be helpless when you recover...", "Wait, where am I...?", "This book is giving me a horrible headache...", "This page is blank, but I feel words popping into my head...", "GYNU... GYRO... Ugh...", "The voices in my head need to stop, I'm trying to read here...", "I don't think anyone will be happy when I cast this spell..."];
  override onlearned(user: Mob) {
    this.spellname = pick(["fireball", "smoke", "blind", "forcewall", "knock", "barnyard", "charge"]);
    this.iconState = `book${this.spellname}`;
    // The description doesn't change, by design
    this.name = `spellbook of ${this.spellname}`;
    super.onlearned(user);
  }
  override recoil(user: Mob) {
    super.recoil(user);
    if (this.storedSwap && (this.storedSwap.destroyed || this.storedSwap.stat === Stat.Dead)) this.storedSwap = null;
    if (!this.storedSwap) {
      if (user instanceof Living) this.storedSwap = user;
      user.toChat("<span class='warning'>For a moment you feel like you don't even know who you are anymore.</span>");
      return;
    }
    if (this.storedSwap === user) return void user.toChat("<span class='notice'>You stare at the book some more, but there doesn't seem to be anything else to learn...</span>");
    const swapper = createSpell<MindTransfer>(`${SPELL}/targeted/mind_transfer`);
    if (user instanceof Living && swapper.swap([this.storedSwap], user, true, true)) {
      user.toChat("<span class='warning'>You're suddenly somewhere else... and someone else?!</span>");
      this.storedSwap.toChat(`<span class='warning'>Suddenly you're staring at ${e(this.name)} again... where are you, who are you?!</span>`);
    } else user.visibleMessage(`<span class='warning'>${e(this.name)} fizzles slightly as it stops glowing!</span>`);
    swapper.destroy();
    this.storedSwap = null;
  }
}
class ForcewallBook extends SpellGranter {
  override type = "/obj/item/book/granter/spell/forcewall";
  override spell = `${SPELL}/targeted/forcewall`;
  override spellname = "forcewall";
  override remarks = ["I can go through the wall! Neat.", "Why are there so many mime references...?", "This would cause much grief in a hallway...", "This is some surprisingly strong magic to create a wall nobody can pass through...", "Why the dumb stance? It's just a flick of the hand...", "Why are the pages so hard to turn, is this even paper?", "I can't mo Oh, i'm fine..."];
  override recoil(user: Mob) {
    super.recoil(user);
    user.toChat("<span class='warning'>You suddenly feel very solid!</span>");
    if (user instanceof Living) {
      user.stun(4000);
      petrify(user, 30);
    }
  }
}
class KnockBook extends SpellGranter {
  override type = "/obj/item/book/granter/spell/knock";
  override spell = `${SPELL}/aoe_turf/knock`;
  override spellname = "knock";
  override remarks = ["Open Sesame!", "So THAT'S the magic password!", "Slow down, book. I still haven't finished this page...", "The book won't stop moving!", "I think this is hurting the spine of the book...", "I can't get to the next page, it's stuck t- I'm good, it just turned to the next page on it's own.", "Yeah, staff of doors does the same thing. Go figure..."];
  override recoil(user: Mob) {
    super.recoil(user);
    user.toChat("<span class='warning'>You're knocked down!</span>");
    if (user instanceof Living) user.paralyze(4000);
  }
}
class BarnyardBook extends SpellGranter {
  override type = "/obj/item/book/granter/spell/barnyard";
  override spell = `${SPELL}/targeted/barnyardcurse`;
  override spellname = "barnyard";
  override remarks = ["Moooooooo!", "Moo!", "Moooo!", "NEEIIGGGHHHH!", "NEEEIIIIGHH!", "NEIIIGGHH!", "HAAWWWWW!", "HAAAWWW!", "Oink!", "Squeeeeeeee!", "Oink Oink!", "Ree!!", "Reee!!", "REEE!!", "REEEEE!!"];
  override recoil(user: Mob) {
    if (user instanceof Human) {
      user.toChat("<font size='15' color='red'><b>HORSIE HAS RISEN</b></font>");
      cursedMask(user, world.spawn<Item>("/obj/item/clothing/mask/horsehead/cursed", user.getTurf()));
      this.qdel();
    } else user.toChat("<span class='notice'>I say thee neigh</span>");
  }
}
class ChargeBook extends SpellGranter {
  override type = "/obj/item/book/granter/spell/charge";
  override spell = `${SPELL}/targeted/charge`;
  override spellname = "charge";
  override remarks = ["I feel ALIVE!", "I CAN TASTE THE MANA!", "What a RUSH!", "I'm FLYING through these pages!", "THIS GENIUS IS MAKING IT!", "This book is ACTION PAcKED!", "HE'S DONE IT", "LETS GOOOOOOOOOOOO"];
  override recoil(user: Mob) {
    super.recoil(user);
    user.toChat(`<span class='warning'>${e(this.name)} suddenly feels very warm!</span>`);
    empulse(this, 1, 1);
  }
}
class SummonItemBook extends SpellGranter {
  override type = "/obj/item/book/granter/spell/summonitem";
  override spell = `${SPELL}/targeted/summonitem`;
  override spellname = "instant summons";
  override remarks = ["I can't look away from the book!", "The words seem to pop around the page...", "I just need to focus on one item...", "Make sure to have a good grip on it when casting...", "Slow down, book. I still haven't finished this page...", "Sounds pretty great with some other magical artifacts...", "Magicians must love this one."];
  override recoil(user: Mob) {
    super.recoil(user);
    user.toChat(`<span class='warning'>${e(this.name)} suddenly vanishes!</span>`);
    this.qdel();
  }
}
/** A random book from the shelf: becomes one of the others, except the mime's */
class RandomSpellBook extends SpellGranter {
  override type = "/obj/item/book/granter/spell/random";
  override initialize() {
    super.initialize();
    const banned = ["/obj/item/book/granter/spell/mimery_blockade", "/obj/item/book/granter/spell/mimery_guns", "/obj/item/book/granter/spell/random"];
    const options = SPELL_BOOKS.filter((p) => !banned.includes(p));
    world.spawn(pick(options), this.loc);
    this.qdel();
  }
}
const SPELL_BOOKS = [
  "/obj/item/book/granter/spell/fireball", "/obj/item/book/granter/spell/sacredflame", "/obj/item/book/granter/spell/smoke",
  "/obj/item/book/granter/spell/smoke/lesser", "/obj/item/book/granter/spell/blind", "/obj/item/book/granter/spell/mindswap",
  "/obj/item/book/granter/spell/forcewall", "/obj/item/book/granter/spell/knock", "/obj/item/book/granter/spell/barnyard",
  "/obj/item/book/granter/spell/charge", "/obj/item/book/granter/spell/summonitem",
];

/** /obj/item/implant/spell: a spell for as long as it's implanted; robeless by default */
export class SpellImplant extends Implant {
  override type = "/obj/item/implant/spell";
  override activated = false;
  /** Make the spell robeless on implanting */
  autorobeless = true;
  spell: Spell | null = null;
  override implant(target: Living, user: Mob | null = null, silent = false, force = false): boolean {
    if (!super.implant(target, user, silent, force)) return false;
    // Still implanted, but with no spell to give
    if (!this.spell) return false;
    if (this.autorobeless && this.spell.clothesReq) this.spell.clothesReq = false;
    addSpell(target, this.spell);
    return true;
  }
  override removed(target: Living, silent = false, special = 0): boolean {
    if (!super.removed(target, silent, special)) return false;
    if (this.spell) removeSpell(target, this.spell.type);
    if (target.stat !== Stat.Dead && !silent) target.toChat(`<span class='boldnotice'>The knowledge of how to cast ${e(this.spell?.name ?? "")} slips out from your mind.</span>`);
    return true;
  }
  override getData() {
    return `<b>Implant Specifications:</b><BR><b>Name:</b> Spell Implant<BR><b>Life:</b> 4 hours after death of host<BR><b>Implant Details:</b> <BR><b>Function:</b> ${this.spell ? `Allows a non-wizard to cast ${e(this.spell.name)} as if they were a wizard.` : "None"}`;
  }
}

/** /obj/item/book/granter/crafting_recipe: its readers know how to make what it describes */
class RecipeBook extends Granter {
  override type = "/obj/item/book/granter/crafting_recipe";
  craftingRecipeTypes: string[] = [];
  override onReadingFinished(user: Mob) {
    super.onReadingFinished(user);
    if (!user.mind) return;
    for (const type of this.craftingRecipeTypes) {
      user.mind.learnedRecipes.add(type);
      user.toChat(`<span class='notice'>You learned how to make ${e(initial<string>(type, "name") ?? "")}.</span>`);
    }
  }
}

registerType("/obj/item/book/granter", Granter);
registerType("/obj/item/book/granter/crafting_recipe", RecipeBook);
registerType("/obj/item/book/granter/spell", SpellGranter);
registerType("/obj/item/book/granter/spell/fireball", FireballBook);
registerType("/obj/item/book/granter/spell/sacredflame", SacredFlameBook);
registerType("/obj/item/book/granter/spell/smoke", SmokeBook);
registerType("/obj/item/book/granter/spell/smoke/lesser", LesserSmokeBook);
registerType("/obj/item/book/granter/spell/blind", BlindBook);
registerType("/obj/item/book/granter/spell/mindswap", MindswapBook);
registerType("/obj/item/book/granter/spell/forcewall", ForcewallBook);
registerType("/obj/item/book/granter/spell/knock", KnockBook);
registerType("/obj/item/book/granter/spell/barnyard", BarnyardBook);
registerType("/obj/item/book/granter/spell/charge", ChargeBook);
registerType("/obj/item/book/granter/spell/summonitem", SummonItemBook);
registerType("/obj/item/book/granter/spell/random", RandomSpellBook);
registerType("/obj/item/implant/spell", SpellImplant);

