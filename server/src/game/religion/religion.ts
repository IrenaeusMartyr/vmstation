// Bibles (game/objects/items/storage/book.dm) and the station's religion (the GLOB.religion globals and
// /datum/job/chaplain/after_spawn()). The first chaplain names the religion and its deity, which titles their bible;
// later chaplains are acolytes of it. A holy person's bible heals the faithful (or knocks some sense out of them),
// reveals runes, blesses water, purifies unholy water and other bibles, and exorcises cult blades and soulstones.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat, Intent } from "../../engine/mob";
import { Item, SuicideDamage } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Storage, equipInOneOfSlots, SLOT_IN_BACKPACK } from "../items/storage";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { BODYPART_ORGANIC, BODYPART_ROBOTIC, BODY_ZONE_L_ARM, BODY_ZONE_R_ARM, getDamagedBodyparts, takeBodypartDamage } from "../mobs/bodyparts";
import { addAntiMagic } from "../combat/anti_magic";
import { canRead } from "../spells/granters";
import { getDNA, hasDNA } from "../genetics/dna";
import { CLOWNMUT } from "../genetics/mutation";
import { addMoodEvent } from "../mood";
import { makeBloodProof } from "../forensics";
import { Soulstone } from "../antag/constructs";
import { CultBastard } from "../antag/cult_items";
import { isCultist, removeCultist } from "../antag/cult";
import { mindOf, HolyRole } from "../mind";
import { religiousSect } from "./sects";
import { Job, registerJob } from "../jobs";
import { DEFAULT_DEITY, DEFAULT_RELIGION } from "../mobs/naming";
import type { Player } from "../../net/player";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, prob, pThem, pTheyre } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";

const e = escapeHtml;
/** BRUTELOSS: the suicide is brute damage */
const BRUTELOSS = 1;

/** GLOB.religion, GLOB.deity, GLOB.bible_name, GLOB.bible_icon_state, GLOB.bible_item_state */
export const religion = { name: null as string | null, deity: null as string | null, bibleName: null as string | null, bibleIconState: null as string | null, bibleItemState: null as string | null };

world.events.on("roundStart", () => {
  religion.name = religion.deity = religion.bibleName = religion.bibleIconState = religion.bibleItemState = null;
});

// If you get these lists not matching in size, there will be runtimes. If your bible has no custom item state, use
// one of the existing ones
const BIBLE_NAMES = ["Bible", "Quran", "Scrapbook", "Burning Bible", "Clown Bible", "Banana Bible", "Creeper Bible", "White Bible", "Holy Light", "The God Delusion", "Tome", "The King in Yellow", "Ithaqua", "Scientology", "Melted Bible", "Necronomicon", "Insulationism"];
const BIBLE_STATES = ["bible", "koran", "scrapbook", "burning", "honk1", "honk2", "creeper", "white", "holylight", "atheist", "tome", "kingyellow", "ithaqua", "scientology", "melted", "necronomicon", "insuls"];
const BIBLE_ITEM_STATES = ["bible", "koran", "scrapbook", "burning", "honk1", "honk2", "creeper", "white", "holylight", "atheist", "tome", "kingyellow", "ithaqua", "scientology", "melted", "necronomicon", "kingyellow"];

const isHolyPerson = (m: Mob) => !!m.mind && mindOf(m).isHoly;

/** bible_check(): the bible, if held, might protect against certain things */
export function bibleCheck(m: Mob): Bible | null {
  const B = m.contents.find((c): c is Bible => c instanceof Bible) ?? null;
  return B && m.isHolding(B) ? B : null;
}

/** /obj/item/storage/book: a hollowed book */
export class HollowBook extends Storage {
  override type = "/obj/item/storage/book";
  title = "book";

  override attackSelf(user: Mob) {
    user.toChat(`<span class='notice'>The pages of ${e(this.title)} have been cut out!</span>`);
  }
}

/** /obj/item/storage/book/bible */
export class Bible extends HollowBook {
  override type = "/obj/item/storage/book/bible";
  deityName = "Christ";

  override initialize() {
    super.initialize();
    addAntiMagic(this, false, true);
  }

  /** suicide_act() */
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is offering ${pThem(user)}self to ${e(this.deityName)}! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    return SuicideDamage.Brute;
  }

  /** The chaplain picks the bible's style, once a round */
  override attackSelf(H: Mob) {
    if (!(H instanceof Human) || !canRead(H, this)) {
      return;
    }
    if (!religion.bibleIconState && H.job === "Chaplain") {
      const rows = BIBLE_NAMES.map((nicename, i) => `<tr><td><a href='#' data-act='seticon' data-p='${JSON.stringify({ src: this.id, i })}'>${e(nicename)}</a></td></tr>`).join("");
      const dat = `<center><h2>Pick a bible style</h2></center><table>${rows}</table>`;
      H.client?.openWindow({ id: "editicon", kind: "browse", title: "Pick Bible Style", width: 250, height: 650, data: { html: dat } });
    }
  }

  /** Topic(): a style picked */
  setIcon(user: Mob, i: number): void {
    if (user.incapacitated() || !(user.adjacent(this) || user.holds(this)) || religion.bibleIconState || !BIBLE_STATES[i]) {
      return;
    }
    const biblename = BIBLE_NAMES[i];
    this.iconState = BIBLE_STATES[i];
    this.itemState = BIBLE_ITEM_STATES[i];
    if ((this.iconState === "honk1" || this.iconState === "honk2") && user instanceof Human) {
      if (hasDNA(user)) {
        getDNA(user).addMutation(CLOWNMUT);
      }
      const mask = world.spawn<Item>("/obj/item/clothing/mask/gas/clown_hat", user);
      if (!user.equipToSlot(mask, "wear_mask")) {
        mask.qdel();
      }
    }
    if (this.iconState === "insuls" && user instanceof Human) {
      // vmstation: the faithful of Insulationism get the true insuls (the original's were a 0.99999 siemens copy)
      const insuls = world.spawn<Item>("/obj/item/clothing/gloves/color/yellow", user);
      insuls.name = "insuls";
      if (!user.equipToSlot(insuls, "gloves")) user.putInHands(insuls);
    }
    religion.bibleIconState = this.iconState;
    religion.bibleItemState = this.itemState;
    SSblackbox.recordFeedback(FeedbackType.Text, "religion_book", 1, biblename);
    user.client?.closeWindow("editicon");
  }

  /** bless(): the sect's blessing, or ten brute and burn healed from each hurt organic limb; robotic limbs refuse it */
  private bless(L: Living, user: Living): boolean {
    if (religiousSect.current) return religiousSect.current.sectBless(L, user);
    if (!(L instanceof Human)) return false;
    const H = L;
    if (H.bodyparts.some((BP) => BP.status === BODYPART_ROBOTIC)) {
      user.toChat(`<span class='warning'>${e(this.deityName)} refuses to heal this metallic taint!</span>`);
      return false;
    }
    const healAmt = 10;
    const hurtLimbs = getDamagedBodyparts(H, true, true, false, BODYPART_ORGANIC);
    if (hurtLimbs.length) {
      for (const affecting of hurtLimbs) {
        if (affecting.healDamage(healAmt, healAmt, 0, BODYPART_ORGANIC)) {
          H.updateIcon();
        }
      }
      H.visibleMessage(`<span class='notice'>${e(user.name)} heals ${e(H.name)} with the power of ${e(this.deityName)}!</span>`);
      H.toChat(`<span class='boldnotice'>May the power of ${e(this.deityName)} compel you to be healed!</span>`);
      this.playSound("punch", 25, true, -1);
      addMoodEvent(H, "blessing", "blessing");
    }
    return true;
  }

  override attack(M: Mob, user: Mob) {
    this.bibleAttack(M, user, true);
  }

  protected bibleAttack(M: Mob, user: Mob, healMode: boolean): void {
    if (!(user instanceof Human) || user.hasTrait(Trait.MonkeyLike)) {
      user.toChat("<span class='warning'>You don't have the dexterity to do this!</span>");
      return;
    }
    if (user.hasTrait(Trait.Clumsy) && prob(50)) {
      user.toChat(`<span class='danger'>${e(this.name)} slips out of your hand and hits your head.</span>`);
      takeBodypartDamage(user, 10);
      user.unconscious(400);
      return;
    }
    if (!isHolyPerson(user)) {
      user.toChat("<span class='danger'>The book sizzles in your hands.</span>");
      takeBodypartDamage(user, 0, 10);
      return;
    }
    if (!healMode) {
      super.attack(M, user);
      return;
    }
    if (!(M instanceof Living)) {
      return;
    }
    if (M.stat !== Stat.Dead) {
      if (user === M) {
        user.toChat("<span class='warning'>You can't heal yourself!</span>");
        return;
      }
      let smack = true;
      if (prob(60) && this.bless(M, user)) {
        smack = false;
      } else if (M instanceof Carbon) {
        if (!(M as Carbon & { slots?: Record<string, Item | null | undefined> }).slots?.head?.isType("/obj/item/clothing/head/helmet")) {
          M.adjustOrganLoss("brain", 5, 60);
          M.toChat("<span class='danger'>You feel dumber.</span>");
        }
      }
      if (smack) {
        M.visibleMessage(`<span class='danger'>${e(user.name)} beats ${e(M.name)} over the head with ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} beats ${e(M.name)} over the head with ${e(this.name)}!</span>`);
        this.playSound("punch", 25, true, -1);
        log(LogCategory.Attack, `${user.userkey}/${user.name} attacked ${M.userkey ?? "npc"}/${M.name} with ${this.name}`);
      }
    } else {
      M.visibleMessage(`<span class='danger'>${e(user.name)} smacks ${e(M.name)}'s lifeless corpse with ${e(this.name)}.</span>`);
      this.playSound("punch", 25, true, -1);
    }
  }

  override afterAttack(A: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(A, user, proximity, params);
    if (!proximity) {
      return;
    }
    const holy = isHolyPerson(user);
    if (A.isType("/turf/open/floor")) {
      user.toChat("<span class='notice'>You hit the floor with the bible.</span>");
      if (holy) {
        for (const T of world.turfsInRange(user.getTurf()!, 2)) {
          for (const R of T.contents) {
            if (R.isType("/obj/effect/rune")) {
              R.invisibility = 0;
            }
          }
        }
      }
    }
    if (holy) {
      this.blessContents(A, user);
    }
    if (A instanceof CultBastard && !isCultist(user)) {
      void this.exorciseSword(A, user);
    } else if (A instanceof Soulstone && !isCultist(user)) {
      void this.exorciseSoulstone(A, user);
    }
  }

  /** Blesses all the water in a container, purifies unholy water, and conforms other bibles to this one */
  private blessContents(A: Atom, user: Mob): void {
    const R = (A as Atom & { reagents?: import("../reagents/holder").Reagents | null }).reagents;
    if (R?.has("/datum/reagent/water")) {
      user.toChat(`<span class='notice'>You bless ${e(A.name)}.</span>`);
      const water2holy = R.amount("/datum/reagent/water");
      R.delReagent("/datum/reagent/water");
      R.add("/datum/reagent/water/holywater", water2holy);
    }
    if (R?.has("/datum/reagent/fuel/unholywater")) {
      user.toChat(`<span class='notice'>You purify ${e(A.name)}.</span>`);
      const unholy2clean = R.amount("/datum/reagent/fuel/unholywater");
      R.delReagent("/datum/reagent/fuel/unholywater");
      R.add("/datum/reagent/water/holywater", unholy2clean);
    }
    if (A instanceof Bible && !(A instanceof SyndicateTome)) {
      user.toChat(`<span class='notice'>You purify ${e(A.name)}, conforming it to your belief.</span>`);
      A.name = this.name;
      A.iconState = this.iconState;
      A.itemState = this.itemState;
    }
  }

  private async exorciseSword(sword: CultBastard, user: Mob): Promise<void> {
    user.toChat(`<span class='notice'>You begin to exorcise ${e(sword.name)}.</span>`);
    this.playSound("sound/hallucinations/veryfar_noise.ogg", 40, true);
    if (!(await user.doAfter(40, sword))) {
      return;
    }
    this.playSound("sound/effects/pray_chaplain.ogg", 60, true);
    for (const SS of sword.contents.filter((c): c is Soulstone => c instanceof Soulstone)) {
      SS.usability = true;
      for (const EX of SS.contents.filter((c) => c.isType("/mob/living/simple_animal/shade")) as Mob[]) {
        removeCultist(EX.mind, true, false);
        EX.iconState = "ghost1";
        EX.name = `Purified ${EX.name}`;
      }
      SS.releaseShades(user);
      SS.qdel();
    }
    world.spawn("/obj/item/nullrod/claymore", sword.getTurf());
    user.visibleMessage(`<span class='notice'>${e(user.name)} has purified ${e(sword.name)}!</span>`);
    sword.qdel();
  }

  private async exorciseSoulstone(SS: Soulstone, user: Mob): Promise<void> {
    if (SS.purified) {
      return;
    }
    user.toChat(`<span class='notice'>You begin to exorcise ${e(SS.name)}.</span>`);
    this.playSound("sound/hallucinations/veryfar_noise.ogg", 40, true);
    if (!(await user.doAfter(40, SS))) {
      return;
    }
    this.playSound("sound/effects/pray_chaplain.ogg", 60, true);
    SS.usability = true;
    SS.purified = true;
    SS.iconState = "purified_soulstone";
    for (const M of SS.contents) {
      if (M instanceof Mob && M.mind) {
        SS.iconState = "purified_soulstone2";
      }
    }
    for (const EX of SS.contents.filter((c) => c.isType("/mob/living/simple_animal/shade")) as Mob[]) {
      EX.iconState = "ghost1";
      EX.name = `Purified ${String(initial(EX.type, "name") ?? "shade")}`;
    }
    user.visibleMessage(`<span class='notice'>${e(user.name)} has purified ${e(SS.name)}!</span>`);
  }
}

/** /obj/item/storage/book/bible/syndicate: makes its first reader holy, at the cost of a bite */
export class SyndicateTome extends Bible {
  override type = "/obj/item/storage/book/bible/syndicate";
  uses = 1;

  override initialize() {
    super.initialize();
    makeBloodProof(this);
  }

  override attackSelf(H: Mob) {
    if (!this.uses || !(H instanceof Human)) {
      return;
    }
    mindOf(H).holyRole = HolyRole.Priest;
    this.uses--;
    H.toChat("<span class='userdanger'>You try to open the book AND IT BITES YOU!</span>");
    this.playSound("sound/effects/snap.ogg", 50, true);
    H.applyDamage(5, "brute", pick([BODY_ZONE_L_ARM, BODY_ZONE_R_ARM]));
    H.toChat("<span class='notice'>Your name appears on the inside cover, in blood.</span>");
    this.desc = `${this.desc ?? ""}<span class='warning'>The name ${e(H.realName)} is written in blood inside the cover.</span>`;
  }

  override attack(M: Mob, user: Mob) {
    this.bibleAttack(M, user, user.intent === Intent.Help);
  }
}

/** The holy book's title for a religion (after_spawn()'s switch) */
function bookNameFor(newReligion: string, H: Human, B: Bible): string {
  switch (newReligion.toLowerCase()) {
    case "christianity": // DEFAULT_RELIGION
      return pick(["The Holy Bible", "The Dead Sea Scrolls"]);
    case "buddhism":
      return "The Sutras";
    case "clownism": case "honkmother": case "honk": case "honkism": case "comedy":
      return pick(["The Holy Joke Book", "Just a Prank", "Hymns to the Honkmother"]);
    case "chaos":
      return "The Book of Lorgar";
    case "cthulhu":
      return "The Necronomicon";
    case "hinduism":
      return "The Vedas";
    case "homosexuality":
      return pick(["Guys Gone Wild", "Coming Out of The Closet"]);
    case "imperium":
      return "Uplifting Primer";
    case "islam":
      return "Quran";
    case "judaism":
      return "The Torah";
    case "lampism":
      return "Fluorescent Incandescence";
    case "lol": case "wtf": case "gay": case "penis": case "ass": case "poo": case "badmin": case "shitmin": case "deadmin": case "cock": case "cocks": case "meme": case "memes":
      H.adjustOrganLoss("brain", 100);
      return pick(["Woodys Got Wood: The Aftermath", "War of the Cocks", "Sweet Bro and Hella Jef: Expanded Edition", "F.A.T.A.L. Rulebook"]);
    case "monkeyism": case "apism": case "gorillism": case "primatism":
      return pick(["Going Bananas", "Bananas Out For Harambe"]);
    case "mormonism":
      return "The Book of Mormon";
    case "pastafarianism":
      return "The Gospel of the Flying Spaghetti Monster";
    case "rastafarianism": case "rasta":
      return "The Holy Piby";
    case "satanism":
      return "The Unholy Bible";
    case "science":
      return pick(["Principle of Relativity", "Quantum Enigma: Physics Encounters Consciousness", "Programming the Universe", "Quantum Physics and Theology", "String Theory for Dummies", "How To: Build Your Own Warp Drive", "The Mysteries of Bluespace", "Playing God: Collector's Edition"]);
    case "scientology":
      return pick(["The Biography of L. Ron Hubbard", "Dianetics"]);
    case "servicianism": case "partying":
      B.deityName = pick(["Servicia", "Space Bacchus", "Space Dionysus"]);
      B.desc = "Happy, Full, Clean. Live it and give it.";
      return "The Tenets of Servicia";
    case "subgenius":
      return "Book of the SubGenius";
    case "toolboxia": case "greytide":
      return pick(["Toolbox Manifesto", "iGlove Assistants"]);
    case "weeaboo": case "kawaii":
      return pick(["Fanfiction Compendium", "Japanese for Dummies", "The Manganomicon", "Establishing Your O.T.P"]);
    default:
      return `The Holy Book of ${newReligion}`;
  }
}

/** /datum/job/chaplain: the chaplain is holy, and founds the station's religion or joins it */
class ChaplainJob extends Job {
  override afterSpawn(H: Mob, M: Player | null, latejoin: boolean): void {
    super.afterSpawn(H, M, latejoin);
    if (!(H instanceof Human)) return;
    const B = world.spawn<Bible>("/obj/item/storage/book/bible/booze", H);
    if (religion.name) {
      if (H.mind) mindOf(H).holyRole = HolyRole.Priest;
      B.deityName = religion.deity ?? B.deityName;
      B.name = religion.bibleName ?? B.name;
      if (religion.bibleIconState) {
        B.iconState = religion.bibleIconState;
      }
      if (religion.bibleItemState) {
        B.itemState = religion.bibleItemState;
      }
      H.toChat(`There is already an established religion onboard the station. You are an acolyte of ${e(religion.deity ?? "")}. Defer to the Chaplain.`);
      equipInOneOfSlots(H, B, [["backpack", SLOT_IN_BACKPACK]]);
      const N = world.spawn<Item>(holyWeaponTypeHook.get() ?? "/obj/item/nullrod", H);
      H.putInHands(N);
      religiousSect.current?.onConversion(H);
      return;
    }
    if (H.mind) mindOf(H).holyRole = HolyRole.HighPriest;
    const names = M?.prefs.customNames;
    const newReligion = names?.religion || DEFAULT_RELIGION;
    B.deityName = names?.deity || DEFAULT_DEITY;
    B.name = bookNameFor(newReligion, H, B);
    religion.name = newReligion;
    religion.bibleName = B.name;
    religion.deity = B.deityName;
    equipInOneOfSlots(H, B, [["backpack", SLOT_IN_BACKPACK]]);
    SSblackbox.recordFeedback(FeedbackType.Text, "religion_name", 1, newReligion, true);
    SSblackbox.recordFeedback(FeedbackType.Text, "religion_deity", 1, B.deityName, true);
  }
}
registerJob("/datum/job/chaplain", ChaplainJob);

/** GLOB.holy_weapon_type, owned by the null rod */
export const holyWeaponTypeHook: { get(): string | null } = { get: () => null };

registerUI("editicon", (p, _action, params) => {
  const B = world.get(Number(params.src));
  if (p.mob && B instanceof Bible) {
    B.setIcon(p.mob, Number(params.i));
  }
});

registerType("/obj/item/storage/book", HollowBook);
registerType("/obj/item/storage/book/bible", Bible);
registerType("/obj/item/storage/book/bible/syndicate", SyndicateTome);
